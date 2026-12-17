// 토스 웹훅 서명 확인(tosspayments-webhook-signature)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { startApp, charge, follow, fakeToss, tossKeys } from './helper.js';
import { verifyWebhook } from '../toss.js';

const SECRET = 'test_webhook_secret_fixture'; // 시험용 가짜 값
const env = { ...tossKeys, TOSS_WEBHOOK_SECRET: SECRET };
const row = async (db, orderId) => (await db.query('SELECT * FROM krws_orders WHERE order_id = $1', [orderId])).rows[0];
const hook = paymentKey => ({ eventType: 'PAYMENT_STATUS_CHANGED', createdAt: '2026-12-17T10:00:00.000000', data: { paymentKey, status: 'CANCELED' } });
// 토스 문서대로 "{본문}:{전송 시각}" 을 HMAC SHA-256 해서 v1:base64 로 만든다
const sign = (body, time, secret = SECRET) => 'v1:' + createHmac('sha256', secret).update(`${body}:${time}`).digest('base64');
const minutesAgo = minutes => new Date(Date.now() - minutes * 60000).toISOString();
// 서명 헤더를 붙여 웹훅을 보낸다. 본문은 api 가 JSON.stringify 한 그대로라서 같은 글자로 서명할 수 있다.
const send = (client, payload, { signature, time = new Date().toISOString() } = {}) => {
  const headers = { 'tosspayments-webhook-transmission-time': time };
  if (signature !== null) headers['tosspayments-webhook-signature'] = signature ?? sign(JSON.stringify(payload), time);
  return client(headers)('/api/toss/webhook', payload);
};

// 소각은 됐는데 토스 취소를 확인하지 못해 burned 에 멈춘 주문. 토스에서는 이미 취소돼 있다.
async function stuckAtBurned(t, appEnv = env) {
  const toss = fakeToss();
  toss.cancelFails = 100;
  const app = await startApp(t, { env: appEnv, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(app.api, 'toss-test');
  await follow(app.api, '/api/refund', { orderId }, ['issued', 'redeeming', 'burned']);
  Object.assign(toss.payments.get(body.paymentKey), { status: 'CANCELED', balanceAmount: 0, cancels: [{ cancelAmount: 10000 }] });
  return { ...app, toss, orderId, paymentKey: body.paymentKey };
}

test('서명: 맞는 서명이면 통과하고, 서명이 맞아도 결제를 다시 조회한다', async t => {
  const { client, toss, db, orderId, paymentKey } = await stuckAtBurned(t);
  const lookups = toss.lookups;
  const reply = await send(client, hook(paymentKey));
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.data, { updated: true });
  assert.equal(toss.lookups, lookups + 1);
  assert.equal((await row(db, orderId)).status, 'refunded');
});

test('서명: 서명이 맞아도 토스 조회가 취소가 아니면 반영하지 않는다', async t => {
  const { client, toss, db, orderId, paymentKey } = await stuckAtBurned(t);
  Object.assign(toss.payments.get(paymentKey), { status: 'DONE', balanceAmount: 10000, cancels: [] });
  const reply = await send(client, hook(paymentKey));
  assert.deepEqual(reply.data, { ignored: true });
  assert.equal((await row(db, orderId)).status, 'burned');
});

test('서명: 틀린 서명은 401 이고 주문도 토스 조회도 건드리지 않는다', async t => {
  const { client, toss, db, orderId, paymentKey } = await stuckAtBurned(t);
  const lookups = toss.lookups;
  const time = new Date().toISOString();
  const payload = hook(paymentKey);
  const bad = [
    sign(JSON.stringify(payload), time, 'other_secret'), // 다른 키로 만든 서명
    sign(JSON.stringify({ ...payload, data: { ...payload.data, status: 'DONE' } }), time), // 본문이 다르다
    'v1:' + Buffer.from('short').toString('base64'), // 길이가 다른 값
    'v1:', 'v2:' + sign('x', time).slice(3), 'not-a-signature', ''
  ];
  for (const signature of bad) {
    const reply = await send(client, payload, { signature, time });
    assert.equal(reply.status, 401, signature);
  }
  // 서명은 맞지만 시각을 바꿔서 보냈다(시각도 서명 대상이다)
  assert.equal((await send(client, payload, { signature: sign(JSON.stringify(payload), time), time: new Date(Date.now() + 1000).toISOString() })).status, 401);
  assert.equal(toss.lookups, lookups);
  assert.equal((await row(db, orderId)).status, 'burned');
});

test('서명: 서명 헤더나 전송 시각 헤더가 없으면 401', async t => {
  const { client, paymentKey } = await stuckAtBurned(t);
  assert.equal((await send(client, hook(paymentKey), { signature: null })).status, 401);
  // 시각 헤더만 없다
  const payload = hook(paymentKey);
  const noTime = await client({ 'tosspayments-webhook-signature': sign(JSON.stringify(payload), '') })('/api/toss/webhook', payload);
  assert.equal(noTime.status, 401);
  // 둘 다 없다
  assert.equal((await client()('/api/toss/webhook', payload)).status, 401);
});

test('서명: 전송 시각이 5분 넘게 차이 나면 서명이 맞아도 401, 5분 안이면 통과', async t => {
  const { client, db, orderId, paymentKey } = await stuckAtBurned(t);
  const payload = hook(paymentKey);
  const old = minutesAgo(6);
  assert.equal((await send(client, payload, { time: old, signature: sign(JSON.stringify(payload), old) })).status, 401);
  const future = minutesAgo(-6);
  assert.equal((await send(client, payload, { time: future, signature: sign(JSON.stringify(payload), future) })).status, 401);
  const garbage = 'yesterday';
  assert.equal((await send(client, payload, { time: garbage, signature: sign(JSON.stringify(payload), garbage) })).status, 401);
  assert.equal((await row(db, orderId)).status, 'burned');
  const recent = minutesAgo(4);
  const reply = await send(client, payload, { time: recent, signature: sign(JSON.stringify(payload), recent) });
  assert.deepEqual(reply.data, { updated: true });
});

test('서명: 서명이 두 개 와도 하나만 맞으면 통과한다', async t => {
  const first = await stuckAtBurned(t);
  const time = new Date().toISOString();
  const payload = hook(first.paymentKey);
  const wrong = sign(JSON.stringify(payload), time, 'other_secret');
  const right = sign(JSON.stringify(payload), time);
  assert.deepEqual((await send(first.client, payload, { time, signature: `${wrong},${right}` })).data, { updated: true });
  // 맞는 것이 뒤에 오든 앞에 오든 같다
  const second = await stuckAtBurned(t);
  const payload2 = hook(second.paymentKey);
  const wrong2 = sign(JSON.stringify(payload2), time, 'other_secret');
  const right2 = sign(JSON.stringify(payload2), time);
  assert.deepEqual((await send(second.client, payload2, { time, signature: `${right2}, ${wrong2}` })).data, { updated: true });
  // 둘 다 틀리면 401
  const third = await stuckAtBurned(t);
  const payload3 = hook(third.paymentKey);
  const bad = sign(JSON.stringify(payload3), time, 'other_secret');
  assert.equal((await send(third.client, payload3, { time, signature: `${bad},${bad}` })).status, 401);
});

test('서명: 서명 대상은 파싱하기 전의 본문 원문이다', () => {
  // 줄바꿈과 들여쓰기, 유니코드 이스케이프가 섞인 본문. 파싱했다가 다시 JSON.stringify 하면 글자가 달라진다.
  const raw = Buffer.from('{\n  "eventType": "PAYMENT_STATUS_CHANGED",\n  "data": { "status": "CANCELED", "name": "\\uD55C\\uAE00" }\n}');
  const time = '2026-12-17T10:00:00+09:00';
  const now = Date.parse(time);
  const header = { 'tosspayments-webhook-signature': sign(raw.toString(), time), 'tosspayments-webhook-transmission-time': time };
  assert.equal(verifyWebhook(raw, header, SECRET, now), true);
  assert.equal(verifyWebhook(Buffer.from(JSON.stringify(JSON.parse(raw))), header, SECRET, now), false);
  // 시각에 +09:00 같은 시간대가 붙어 와도 같은 순간으로 읽는다
  assert.equal(verifyWebhook(raw, header, SECRET, now + 4 * 60000), true);
  assert.equal(verifyWebhook(raw, header, SECRET, now + 5 * 60000 + 1), false);
});

test('서명: 보안 키 환경 변수가 없으면 예전처럼 동작하고, 서버 로그에 경고를 한 번만 남긴다', async t => {
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  t.after(() => { console.warn = original; });
  const { client, toss, db, orderId, paymentKey } = await stuckAtBurned(t, tossKeys);
  const unsigned = client(); // 서명 헤더 없이 보낸다
  assert.deepEqual((await unsigned('/api/toss/webhook', hook(paymentKey))).data, { updated: true });
  assert.equal((await row(db, orderId)).status, 'refunded');
  assert.deepEqual((await unsigned('/api/toss/webhook', hook(paymentKey))).data, { ignored: true });
  assert.deepEqual((await unsigned('/api/toss/webhook', {})).data, { ignored: true });
  const lines = warnings.filter(line => line.includes('TOSS_WEBHOOK_SECRET'));
  assert.equal(lines.length, 1);
  assert.equal(toss.lookups > 0, true); // 서명이 없어도 결제 재조회는 한다
});

test('서명: 전송 시각 헤더는 문서 예시(+09:00)대로 읽고, 시간대가 없으면 한국 시간으로 읽는다', async t => {
  // 공식 문서(2026-12-17 확인)의 헤더 예시 값. 서명 대상 문자열에도 이 글자 그대로 들어간다.
  const docTime = '2024-09-05T12:19:21+09:00';
  const raw = Buffer.from('{"eventType":"PAYMENT_STATUS_CHANGED"}');
  const header = { 'tosspayments-webhook-signature': sign(raw.toString(), docTime), 'tosspayments-webhook-transmission-time': docTime };
  const sentAt = Date.parse('2024-09-05T03:19:21Z'); // 같은 순간을 UTC 로 쓴 것
  assert.equal(verifyWebhook(raw, header, SECRET, sentAt + 60000), true);
  assert.equal(verifyWebhook(raw, header, SECRET, sentAt + 5 * 60000 + 1), false);
  // 시간대가 없는 시각(소수점 6자리 포함)은 한국 시간이다. 서버가 UTC 여도 9시간 차이로 거절하지 않는다.
  const noZone = '2024-09-05T12:19:21.123456';
  const noZoneHeader = { 'tosspayments-webhook-signature': sign(raw.toString(), noZone), 'tosspayments-webhook-transmission-time': noZone };
  assert.equal(verifyWebhook(raw, noZoneHeader, SECRET, sentAt + 60000), true);
  assert.equal(verifyWebhook(raw, noZoneHeader, SECRET, sentAt + 9 * 3600000), false);
  // 서버에도 같은 모양으로 들어온다. 지금 시각의 한국 시간 표기(시간대 없음)는 통과한다.
  const { client, paymentKey } = await stuckAtBurned(t);
  const payload = hook(paymentKey);
  const kstNow = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, -1);
  const reply = await send(client, payload, { time: kstNow, signature: sign(JSON.stringify(payload), kstNow) });
  assert.deepEqual(reply.data, { updated: true });
});

test('서명: 원문 본문을 얻지 못하면 401 이고 서버 로그에 원문 본문 없음을 남긴다', async t => {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  t.after(() => { console.error = original; });
  const { client, toss, paymentKey } = await stuckAtBurned(t);
  const lookups = toss.lookups;
  const time = new Date().toISOString();
  // json 이 아닌 요청이라 express.json 이 본문을 읽지 않는다. 서명이 있어도 원문이 없어서 확인할 수 없다.
  const reply = await client({ 'Content-Type': 'text/plain', 'tosspayments-webhook-transmission-time': time, 'tosspayments-webhook-signature': sign('', time) })('/api/toss/webhook', hook(paymentKey));
  assert.equal(reply.status, 401);
  assert.equal(errors.filter(line => line.includes('원문 본문 없음')).length, 1);
  assert.equal(toss.lookups, lookups);
});
