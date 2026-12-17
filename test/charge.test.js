import test from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { startApp, charge, flip, waitTx, fakeToss, tossKeys } from './helper.js';
import { RESERVE } from '../chain.js';

test('1만 원을 결제하면 KRWS 1만 개가 발행되고, 요청 한 번에 한 단계씩 진행된다', async t => {
  const { api, status, chain } = await startApp(t);
  const { replies, order } = await charge(api);
  assert.deepEqual(replies.map(reply => reply.data.order.status), ['paid', 'issuing', 'issued']);
  assert.deepEqual(order.steps.map(step => [step.name, step.ok]), [['결제 승인', true], ['준비금 확인', true], ['KRWS 발행', true], ['잔액 반영', true]]);
  assert.equal(order.balance_before, 0);
  assert.equal(order.balance_after, 10000);
  assert.equal(order.kakao_id, 'mock');
  assert.equal((await status()).balance, 10000);
  assert.equal((await chain.provider.getTransactionReceipt(order.issue_tx)).status, 1);
  assert.equal((await api('/api/orders')).data.orders.length, 1);
});

test('체인 상태: 화면이 10초마다 묻는 값은 5초 동안 기억해 둔 것이고, fresh 를 붙이면 새로 읽는다', async t => {
  const { api } = await startApp(t);
  // 시계를 세워 두고, 충전하기 전의 상태를 한 번 읽어서 기억하게 한다
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal((await api('/api/status')).data.balance, 0);
  await charge(api);
  assert.equal((await api('/api/status')).data.balance, 0);
  assert.equal((await api('/api/status?fresh=1')).data.balance, 10000);
  t.mock.timers.tick(5001);
  assert.equal((await api('/api/status')).data.balance, 10000);
});

test('금액 조작: 결제 금액이 주문 금액과 다르면 승인 요청도 발행도 하지 않는다', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { last } = await charge(api, 'toss-test', 10000, 1000);
  assert.equal(last.status, 400);
  assert.equal(last.data.message, '주문 금액은 10,000원인데 결제 금액은 1,000원입니다. 승인하지 않았습니다.');
  assert.deepEqual(toss.calls, []);
  assert.equal((await status()).totalSupply, 0);
});

test('금액 조작: 토스가 승인한 금액이 주문 금액과 다르면 발행하지 않고 결제를 취소한다', async t => {
  const toss = fakeToss();
  toss.approve = () => 1000;
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { order } = await charge(api, 'toss-test');
  assert.equal(order.status, 'canceled');
  assert.equal(order.reason, '토스가 승인한 금액 1,000원이 주문 금액 10,000원과 다릅니다.');
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
  assert.equal((await status()).totalSupply, 0);
});

test('중복 발행 금지: 같은 주문을 동시에 여러 번 요청해도 발행은 한 번만 된다', async t => {
  const { api, status, db } = await startApp(t);
  const { data: order } = await api('/api/orders', { amount: 10000, agree: true });
  const body = { orderId: order.orderId, paymentKey: 'mock_' + order.orderId, amount: 10000 };
  // 같은 요청 다섯 개를 한꺼번에 보내는 것을 주문이 끝날 때까지 되풀이한다.
  for (let round = 0; round < 20; round++) {
    const replies = await Promise.all([1, 2, 3, 4, 5].map(() => api('/api/confirm', body)));
    if (replies.every(reply => reply.data.order.status === 'issued')) break;
  }
  assert.equal((await status()).balance, 10000);
  const again = await api('/api/confirm', body);
  assert.equal(again.data.repeated, true);
  assert.equal((await status()).balance, 10000);
  // 발행을 맡았다는 줄은 주문 하나에 하나뿐이다. 같은 줄을 또 넣으면 DB 가 거절한다.
  assert.equal((await db.query("SELECT * FROM krws_sent WHERE kind = 'issue'")).rows.length, 1);
  await assert.rejects(db.query("INSERT INTO krws_sent (order_id, kind) VALUES ($1, 'issue')", [order.orderId]), /duplicate key/);
});

for (const [name, code, step] of [['kyc', 'NOT_VERIFIED', 'KRWS 발행'], ['reserve', 'NOT_ENOUGH_RESERVE', '준비금 확인'], ['limit', 'DAILY_LIMIT', 'KRWS 발행']]) {
  test(`발행 실패(${code}): 결제를 자동으로 취소하고 이유를 남긴다`, async t => {
    const toss = fakeToss();
    const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
    await flip(api, name);
    const before = await status();
    const { replies, order } = await charge(api, 'toss-test');
    assert.deepEqual(replies.map(reply => reply.data.order.status), ['paid', 'failed', 'canceled']);
    assert.deepEqual(toss.calls, ['confirm', 'cancel']);
    assert.match(order.reason, new RegExp(`\\(${code}\\)$`));
    assert.deepEqual(order.steps.at(-1), { name: step, ok: false, text: order.reason });
    assert.equal(order.issue_tx, null);
    assert.equal((await status()).balance, before.balance);
    // 스위치를 되돌리면 다시 충전된다.
    await flip(api, name);
    assert.equal((await charge(api, 'toss-test')).order.status, 'issued');
  });
}

test('스위치 트랜잭션이 체인에서 실패하면 /api/tx 가 실패로 알려 준다', async t => {
  // 서버의 감사인 키를 감사인이 아닌 지갑의 키로 바꾼다. 이 지갑이 보낸 준비금 보고는 컨트랙트가 거절한다(ONLY_AUDITOR).
  const stranger = ethers.Wallet.createRandom();
  const { api, chain, status } = await startApp(t, { env: { AUDITOR_PRIVATE_KEY: stranger.privateKey } });
  await chain.provider.send('anvil_setBalance', [stranger.address, ethers.toBeHex(ethers.parseEther('1'))]);
  // 준비금 스위치는 가스 한도를 정해서 보내므로 거절될 트랜잭션도 블록에 들어간다. 영수증은 생기지만 status 가 0 이다.
  const { data } = await api('/api/demo', { name: 'reserve' });
  assert.deepEqual(await waitTx(api, data.hash), { done: true, ok: false });
  assert.equal((await chain.provider.getTransactionReceipt(data.hash)).status, 0);
  assert.equal((await status()).reserve, RESERVE);
  await assert.rejects(flip(api, 'reserve'), /체인에서 실패/);
  // 성공한 트랜잭션은 ok 가 true 이고, 없는 해시는 아직 블록에 안 들어간 것으로 답한다.
  const kyc = await api('/api/demo', { name: 'kyc' });
  assert.deepEqual(await waitTx(api, kyc.data.hash), { done: true, ok: true });
  assert.deepEqual((await api('/api/tx/0x' + '0'.repeat(64))).data, { done: false, ok: false });
});

test('발행 실패 뒤 결제 취소까지 실패하면 failed 로 남고, 다시 요청하면 취소만 다시 한다', async t => {
  const toss = fakeToss();
  toss.cancelFails = 1;
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  await flip(api, 'kyc');
  const { body, last } = await charge(api, 'toss-test');
  assert.equal(last.status, 502);
  assert.equal(last.data.order.status, 'failed');
  const retry = await api('/api/confirm', body);
  assert.equal(retry.data.order.status, 'canceled');
  assert.deepEqual(toss.calls, ['confirm', 'cancel', 'cancel']);
  assert.equal((await status()).totalSupply, 0);
});

test('충전 금액은 1,000원 단위로 1,000~100,000원만 받는다', async t => {
  const { api } = await startApp(t);
  for (const amount of [1, 1500, 200000, '10000', undefined]) assert.equal((await api('/api/orders', { amount, agree: true })).status, 400);
  assert.equal((await api('/api/orders', { amount: 50000, agree: true })).status, 201);
});
