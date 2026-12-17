import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../lib/app.js';
import { confirmToss, cancelToss } from '../toss.js';
import { startApp, tossKeys } from './helper.js';

test('로그인하지 않았거나 쿠키를 고치면 충전소를 쓸 수 없다', async t => {
  const { api, client } = await startApp(t);
  const visitor = client();
  assert.deepEqual((await visitor('/api/me')).data, { user: null, kakao: false, naver: false, google: false, left: false, needs_consent: false });
  for (const path of ['/api/config', '/api/status', '/api/orders']) assert.equal((await visitor(path)).status, 401);
  assert.equal((await visitor('/api/orders', { amount: 10000, agree: true })).status, 401);

  assert.equal((await api('/api/me')).data.user.nickname, '모의 사용자');
  // 쿠키 내용의 닉네임을 바꾸면 서명이 맞지 않아서 로그인이 풀린다.
  const [body, sign] = api.cookies.get('krws_session').split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), id: 'admin' })).toString('base64url');
  api.cookies.set('krws_session', forged + '.' + sign);
  assert.equal((await api('/api/orders')).status, 401);
});

test('카카오 로그인: 인가 코드, 토큰, 사용자 정보 순서로 받아서 닉네임과 회원번호를 쓴다', async t => {
  const calls = [];
  const kakao = { KAKAO_REST_API_KEY: 'rest-key', KAKAO_CLIENT_SECRET: 'secret', KAKAO_REDIRECT_URI: 'http://localhost:3000/api/auth/kakao' };
  const fetchImpl = async (url, options) => {
    calls.push(url);
    if (url === 'https://kauth.kakao.com/oauth/token') {
      const form = new URLSearchParams(options.body);
      assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded;charset=utf-8');
      assert.deepEqual(Object.fromEntries(form), { grant_type: 'authorization_code', client_id: 'rest-key', redirect_uri: kakao.KAKAO_REDIRECT_URI, code: 'good-code', client_secret: 'secret' });
      return Response.json({ token_type: 'bearer', access_token: 'token-1' });
    }
    assert.equal(url, 'https://kapi.kakao.com/v2/user/me');
    assert.equal(options.headers.Authorization, 'Bearer token-1');
    return Response.json({ id: 4242, kakao_account: { profile: { nickname: '정언' } } });
  };
  const { client } = await startApp(t, { env: kakao, fetchImpl });
  const api = client();
  assert.equal((await api('/api/me')).data.kakao, true);

  // 로그인 버튼을 누르면 카카오 인가 주소로 보낸다.
  const start = await api('/api/auth/login');
  const authorize = new URL(start.location);
  assert.equal(authorize.origin + authorize.pathname, 'https://kauth.kakao.com/oauth/authorize');
  assert.equal(authorize.searchParams.get('client_id'), 'rest-key');
  assert.equal(authorize.searchParams.get('redirect_uri'), kakao.KAKAO_REDIRECT_URI);
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  const state = authorize.searchParams.get('state');

  // state 가 다르면 토큰을 받으러 가지 않는다.
  assert.equal((await api('/api/auth/kakao?code=good-code&state=wrong')).location, '/?login=failed');
  assert.deepEqual(calls, []);
  assert.equal((await api('/api/me')).data.user, null);

  assert.equal((await api(`/api/auth/kakao?code=good-code&state=${state}`)).location, '/');
  assert.deepEqual(calls, ['https://kauth.kakao.com/oauth/token', 'https://kapi.kakao.com/v2/user/me']);
  assert.equal((await api('/api/me')).data.user.nickname, '정언');
  // 처음 들어온 카카오 사용자는 우리 약관에 먼저 동의한다
  assert.equal((await api('/api/me')).data.needs_consent, true);
  await api('/api/consent', { agree: { age: true, terms: true, privacy: true, overseas: true } });
  // 주문에 카카오 회원번호가 같이 저장된다.
  const { data: order } = await api('/api/orders', { amount: 10000, agree: true });
  const done = await api('/api/confirm', { orderId: order.orderId, paymentKey: 'mock_' + order.orderId, amount: 10000 });
  assert.equal(done.data.order.kakao_id, '4242');

  await api('/api/auth/logout', {});
  assert.equal((await api('/api/me')).data.user, null);
});

test('live 키, 짝이 안 맞는 키, 모르는 결제 방식으로는 서버가 켜지지 않는다', () => {
  for (const env of [
    { ...tossKeys, TOSS_CLIENT_KEY: 'live_gck_fixture' }, { ...tossKeys, TOSS_SECRET_KEY: 'live_gsk_fixture' },
    { TOSS_SECRET_KEY: 'live_gsk_fixture' }, { ...tossKeys, TOSS_SECRET_KEY: '' }, { ...tossKeys, TOSS_SECRET_KEY: 'test_sk_fixture' },
    { PAYMENT_MODE: 'live' }, { PAYMENT_MODE: 'toss-test' },
  ]) assert.throws(() => createApp(env), /테스트 키|PAYMENT_MODE/);
});

test('토스 승인: 응답을 못 받으면 paymentKey 로 조회해서 판정하고, 시크릿 키와 멱등키를 헤더에 넣는다', async () => {
  const input = { orderId: 'krws_1', paymentKey: 'pay_1', amount: 10000 };
  const done = { ...input, totalAmount: 10000, currency: 'KRW', status: 'DONE' };
  const seen = [];
  const toss = replies => async (url, options) => {
    seen.push([options.method, url, options.headers]);
    const reply = replies.shift();
    if (!reply) throw new Error('응답이 끊김');
    return Response.json(reply[1], { status: reply[0] });
  };
  assert.deepEqual(await confirmToss(input, 'test_gsk_x', toss([[200, done]])), { outcome: 'paid', totalAmount: 10000 });
  assert.equal(seen[0][1], 'https://api.tosspayments.com/v1/payments/confirm');
  assert.equal(seen[0][2].Authorization, 'Basic ' + Buffer.from('test_gsk_x:').toString('base64'));
  assert.equal(seen[0][2]['Idempotency-Key'], 'krws-confirm-krws_1');

  // 승인 응답이 끊겼지만 조회해 보니 승인돼 있다.
  seen.length = 0;
  assert.deepEqual(await confirmToss(input, 'test_gsk_x', toss([null, [200, done]])), { outcome: 'paid', totalAmount: 10000 });
  assert.deepEqual(seen[1].slice(0, 2), ['GET', 'https://api.tosspayments.com/v1/payments/pay_1']);
  // 토스가 거절했고 조회해도 승인된 결제가 아니다.
  assert.deepEqual(await confirmToss(input, 'k', toss([[403, { code: 'REJECT_CARD_COMPANY' }], [200, { ...done, status: 'ABORTED' }]])), { outcome: 'declined', code: 'REJECT_CARD_COMPANY' });
  assert.deepEqual(await confirmToss(input, 'k', toss([[404, { code: 'NOT_FOUND_PAYMENT_SESSION' }], [404, {}]])), { outcome: 'declined', code: 'NOT_FOUND_PAYMENT_SESSION' });
  // 아무 응답도 못 받았거나 다른 결제의 응답이면 결과를 모른다고 한다.
  assert.deepEqual(await confirmToss(input, 'k', toss([])), { outcome: 'pending' });
  assert.deepEqual(await confirmToss(input, 'k', toss([[200, { ...done, orderId: 'other' }], [200, { ...done, orderId: 'other' }]])), { outcome: 'pending' });

  // 취소: 이미 취소된 결제는 조회로 확인한다.
  // 다시 보내도 안 되는 오류 코드면 stuck 을 붙인다.
  const order = { order_id: 'krws_1', payment_key: 'pay_1', amount: 10000 };
  assert.deepEqual(await cancelToss(order, '환불', 'k', toss([[200, { ...done, status: 'CANCELED' }]])), { ok: true });
  assert.deepEqual(await cancelToss(order, '환불', 'k', toss([[400, { code: 'ALREADY_CANCELED_PAYMENT' }], [200, { ...done, status: 'CANCELED' }]])), { ok: true });
  assert.deepEqual(await cancelToss(order, '환불', 'k', toss([null, [200, done]])), { ok: false, code: undefined, stuck: false });
  assert.deepEqual(await cancelToss(order, '환불', 'k', toss([[403, { code: 'NOT_CANCELABLE_PAYMENT' }], [200, done]])), { ok: false, code: 'NOT_CANCELABLE_PAYMENT', stuck: true });
});
