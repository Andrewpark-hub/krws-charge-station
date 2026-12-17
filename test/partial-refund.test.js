// 시연용 "가맹점에서 쓰기"와, 쓰고 남은 만큼만 돌려주는 부분 환불을 본다.
// 공용 지갑 하나를 같이 쓰므로 다른 사람의 충전까지 태우지 않는지를 잔액으로 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { startApp, charge, refund, spend, newSpendId, flip, fakeToss, tossKeys } from './helper.js';
import { DROP_BLOCKS } from '../chain.js';
import { split } from '../orders.js';

// 다른 사람으로 로그인한 요청 함수
async function another(client, id = 'other') {
  const api = client();
  await api.loginAs({ id, nickname: '다른 사람' });
  return api;
}
const left = async api => (await api('/api/spends')).data.left;
const orderOf = async (api, orderId) => (await api('/api/orders')).data.orders.find(order => order.order_id === orderId);

test('사용 배정: 오래된 충전부터 나눠 뺀다 (split)', () => {
  const lefts = [{ order_id: 'a', left: 10000 }, { order_id: 'b', left: 30000 }];
  assert.deepEqual(split(lefts, 5000), [{ order_id: 'a', amount: 5000 }]);
  assert.deepEqual(split(lefts, 10000), [{ order_id: 'a', amount: 10000 }]);
  assert.deepEqual(split(lefts, 15000), [{ order_id: 'a', amount: 10000 }, { order_id: 'b', amount: 5000 }]);
  assert.deepEqual(split(lefts, 40000), [{ order_id: 'a', amount: 10000 }, { order_id: 'b', amount: 30000 }]);
});

test('부분 환불: 3만 충전 1만 사용 뒤 환불하면 2만만 소각하고 cancelAmount 20000', async t => {
  const toss = fakeToss();
  const { api, client, status, chain } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  // 다른 사람의 3만도 같은 지갑에 있다. 내 환불이 이것까지 태우면 안 된다.
  await charge(await another(client), 'toss-test', 30000);
  const { orderId, body } = await charge(api, 'toss-test', 30000);

  const used = await spend(api, 10000);
  assert.equal(used.last.status, 200);
  assert.equal(used.spend.amount, 10000);
  assert.ok(used.spend.block > 0);
  assert.equal((await status()).balance, 50000); // 쓴 1만이 지갑에서 소각됐다
  assert.equal(await left(api), 20000);
  assert.equal((await orderOf(api, orderId)).spent, 10000);

  const { order } = await refund(api, orderId);
  assert.equal(order.status, 'refunded');
  assert.equal(order.refund_amount, 20000);
  assert.equal(order.spent, 10000);
  assert.equal((await status()).balance, 30000); // 다른 사람의 3만은 그대로다
  // 소각 트랜잭션의 RedeemRequested 수량이 2만이다
  const receipt = await chain.provider.getTransactionReceipt(order.redeem_tx);
  const burned = receipt.logs.map(log => chain.krws.interface.parseLog(log)).find(log => log?.name === 'RedeemRequested');
  assert.equal(Number(burned.args.amount), 20000);
  // 토스에는 2만만 부분 취소했다
  assert.deepEqual(toss.cancelBodies, [{ cancelReason: '고객 환불 요청', cancelAmount: 20000 }]);
  const payment = toss.payments.get(body.paymentKey);
  assert.deepEqual([payment.status, payment.balanceAmount], ['PARTIAL_CANCELED', 10000]);
  // 내 합계: 충전 3만, 사용 1만, 환불 2만, 남은 것 없음
  const { mine } = (await api('/api/orders')).data;
  assert.deepEqual(mine, { charged: 30000, spent: 10000, refunded: 20000, unsettled: { count: 0, amount: 0 } });
  // 끝난 환불을 또 눌러도 아무 일도 없다
  assert.equal((await api('/api/refund', { orderId })).data.repeated, true);
  assert.equal(toss.cancelBodies.length, 1);
});

test('부분 환불: 두 주문에 걸쳐 쓰면 오래된 주문부터 차감', async t => {
  const toss = fakeToss();
  const { api, status, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const old = await charge(api, 'toss-test', 10000);
  const recent = await charge(api, 'toss-test', 30000);
  const used = await spend(api, 15000);
  assert.equal(used.last.status, 200);
  // 장부에는 충전마다 한 줄씩, 오래된 충전 1만과 다음 충전 5천으로 적힌다. 두 줄의 트랜잭션은 하나다.
  const rows = (await db.query('SELECT order_id, amount, tx FROM krws_spends WHERE id = $1 ORDER BY amount DESC', [used.spendId])).rows;
  assert.deepEqual(rows.map(row => [row.order_id, row.amount]), [[old.orderId, 10000], [recent.orderId, 5000]]);
  assert.equal(rows[0].tx, rows[1].tx);
  assert.equal((await status()).balance, 25000);
  assert.equal((await orderOf(api, old.orderId)).spent, 10000);
  assert.equal((await orderOf(api, recent.orderId)).spent, 5000);
  // 내가 쓴 내역에는 한 건(15,000)으로 나온다
  const list = (await api('/api/spends')).data;
  assert.deepEqual(list.spends.map(one => [one.id, one.amount]), [[used.spendId, 15000]]);
  assert.equal(list.left, 25000);

  // 최근 충전을 환불하면 3만 가운데 쓴 5천을 뺀 2만 5천만 돌려준다
  const done = await refund(api, recent.orderId);
  assert.equal(done.order.refund_amount, 25000);
  assert.deepEqual(toss.cancelBodies, [{ cancelReason: '고객 환불 요청', cancelAmount: 25000 }]);
  assert.equal((await status()).balance, 0);
  // 오래된 충전은 다 써서 환불할 것이 없다
  assert.equal((await refund(api, old.orderId)).last.status, 409);
});

test('부분 환불: 다 쓴 주문은 409', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test', 10000);
  assert.equal((await spend(api, 10000)).last.status, 200);
  const lookups = toss.lookups;
  const reply = await api('/api/refund', { orderId });
  assert.equal(reply.status, 409);
  assert.equal(reply.data.message, '이 충전은 모두 사용했어요. 환불할 KRWS 가 남아 있지 않습니다.');
  assert.equal(reply.data.order.status, 'issued');
  // 토스를 조회하지도, 취소하지도, 소각하지도 않았다
  assert.equal(toss.lookups, lookups);
  assert.deepEqual(toss.calls, ['confirm']);
  assert.equal((await status()).balance, 0);
  // 다 쓴 충전은 돌려줄 것이 없어서 정산 안 된 주문으로 세지 않는다. 탈퇴를 막지 않는다.
  assert.deepEqual((await api('/api/account')).data.unsettled, { count: 0, amount: 0 });
});

test('부분 환불: 동시 요청에도 소각과 취소는 한 번', async t => {
  const toss = fakeToss();
  const { api, client, status, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  await charge(await another(client), 'toss-test', 30000);
  const { orderId, body } = await charge(api, 'toss-test', 30000);
  await spend(api, 10000);
  for (let round = 0; round < 20; round++) {
    const replies = await Promise.all([1, 2, 3, 4, 5].map(() => api('/api/refund', { orderId })));
    if (replies.every(reply => reply.data.order.status === 'refunded')) break;
  }
  const order = await orderOf(api, orderId);
  assert.equal(order.status, 'refunded');
  assert.equal(order.refund_amount, 20000);
  // 소각은 한 번, 2만만 됐다. 두 번 태웠다면 다른 사람의 3만이 줄었을 것이다.
  assert.equal((await status()).balance, 30000);
  assert.equal((await db.query("SELECT * FROM krws_sent WHERE kind = 'redeem'")).rows.length, 1);
  // 취소 요청이 여러 번 갔어도 전부 같은 멱등키와 같은 금액이라 토스에서는 한 번만 취소됐다
  assert.ok(toss.cancelBodies.length >= 1);
  for (const sent of toss.cancelBodies) assert.deepEqual(sent, { cancelReason: '고객 환불 요청', cancelAmount: 20000 });
  assert.deepEqual([...new Set(toss.cancelKeys)], ['krws-cancel-' + orderId]);
  const payment = toss.payments.get(body.paymentKey);
  assert.deepEqual(payment.cancels, [{ cancelAmount: 20000 }]);
  assert.equal(payment.balanceAmount, 10000);
});

test('사용과 환불을 동시에 눌러도 같은 KRWS 를 두 번 세지 않는다', async t => {
  const { api, client, status } = await startApp(t);
  await charge(await another(client), 'mock', 30000);
  const { orderId } = await charge(api, 'mock', 30000);
  // 3만을 전부 쓰는 요청과 3만을 전부 환불하는 요청이 같이 온다. 둘 다 되면 공용 지갑에서 6만이 빠진다.
  const [used, back] = await Promise.all([spend(api, 30000), refund(api, orderId)]);
  const order = await orderOf(api, orderId);
  if (used.last.status === 200) {
    // 쓰기가 먼저 됐다. 환불할 것이 없다.
    assert.equal(back.last.status, 409);
    assert.equal(order.status, 'issued');
  } else {
    // 환불이 먼저 됐다. 쓸 것이 없다.
    assert.equal(used.last.status, 400);
    assert.equal(order.status, 'refunded');
    assert.equal(order.refund_amount, 30000);
  }
  assert.equal((await status()).balance, 30000); // 어느 쪽이든 내 3만만 빠졌다
  assert.equal(await left(api), 0);
});

test('부분 환불: 방금 쓴 KRWS 의 소각이 블록에 들어가기 전에는 환불 금액을 정하지 않고 기다린다', async t => {
  const toss = fakeToss();
  const { api, chain, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test', 30000);
  // 사용 소각 트랜잭션이 노드에 닿지 못했다
  const send = chain.provider.broadcastTransaction.bind(chain.provider);
  let lost = 1;
  chain.provider.broadcastTransaction = raw => lost-- > 0 ? Promise.resolve() : send(raw);
  const spendId = newSpendId();
  assert.equal((await api('/api/spend', { spendId, amount: 10000 })).status, 202);
  assert.equal((await status()).balance, 30000);
  // 환불을 누르면 그 사용부터 확인한다. 아직 블록에 없어서 같은 트랜잭션을 다시 보내고 기다리라고 답한다.
  const wait = await api('/api/refund', { orderId });
  assert.equal(wait.status, 202);
  assert.equal(wait.data.message, '방금 쓴 KRWS 의 소각이 블록에 들어가기를 기다리고 있습니다.');
  assert.equal(wait.data.order.status, 'issued');
  assert.deepEqual(toss.calls, ['confirm']);
  // 다시 보내면 사용이 확인됐으므로 남은 2만만 환불한다
  const { order } = await refund(api, orderId);
  assert.equal(order.status, 'refunded');
  assert.equal(order.refund_amount, 20000);
  assert.equal((await status()).balance, 0);
  assert.equal((await api('/api/spend', { spendId, amount: 10000 })).status, 200);
});

test('부분 환불: 일부만 취소할 수 없는 결제는 소각하기 전에 막고 문의로 안내한다', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId, body } = await charge(api, 'toss-test', 30000);
  toss.payments.get(body.paymentKey).isPartialCancelable = false; // 에스크로, 현금 카드 결제처럼 전액 취소만 되는 결제
  await spend(api, 10000);
  const reply = await api('/api/refund', { orderId });
  assert.equal(reply.status, 422);
  assert.match(reply.data.message, /^결제를 취소할 수 없어서 KRWS 를 소각하지 않았습니다\. 이 결제 수단은 일부만 취소할 수 없어서 쓰고 남은 금액을 자동으로 환불하지 못합니다\. GitHub 이슈/);
  assert.equal(reply.data.order.status, 'issued');
  assert.equal((await status()).balance, 20000); // 남은 2만은 태우지 않았다
  assert.deepEqual(toss.calls, ['confirm']);
});

test('부분 환불: 하나도 안 쓴 충전은 전액 환불이라 cancelAmount 를 보내지 않는다', async t => {
  const toss = fakeToss();
  const { api } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const first = await charge(api, 'toss-test', 10000);
  const second = await charge(api, 'toss-test', 10000);
  await spend(api, 3000); // 오래된 첫 충전에서만 빠진다
  const { order } = await refund(api, second.orderId);
  assert.equal(order.refund_amount, 10000);
  assert.deepEqual(toss.cancelBodies, [{ cancelReason: '고객 환불 요청' }]);
  assert.equal(toss.payments.get(second.body.paymentKey).status, 'CANCELED');
  assert.equal((await refund(api, first.orderId)).order.refund_amount, 7000);
});

test('사용: 남은 KRWS 보다 많이 쓰면 400', async t => {
  const { api, client, status, db } = await startApp(t);
  // 공용 지갑에는 다른 사람의 5만이 있지만 내 것은 1만뿐이다
  await charge(await another(client), 'mock', 50000);
  await charge(api, 'mock', 10000);
  const over = await spend(api, 11000);
  assert.equal(over.last.status, 400);
  assert.equal(over.last.data.message, '남은 KRWS 는 10,000개라서 11,000개를 쓸 수 없어요.');
  // 1,000 단위가 아니거나 숫자가 아니면 받지 않는다
  for (const amount of [500, 1500, 0, -1000, '1000', null]) {
    const reply = await spend(api, amount);
    assert.equal(reply.last.status, 400, String(amount));
    assert.equal(reply.last.data.message, '쓸 금액은 1,000원 단위로 입력하세요.');
  }
  assert.equal((await api('/api/spend', { spendId: 'spend_1', amount: 1000 })).status, 400); // 사용 번호 모양이 틀림
  assert.equal((await status()).balance, 60000);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_spends')).rows[0].n, 0);
  // 남은 만큼은 쓸 수 있고, 다 쓴 뒤에는 1,000도 못 쓴다
  assert.equal((await spend(api, 10000)).last.status, 200);
  const empty = await spend(api, 1000);
  assert.equal(empty.last.status, 400);
  assert.equal(empty.last.data.message, '남은 KRWS 는 0개라서 1,000개를 쓸 수 없어요.');
  assert.equal((await status()).balance, 50000);
});

test('사용: 환불했거나 환불 중인 충전, 다른 사람의 충전은 쓸 수 없다', async t => {
  const { api, client, status } = await startApp(t);
  const other = await another(client);
  await charge(other, 'mock', 10000);
  const mine = await charge(api, 'mock', 10000);
  await refund(api, mine.orderId);
  assert.equal(await left(api), 0);
  assert.equal((await spend(api, 1000)).last.status, 400);
  // 다른 사람의 사용 번호로 물어도 알려 주지 않는다
  const theirs = await spend(other, 1000);
  assert.equal(theirs.last.status, 200);
  assert.equal((await api('/api/spend', { spendId: theirs.spendId, amount: 1000 })).status, 400);
  assert.deepEqual((await api('/api/spends')).data.spends, []);
  assert.equal((await status()).balance, 9000);
});

test('사용: 같은 사용 번호로 여러 번 보내도 한 번만 쓴다', async t => {
  const { api, status, db } = await startApp(t);
  await charge(api, 'mock', 30000);
  const spendId = newSpendId();
  // 버튼을 다섯 번 누른 것처럼 같은 번호로 한꺼번에 보낸다
  const replies = await Promise.all([1, 2, 3, 4, 5].map(() => api('/api/spend', { spendId, amount: 10000 })));
  for (const reply of replies) assert.ok([200, 202, 503].includes(reply.status), String(reply.status));
  const done = await spend(api, 10000, spendId);
  assert.equal(done.last.status, 200);
  assert.equal((await status()).balance, 20000);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_spends')).rows[0].n, 1);
  // 끝난 번호로 또 보내면 저장된 결과만 돌려준다. 금액을 바꿔 보내도 처음 쓴 금액 그대로다.
  const again = await api('/api/spend', { spendId, amount: 5000 });
  assert.equal(again.status, 200);
  assert.equal(again.data.spend.amount, 10000);
  assert.equal((await status()).balance, 20000);
});

test('사용: 소각이 블록에 못 들어가면 장부에서 지우고 남은 KRWS 는 그대로다', async t => {
  const { api, chain, status } = await startApp(t);
  await charge(api, 'mock', 30000);
  const send = chain.provider.broadcastTransaction.bind(chain.provider);
  let lost = 1;
  chain.provider.broadcastTransaction = raw => lost-- > 0 ? Promise.resolve() : send(raw);
  const spendId = newSpendId();
  assert.equal((await api('/api/spend', { spendId, amount: 10000 })).status, 202);
  assert.equal(await left(api), 20000); // 확인 전에도 쓴 것으로 센다
  // 그 사이 같은 지갑의 다른 트랜잭션이 같은 nonce 를 먼저 썼다
  assert.equal((await spend(api, 5000)).last.status, 200);
  assert.equal(await left(api), 15000);
  // nonce 가 쓰인 지 10블록이 지나기 전에는 기다리기만 한다
  lost = 1; // 다시 보내는 것도 노드에 닿지 않는다
  assert.equal((await api('/api/spend', { spendId, amount: 10000 })).status, 202);
  await chain.provider.send('anvil_mine', [ethers.toQuantity(DROP_BLOCKS)]);
  const dropped = await api('/api/spend', { spendId, amount: 10000 });
  assert.equal(dropped.status, 422);
  assert.equal(dropped.data.message, 'KRWS 를 쓰지 못했습니다. 남은 KRWS 는 그대로입니다. 다시 시도해 주세요.');
  assert.equal(await left(api), 25000);
  assert.equal((await status()).balance, 25000);
});

test('사용: KYC 가 해제돼 소각이 거절되면 422 이고 장부에 적지 않는다', async t => {
  const { api, status } = await startApp(t);
  await charge(api, 'mock', 10000);
  await flip(api, 'kyc');
  const reply = await spend(api, 1000);
  assert.equal(reply.last.status, 422);
  assert.equal(reply.last.data.message, 'KRWS 를 쓰지 못했습니다. KYC 등록이 안 된 지갑입니다. (NOT_VERIFIED)');
  assert.equal(await left(api), 10000);
  assert.equal((await status()).balance, 10000);
});

test('사용: 탈퇴를 신청한 계정은 쓸 수 없고 환불만 할 수 있다', async t => {
  const { api, client } = await startApp(t);
  const member = await another(client, 'kakao_1');
  const { orderId } = await charge(member, 'mock', 10000);
  assert.equal((await member('/api/account/leave', { keep: true })).data.kept, true);
  await member.loginAs({ id: 'kakao_1', nickname: '다른 사람' });
  const reply = await spend(member, 1000);
  assert.equal(reply.last.status, 403);
  assert.equal(reply.last.data.message, '탈퇴를 신청한 계정이라 KRWS 를 쓸 수 없습니다. 남은 충전은 환불할 수 있습니다.');
  assert.equal((await refund(member, orderId)).order.status, 'refunded');
  assert.equal((await api('/api/spends')).status, 200);
});

test('운영 대조: 쓴 금액을 빼면 지갑 잔액과 환불 안 한 주문 합계가 맞고, 발행 − 소각은 체인 발행량과 같다', async t => {
  const { api, status } = await startApp(t);
  const first = await charge(api, 'mock', 10000);
  await charge(api, 'mock', 30000);
  await spend(api, 15000); // 첫 충전 1만 + 둘째 충전 5천
  const { reconcile, db, totalSupply } = (await api('/api/ops')).data;
  assert.deepEqual([reconcile.wallet, reconcile.held, reconcile.redeeming, reconcile.spent, reconcile.spending], [25000, 25000, 0, 15000, 0]);
  assert.deepEqual(db, { issued: 40000, burned: 15000 });
  assert.equal(db.issued - db.burned, totalSupply);
  assert.equal((await status()).totalSupply, 25000);
  // 최근 활동에는 사용이 한 줄로 나오고 종류가 붙는다
  const { supply, total } = (await api('/api/activity')).data;
  assert.deepEqual(supply.map(change => [change.kind, change.amount]), [['issue', 10000], ['issue', 30000], ['spend', -15000]]);
  assert.equal(total, 25000);
  assert.equal(first.order.spent, 0);
});

test('운영 대조: 부분 환불 뒤에는 환불 금액만 소각으로 세고, 블록 확인 전인 사용은 따로 센다', async t => {
  const { api, chain, db } = await startApp(t);
  const { openOrders } = await import('../orders.js');
  const orders = openOrders(db);
  const first = await charge(api, 'mock', 30000);
  await charge(api, 'mock', 10000);
  await spend(api, 10000);
  await refund(api, first.orderId); // 2만만 소각
  assert.deepEqual((({ issued, burned }) => ({ issued, burned }))(await orders.activity('mock')), { issued: 40000, burned: 30000 });
  assert.deepEqual((await orders.daily('mock')).map(day => [day.issued, day.burned]), [[40000, 20000]]); // 일별 환불 막대에는 환불만 들어간다
  // 노드에 닿지 못한 사용 5천은 장부에는 있지만 지갑에는 아직 남아 있다
  chain.provider.broadcastTransaction = () => Promise.resolve();
  await api('/api/spend', { spendId: newSpendId(), amount: 5000 });
  const result = await orders.reconcile('mock');
  assert.deepEqual([result.held, result.redeeming, result.spent, result.spending], [5000, 0, 15000, 5000]);
  assert.equal(Number(await chain.krws.balanceOf(chain.user.address)), result.held + result.redeeming + result.spending);
});

test('사용: 응답에는 서명한 원문과 회원 번호를 넣지 않는다', async t => {
  const { api } = await startApp(t);
  await charge(api, 'mock', 10000);
  const done = await spend(api, 1000);
  for (const reply of done.replies) assert.deepEqual(Object.keys(reply.data.spend).sort(), ['amount', 'at', 'block', 'id', 'tx']);
  assert.deepEqual(Object.keys((await api('/api/spends')).data.spends[0]).sort(), ['amount', 'at', 'block', 'id', 'tx']);
});
