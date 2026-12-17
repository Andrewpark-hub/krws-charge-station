import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, fakeToss, tossKeys } from './helper.js';
import { checkAmount, todayText } from '../public/amount.js';

test('직접 입력: 1,000원 단위 금액은 주문이 만들어지고 그대로 충전된다', async t => {
  const { api, status } = await startApp(t);
  const { order } = await charge(api, 'mock', 7000);
  assert.equal(order.amount, 7000);
  assert.equal(order.status, 'issued');
  assert.equal((await status()).balance, 7000);
});

test('직접 입력: 범위 밖, 1,000의 배수가 아닌 값, 숫자가 아닌 값은 주문을 만들지 않는다', async t => {
  const { api } = await startApp(t);
  for (const amount of [0, 500, 1500, 100500, 101000, -1000, 1000.5, '5000', null, NaN]) {
    const { status } = await api('/api/orders', { amount, agree: true });
    assert.equal(status, 400, String(amount));
  }
  assert.equal((await api('/api/orders', { amount: 1000, agree: true })).status, 201);
  assert.equal((await api('/api/orders', { amount: 100000, agree: true })).status, 201);
});

test('오늘 합계: 충전한 만큼 늘고, 주문만 하고 결제하지 않은 금액은 세지 않는다', async t => {
  const { api } = await startApp(t, { env: { PERSONAL_DAILY_LIMIT: '50000' } });
  assert.deepEqual((await api('/api/today')).data, { used: 0, limit: 50000 });
  await api('/api/orders', { amount: 20000, agree: true });
  assert.equal((await api('/api/today')).data.used, 0);
  await charge(api, 'mock', 12000);
  assert.deepEqual((await api('/api/today')).data, { used: 12000, limit: 50000 });
});

test('개인 하루 한도: 오늘 합계에 더해 한도를 넘는 주문은 거절한다', async t => {
  const { api } = await startApp(t, { env: { PERSONAL_DAILY_LIMIT: '50000' } });
  await charge(api, 'mock', 30000);
  const over = await api('/api/orders', { amount: 21000, agree: true });
  assert.equal(over.status, 400);
  assert.match(over.data.message, /하루 충전 한도/);
  assert.equal((await api('/api/orders', { amount: 20000, agree: true })).status, 201);
});

test('개인 하루 한도: 다른 사람의 충전은 내 합계에 들어가지 않는다', async t => {
  const { api, client } = await startApp(t, { env: { PERSONAL_DAILY_LIMIT: '50000' } });
  await charge(api, 'mock', 50000);
  assert.equal((await api('/api/orders', { amount: 1000, agree: true })).status, 400);
  const other = client();
  other.loginAs({ id: 'kakao-2', nickname: '다른 사람' });
  assert.equal((await other('/api/today')).data.used, 0);
  assert.equal((await other('/api/orders', { amount: 50000, agree: true })).status, 201);
});

test('금액 조작: 직접 입력한 금액도 결제 금액이 다르면 승인하지 않는다', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { last } = await charge(api, 'toss-test', 7000, 1000);
  assert.equal(last.status, 400);
  assert.equal(last.data.message, '주문 금액은 7,000원인데 결제 금액은 1,000원입니다. 승인하지 않았습니다.');
  assert.deepEqual(toss.calls, []);
  assert.equal((await status()).totalSupply, 0);
});

test('화면 검사: 입력 문장을 판단한다', () => {
  const rule = { minAmount: 1000, maxAmount: 100000, unit: 1000 };
  assert.deepEqual(checkAmount('7000', rule), { value: 7000 });
  assert.deepEqual(checkAmount('7,000', rule), { value: 7000 });
  assert.match(checkAmount('1500', rule).message, /단위/);
  assert.match(checkAmount('200000', rule).message, /까지/);
  assert.match(checkAmount('0', rule).message, /까지/);
  assert.match(checkAmount('abc', rule).message, /숫자/);
  assert.equal(todayText({ used: 12000, limit: 300000 }), '오늘 충전 12,000원 / 하루 한도 300,000원 (남은 한도 288,000원)');
});

test('개인 하루 한도: 주문을 미리 여러 개 만들어 두고 결제해도 한도를 넘으면 승인 요청 전에 거절한다', async t => {
  const toss = fakeToss();
  const { api, status } = await startApp(t, { env: { ...tossKeys, PERSONAL_DAILY_LIMIT: '50000' }, fetchImpl: toss.fetch });
  // 결제 전에는 한도에 안 걸리므로 주문 두 개가 먼저 만들어진다
  const first = (await api('/api/orders', { amount: 30000, agree: true })).data;
  const second = (await api('/api/orders', { amount: 30000, agree: true })).data;
  const pay = order => api('/api/confirm', { orderId: order.orderId, paymentKey: 'pay_' + order.orderId, amount: order.amount });
  assert.equal((await pay(first)).status, 200);
  const calls = toss.calls.length;
  const late = await pay(second);
  assert.equal(late.status, 422);
  assert.match(late.data.message, /하루 충전 한도/);
  assert.equal(late.data.order.status, 'rejected');
  assert.equal(toss.calls.length, calls); // 토스 승인 API 를 더 부르지 않았다
  assert.equal((await api('/api/today')).data.used, 30000);
});
