// 멈춘 주문 복구. 표시(krws_sent)만 남은 주문, 블록에 늦게 들어가는 소각, 토스가 취소를 거절해서 멈춘 환불을 본다.
// 어느 경우에도 같은 주문으로 두 번 태우거나 결제 취소를 다시 요청하면 안 된다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { startApp, charge, refund, fakeToss, tossKeys } from './helper.js';
import { openOrders } from '../orders.js';

// 맡은 지 2분이 지난 것처럼 표시 시각을 3분 앞으로 돌린다
const age = (db, orderId, kind) =>
  db.query("UPDATE krws_sent SET created_at = now() - interval '3 minutes' WHERE order_id = $1 AND kind = $2", [orderId, kind]);
const redeemMarks = async db => (await db.query("SELECT * FROM krws_sent WHERE kind = 'redeem'")).rows.length;

test('환불: 소각 표시만 넣고 요청이 죽어 issued 에 멈춘 주문은, 2분 안에는 그대로 두고 2분 뒤 이어받아 환불까지 끝난다', async t => {
  const toss = fakeToss();
  const { api, db, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  // 다른 요청이 소각을 맡았다고 적고 트랜잭션을 적기 전에 죽은 상태를 만든다
  await db.query("INSERT INTO krws_sent (order_id, kind, resumable) VALUES ($1, 'redeem', true)", [orderId]);
  const waiting = await api('/api/refund', { orderId });
  assert.equal(waiting.status, 202);
  assert.equal(waiting.data.order.status, 'issued');
  assert.equal(waiting.data.order.redeem_tx, null);
  assert.equal((await status()).balance, 10000); // 2분 안에는 아무것도 보내지 않는다
  await age(db, orderId, 'redeem');
  const { replies, order } = await refund(api, orderId);
  assert.deepEqual(replies.map(reply => reply.data.order.status), ['redeeming', 'burned', 'refunded']);
  assert.equal(order.status, 'refunded');
  assert.equal((await status()).balance, 0); // 한 번만 태웠다
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
  assert.equal(await redeemMarks(db), 1);
});

test('환불: 예전 방식 소각 표시는 2분 안에는 기다리게 하고, 2분이 지나면 태우지 않고 문의로 안내한다', async t => {
  const { api, db, status } = await startApp(t);
  const { orderId } = await charge(api);
  // resumable 칸이 생기기 전에 넣은 표시는 false 로 채워진다
  await db.query("INSERT INTO krws_sent (order_id, kind) VALUES ($1, 'redeem')", [orderId]);
  assert.equal((await api('/api/refund', { orderId })).status, 202);
  await age(db, orderId, 'redeem');
  const reply = await api('/api/refund', { orderId });
  assert.equal(reply.status, 409);
  assert.match(reply.data.message, /^소각 트랜잭션이 이미 나갔는지 서버가 확인할 수 없어서 멈춘 주문입니다\. 두 번 소각하지 않도록/);
  assert.equal(reply.data.order.status, 'issued');
  assert.equal((await status()).balance, 10000);
  assert.equal(await redeemMarks(db), 1); // 표시는 사람이 확인할 때까지 그대로 둔다
});

test('환불: 소각이 10분 넘게 블록에 안 들어가면 늦어진다고 알리고, 들어가면 이어서 끝난다', async t => {
  const toss = fakeToss();
  const { api, db, chain, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  // 노드가 소각 트랜잭션을 받지 못한 것처럼 만든다. dropped 가 다시 보내는 것도 같이 막힌다.
  const send = chain.provider.broadcastTransaction.bind(chain.provider);
  let lost = true;
  chain.provider.broadcastTransaction = raw => lost ? Promise.reject(new Error('보내지 못함')) : send(raw);
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'redeeming');
  const soon = await api('/api/refund', { orderId });
  assert.equal(soon.status, 202);
  assert.equal(soon.data.message, undefined); // 방금 보낸 소각은 안내하지 않는다
  await db.query("UPDATE krws_orders SET refund_requested_at = now() - interval '11 minutes' WHERE order_id = $1", [orderId]);
  const late = await api('/api/refund', { orderId });
  assert.equal(late.status, 202);
  assert.equal(late.data.order.status, 'redeeming');
  assert.match(late.data.message, /^소각이 늦어지고 있습니다\. 계속 안 되면 GitHub 이슈/);
  assert.equal((await status()).balance, 10000);
  // 노드가 다시 받으면 dropped 가 같은 트랜잭션을 다시 보내고 이어서 끝난다
  lost = false;
  const { order } = await refund(api, orderId);
  assert.equal(order.status, 'refunded');
  assert.equal(order.redeem_tx, late.data.order.redeem_tx);
  assert.equal((await status()).balance, 0);
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
});

test('환불: refund_stuck 주문은 토스에서 취소가 확인될 때만 refunded 로 바꾸고, 취소를 다시 요청하지 않는다', async t => {
  const toss = fakeToss();
  let down = false;
  const fetchImpl = (url, options) => down && options.method === 'GET' ? Promise.reject(new Error('끊김')) : toss.fetch(url, options);
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl });
  const { orderId, body } = await charge(api, 'toss-test');
  toss.cancelError = { status: 403, code: 'NOT_CANCELABLE_PAYMENT' };
  assert.equal((await refund(api, orderId)).order.status, 'refund_stuck');
  toss.cancelError = null;
  // 아직 토스에서 취소되지 않았으면 조회만 하고 같은 안내를 준다
  const lookups = toss.lookups;
  const still = await api('/api/refund', { orderId });
  assert.equal(still.status, 409);
  assert.equal(still.data.order.status, 'refund_stuck');
  assert.equal(toss.lookups, lookups + 1);
  // 운영자가 토스 콘솔에서 직접 취소했다
  Object.assign(toss.payments.get(body.paymentKey), { status: 'CANCELED', balanceAmount: 0, cancels: [{ cancelAmount: 10000 }] });
  // 조회하지 못하면 바꾸지 않는다
  down = true;
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'refund_stuck');
  down = false;
  const done = await api('/api/refund', { orderId });
  assert.equal(done.status, 200);
  assert.equal(done.data.order.status, 'refunded');
  assert.ok(done.data.order.refunded_at);
  assert.match(done.data.order.reason, /운영자가 직접 처리했고, 조회로 확인했습니다/);
  assert.deepEqual(toss.calls, ['confirm', 'cancel']); // 취소는 처음 거절된 한 번뿐이다
  assert.equal((await status()).balance, 0);
  // 끝난 뒤에는 같은 결과만 준다. 정산이 끝난 것으로 센다.
  assert.equal((await api('/api/refund', { orderId })).data.repeated, true);
  assert.deepEqual((await api('/api/orders')).data.mine.unsettled, { count: 0, amount: 0 });
});

test('환불: 부분 취소된 결제는 취소 이력 합계가 환불 금액에 모자라면 refund_stuck 으로 둔다', async t => {
  const toss = fakeToss();
  const { api } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(api, 'toss-test');
  toss.cancelError = { status: 403, code: 'REFUND_REJECTED' };
  assert.equal((await refund(api, orderId)).order.status, 'refund_stuck');
  Object.assign(toss.payments.get(body.paymentKey), { status: 'PARTIAL_CANCELED', balanceAmount: 4000, cancels: [{ cancelAmount: 6000 }] });
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'refund_stuck');
});

test('DB: 예전 방식 표시가 2분 넘게 남은 것만 oldClaim 으로 찾는다', async () => {
  const db = new PGlite();
  const orders = openOrders(db);
  await orders.createTables();
  await orders.add('krws_a', 10000, 'mock', 'mock');
  await db.query("INSERT INTO krws_sent (order_id, kind) VALUES ('krws_a', 'redeem')");
  assert.equal(await orders.oldClaim('krws_a', 'redeem'), false); // 방금 넣었다
  await age(db, 'krws_a', 'redeem');
  assert.equal(await orders.oldClaim('krws_a', 'redeem'), true);
  assert.equal(await orders.oldClaim('krws_a', 'issue'), false);
  // 지금 방식 표시는 claim 이 이어받으니 찾지 않는다
  await db.query("UPDATE krws_sent SET resumable = true WHERE order_id = 'krws_a'");
  assert.equal(await orders.oldClaim('krws_a', 'redeem'), false);
});

test('화면: refund_stuck 주문에는 토스 취소를 다시 조회하는 버튼만 있다', async () => {
  const { readFile } = await import('node:fs/promises');
  const checkout = await readFile(new URL('../public/checkout.js', import.meta.url), 'utf8');
  assert.match(checkout, /order\.status === 'refund_stuck' && !running\[id\]/);
  assert.match(checkout, /textContent: '취소됐는지 다시 확인'/);
  assert.match(checkout, /'토스에서 아직 결제 취소가 확인되지 않았습니다\.'/);
});
