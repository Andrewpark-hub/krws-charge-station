import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, refund, fakeToss, tossKeys } from './helper.js';
import { ordersCsv } from '../lib/csv.js';

// 충전 둘, 그 중 하나는 환불. 주문 한 줄을 결제 전(created)으로 하나, 거절(rejected)로 하나 더 넣는다.
async function seed(t) {
  const app = await startApp(t);
  const first = await charge(app.api);
  await charge(app.api, 'mock', 30000);
  await refund(app.api, first.orderId);
  const { db } = app;
  await db.query("INSERT INTO krws_orders (order_id, kakao_id, amount, mode, status) VALUES ('x_rej', 'mock', 10000, 'mock', 'rejected')");
  await db.query("INSERT INTO krws_orders (order_id, kakao_id, amount, mode, status) VALUES ('x_new', 'mock', 10000, 'mock', 'created')");
  return { ...app, first };
}

test('내 보유분: 누적 충전, 환불, 환불하지 않은 보유분을 센다', async t => {
  const { api } = await seed(t);
  const { mine } = (await api('/api/orders')).data;
  assert.equal(mine.charged, 40000);
  assert.equal(mine.refunded, 10000);
  assert.deepEqual(mine.unsettled, { count: 1, amount: 30000 });
});

test('내역 필터: 충전 완료, 환불, 실패로 거르고 결제 전 주문은 늘 뺀다', async t => {
  const { api } = await seed(t);
  const ids = async status => (await api('/api/orders' + status)).data.orders.map(o => o.status).sort();
  assert.deepEqual(await ids(''), ['issued', 'refunded', 'rejected']);
  assert.deepEqual(await ids('?status=done'), ['issued']);
  assert.deepEqual(await ids('?status=refund'), ['refunded']);
  assert.deepEqual(await ids('?status=fail'), ['rejected']);
  assert.deepEqual(await ids('?status=아무거나'), ['issued', 'refunded', 'rejected']);
});

test('더 보기: 30건씩 끊어 주고 다음 쪽이 있는지 알려 준다', async t => {
  const { api, db } = await startApp(t);
  for (let i = 0; i < 35; i++) {
    await db.query("INSERT INTO krws_orders (order_id, kakao_id, amount, mode, status, created_at) VALUES ($1, 'mock', 10000, 'mock', 'rejected', now() - $2 * interval '1 minute')", ['o' + i, i]);
  }
  const first = (await api('/api/orders')).data;
  assert.equal(first.orders.length, 30);
  assert.equal(first.more, true);
  const second = (await api('/api/orders?offset=30')).data;
  assert.deepEqual(second.orders.map(o => o.order_id), ['o30', 'o31', 'o32', 'o33', 'o34']);
  assert.equal(second.more, false);
  assert.equal(second.mine, undefined);
});

test('CSV: 내 주문을 머리글과 함께 내려주고 수식으로 읽힐 글자는 막는다', async t => {
  const { api } = await seed(t);
  const csv = (await api('/api/orders.csv?status=done')).data;
  const lines = csv.trim().split('\r\n');
  assert.ok(csv.startsWith('주문번호,')); // fetch 가 맨 앞 BOM 을 떼어 준다
  assert.ok(ordersCsv([]).startsWith('\ufeff'));
  assert.equal(lines.length, 2);
  assert.match(lines[1], /,30000,issued,모의 결제,/);
  const tricky = ordersCsv([{ order_id: '=1+1', amount: 1, status: 'a,"b"' }]);
  assert.match(tricky, /'=1\+1,.*,1,"a,""b"""/);
});

test('결제 수단: 토스 승인 응답의 method 를 주문에 적어 둔다', async t => {
  const toss = fakeToss();
  const fetchImpl = async (url, options) => {
    const reply = await toss.fetch(url, options);
    if (!url.endsWith('/confirm')) return reply;
    return Response.json({ ...await reply.json(), method: '간편결제', easyPay: { provider: '토스페이' } });
  };
  const { api } = await startApp(t, { env: tossKeys, fetchImpl });
  const { order } = await charge(api, 'toss-test');
  assert.equal(order.pay_method, '간편결제(토스페이)');
  assert.ok(order.paid_at && order.issued_at);
});

test('다른 사람의 주문은 내역과 합계와 CSV 에 나오지 않는다', async t => {
  const { api, client } = await seed(t);
  const other = client();
  other.loginAs({ id: '999', nickname: '다른 사람' });
  const reply = (await other('/api/orders')).data;
  assert.deepEqual(reply.orders, []);
  assert.equal(reply.mine.charged, 0);
  assert.equal((await other('/api/orders.csv')).data.trim().split('\r\n').length, 1);
  assert.equal((await api('/api/orders.csv')).status, 200);
});
