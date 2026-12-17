import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, refund } from './helper.js';
import { readCandles } from '../candles.js';

// 2026-12-16 에 빗썸 분 캔들 API 에서 실제로 받은 응답. 최신 봉이 먼저 온다.
const sample = [
  { market: 'KRW-BTC', candle_date_time_utc: '2026-12-16T05:00:00', candle_date_time_kst: '2026-12-16T14:00:00', opening_price: 61494000, high_price: 61494000, low_price: 61440000, trade_price: 61488000, timestamp: 1797397236000, candle_acc_trade_price: 22255739.85898, candle_acc_trade_volume: 0.36204226, unit: 1 },
  { market: 'KRW-BTC', candle_date_time_utc: '2026-12-16T04:59:00', candle_date_time_kst: '2026-12-16T13:59:00', opening_price: 61466000, high_price: 61500000, low_price: 61457000, trade_price: 61500000, timestamp: 1797397195390, candle_acc_trade_price: 50829512.43307, candle_acc_trade_volume: 0.82694211, unit: 1 },
];

// 가짜 빗썸. 불린 주소를 순서대로 적어 둔다.
function fakeBithumb(body = sample) {
  const bithumb = { calls: [] };
  bithumb.fetch = async url => {
    bithumb.calls.push(url);
    return Response.json(body);
  };
  return bithumb;
}

test('차트 캔들: 오래된 봉부터 돌려주고, 10초 안에는 빗썸을 다시 부르지 않는다', async t => {
  const bithumb = fakeBithumb();
  const { api, client } = await startApp(t, { fetchImpl: bithumb.fetch });
  const first = await api('/api/candles?market=KRW-BTC&unit=1');
  assert.equal(first.status, 200);
  // time 은 한국 시각 13:59 와 14:00 을 UTC 인 것처럼 읽은 초다
  assert.deepEqual(first.data.candles, [
    { time: Date.UTC(2026, 11, 16, 13, 59) / 1000, open: 61466000, high: 61500000, low: 61457000, close: 61500000, volume: 0.82694211 },
    { time: Date.UTC(2026, 11, 16, 14, 0) / 1000, open: 61494000, high: 61494000, low: 61440000, close: 61488000, volume: 0.36204226 },
  ]);
  assert.deepEqual((await api('/api/candles?market=KRW-BTC&unit=1')).data, first.data);
  const minute = 'https://api.bithumb.com/v1/candles/minutes/1?market=KRW-BTC&count=200';
  assert.deepEqual(bithumb.calls, [minute]);
  // 봉 단위가 다르면 따로 부르고 따로 기억한다
  assert.equal((await api('/api/candles?market=KRW-BTC&unit=day')).status, 200);
  assert.deepEqual(bithumb.calls, [minute, 'https://api.bithumb.com/v1/candles/days?market=KRW-BTC&count=200']);
  // 시계를 10초 넘게 돌리면 분 캔들을 다시 부른다
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(10001);
  assert.equal((await api('/api/candles?market=KRW-BTC&unit=1')).status, 200);
  assert.equal(bithumb.calls.length, 3);
  // 목록에 없는 종목과 봉 단위는 빗썸에 묻지 않고 거절한다
  for (const query of ['market=KRW-DOGE&unit=1', 'market=KRW-BTC&unit=7', 'market=KRW-BTC', 'unit=1']) {
    const bad = await api('/api/candles?' + query);
    assert.equal(bad.status, 400);
    assert.equal(bad.data.message, '종목과 봉 단위를 확인하세요.');
  }
  assert.equal(bithumb.calls.length, 3);
  // 로그인하지 않은 사람에게는 주지 않는다
  assert.equal((await client()('/api/candles?market=KRW-BTC&unit=1')).status, 401);
});

test('차트 캔들: 빗썸 호출이 실패하거나 응답 모양이 다르면 차트만 비운다', async t => {
  const { api } = await startApp(t, { fetchImpl: async () => { throw new Error('연결이 끊김'); } });
  const candles = await api('/api/candles?market=KRW-BTC&unit=15');
  assert.equal(candles.status, 502);
  assert.equal(candles.data.message, '지금은 차트를 불러올 수 없어요.');
  // 없는 종목을 물었을 때 빗썸이 실제로 준 응답. HTTP 상태는 200 이었다.
  assert.equal(await readCandles(fakeBithumb({ error: { name: 404, message: 'Code not found' } }).fetch, 'KRW-BTC', '1'), null);
  // 빈 배열, 값이 숫자가 아닌 응답, JSON 이 아닌 응답
  assert.equal(await readCandles(fakeBithumb([]).fetch, 'KRW-BTC', '1'), null);
  assert.equal(await readCandles(fakeBithumb(sample.map(one => ({ ...one, trade_price: null }))).fetch, 'KRW-BTC', '1'), null);
  assert.equal(await readCandles(async () => new Response('<html>점검 중</html>'), 'KRW-BTC', '1'), null);
  assert.equal((await readCandles(fakeBithumb().fetch, 'KRW-BTC', '1')).length, 2);
});

test('최근 충전과 환불: 시각과 금액만 보여 주고, 발행과 소각을 더한 누적 발행량과 도착 시간을 준다', async t => {
  const { api, client } = await startApp(t);
  const empty = (await api('/api/activity')).data;
  assert.deepEqual([empty.supply, empty.arrival], [[], { seconds: null, count: 0 }]);
  assert.ok(Math.abs(empty.now - Date.now()) < 5000, '서버 시각을 같이 준다');

  const first = await charge(api);
  const second = await charge(api, 'mock', 30000);
  // 다른 사람이 물어도 같은 목록이 나온다. 서버는 5초 동안 기억하므로 시계를 돌린 뒤 묻는다.
  const other = client();
  other.loginAs({ id: 'kakao-2', nickname: '다른 사람' });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(5001);
  const after = (await other('/api/activity')).data;
  assert.deepEqual(after.supply.map(point => [point.amount, point.total]), [[10000, 10000], [30000, 40000]]);
  // 주문번호나 주문한 사람은 들어 있지 않다
  assert.deepEqual(Object.keys(after.supply[0]).sort(), ['amount', 'at', 'kind', 'total']);
  assert.equal(after.arrival.count, 2);
  assert.ok(after.arrival.seconds >= 0 && after.arrival.seconds < 10);

  // 환불해서 소각이 확인되면 그 시각에 줄어든 줄이 하나 더 생긴다
  assert.equal((await refund(api, first.orderId)).order.status, 'refunded');
  t.mock.timers.tick(5001);
  const last = (await api('/api/activity')).data;
  assert.deepEqual(last.supply.map(point => [point.amount, point.total]), [[10000, 10000], [30000, 40000], [-10000, 30000]]);
  assert.equal(second.order.status, 'issued');
  // 로그인하지 않은 사람에게는 주지 않는다
  assert.equal((await client()('/api/activity')).status, 401);
});

test('일별 충전과 환불: 하루마다 발행과 소각 금액을 더하고 한도를 같이 준다', async t => {
  const { api, client } = await startApp(t);
  const empty = (await api('/api/daily')).data;
  assert.deepEqual([empty.days, empty.limit], [[], 100_000_000]);

  const first = await charge(api);
  await charge(api, 'mock', 30000);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(5001); // 서버는 5초 동안 기억한다
  const today = (await api('/api/daily')).data.days;
  assert.equal(today.length, 1);
  assert.deepEqual([today[0].issued, today[0].burned], [40000, 0]);
  const utc = (await api('/api/daily')).data.limitDays;
  assert.deepEqual([utc.length, utc[0].issued], [1, 40000]);
  // 한국 날짜는 UTC 날짜에 9시간을 더한 날이다
  const seoul = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  assert.equal(today[0].day, seoul);
  assert.match(today[0].day, /^\d{4}-\d{2}-\d{2}$/);

  await refund(api, first.orderId);
  t.mock.timers.tick(5001);
  const after = (await api('/api/daily')).data.days;
  assert.deepEqual([after[0].issued, after[0].burned], [40000, 10000]);
  assert.equal((await client()('/api/daily')).status, 401);
});
