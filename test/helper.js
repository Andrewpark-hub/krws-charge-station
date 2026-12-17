// 테스트 준비물. 인터넷과 Sepolia 없이 돌도록 anvil 과 메모리 DB(PGlite), 가짜 토스 서버를 쓴다.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { ethers } from 'ethers';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../lib/app.js';
import { prepareChain } from '../scripts/deploy.js';
import { connect, readStatus } from '../chain.js';
import { sealSession } from '../auth.js';
import { openUsers, consentKey } from '../users.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const tossKeys = { PAYMENT_MODE: 'toss-test', TOSS_CLIENT_KEY: 'test_gck_fixture', TOSS_SECRET_KEY: 'test_gsk_fixture' };

// anvil 을 빈 포트에 새로 띄우고 KRWS 를 배포한다. 지갑 키는 그때그때 새로 만든다.
async function startChain(t) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  probe.close();
  const anvil = spawn('anvil', ['--port', String(port), '--silent']);
  t.after(() => anvil.kill());
  const env = { RPC_URL: 'http://127.0.0.1:' + port, SESSION_SECRET: 'test-session-secret' };
  for (const name of ['ISSUER_PRIVATE_KEY', 'AUDITOR_PRIVATE_KEY', 'USER_PRIVATE_KEY']) env[name] = ethers.Wallet.createRandom().privateKey;
  for (let i = 0; i < 100; i++) {
    const up = await fetch(env.RPC_URL, { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}', headers: { 'Content-Type': 'application/json' } }).catch(() => null);
    if (up) break;
    await sleep(50);
  }
  env.KRWS_ADDRESS = await prepareChain(env);
  return env;
}

// 서버를 띄우고, 쿠키를 기억하는 요청 함수를 돌려준다.
export async function startApp(t, { env: extra = {}, fetchImpl, advisor } = {}) {
  const env = { ...await startChain(t), ...extra };
  const db = new PGlite();
  // 서버와 테스트가 같은 체인 연결을 쓴다. 테스트에서 트랜잭션 보내기를 바꿔 끼우면 서버에도 적용된다.
  const chain = connect(env);
  const app = createApp(env, { db, advisor, chain, fetchImpl: fetchImpl ?? (() => { throw new Error('테스트에서는 바깥 서버를 부르지 않는다'); }) });
  const listener = app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => { listener.close(); listener.closeAllConnections(); });
  const base = 'http://127.0.0.1:' + listener.address().port;

  // headers 로 x-real-ip 같은 머리글을 요청마다 붙일 수 있다
  function client(headers = {}) {
    const cookies = new Map();
    const api = async (path, body) => {
      const response = await fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
        headers: { 'Content-Type': 'application/json', cookie: [...cookies].map(pair => pair.join('=')).join('; '), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      for (const line of response.headers.getSetCookie()) {
        const [name, value] = line.split(';')[0].split(/=(.*)/s);
        cookies.set(name, value);
      }
      const text = await response.text();
      return { status: response.status, data: text.startsWith('{') ? JSON.parse(text) : text, location: response.headers.get('location') };
    };
    api.cookies = cookies;
    // 서명된 쿠키를 직접 만들어 특정 사람으로 로그인한다.
    // 카카오로 들어온 사람은 이미 약관에 동의한 것으로 치고 동의 기록을 넣어 둔다. 동의 전 모습을 보려면 { agreed: false } 를 넘긴다.
    api.loginAs = (user, { agreed = true } = {}) => {
      cookies.set('krws_session', sealSession(user, env.SESSION_SECRET));
      if (agreed && !user.id.startsWith('u_')) return openUsers(db).agree(consentKey(user.id));
    };
    return api;
  }
  const api = client();
  await api('/api/auth/login'); // 카카오 키가 없으면 모의 로그인이 된다
  return { api, client, env, db, chain, status: () => readStatus(chain) };
}

// 화면이 하는 것처럼, 주문이 끝날 때까지 같은 요청을 다시 보낸다. 받은 응답을 전부 돌려준다.
export async function follow(api, path, body, working) {
  const replies = [];
  for (let round = 0; round < 200; round++) {
    const reply = await api(path, body);
    replies.push(reply);
    if (reply.status >= 400 || !working.includes(reply.data.order?.status)) break;
    await sleep(10);
  }
  return replies;
}
const charging = ['created', 'paid', 'issuing', 'failed'];
const refunding = ['issued', 'redeeming', 'burned'];

// 주문을 만들고 결제 승인부터 발행까지 진행한다. paid 는 결제창에서 넘어온 것으로 칠 금액이다.
export async function charge(api, mode = 'mock', amount = 10000, paid = amount) {
  const { data: order } = await api('/api/orders', { amount, agree: true });
  const body = { orderId: order.orderId, paymentKey: (mode === 'mock' ? 'mock_' : 'pay_') + order.orderId, amount: paid };
  const replies = await follow(api, '/api/confirm', body, charging);
  return { orderId: order.orderId, body, replies, last: replies.at(-1), order: replies.at(-1).data.order };
}
export async function refund(api, orderId) {
  const replies = await follow(api, '/api/refund', { orderId }, refunding);
  return { replies, last: replies.at(-1), order: replies.at(-1).data.order };
}
// 시연용으로 KRWS 를 쓴다. 화면이 하는 것처럼 사용 번호를 하나 만들고, 블록 확인이 끝날 때까지(202 인 동안) 같은 요청을 다시 보낸다.
export const newSpendId = () => 'spend_' + randomBytes(12).toString('hex');
export async function spend(api, amount, spendId = newSpendId()) {
  const replies = [];
  for (let round = 0; round < 200; round++) {
    replies.push(await api('/api/spend', { spendId, amount }));
    if (replies.at(-1).status !== 202) break;
    await sleep(10);
  }
  return { spendId, replies, last: replies.at(-1), spend: replies.at(-1).data.spend };
}
// 화면이 하는 것처럼, 트랜잭션이 블록에 들어갈 때까지 /api/tx 에 다시 묻고 마지막 답을 돌려준다.
export async function waitTx(api, hash) {
  let tx = (await api('/api/tx/' + hash)).data;
  while (!tx.done) {
    await sleep(10);
    tx = (await api('/api/tx/' + hash)).data;
  }
  return tx;
}
// 시연용 스위치를 누르고 트랜잭션이 블록에 들어갈 때까지 기다린다.
// 블록에 들어갔어도 체인에서 실패했으면 스위치가 안 눌린 것이라 오류를 낸다.
export async function flip(api, name) {
  const reply = await api('/api/demo', { name });
  if (reply.status !== 200) throw new Error(reply.data.message);
  const tx = await waitTx(api, reply.data.hash);
  if (!tx.ok) throw new Error('스위치 트랜잭션이 체인에서 실패했습니다.');
}

// 가짜 토스 서버. 승인과 취소 요청을 순서대로 적어 둔다.
//   approve      승인 금액을 바꾸고 싶을 때 쓰는 함수
//   cancelFails  이 횟수만큼 취소 요청이 끊긴 것처럼 실패한다
//   cancelError  { status, code } 를 넣으면 취소 요청에 이 오류를 계속 돌려준다
//   onCancel     취소 요청이 온 순간에 부르는 함수
//   cancelBodies 취소 요청에 실려 온 내용(cancelReason, cancelAmount)
//   lookups      결제 조회(GET) 횟수
//   cancelKeys   취소 요청마다 실려 온 멱등키(Idempotency-Key)
// 이미 취소된 결제를 또 취소하면 진짜 토스처럼 400 ALREADY_CANCELED_PAYMENT 를 준다.
// 한 번 처리한 멱등키(handled)로 취소가 또 오면 다시 처리하지 않는다. 진짜 토스도 같은 멱등키의 요청은 실제로 처리하지 않고 첫 응답과 같은 응답을 준다.
//   (https://docs.tosspayments.com/reference/using-api/authorization 의 멱등키 헤더, 2026-12-17 확인)
export function fakeToss() {
  const toss = { calls: [], payments: new Map(), approve: amount => amount, cancelFails: 0, cancelError: null, onCancel: async () => {}, cancelBodies: [], cancelKeys: [], handled: new Set(), lookups: 0 };
  toss.fetch = async (url, options) => {
    const path = url.replace('https://api.tosspayments.com/v1/payments/', '');
    if (path === 'confirm') {
      const input = JSON.parse(options.body);
      toss.calls.push('confirm');
      const totalAmount = toss.approve(input.amount);
      const payment = { orderId: input.orderId, paymentKey: input.paymentKey, totalAmount, balanceAmount: totalAmount, currency: 'KRW', status: 'DONE', cancels: null, isPartialCancelable: true };
      toss.payments.set(input.paymentKey, payment);
      return Response.json(payment);
    }
    const payment = toss.payments.get(path.split('/')[0]);
    if (!payment) return Response.json({ code: 'NOT_FOUND_PAYMENT' }, { status: 404 });
    if (path.endsWith('/cancel')) {
      toss.calls.push('cancel');
      const body = JSON.parse(options.body);
      toss.cancelBodies.push(body);
      const key = options.headers['Idempotency-Key'];
      toss.cancelKeys.push(key);
      if (toss.cancelFails-- > 0) throw new Error('응답이 끊김');
      if (toss.cancelError) return Response.json({ code: toss.cancelError.code }, { status: toss.cancelError.status });
      if (payment.status === 'CANCELED') return Response.json({ code: 'ALREADY_CANCELED_PAYMENT' }, { status: 400 });
      if (toss.handled.has(key)) return Response.json(payment);
      toss.handled.add(key);
      await toss.onCancel();
      const amount = body.cancelAmount ?? payment.balanceAmount;
      payment.balanceAmount -= amount;
      payment.cancels = [...(payment.cancels || []), { cancelAmount: amount }];
      payment.status = payment.balanceAmount === 0 ? 'CANCELED' : 'PARTIAL_CANCELED';
    } else {
      toss.lookups++;
    }
    return Response.json(payment);
  };
  return toss;
}
