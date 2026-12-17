import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, refund } from './helper.js';

test('운영 대조: 지갑 잔액과 issued 합계가 같다 (환불한 주문은 양쪽에서 빠진다)', async t => {
  const { api } = await startApp(t);
  const first = await charge(api);
  await charge(api, 'mock', 30000);
  await refund(api, first.orderId);
  // /api/ops 는 5초 캐시라서 환불까지 끝낸 뒤 한 번만 부른다
  const { reconcile } = (await api('/api/ops')).data;
  assert.deepEqual([reconcile.wallet, reconcile.held, reconcile.redeeming], [30000, 30000, 0]);
  assert.deepEqual(reconcile.burnedOnly, { count: 0, amount: 0, ids: [] });
  assert.equal(reconcile.slowRedeeming, 0);
});

test('운영 대조: 소각만 된 주문(burned, refund_stuck)과 10분 넘은 redeeming 을 센다', async t => {
  const { db } = await startApp(t);
  const { openOrders } = await import('../orders.js');
  const orders = openOrders(db);
  const add = async (id, amount, status) => {
    await orders.add(id, amount, 'mock', 'mock');
    await db.query('UPDATE krws_orders SET status = $2 WHERE order_id = $1', [id, status]);
  };
  await add('krws_aaaaaaaa1111', 10000, 'burned');
  await add('krws_bbbbbbbb2222', 5000, 'refund_stuck');
  await add('krws_cccccccc3333', 7000, 'issued');
  await add('krws_dddddddd4444', 1000, 'redeeming'); // 방금 시작
  await add('krws_eeeeeeee5555', 2000, 'redeeming'); // 소각 요청 후 20분
  await db.query("INSERT INTO krws_sent (order_id, kind, created_at) VALUES ('krws_dddddddd4444', 'redeem', now()), ('krws_eeeeeeee5555', 'redeem', now() - interval '20 minutes')");
  await add('krws_ffffffff6666', 3000, 'redeeming'); // 표시가 없으면 주문 시각 기준(방금)
  const result = await orders.reconcile('mock');
  assert.equal(result.held, 7000);
  assert.equal(result.redeeming, 6000); // 1000 + 2000 + 3000
  assert.equal(result.burnedOnly.count, 2);
  assert.equal(result.burnedOnly.amount, 15000);
  assert.deepEqual(result.burnedOnly.ids.sort(), ['aaaaaaaa', 'bbbbbbbb']);
  assert.equal(result.slowRedeeming, 1);
  assert.equal((await orders.reconcile('toss-test')).held, 0);
});
