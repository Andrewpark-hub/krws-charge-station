import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, refund } from './helper.js';

// 회원 n 명을 만들어 로그인해 둔다
function members(client, n) {
  return Array.from({ length: n }, (_, i) => {
    const api = client();
    api.loginAs({ id: 'member' + i, nickname: '회원 ' + i });
    return api;
  });
}

// 같은 발행사 지갑으로 동시에 보내면 nonce 가 겹쳐서 예전에는 한 명만 충전되고 나머지는 결제가 취소됐다.
for (const n of [2, 5]) {
  test(`동시 충전과 동시 환불: ${n}명이 한꺼번에 충전하고 한꺼번에 환불해도 모두 성공한다`, async t => {
    const { client, status, db } = await startApp(t);
    const apis = members(client, n);
    const charged = await Promise.all(apis.map(api => charge(api)));
    assert.deepEqual(charged.map(one => one.order.status), Array(n).fill('issued'));
    assert.equal((await status()).totalSupply, 10000 * n);
    // 주문마다 발행 트랜잭션이 따로 있다
    assert.equal(new Set(charged.map(one => one.order.issue_tx)).size, n);

    const refunded = await Promise.all(apis.map((api, i) => refund(api, charged[i].orderId)));
    assert.deepEqual(refunded.map(one => one.order.status), Array(n).fill('refunded'));
    assert.equal((await status()).totalSupply, 0);
    assert.equal(new Set(refunded.map(one => one.order.redeem_tx)).size, n);
    assert.equal((await db.query("SELECT * FROM krws_orders WHERE status <> 'refunded'")).rows.length, 0);
  });
}
