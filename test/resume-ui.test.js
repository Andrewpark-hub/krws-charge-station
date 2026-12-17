// 화면 규칙(public/rules.js) 시험. 화면 요소는 건드리지 않는 함수라서 서버와 같이 돌려 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, flip, fakeToss, tossKeys } from './helper.js';
import { stuckOrders, chargeBlock, tossMessage, chargeStuck, refundStuck } from '../public/rules.js';

const order = (order_id, status) => ({ order_id, status, amount: 10000 });

test('끝나지 않은 주문 알림: 충전과 환불이 멈춘 상태만 고르고, 화면에서 진행 중인 주문은 뺀다', () => {
  const orders = ['created', 'paid', 'issuing', 'issued', 'rejected', 'failed', 'canceled', 'redeeming', 'burned', 'refunded']
    .map(status => order('o_' + status, status));
  assert.deepEqual(stuckOrders(orders).map(one => one.status), ['paid', 'issuing', 'failed', 'redeeming', 'burned']);
  assert.deepEqual(stuckOrders(orders, ['o_paid', null, 'o_burned']).map(one => one.status), ['issuing', 'failed', 'redeeming']);
  assert.deepEqual(stuckOrders([]), []);
  assert.deepEqual([...chargeStuck, ...refundStuck], ['paid', 'issuing', 'failed', 'redeeming', 'burned']);
});

test('결제 버튼 규칙: 서버가 거절하는 단계와 같은 단계에서 막는다', async t => {
  const toss = fakeToss();
  const { api } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { dailyLimit } = (await api('/api/config')).data;
  const read = async () => (await api('/api/status?fresh=1')).data;
  assert.equal(chargeBlock(await read(), 10000, dailyLimit), null);
  assert.equal(chargeBlock(undefined, 10000, dailyLimit), null); // 체인 상태를 아직 못 읽었으면 막지 않는다

  for (const [name, reason] of [['kyc', /KYC/], ['reserve', /준비금이 부족/], ['limit', /발행 한도/]]) {
    await flip(api, name);
    const block = chargeBlock(await read(), 10000, dailyLimit);
    assert.match(block.reason, reason);
    // 막지 않고 그대로 충전해 보면 서버가 같은 단계에서 거절한다.
    const { order } = await charge(api, 'toss-test');
    assert.equal(order.steps.at(-1).name, block.step);
    assert.equal(order.steps.at(-1).ok, false);
    await flip(api, name); // 되돌린다
    assert.equal(chargeBlock(await read(), 10000, dailyLimit), null);
  }
});

test('결제 버튼 규칙: 준비금 보고가 오래됐거나, 이 금액을 더하면 준비금을 넘을 때도 막는다', () => {
  const status = { reserveFresh: true, reserve: 100000, totalSupply: 90000, kyc: true, issuedToday: 0 };
  assert.equal(chargeBlock(status, 10000, 1e8), null);
  assert.match(chargeBlock(status, 30000, 1e8).reason, /준비금이 부족/);
  assert.match(chargeBlock({ ...status, reserveFresh: false }, 10000, 1e8).reason, /하루 넘게/);
  assert.match(chargeBlock({ ...status, issuedToday: 1e8 }, 10000, 1e8).reason, /발행 한도/);
});

test('토스 오류 코드: 직접 취소한 것은 안내이고, 알려 둔 코드는 한글로 바꾼다', () => {
  const cancel = tossMessage('PAY_PROCESS_CANCELED', 'User canceled the payment');
  assert.equal(cancel.text, '결제를 취소했습니다. 다시 충전할 수 있습니다.');
  assert.equal(cancel.cancel, true);
  for (const code of ['PAY_PROCESS_ABORTED', 'REJECT_CARD_COMPANY', 'REJECT_CARD_PAYMENT', 'EXCEED_MAX_DAILY_PAYMENT_COUNT']) {
    const toss = tossMessage(code, 'English message');
    assert.equal(toss.known, true);
    assert.equal(toss.cancel, false);
    assert.match(toss.text, /[가-힣]/);
    assert.doesNotMatch(toss.text, /English/);
  }
  // 모르는 코드는 토스가 준 문구를 그대로 쓰고, 문구도 없으면 기본 안내를 쓴다.
  assert.equal(tossMessage('SOMETHING_NEW', '카드번호를 확인하세요').text, '카드번호를 확인하세요');
  assert.equal(tossMessage('SOMETHING_NEW', '카드번호를 확인하세요').known, false);
  assert.match(tossMessage(undefined, undefined).text, /다시 시도/);
});

test('환불이 멈춘 주문: 화면이 목록에서 찾아내고, 환불 요청을 다시 보내면 끝낸다', async t => {
  const toss = fakeToss();
  const { api } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  // 소각만 보내고 화면을 닫았다고 치고, 새 화면이 처음 읽는 주문 목록을 본다.
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'redeeming');
  const stuck = stuckOrders((await api('/api/orders')).data.orders);
  assert.deepEqual(stuck.map(one => [one.order_id, one.status]), [[orderId, 'redeeming']]);

  // 이어하기 단추는 같은 요청을 다시 보내는 것뿐이다. 소각은 다시 보내지 않고 결제 취소까지 간다.
  const statuses = [];
  for (let round = 0; round < 20; round++) {
    const { data } = await api('/api/refund', { orderId });
    statuses.push(data.order.status);
    if (data.order.status === 'refunded') break;
  }
  assert.equal(statuses.at(-1), 'refunded');
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
  assert.deepEqual(stuckOrders((await api('/api/orders')).data.orders), []);
});
