// 환불 안전장치. 소각 전에 토스 결제를 조회하고, 토스 취소 오류를 영구 오류와 잠깐 난 오류로 나눈다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, refund, follow, fakeToss, tossKeys } from './helper.js';

const DAY = 24 * 60 * 60 * 1000;

test('환불: 토스 결제가 이미 취소됐으면 소각하지 않고 422 로 알린다', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(api, 'toss-test');
  toss.payments.get(body.paymentKey).status = 'CANCELED'; // 토스 쪽에서 먼저 취소된 결제
  const { last } = await refund(api, orderId);
  assert.equal(last.status, 422);
  assert.match(last.data.message, /^결제를 취소할 수 없어서 KRWS 를 소각하지 않았습니다\. 토스 결제 상태가 CANCELED 라서/);
  assert.match(last.data.message, /\[환불\] 주문번호/);
  assert.equal(last.data.order.status, 'issued');
  assert.equal((await status()).balance, 10000); // 태우지 않았다
  assert.deepEqual(toss.calls, ['confirm']);
});

test('환불: 토스에서 취소할 수 있는 금액이 모자라면 소각하지 않는다', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(api, 'toss-test');
  toss.payments.get(body.paymentKey).balanceAmount = 3000;
  const { last } = await refund(api, orderId);
  assert.equal(last.status, 422);
  assert.match(last.data.message, /취소할 수 있는 금액이 3000원이라 10000원을 취소할 수 없습니다/);
  assert.equal((await status()).balance, 10000);
});

test('환불: 소각 전에 토스 결제를 조회하지 못하면 소각하지 않고 503', async t => {
  const toss = fakeToss();
  let down = false;
  const fetchImpl = (url, options) => down && options.method === 'GET' ? Promise.reject(new Error('끊김')) : toss.fetch(url, options);
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl });
  const { orderId } = await charge(api, 'toss-test');
  down = true;
  const reply = await api('/api/refund', { orderId });
  assert.equal(reply.status, 503);
  assert.equal(reply.data.order.status, 'issued');
  assert.equal((await status()).balance, 10000);
  down = false;
  assert.equal((await refund(api, orderId)).order.status, 'refunded');
});

test('환불: 토스가 NOT_CANCELABLE_PAYMENT 를 주면 refund_stuck', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  toss.cancelError = { status: 403, code: 'NOT_CANCELABLE_PAYMENT' };
  const { last } = await refund(api, orderId);
  assert.equal(last.status, 409);
  assert.equal(last.data.order.status, 'refund_stuck');
  assert.match(last.data.order.reason, /\(NOT_CANCELABLE_PAYMENT\)/);
  assert.equal(last.data.message, last.data.order.reason);
  assert.equal((await status()).balance, 0); // 소각은 됐다
  // 다시 눌러도 토스에 또 보내지 않고 같은 안내만 준다
  const again = await api('/api/refund', { orderId });
  assert.equal(again.status, 409);
  assert.equal(again.data.order.status, 'refund_stuck');
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
  // 사람이 돌려줘야 하는 주문이라 정산이 안 끝난 것으로 센다. 환불 필터에도 나온다.
  const { data } = await api('/api/orders');
  assert.deepEqual(data.mine.unsettled, { count: 1, amount: 10000 });
  assert.deepEqual((await api('/api/orders?status=refund')).data.orders.map(order => order.status), ['refund_stuck']);
});

test('환불: 다른 영구 오류 코드도 refund_stuck, 잠깐 난 오류는 burned 로 두고 다시 시도한다', async t => {
  const toss = fakeToss();
  const { api } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  for (const code of ['EXCEED_MAX_REFUND_DUE', 'NOT_CANCELABLE_AMOUNT', 'NOT_ALLOWED_PARTIAL_REFUND', 'REFUND_REJECTED', 'ALREADY_REFUND_PAYMENT']) {
    const { orderId } = await charge(api, 'toss-test');
    toss.cancelError = { status: 403, code };
    const { last } = await refund(api, orderId);
    assert.equal(last.data.order.status, 'refund_stuck', code);
    assert.match(last.data.order.reason, new RegExp(`\\(${code}\\)`));
  }
  // 토스 쪽 잠깐 난 오류는 멈추지 않는다. 오류 코드는 문구에 같이 돌려준다.
  const { orderId } = await charge(api, 'toss-test');
  toss.cancelError = { status: 500, code: 'FAILED_INTERNAL_SYSTEM_PROCESSING' };
  const { last } = await refund(api, orderId);
  assert.equal(last.status, 502);
  assert.equal(last.data.order.status, 'burned');
  assert.match(last.data.message, /\(FAILED_INTERNAL_SYSTEM_PROCESSING\)/);
  toss.cancelError = null;
  assert.equal((await refund(api, orderId)).order.status, 'refunded');
});

test('환불: 토스에서 이미 취소된 결제도 소각 뒤 refunded', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(api, 'toss-test');
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'redeeming');
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'burned');
  // 소각을 확인한 뒤, 우리 쪽 취소 요청보다 먼저 토스에서 결제가 취소됐다(예: 앞선 취소 응답을 못 받음)
  Object.assign(toss.payments.get(body.paymentKey), { status: 'CANCELED', balanceAmount: 0, cancels: [{ cancelAmount: 10000 }] });
  const last = await api('/api/refund', { orderId });
  assert.equal(last.status, 200);
  assert.equal(last.data.order.status, 'refunded');
  assert.equal((await status()).balance, 0);
  assert.deepEqual(toss.calls, ['confirm', 'cancel']); // 취소는 ALREADY_CANCELED_PAYMENT 로 거절됐고 조회로 확인했다
});

test('환불: 요청에 amount 를 실어 보내도 무시', async t => {
  const toss = fakeToss();
  const { api, status, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  const { order } = await follow(api, '/api/refund', { orderId, amount: 1000, refund_amount: 1000 }, ['issued', 'redeeming', 'burned']).then(replies => replies.at(-1).data);
  assert.equal(order.status, 'refunded');
  assert.equal(order.refund_amount, 10000);
  assert.equal((await status()).balance, 0);
  // 전액 환불이라 cancelAmount 를 보내지 않는다. 토스가 전액 취소한다.
  assert.deepEqual(toss.cancelBodies, [{ cancelReason: '고객 환불 요청' }]);
  const row = (await db.query('SELECT refund_amount, refund_requested_at, refunded_at, burned_at FROM krws_orders WHERE order_id = $1', [orderId])).rows[0];
  assert.equal(row.refund_amount, 10000);
  assert.ok(row.refund_requested_at <= row.burned_at && row.burned_at <= row.refunded_at);
});

test('환불: 환불 금액이 주문 금액보다 적으면 그만큼만 소각하고 cancelAmount 를 보내고, PARTIAL_CANCELED 도 성공이다', async t => {
  const toss = fakeToss();
  const { api, status, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(api, 'toss-test');
  // 부분 환불은 화면에서 받지 않는다. 나중에 KRWS 사용 기능이 남은 금액을 적을 칸이라 여기서는 DB 에 직접 적는다.
  await db.query('UPDATE krws_orders SET refund_amount = 4000 WHERE order_id = $1', [orderId]);
  const { order } = await refund(api, orderId);
  assert.equal(order.status, 'refunded');
  assert.equal(order.refund_amount, 4000);
  assert.equal((await status()).balance, 6000);
  assert.deepEqual(toss.cancelBodies, [{ cancelReason: '고객 환불 요청', cancelAmount: 4000 }]);
  assert.equal(toss.payments.get(body.paymentKey).status, 'PARTIAL_CANCELED');
});

test('환불: PARTIAL_CANCELED 라도 취소 합계가 환불 금액보다 적으면 성공으로 보지 않는다', async t => {
  const toss = fakeToss();
  const { api, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(api, 'toss-test');
  await db.query('UPDATE krws_orders SET refund_amount = 4000 WHERE order_id = $1', [orderId]);
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'redeeming');
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'burned');
  // 취소 요청은 잠깐 난 오류로 실패했고, 조회해 보니 다른 취소 1,000원만 들어가 있는 결제
  Object.assign(toss.payments.get(body.paymentKey), { status: 'PARTIAL_CANCELED', balanceAmount: 9000, cancels: [{ cancelAmount: 1000 }] });
  toss.cancelError = { status: 500, code: 'FAILED_INTERNAL_SYSTEM_PROCESSING' };
  const last = await api('/api/refund', { orderId });
  assert.equal(last.status, 502);
  assert.equal(last.data.order.status, 'burned');
});

test('환불: canceled/failed/created 주문은 환불할 수 없다고 알려 준다', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  // created: 결제하지 않은 주문
  const created = (await api('/api/orders', { amount: 10000, agree: true })).data.orderId;
  const one = await api('/api/refund', { orderId: created });
  assert.equal(one.status, 409);
  assert.equal(one.data.message, '아직 결제하지 않은 주문이라 환불할 것이 없습니다.');
  assert.notEqual(one.data.repeated, true);
  // failed: 준비금 체험으로 발행이 거절됐고 결제 취소가 아직 안 됨
  toss.cancelFails = 1;
  const { data: order } = await api('/api/orders', { amount: 10000, trial: 'reserve', agree: true });
  const confirm = { orderId: order.orderId, paymentKey: 'pay_' + order.orderId, amount: 10000 };
  const replies = await follow(api, '/api/confirm', confirm, ['created', 'paid', 'issuing', 'failed']);
  assert.equal(replies.at(-1).data.order.status, 'failed');
  const two = await api('/api/refund', { orderId: order.orderId });
  assert.equal(two.status, 409);
  assert.match(two.data.message, /^발행에 실패한 주문이라 결제를 자동으로 취소하고 있습니다/);
  // canceled: 결제 취소까지 끝남
  assert.equal((await follow(api, '/api/confirm', confirm, ['failed'])).at(-1).data.order.status, 'canceled');
  const three = await api('/api/refund', { orderId: order.orderId });
  assert.equal(three.status, 409);
  assert.equal(three.data.message, '발행에 실패해서 결제를 이미 취소한 주문입니다. 환불할 것이 없습니다.');
  assert.equal((await status()).balance, 0);
  // 진짜로 끝난 환불만 repeated 를 받는다
  const { orderId } = await charge(api, 'toss-test');
  await refund(api, orderId);
  const done = await api('/api/refund', { orderId });
  assert.equal(done.status, 200);
  assert.equal(done.data.repeated, true);
});

test('환불: 7일 지나도 환불되고 withdraw_open 은 false', async t => {
  const { api, db } = await startApp(t);
  const { orderId } = await charge(api);
  const fresh = (await api('/api/orders')).data.orders[0];
  assert.equal(fresh.withdraw_open, true);
  assert.equal(fresh.refund_until, new Date(new Date(fresh.paid_at).getTime() + 7 * DAY).toISOString());
  // 결제한 지 8일이 지났다
  await db.query("UPDATE krws_orders SET paid_at = now() - interval '8 days', created_at = now() - interval '8 days' WHERE order_id = $1", [orderId]);
  const old = (await api('/api/orders')).data.orders[0];
  assert.equal(old.withdraw_open, false);
  assert.ok(new Date(old.refund_until) < new Date());
  const { last, order } = await refund(api, orderId);
  assert.equal(last.status, 200);
  assert.equal(order.status, 'refunded');
  assert.equal(order.withdraw_open, false); // 주문 응답에도 붙는다
  assert.ok(order.refunded_at);
});

test('청약철회 기한: 결제 승인 시각이 없으면 주문 시각부터 7일이다', async t => {
  const { api } = await startApp(t);
  const { orderId } = (await api('/api/orders', { amount: 10000, agree: true })).data;
  const reply = await api('/api/refund', { orderId });
  const order = reply.data.order;
  assert.equal(order.paid_at, null);
  assert.equal(order.refund_until, new Date(new Date(order.created_at).getTime() + 7 * DAY).toISOString());
  assert.equal(order.withdraw_open, true);
});

test('화면: refund_stuck 주문은 이어하기 배너에 넣지 않고, 환불 탭에 이유와 함께 남긴다', async () => {
  const { stuckOrders } = await import('../public/rules.js');
  const { readFile } = await import('node:fs/promises');
  // 다시 보내도 안 되는 주문이라 "이어하기" 로 서버에 또 보내지 않는다
  assert.deepEqual(stuckOrders([{ order_id: 'a', status: 'refund_stuck' }, { order_id: 'b', status: 'burned' }]).map(order => order.order_id), ['b']);
  const checkout = await readFile(new URL('../public/checkout.js', import.meta.url), 'utf8');
  assert.match(checkout, /refund_stuck: '환불 멈춤, 문의 필요'/);
  assert.match(checkout, /refunding\.includes\(order\.status\) \|\| order\.status === 'refund_stuck'/);
  const steps = await readFile(new URL('../public/steps.js', import.meta.url), 'utf8');
  assert.match(steps, /order\?\.status === 'refund_stuck'\) say\(note, order\.reason, true\)/);
});

test('화면: 청약철회 D-n 과 마감 시각을 한국 날짜로 세고, 기간이 지나면 문구만 바꾼다', async () => {
  const { withdrawText } = await import('../public/rules.js');
  const until = '2026-12-24T05:00:00.000Z'; // 한국 시간 12월 24일 14시
  assert.equal(withdrawText({ refund_until: until, withdraw_open: true }, Date.parse('2026-12-17T05:00:00Z')), '청약철회 D-7, 12월 24일 14:00까지(한국 시간)');
  assert.equal(withdrawText({ refund_until: until, withdraw_open: true }, Date.parse('2026-12-23T14:00:00Z')), '청약철회 D-1, 12월 24일 14:00까지(한국 시간)'); // 한국 23일 밤 11시
  assert.equal(withdrawText({ refund_until: until, withdraw_open: true }, Date.parse('2026-12-23T16:00:00Z')), '청약철회 D-day, 12월 24일 14:00까지(한국 시간)'); // 한국 24일 새벽 1시
  assert.equal(withdrawText({ refund_until: until, withdraw_open: false }), '청약철회 기간은 지났지만 남은 KRWS는 환불할 수 있어요.');
  const { readFile } = await import('node:fs/promises');
  const checkout = await readFile(new URL('../public/checkout.js', import.meta.url), 'utf8');
  assert.match(checkout, /order\.status === 'issued'\) item\.append\(el\('p', \{ className: 'sub', textContent: withdrawText\(order\) \}\)\)/);
});
