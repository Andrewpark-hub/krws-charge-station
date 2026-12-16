import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, refund, fakeToss, tossKeys } from './helper.js';
import { readPrices } from '../prices.js';

const tickerUrl = 'https://api.bithumb.com/v1/ticker?markets=KRW-BTC,KRW-ETH,KRW-SOL,KRW-USDT';
// 2026-12-16 에 빗썸에서 실제로 받은 응답에서 쓰는 칸만 옮겨 적었다.
const sample = [
  { market: 'KRW-BTC', trade_price: 61182000, prev_closing_price: 61164000, signed_change_rate: 0.0005 },
  { market: 'KRW-ETH', trade_price: 1913000, prev_closing_price: 1886000, signed_change_rate: 0.0143 },
  { market: 'KRW-SOL', trade_price: 76250, prev_closing_price: 75800, signed_change_rate: 0.0059 },
  { market: 'KRW-USDT', trade_price: 1366, prev_closing_price: 1356, signed_change_rate: 0.0074 },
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

test('참고 시세: 빗썸 현재가를 네 종목 순서대로 돌려주고, 15초 안에는 빗썸을 다시 부르지 않는다', async t => {
  const bithumb = fakeBithumb();
  const { api, client } = await startApp(t, { fetchImpl: bithumb.fetch });
  const first = await api('/api/prices');
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.prices, [
    { market: 'KRW-BTC', price: 61182000, changeRate: 0.0005 },
    { market: 'KRW-ETH', price: 1913000, changeRate: 0.0143 },
    { market: 'KRW-SOL', price: 76250, changeRate: 0.0059 },
    { market: 'KRW-USDT', price: 1366, changeRate: 0.0074 },
  ]);
  // 바로 다시 물으면 기억해 둔 값을 준다
  assert.deepEqual((await api('/api/prices')).data, first.data);
  assert.deepEqual(bithumb.calls, [tickerUrl]);
  // 시계를 15초 넘게 돌리면 빗썸을 다시 부른다
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(15001);
  assert.equal((await api('/api/prices')).status, 200);
  assert.deepEqual(bithumb.calls, [tickerUrl, tickerUrl]);
  // 로그인하지 않은 사람에게는 주지 않는다
  assert.equal((await client()('/api/prices')).status, 401);
});

test('참고 시세: 빗썸 호출이 실패해도 시세만 비고 충전과 환불은 그대로 된다', async t => {
  const toss = fakeToss();
  // 빗썸으로 가는 요청만 연결이 끊긴 것처럼 실패시킨다. 토스로 가는 요청은 가짜 토스가 받는다.
  const fetchImpl = async (url, options) => {
    if (url.startsWith('https://api.bithumb.com/')) throw new Error('연결이 끊김');
    return toss.fetch(url, options);
  };
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl });
  const prices = await api('/api/prices');
  assert.equal(prices.status, 502);
  assert.equal(prices.data.message, '지금은 시세를 불러올 수 없어요.');

  const { order } = await charge(api, 'toss-test');
  assert.equal(order.status, 'issued');
  assert.equal((await status()).balance, 10000);
  assert.equal((await refund(api, order.order_id)).order.status, 'refunded');
  assert.equal((await status()).balance, 0);
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
});

test('참고 시세: 빗썸이 답하지 않으면 3초 뒤에 포기하고, 기다리는 동안에도 충전과 환불은 된다', async t => {
  // 요청이 끊길 때까지 아무 답도 하지 않는 거래소
  const hang = (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const { api, status } = await startApp(t, { fetchImpl: hang });
  const started = Date.now();
  const waiting = api('/api/prices');

  const { order } = await charge(api);
  assert.equal(order.status, 'issued');
  assert.equal((await refund(api, order.order_id)).order.status, 'refunded');
  assert.equal((await status()).balance, 0);
  assert.ok(Date.now() - started < 3000, '충전과 환불이 시세 요청보다 먼저 끝난다');

  const prices = await waiting;
  assert.equal(prices.status, 502);
  assert.ok(Date.now() - started >= 2900, '3초를 기다린 뒤에 포기한다');
});

test('참고 시세: 응답 모양이 다르면 시세를 비운다', async () => {
  // 없는 종목을 물었을 때 빗썸이 실제로 준 응답. HTTP 상태는 200 이었다.
  const error = fakeBithumb({ error: { name: 404, message: 'Code not found' } });
  assert.equal(await readPrices(error.fetch), null);
  // 네 종목 가운데 하나가 빠진 응답
  assert.equal(await readPrices(fakeBithumb(sample.slice(0, 3)).fetch), null);
  // 가격이 숫자가 아닌 응답
  assert.equal(await readPrices(fakeBithumb(sample.map(item => ({ ...item, trade_price: null }))).fetch), null);
  // JSON 이 아닌 응답
  assert.equal(await readPrices(async () => new Response('<html>점검 중</html>')), null);
  assert.equal((await readPrices(fakeBithumb().fetch)).length, 4);
});
