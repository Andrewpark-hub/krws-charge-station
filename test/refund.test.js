import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, refund, flip, fakeToss, tossKeys } from './helper.js';

test('환불 순서: 소각이 블록에 들어간 것을 확인한 뒤에만 결제를 취소한다', async t => {
  const toss = fakeToss();
  const { api, status, chain } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  // 토스에 취소 요청이 도착한 순간의 체인 잔액을 적어 둔다.
  let balanceAtCancel;
  toss.onCancel = async () => { balanceAtCancel = (await status()).balance; };

  const first = await api('/api/refund', { orderId });
  assert.equal(first.data.order.status, 'redeeming'); // 소각 트랜잭션만 보냈다
  assert.deepEqual(toss.calls, ['confirm']);
  const second = await api('/api/refund', { orderId });
  assert.equal(second.data.order.status, 'burned'); // 블록에서 소각을 확인했다
  assert.deepEqual(toss.calls, ['confirm']);
  const third = await api('/api/refund', { orderId });
  assert.equal(third.data.order.status, 'refunded'); // 그 뒤에 결제를 취소했다
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);

  assert.equal(balanceAtCancel, 0);
  assert.equal((await chain.provider.getTransactionReceipt(third.data.order.redeem_tx)).status, 1);
  assert.equal((await status()).totalSupply, 0);
});

test('환불: 소각이 실패하면 결제를 취소하지 않는다', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  await flip(api, 'kyc'); // KYC 가 풀린 지갑은 KRWS 를 태울 수 없다
  const { last } = await refund(api, orderId);
  assert.equal(last.status, 422);
  assert.equal(last.data.message, '소각하지 못해서 결제를 취소하지 않았습니다. KYC 등록이 안 된 지갑입니다. (NOT_VERIFIED)');
  assert.equal(last.data.order.status, 'issued');
  assert.deepEqual(toss.calls, ['confirm']);
  assert.equal((await status()).balance, 10000);
  // KYC 를 다시 등록하면 환불된다.
  await flip(api, 'kyc');
  assert.equal((await refund(api, orderId)).order.status, 'refunded');
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
});

test('환불: 소각 뒤 결제 취소가 실패하면, 다시 눌렀을 때 소각은 다시 하지 않고 취소만 한다', async t => {
  const toss = fakeToss();
  const { api, status, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const first = await charge(api, 'toss-test');
  await charge(api, 'toss-test');
  toss.cancelFails = 1;
  const { last } = await refund(api, first.orderId);
  assert.equal(last.status, 502);
  assert.equal(last.data.order.status, 'burned');
  assert.equal((await status()).balance, 10000);
  const retry = await refund(api, first.orderId);
  assert.equal(retry.order.status, 'refunded');
  assert.equal((await status()).balance, 10000); // 두 번 태웠다면 0 이 됐을 것이다
  assert.equal((await db.query("SELECT * FROM krws_sent WHERE kind = 'redeem'")).rows.length, 1);
  // 끝난 환불을 또 요청해도 아무 일도 일어나지 않는다.
  assert.equal((await api('/api/refund', { orderId: first.orderId })).data.repeated, true);
  assert.deepEqual(toss.calls, ['confirm', 'confirm', 'cancel', 'cancel']);
});

test('환불: 같은 주문의 환불을 동시에 여러 번 눌러도 소각은 한 번만 된다', async t => {
  const { api, status } = await startApp(t);
  const first = await charge(api);
  await charge(api);
  for (let round = 0; round < 20; round++) {
    const replies = await Promise.all([1, 2, 3, 4, 5].map(() => api('/api/refund', { orderId: first.orderId })));
    if (replies.every(reply => reply.data.order.status === 'refunded')) break;
  }
  assert.equal((await status()).balance, 10000);
});

test('환불: 다른 사람의 주문은 환불할 수 없다', async t => {
  const { api, client, status } = await startApp(t);
  const { orderId } = await charge(api);
  const other = client();
  other.loginAs({ id: 'other', nickname: '다른 사람' });
  assert.equal((await other('/api/refund', { orderId })).status, 400);
  assert.deepEqual((await other('/api/orders')).data.orders, []);
  assert.equal((await status()).balance, 10000);
});
