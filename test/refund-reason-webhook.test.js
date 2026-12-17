// 환불 사유 고르기와 토스 웹훅(PAYMENT_STATUS_CHANGED)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, charge, follow, fakeToss, tossKeys } from './helper.js';
import { cancelReasonOf } from '../toss.js';
import { REFUND_REASONS } from '../orders.js';

const refunding = ['issued', 'redeeming', 'burned'];
// 화면처럼 사유를 실어서 환불한다
const refundWith = async (api, orderId, reason) => {
  const replies = await follow(api, '/api/refund', { orderId, reason }, refunding);
  return { last: replies.at(-1), order: replies.at(-1).data.order };
};
const row = async (db, orderId) => (await db.query('SELECT * FROM krws_orders WHERE order_id = $1', [orderId])).rows[0];
// 토스 쪽에서 결제가 취소된 것처럼 바꾼다
const cancelOnToss = (toss, paymentKey, amount = 10000) => Object.assign(toss.payments.get(paymentKey), { status: 'CANCELED', balanceAmount: 0, cancels: [{ cancelAmount: amount }] });
// 토스가 보내는 웹훅 본문. data 는 상태가 바뀐 Payment 객체다.
const hook = (paymentKey, status = 'CANCELED', eventType = 'PAYMENT_STATUS_CHANGED') => ({ eventType, createdAt: '2026-12-17T10:00:00.000000', data: { paymentKey, status } });

test('환불 사유: 고른 사유가 주문에 저장되고 토스 cancelReason 에 들어간다', async t => {
  const toss = fakeToss();
  const { api, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  const { order } = await refundWith(api, orderId, '단순 변심');
  assert.equal(order.status, 'refunded');
  assert.equal(order.refund_reason, '단순 변심');
  assert.equal((await row(db, orderId)).refund_reason, '단순 변심');
  assert.equal(toss.cancelBodies[0].cancelReason, '고객 환불 요청 (단순 변심)');
  // 내역에도 사유가 실려 온다
  const mine = (await api('/api/orders')).data.orders.find(one => one.order_id === orderId);
  assert.equal(mine.refund_reason, '단순 변심');
});

test('환불 사유: 고르지 않아도 환불되고, 정해진 사유가 아니면 저장하지 않는다', async t => {
  const toss = fakeToss();
  const { api, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const first = await charge(api, 'toss-test');
  const none = await refundWith(api, first.orderId, undefined);
  assert.equal(none.order.status, 'refunded');
  assert.equal(none.order.refund_reason, null);
  assert.equal(toss.cancelBodies[0].cancelReason, '고객 환불 요청');
  const second = await charge(api, 'toss-test');
  const odd = await refundWith(api, second.orderId, '<b>아무 글자</b>');
  assert.equal(odd.order.status, 'refunded');
  assert.equal((await row(db, second.orderId)).refund_reason, null);
  assert.equal(toss.cancelBodies[1].cancelReason, '고객 환불 요청');
});

test('환불 사유: 취소 요청이 소각 뒤에 다시 가도 처음 고른 사유가 간다', async t => {
  const toss = fakeToss();
  toss.cancelFails = 1; // 첫 취소는 응답이 끊긴다
  const { api } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  const first = await refundWith(api, orderId, '기타');
  assert.equal(first.last.status, 502);
  assert.equal(first.order.refund_reason, '기타');
  // 화면의 "환불 이어서 하기" 는 사유를 다시 보내지 않는다
  const again = await follow(api, '/api/refund', { orderId }, refunding);
  assert.equal(again.at(-1).data.order.status, 'refunded');
  assert.equal(toss.cancelBodies.at(-1).cancelReason, '고객 환불 요청 (기타)');
});

test('환불 사유: 토스에 보내는 글은 200자를 넘지 않고, 화면이 고를 목록을 설정으로 준다', async t => {
  assert.equal(cancelReasonOf({ refund_reason: '가'.repeat(500) }).length, 200);
  assert.equal(cancelReasonOf({}), '고객 환불 요청');
  const { api } = await startApp(t);
  const config = (await api('/api/config')).data;
  assert.deepEqual(config.refundReasons, REFUND_REASONS);
  assert.deepEqual(REFUND_REASONS, ['단순 변심', '금액을 잘못 골랐어요', '발행이 늦거나 잘못됐어요', '기타']);
});

test('화면: 환불 확인 칸에 선택 사항인 사유 목록이 있고, 내역과 영수증에 사유를 보여 준다', async () => {
  const checkout = await readFile(new URL('../public/checkout.js', import.meta.url), 'utf8');
  assert.match(checkout, /환불 사유\(선택\)/);
  assert.match(checkout, /textContent: '선택 안 함'/);
  assert.match(checkout, /refund\(id, reason\)/);
  assert.match(checkout, /'환불 사유: ' \+ order\.refund_reason/);
  const result = await readFile(new URL('../public/result.js', import.meta.url), 'utf8');
  assert.match(result, /order\.refund_reason/);
  const html = await readFile(new URL('../public/result.html', import.meta.url), 'utf8');
  assert.match(html, /id="r-reason"/);
});

// 소각은 됐는데 토스 취소를 확인하지 못해서 burned 에 멈춘 주문
async function stuckAtBurned(t) {
  const toss = fakeToss();
  toss.cancelFails = 100;
  const app = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(app.api, 'toss-test');
  const { last } = await refundWith(app.api, orderId);
  assert.equal(last.status, 502);
  assert.equal(last.data.order.status, 'burned');
  return { ...app, toss, orderId, paymentKey: body.paymentKey, hooks: app.client() }; // hooks 는 로그인하지 않은 토스 서버 역할
}

test('웹훅: 토스에서 취소된 것이 조회로 확인되면 burned 주문을 refunded 로 맞춘다', async t => {
  const { toss, db, orderId, paymentKey, hooks } = await stuckAtBurned(t);
  cancelOnToss(toss, paymentKey);
  const reply = await hooks('/api/toss/webhook', hook(paymentKey));
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.data, { updated: true });
  const order = await row(db, orderId);
  assert.equal(order.status, 'refunded');
  assert.ok(order.refunded_at);
});

test('웹훅: refund_stuck 주문도 확인되면 refunded 가 되고 멈춤 안내는 지워진다', async t => {
  const toss = fakeToss();
  const { api, db, client } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(api, 'toss-test');
  toss.cancelError = { status: 403, code: 'NOT_CANCELABLE_PAYMENT' };
  await refundWith(api, orderId);
  assert.equal((await row(db, orderId)).status, 'refund_stuck');
  cancelOnToss(toss, body.paymentKey, 10000); // 운영자가 토스 상점관리자에서 직접 취소했다
  const reply = await client()('/api/toss/webhook', hook(body.paymentKey));
  assert.deepEqual(reply.data, { updated: true });
  const order = await row(db, orderId);
  assert.equal(order.status, 'refunded');
  assert.equal(order.reason, null);
});

test('웹훅: PARTIAL_CANCELED 도 조회한 취소 합계가 환불 금액만큼이면 맞춘다', async t => {
  const { toss, db, orderId, paymentKey, hooks } = await stuckAtBurned(t);
  Object.assign(toss.payments.get(paymentKey), { status: 'PARTIAL_CANCELED', balanceAmount: 0, cancels: [{ cancelAmount: 4000 }, { cancelAmount: 6000 }] });
  assert.deepEqual((await hooks('/api/toss/webhook', hook(paymentKey, 'PARTIAL_CANCELED'))).data, { updated: true });
  assert.equal((await row(db, orderId)).status, 'refunded');
});

test('웹훅: 본문이 취소라고 해도 조회 결과가 다르면 무시한다', async t => {
  const { toss, db, orderId, paymentKey, hooks } = await stuckAtBurned(t);
  const before = toss.lookups;
  // 토스 결제는 그대로 DONE 인데 누군가 취소 웹훅을 꾸며서 보냈다
  const reply = await hooks('/api/toss/webhook', hook(paymentKey));
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.data, { ignored: true });
  assert.equal(toss.lookups, before + 1); // 본문을 믿지 않고 조회했다
  assert.equal((await row(db, orderId)).status, 'burned');
  // PARTIAL_CANCELED 인데 취소 합계가 환불 금액에 모자라도 마찬가지다
  Object.assign(toss.payments.get(paymentKey), { status: 'PARTIAL_CANCELED', balanceAmount: 7000, cancels: [{ cancelAmount: 3000 }] });
  assert.deepEqual((await hooks('/api/toss/webhook', hook(paymentKey, 'PARTIAL_CANCELED'))).data, { ignored: true });
  assert.equal((await row(db, orderId)).status, 'burned');
});

test('웹훅: 같은 웹훅이 두 번 와도 한 번만 반영한다', async t => {
  const { toss, db, orderId, paymentKey, hooks } = await stuckAtBurned(t);
  cancelOnToss(toss, paymentKey);
  const first = await hooks('/api/toss/webhook', hook(paymentKey));
  assert.deepEqual(first.data, { updated: true });
  const refundedAt = (await row(db, orderId)).refunded_at.toISOString();
  const lookups = toss.lookups;
  const second = await hooks('/api/toss/webhook', hook(paymentKey));
  assert.equal(second.status, 200); // 토스는 200 을 받아야 다시 보내지 않는다
  assert.deepEqual(second.data, { ignored: true });
  assert.equal(toss.lookups, lookups); // 이미 끝난 주문이라 토스에 다시 묻지도 않는다
  assert.equal((await row(db, orderId)).refunded_at.toISOString(), refundedAt);
  // 동시에 두 번 와도 한쪽만 고친다
  const second2 = await stuckAtBurned(t);
  cancelOnToss(second2.toss, second2.paymentKey);
  const both = await Promise.all([1, 2].map(() => second2.hooks('/api/toss/webhook', hook(second2.paymentKey))));
  assert.deepEqual(both.map(reply => reply.status), [200, 200]);
  assert.equal(both.filter(reply => reply.data.updated).length, 1);
});

test('웹훅: 환불 중이 아닌 주문, 모르는 결제, 다른 이벤트는 토스에 묻지 않고 200 으로 넘긴다', async t => {
  const toss = fakeToss();
  const { api, db, client } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const hooks = client();
  const { orderId, body } = await charge(api, 'toss-test'); // 아직 환불하지 않은 issued
  cancelOnToss(toss, body.paymentKey);
  const before = toss.lookups;
  for (const payload of [
    hook(body.paymentKey), // 환불을 시작하지 않은 주문(issued)
    hook('pay_unknown'), // 우리 주문이 아닌 결제
    hook(body.paymentKey, 'DONE'), // 취소가 아닌 상태 변경
    hook(body.paymentKey, 'CANCELED', 'DEPOSIT_CALLBACK'), // 다른 이벤트
    { eventType: 'PAYMENT_STATUS_CHANGED' }, // data 가 없다
    {},
  ]) {
    const reply = await hooks('/api/toss/webhook', payload);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.data, { ignored: true });
  }
  assert.equal(toss.lookups, before);
  assert.equal((await row(db, orderId)).status, 'issued');
});

test('웹훅: 조회하지 못하면 503 을 줘서 토스가 다시 보내게 하고, 다시 오면 맞춘다', async t => {
  const toss = fakeToss();
  toss.cancelFails = 100;
  let down = false;
  const fetchImpl = (url, options) => down && options.method === 'GET' ? Promise.reject(new Error('끊김')) : toss.fetch(url, options);
  const { api, db, client } = await startApp(t, { env: tossKeys, fetchImpl });
  const hooks = client();
  const { orderId, body } = await charge(api, 'toss-test');
  await refundWith(api, orderId);
  cancelOnToss(toss, body.paymentKey);
  down = true;
  assert.equal((await hooks('/api/toss/webhook', hook(body.paymentKey))).status, 503);
  assert.equal((await row(db, orderId)).status, 'burned');
  down = false;
  assert.deepEqual((await hooks('/api/toss/webhook', hook(body.paymentKey))).data, { updated: true });
  assert.equal((await row(db, orderId)).status, 'refunded');
});

test('웹훅: 로그인하지 않은 토스 서버가 부를 수 있고, 결제 정보가 담긴 큰 본문도 받는다', async t => {
  const { toss, db, orderId, paymentKey, hooks } = await stuckAtBurned(t);
  cancelOnToss(toss, paymentKey);
  const big = { ...hook(paymentKey), padding: 'x'.repeat(20000) }; // 일반 요청 한도(4kb)보다 크다
  assert.deepEqual((await hooks('/api/toss/webhook', big)).data, { updated: true });
  assert.equal((await row(db, orderId)).status, 'refunded');
});

test('웹훅: 모의 결제에서는 아무것도 하지 않는다', async t => {
  const { api, client } = await startApp(t);
  const { body } = await charge(api);
  const reply = await client()('/api/toss/webhook', hook(body.paymentKey));
  assert.deepEqual(reply.data, { ignored: true });
});
