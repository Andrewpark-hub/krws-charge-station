// 요청이 중간에 끊기거나 트랜잭션이 블록에 못 들어가서 멈춘 주문을 다시 요청하면 이어서 끝나는지 본다.
// 어느 경우에도 같은 주문으로 두 번 발행하거나 두 번 태우면 안 된다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { PGlite } from '@electric-sql/pglite';
import { startApp, charge, refund, follow, flip, fakeToss, tossKeys } from './helper.js';
import { DROP_BLOCKS } from '../chain.js';
import { openOrders } from '../orders.js';

// 체인으로 트랜잭션을 보내는 함수를 바꿔 끼운다. how(보내기, raw) 가 실제로 보낼지와 응답을 정한다.
function intercept(chain, how) {
  const send = chain.provider.broadcastTransaction.bind(chain.provider);
  chain.provider.broadcastTransaction = raw => how(send, raw);
}
// 노드가 method 요청 하나에 "rate limit exceeded" 로 답한 것처럼 만든다(공용 RPC 의 한도 초과). times 번만 그렇게 한다.
function rateLimit(chain, method, times = 1) {
  const send = chain.provider._send.bind(chain.provider);
  let left = times;
  chain.provider._send = async payload => {
    const list = [payload].flat();
    const hit = left > 0 && list.find(one => one.method === method);
    if (!hit) return send(payload);
    left--;
    const rest = list.filter(one => one !== hit);
    const replies = rest.length ? await send(rest.length === 1 ? rest[0] : rest) : [];
    return [...replies, { jsonrpc: '2.0', id: hit.id, error: { code: -32005, message: 'rate limit exceeded' } }];
  };
}
// 블록을 DROP_BLOCKS 개 더 만든다. anvil 은 트랜잭션이 없으면 블록을 만들지 않는다.
const mine = chain => chain.provider.send('anvil_mine', [ethers.toQuantity(DROP_BLOCKS)]);
// 맡은 지 2분이 지난 것처럼 표시 시각을 3분 앞으로 돌린다
const age = (db, orderId, kind) =>
  db.query("UPDATE krws_sent SET created_at = now() - interval '3 minutes' WHERE order_id = $1 AND kind = $2", [orderId, kind]);
const newOrder = async api => {
  const { data } = await api('/api/orders', { amount: 10000, agree: true });
  return { orderId: data.orderId, paymentKey: 'mock_' + data.orderId, amount: 10000 };
};

test('발행 트랜잭션을 보내다 시간 초과가 나도 실제로 나갔으면, 결제를 취소하지 않고 발행을 확인한다', async t => {
  const toss = fakeToss();
  const { api, chain, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  // 노드에는 보내고, 서버에는 응답이 끊긴 것처럼 오류를 낸다
  intercept(chain, async (send, raw) => { await send(raw); throw new Error('시간 초과'); });
  const { replies, order } = await charge(api, 'toss-test');
  assert.deepEqual(replies.map(reply => reply.data.order.status), ['paid', 'issuing', 'issued']);
  assert.deepEqual(toss.calls, ['confirm']);
  assert.equal((await status()).balance, 10000);
  assert.equal(order.issue_raw, null); // 블록에 들어간 뒤에는 원문을 지운다
  // 발행 트랜잭션 끝에 주문번호가 붙어 있다
  const sent = await chain.provider.getTransaction(order.issue_tx);
  assert.ok(sent.data.endsWith(ethers.hexlify(ethers.toUtf8Bytes(order.order_id)).slice(2)));
});

// 준비금 읽기(readStatus)는 실패하면 한 번 더 읽으므로 두 번 다 막는다
for (const [method, times, when] of [['eth_estimateGas', 1, '가스를 계산하다가'], ['eth_call', 2, '준비금을 읽다가']]) {
  test(`${when} 노드가 한도 초과로 답해도 결제를 취소하지 않고, 다시 요청하면 발행한다`, async t => {
    const toss = fakeToss();
    const { api, chain, status, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
    const { data } = await api('/api/orders', { amount: 10000, agree: true });
    const body = { orderId: data.orderId, paymentKey: 'pay_' + data.orderId, amount: 10000 };
    await api('/api/confirm', body);
    rateLimit(chain, method, times);
    const reply = await api('/api/confirm', body);
    assert.equal(reply.status, 202);
    assert.equal(reply.data.order.status, 'paid');
    assert.deepEqual(reply.data.order.steps.map(step => step.name), ['결제 승인']);
    assert.equal((await db.query('SELECT * FROM krws_sent')).rows.length, 0); // 보낸 것이 없어서 표시를 풀었다
    const replies = await follow(api, '/api/confirm', body, ['paid', 'issuing']);
    assert.equal(replies.at(-1).data.order.status, 'issued');
    assert.deepEqual(toss.calls, ['confirm']);
    assert.equal((await status()).balance, 10000);
  });
}

test('노드에 닿지 못한 발행 트랜잭션은, 다음 요청이 같은 트랜잭션을 다시 보낸다', async t => {
  const { api, chain, status } = await startApp(t);
  let lost = 1;
  intercept(chain, (send, raw) => lost-- > 0 ? Promise.reject(new Error('연결 끊김')) : send(raw));
  const body = await newOrder(api);
  await api('/api/confirm', body);
  const first = await api('/api/confirm', body);
  assert.equal(first.status, 202);
  assert.equal(first.data.order.status, 'issuing');
  assert.equal((await status()).balance, 0); // 아직 나가지 않았다
  const second = await api('/api/confirm', body); // 영수증이 없고 nonce 도 그대로라 같은 것을 다시 보낸다
  assert.equal(second.data.order.status, 'issuing');
  const third = await api('/api/confirm', body);
  assert.equal(third.data.order.status, 'issued');
  assert.equal(third.data.order.issue_tx, first.data.order.issue_tx); // 새 트랜잭션이 아니라 처음 것이다
  assert.equal((await status()).balance, 10000);
});

test('nonce 를 다른 트랜잭션이 먼저 써서 블록에 못 들어가는 발행은, 10블록이 지나면 새로 보내고 한 번만 발행된다', async t => {
  const { api, chain, status, db } = await startApp(t);
  let lost = 1;
  intercept(chain, (send, raw) => lost-- > 0 ? Promise.resolve() : send(raw));
  const body = await newOrder(api);
  await api('/api/confirm', body);
  const sent = await api('/api/confirm', body);
  assert.equal(sent.data.order.status, 'issuing');
  // 발행 트랜잭션이 노드에 닿기 전에, 같은 발행사 지갑의 다른 트랜잭션 두 개가 그 nonce 와 다음 nonce 를 쓴다
  await flip(api, 'kyc');
  await flip(api, 'kyc');
  // 이제 처음 발행은 블록에 못 들어간다. 그래도 그 nonce 가 쓰인 지 10블록이 지나기 전에는 기다리기만 한다.
  assert.equal((await api('/api/confirm', body)).status, 202);
  assert.equal((await db.query('SELECT status FROM krws_orders WHERE order_id = $1', [body.orderId])).rows[0].status, 'issuing');
  await mine(chain);
  const back = await api('/api/confirm', body);
  assert.equal(back.data.order.status, 'paid');
  assert.equal(back.data.order.issue_tx, null);
  const again = await api('/api/confirm', body);
  assert.equal(again.data.order.status, 'issuing');
  assert.notEqual(again.data.order.issue_tx, sent.data.order.issue_tx);
  const done = await api('/api/confirm', body);
  assert.equal(done.data.order.status, 'issued');
  assert.deepEqual(done.data.order.steps.map(step => [step.name, step.ok]), [['결제 승인', true], ['준비금 확인', true], ['KRWS 발행', true], ['잔액 반영', true]]);
  assert.equal((await status()).totalSupply, 10000);
  assert.equal((await chain.provider.getTransactionReceipt(sent.data.order.issue_tx)), null);
});

test('발행사 지갑에 가스비 ETH 가 없으면 결제를 취소하지 않고 기다리다가, ETH 를 채우면 같은 트랜잭션으로 발행한다', async t => {
  const toss = fakeToss();
  const { api, chain, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const eth = await chain.provider.getBalance(chain.issuer.address);
  await chain.provider.send('anvil_setBalance', [chain.issuer.address, '0x0']);
  const { data } = await api('/api/orders', { amount: 10000, agree: true });
  const body = { orderId: data.orderId, paymentKey: 'pay_' + data.orderId, amount: 10000 };
  await api('/api/confirm', body);
  const sent = await api('/api/confirm', body); // 서명해서 적었지만 노드가 받지 않았다
  assert.equal((await api('/api/confirm', body)).data.order.status, 'issuing');
  assert.deepEqual(toss.calls, ['confirm']);
  await chain.provider.send('anvil_setBalance', [chain.issuer.address, ethers.toQuantity(eth)]);
  await api('/api/confirm', body); // 같은 트랜잭션을 다시 보낸다
  const done = await api('/api/confirm', body);
  assert.equal(done.data.order.status, 'issued');
  assert.equal(done.data.order.issue_tx, sent.data.order.issue_tx);
  assert.equal((await status()).balance, 10000);
});

test('발행 표시만 넣고 요청이 죽어 paid 에 멈춘 주문은, 2분 뒤 다음 요청이 이어받는다', async t => {
  const { api, status, db } = await startApp(t);
  const body = await newOrder(api);
  assert.equal((await api('/api/confirm', body)).data.order.status, 'paid');
  // 다른 요청이 발행을 맡았다고 적고 트랜잭션을 적기 전에 죽은 상태를 만든다
  await db.query("INSERT INTO krws_sent (order_id, kind, resumable) VALUES ($1, 'issue', true)", [body.orderId]);
  const waiting = await api('/api/confirm', body);
  assert.equal(waiting.status, 202);
  assert.equal(waiting.data.order.status, 'paid');
  await age(db, body.orderId, 'issue');
  assert.equal((await api('/api/confirm', body)).data.order.status, 'issuing');
  assert.equal((await api('/api/confirm', body)).data.order.status, 'issued');
  assert.equal((await status()).balance, 10000);
  assert.equal((await db.query("SELECT * FROM krws_sent WHERE kind = 'issue'")).rows.length, 1);
});

test('예전 방식으로 넣은 발행 표시는 트랜잭션이 이미 나갔을 수 있어서 2분이 지나도 이어받지 않고 문의로 안내한다', async t => {
  const { api, status, db } = await startApp(t);
  const body = await newOrder(api);
  await api('/api/confirm', body);
  // resumable 칸이 생기기 전에 넣은 표시는 false 로 채워진다
  await db.query("INSERT INTO krws_sent (order_id, kind, created_at) VALUES ($1, 'issue', now() - interval '1 day')", [body.orderId]);
  const reply = await api('/api/confirm', body);
  assert.equal(reply.status, 409);
  assert.match(reply.data.message, /^발행 트랜잭션이 이미 나갔는지 서버가 확인할 수 없어서 멈춘 주문입니다/);
  assert.equal(reply.data.order.status, 'paid');
  assert.equal((await status()).totalSupply, 0);
});

test('잠금을 잡은 요청이 죽어서 시간이 지난 잠금은 다음 요청이 가져가고, 끝나면 푼다', async t => {
  const { api, status, db } = await startApp(t);
  await db.query("INSERT INTO krws_lock (name, token, until) VALUES ('chain', 'dead', now() - interval '1 second')");
  assert.equal((await charge(api)).order.status, 'issued');
  assert.equal((await status()).balance, 10000);
  assert.deepEqual((await db.query('SELECT * FROM krws_lock')).rows, []);
});

test('환불: 소각을 보낸 뒤 화면이 묻기를 멈춘 주문(redeeming)은, 다시 요청하면 결제 취소까지 끝난다', async t => {
  const toss = fakeToss();
  const { api, status, db } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  assert.equal((await api('/api/refund', { orderId })).data.order.status, 'redeeming');
  // 원문 칸이 생기기 전에 보낸 소각도 영수증으로 이어 간다
  await db.query('UPDATE krws_orders SET redeem_raw = NULL WHERE order_id = $1', [orderId]);
  const { replies, order } = await refund(api, orderId);
  assert.deepEqual(replies.map(reply => reply.data.order.status), ['burned', 'refunded']);
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
  assert.equal(order.redeem_raw, null);
  assert.equal((await status()).balance, 0);
});

test('환불: 소각 트랜잭션을 보내다 시간 초과가 나도 실제로 나갔으면 이어서 결제를 취소한다', async t => {
  const toss = fakeToss();
  const { api, chain, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  intercept(chain, async (send, raw) => { await send(raw); throw new Error('시간 초과'); });
  const { replies } = await refund(api, orderId);
  assert.deepEqual(replies.map(reply => reply.data.order.status), ['redeeming', 'burned', 'refunded']);
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
  assert.equal((await status()).balance, 0);
});

test('환불: nonce 를 다른 트랜잭션이 써서 블록에 못 들어가는 소각은, 10블록 뒤 되돌리고 다시 누르면 한 번만 태운다', async t => {
  const toss = fakeToss();
  const { api, chain, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  await charge(api, 'toss-test');
  let lost = 1;
  intercept(chain, (send, raw) => lost-- > 0 ? Promise.resolve() : send(raw));
  const first = await api('/api/refund', { orderId });
  assert.equal(first.data.order.status, 'redeeming');
  // 사용자 지갑의 다른 트랜잭션이 그 nonce 를 먼저 쓴다
  await (await chain.user.sendTransaction({ to: chain.user.address, value: 0 })).wait();
  assert.equal((await api('/api/refund', { orderId })).status, 202);
  await mine(chain);
  const back = await api('/api/refund', { orderId });
  assert.equal(back.status, 422);
  assert.equal(back.data.order.status, 'issued');
  assert.deepEqual(toss.calls, ['confirm', 'confirm']); // 태우지 못했으니 결제는 그대로다
  assert.equal((await refund(api, orderId)).order.status, 'refunded');
  assert.equal((await status()).balance, 10000); // 두 번 태웠다면 0 이 됐을 것이다
  assert.equal((await chain.provider.getTransactionReceipt(first.data.order.redeem_tx)), null);
});

test('환불: 소각 가스를 계산하다가 노드가 한도 초과로 답하면 거절로 보지 않고, 다시 요청하면 환불까지 끝난다', async t => {
  const toss = fakeToss();
  const { api, chain, status } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  rateLimit(chain, 'eth_estimateGas');
  const { replies, order } = await refund(api, orderId);
  assert.equal(replies[0].status, 202);
  assert.equal(replies[0].data.order.status, 'issued');
  assert.equal(order.status, 'refunded');
  assert.deepEqual(toss.calls, ['confirm', 'cancel']);
  assert.equal((await status()).balance, 0);
});

test('환불: 지갑 잔액이 모자라 소각을 거절하면 결제를 취소하지 않고 이유를 알려 준다', async t => {
  const toss = fakeToss();
  const { api, chain } = await startApp(t, { env: tossKeys, fetchImpl: toss.fetch });
  const { orderId } = await charge(api, 'toss-test');
  // 같은 지갑의 KRWS 를 주문과 상관없이 먼저 태워 둔다
  await (await chain.krws.connect(chain.user).redeem(10000)).wait();
  const reply = await api('/api/refund', { orderId });
  assert.equal(reply.status, 422);
  assert.equal(reply.data.message, '소각하지 못해서 결제를 취소하지 않았습니다. 태울 KRWS 잔액이 부족합니다. (ERC20InsufficientBalance)');
  assert.equal(reply.data.order.status, 'issued');
  assert.deepEqual(toss.calls, ['confirm']);
});

test('DB: 2분 지난 표시는 한 요청만 이어받고, 되돌릴 때는 주문에 적힌 해시가 같아야 고친다', async () => {
  const db = new PGlite();
  const orders = openOrders(db);
  await orders.createTables();
  await orders.add('krws_a', 10000, 'mock', 'mock');
  assert.equal(await orders.claim('krws_a', 'issue'), true);
  assert.equal(await orders.claim('krws_a', 'issue'), false);
  // 맡은 지 3분이 지난 표시를 세 요청이 한꺼번에 이어받으려 하면 하나만 된다
  await age(db, 'krws_a', 'issue');
  const got = await Promise.all([1, 2, 3].map(() => orders.claim('krws_a', 'issue')));
  assert.equal(got.filter(Boolean).length, 1);
  // 다른 요청이 이미 새 트랜잭션(0xnew)을 적었으면, 옛 해시(0xold)로 되돌리려는 요청은 아무것도 못 고친다
  await orders.update('krws_a', 'created', { status: 'issuing', issue_tx: '0xnew' });
  assert.equal(await orders.update('krws_a', 'issuing', { status: 'paid', issue_tx: null }, '0xold'), undefined);
  assert.equal((await orders.update('krws_a', 'issuing', { status: 'paid', issue_tx: null }, '0xnew')).status, 'paid');
});
