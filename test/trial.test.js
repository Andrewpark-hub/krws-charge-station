import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, follow, fakeToss, tossKeys } from './helper.js';
import { RESERVE } from '../chain.js';

// 방문자용 예외 체험. 주문을 만들 때 trial 을 붙이고, 화면이 하듯이 끝날 때까지 confirm 을 다시 보낸다.
async function tryTrial(api, trial, paid = 10000) {
  const { status, data } = await api('/api/orders', { amount: 10000, trial, agree: true });
  assert.equal(status, 201);
  const body = { orderId: data.orderId, paymentKey: 'pay_' + data.orderId, amount: paid };
  const replies = await follow(api, '/api/confirm', body, ['created', 'paid', 'issuing', 'failed']);
  return { orderId: data.orderId, replies, last: replies.at(-1) };
}

for (const [trial, code, step] of [['reserve', 'NOT_ENOUGH_RESERVE', '준비금 확인'], ['kyc', 'NOT_VERIFIED', 'KRWS 발행'], ['limit', 'DAILY_LIMIT', 'KRWS 발행']]) {
  test(`예외 체험(${code}): 체인은 그대로 두고 내 주문만 거절한 뒤 결제를 자동 취소한다`, async t => {
    const toss = fakeToss();
    const { api, client, status, chain, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
    const sent = await chain.provider.getTransactionCount(chain.issuer.address);
    const { orderId, replies } = await tryTrial(api, trial);

    // 토스 승인 → 거절 → 결제 취소까지 보통 주문과 같은 순서로 간다
    assert.deepEqual(replies.map(reply => reply.data.order.status), ['paid', 'failed', 'canceled']);
    assert.deepEqual(toss.calls, ['confirm', 'cancel']);
    const order = replies.at(-1).data.order;
    assert.equal(order.trial, trial);
    assert.ok(order.reason.startsWith('[체험] '));
    assert.match(order.reason, new RegExp(`\\(${code}\\)$`));
    assert.deepEqual(order.steps.at(-1), { name: step, ok: false, text: order.reason });
    assert.equal(order.issue_tx, null);

    // 발행사 지갑이 트랜잭션을 하나도 보내지 않았고 체인 상태도 처음 그대로다
    assert.equal(await chain.provider.getTransactionCount(chain.issuer.address), sent);
    const now = await status();
    assert.equal(now.totalSupply, 0);
    assert.equal(now.kyc, true);
    assert.equal(now.reserve, RESERVE);
    assert.equal(now.issuedToday, 0);

    // 다른 사람은 같은 때에 보통으로 충전된다. 화면의 발행량 선에는 그 충전만 들어간다.
    const other = client();
    other.loginAs({ id: 'other', nickname: '다른 사람' });
    assert.equal((await charge(other, 'toss-test')).order.status, 'issued');
    assert.deepEqual((await api('/api/activity')).data.supply.map(change => change.amount), [10000]);
    // 내 내역에는 체험 표시가 붙은 채로 남는다
    const mine = (await api('/api/orders')).data.orders;
    assert.deepEqual(mine.map(one => [one.order_id, one.trial, one.status]), [[orderId, trial, 'canceled']]);
    assert.equal((await db.query('SELECT trial FROM krws_orders WHERE kakao_id = $1', ['other'])).rows[0].trial, null);
  });
}

test('예외 체험(금액 조작): 표시만 남고 결제 승인 전에 거절된다', async t => {
  const toss = fakeToss();
  const { api, status, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, last } = await tryTrial(api, 'tamper', 1000);
  assert.equal(last.status, 400);
  assert.equal(last.data.message, '주문 금액은 10,000원인데 결제 금액은 1,000원입니다. 승인하지 않았습니다.');
  assert.deepEqual(toss.calls, []);
  assert.equal((await db.query('SELECT trial FROM krws_orders WHERE order_id = $1', [orderId])).rows[0].trial, 'tamper');
  assert.equal((await status()).totalSupply, 0);
});

test('예외 체험: 정해진 네 가지 말고는 받지 않고, 고르지 않으면 보통 주문이다', async t => {
  const { api, db } = await startApp(t);
  for (const trial of ['pause', '', 1, ['kyc']]) {
    const reply = await api('/api/orders', { amount: 10000, trial, agree: true });
    assert.equal(reply.status, 400);
    assert.equal(reply.data.message, '체험할 예외를 확인하세요.');
  }
  const { order } = await charge(api);
  assert.equal(order.status, 'issued');
  assert.equal(order.trial, null);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_orders')).rows[0].n, 1);
});

test('예외 체험(금액 조작): 주문도 1,000원이면 결제 금액과 같아져서 받지 않는다', async t => {
  const { api, db } = await startApp(t);
  const reply = await api('/api/orders', { amount: 1000, trial: 'tamper', agree: true });
  assert.equal(reply.status, 400);
  assert.equal(reply.data.message, '금액 조작 체험은 결제를 1,000원으로 바꾸는 것이라 2,000원 이상으로 주문하세요.');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_orders')).rows[0].n, 0);
  assert.equal((await api('/api/orders', { amount: 2000, trial: 'tamper', agree: true })).status, 201);
});
