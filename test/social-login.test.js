// 네이버, 구글 로그인. 진짜 네이버, 구글 서버 대신 fetchImpl 로 가짜 응답을 준다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, charge } from './helper.js';

const keys = { NAVER_CLIENT_ID: 'naver-id', NAVER_CLIENT_SECRET: 'naver-secret', GOOGLE_CLIENT_ID: 'google-id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'google-secret' };
const all = { age: true, terms: true, privacy: true, overseas: true };
// 구글 id_token 모양(머리.내용.서명)을 흉내 낸다. 서버는 내용만 읽는다.
const idToken = claims => ['{"alg":"RS256"}', JSON.stringify(claims), 'sig'].map(part => Buffer.from(part).toString('base64url')).join('.');

// 가짜 네이버, 구글 서버. 받은 요청을 calls 에 적고, google 에 넣은 값으로 id_token 내용을 정한다.
function fakeProviders() {
  const fake = { calls: [], naverId: 'nv-1', google: { iss: 'https://accounts.google.com', aud: keys.GOOGLE_CLIENT_ID, sub: '1170', name: '구글 이름' } };
  fake.fetch = async (url, options = {}) => {
    fake.calls.push({ url, options });
    if (url.startsWith('https://nid.naver.com/oauth2.0/token?')) return Response.json({ access_token: 'naver-token', token_type: 'bearer', expires_in: 3600 });
    if (url === 'https://openapi.naver.com/v1/nid/me') {
      assert.equal(options.headers.Authorization, 'Bearer naver-token');
      return Response.json({ resultcode: '00', message: 'success', response: { id: fake.naverId, nickname: '네이버별명' } });
    }
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'google-token', token_type: 'Bearer', id_token: idToken(fake.google) });
    throw new Error('모르는 주소 ' + url);
  };
  return fake;
}

// 로그인 버튼을 누른 것처럼 시작 주소를 부르고, 그 회사가 돌려보내는 것처럼 콜백을 부른다
async function signInWith(api, name, code = 'good-code') {
  const start = await api('/api/auth/' + name);
  const authorize = new URL(start.location);
  const state = authorize.searchParams.get('state');
  const back = await api(`/api/auth/${name}/callback?code=${code}&state=${state}`);
  return { authorize, back };
}

test('네이버 로그인: 인증 요청, 토큰, 프로필 순서로 받고, 처음 온 사람은 동의를 거쳐 naver: 회원번호로 충전한다', async t => {
  const fake = fakeProviders();
  const { client, db } = await startApp(t, { env: keys, fetchImpl: fake.fetch });
  const api = client();
  const me = (await api('/api/me')).data;
  assert.equal(me.naver, true);
  assert.equal(me.google, true);

  const { authorize, back } = await signInWith(api, 'naver');
  assert.equal(authorize.origin + authorize.pathname, 'https://nid.naver.com/oauth2.0/authorize');
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('client_id'), 'naver-id');
  assert.match(authorize.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/api\/auth\/naver\/callback$/);
  assert.equal(back.location, '/');

  // 토큰 요청에 문서의 요청 변수 다섯 개가 들어간다
  const token = new URL(fake.calls[0].url);
  assert.deepEqual(Object.fromEntries(token.searchParams), {
    grant_type: 'authorization_code', client_id: 'naver-id', client_secret: 'naver-secret', code: 'good-code', state: authorize.searchParams.get('state')
  });
  assert.equal(fake.calls[1].url, 'https://openapi.naver.com/v1/nid/me');

  // 처음 온 사람은 동의 칸부터 본다. 동의하기 전에는 주문을 못 만든다.
  const after = (await api('/api/me')).data;
  assert.equal(after.user.nickname, '네이버별명');
  assert.equal(after.needs_consent, true);
  assert.equal((await api('/api/orders', { amount: 10000, agree: true })).status, 403);
  assert.equal((await api('/api/consent', { agree: all })).status, 200);
  const saved = await db.query('SELECT DISTINCT user_key FROM krws_consents');
  assert.deepEqual(saved.rows, [{ user_key: 'naver:nv-1' }]);
  assert.equal((await api('/api/me')).data.needs_consent, false);

  const { order } = await charge(api);
  assert.equal(order.kakao_id, 'naver:nv-1');
  assert.equal((await api('/api/account')).data.via, 'naver');
});

test('구글 로그인: openid profile 만 요청하고, id_token 의 sub 와 이름을 쓴다', async t => {
  const fake = fakeProviders();
  const { client, db } = await startApp(t, { env: keys, fetchImpl: fake.fetch });
  const api = client();

  const { authorize, back } = await signInWith(api, 'google');
  assert.equal(authorize.origin + authorize.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(authorize.searchParams.get('scope'), 'openid profile'); // 이메일은 요청하지 않는다
  assert.match(authorize.search, /scope=openid%20profile&/);
  assert.equal(authorize.searchParams.get('client_id'), keys.GOOGLE_CLIENT_ID);
  const redirect = authorize.searchParams.get('redirect_uri');
  assert.match(redirect, /\/api\/auth\/google\/callback$/);
  assert.equal(back.location, '/');

  // 토큰은 POST 본문으로 받고, 처음에 보낸 것과 같은 redirect_uri 를 보낸다
  const { url, options } = fake.calls[0];
  assert.equal(url, 'https://oauth2.googleapis.com/token');
  assert.equal(options.method, 'POST');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(options.body)), {
    code: 'good-code', client_id: keys.GOOGLE_CLIENT_ID, client_secret: 'google-secret', redirect_uri: redirect, grant_type: 'authorization_code'
  });
  const me = (await api('/api/me')).data;
  assert.equal(me.user.nickname, '구글 이름');
  assert.equal(me.needs_consent, true);
  await api('/api/consent', { agree: all });
  assert.equal((await api('/api/account')).data.via, 'google');
  // 충전이 없으면 바로 탈퇴되고, 'google:' 이 붙은 동의 기록도 같이 지운다
  assert.equal((await api('/api/account/leave', {})).status, 200);
  assert.equal((await api('/api/me')).data.user, null);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM krws_consents WHERE user_key = 'google:1170'")).rows[0].n, 0);

  // 다른 앱 앞으로 나온 토큰이나 구글이 만든 것이 아닌 토큰이면 로그인하지 않는다
  for (const wrong of [{ aud: 'other-app' }, { iss: 'https://evil.example' }, { sub: '' }]) {
    fake.google = { ...fake.google, ...wrong };
    const other = client();
    assert.equal((await signInWith(other, 'google')).back.location, '/?login=failed');
    assert.equal((await other('/api/me')).data.user, null);
  }
});

test('state 가 쿠키와 다르거나 없으면, 또는 로그인을 취소하면 토큰을 받으러 가지 않는다', async t => {
  const fake = fakeProviders();
  const { client } = await startApp(t, { env: keys, fetchImpl: fake.fetch });
  for (const name of ['naver', 'google']) {
    const api = client();
    const state = new URL((await api('/api/auth/' + name)).location).searchParams.get('state');
    assert.equal((await api(`/api/auth/${name}/callback?code=good-code&state=forged`)).location, '/?login=failed');
    assert.equal((await api(`/api/auth/${name}/callback?code=good-code`)).location, '/?login=failed');
    // 로그인 화면에서 취소하면 code 없이 error 만 온다
    assert.equal((await api(`/api/auth/${name}/callback?state=${state}&error=access_denied`)).location, '/?login=failed');
    // 시작 주소를 거치지 않은 브라우저(쿠키가 없음)는 state 를 맞게 보내도 막힌다
    assert.equal((await client()(`/api/auth/${name}/callback?code=good-code&state=${state}`)).location, '/?login=failed');
    assert.equal((await api('/api/me')).data.user, null);
  }
  assert.deepEqual(fake.calls, []);
});

test('키가 없으면 네이버, 구글 버튼을 숨기고 주소는 404 다. 아이디와 시크릿 중 하나만 있어도 꺼진다', async t => {
  const { client } = await startApp(t, { env: { NAVER_CLIENT_ID: 'naver-id', GOOGLE_CLIENT_SECRET: 'google-secret' } });
  const api = client();
  const me = (await api('/api/me')).data;
  assert.equal(me.naver, false);
  assert.equal(me.google, false);
  for (const path of ['/api/auth/naver', '/api/auth/naver/callback?code=a&state=b', '/api/auth/google', '/api/auth/google/callback?code=a&state=b']) {
    assert.equal((await api(path)).status, 404, path);
  }
  // 화면의 버튼은 처음부터 hidden 이고, /api/me 가 참일 때만 gate.js 가 보여 준다
  const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(page, /<a class="button naver" id="naver-button" href="\/api\/auth\/naver" hidden>/);
  assert.match(page, /<a class="button google" id="google-button" href="\/api\/auth\/google" hidden>/);
  const gate = readFileSync(new URL('../public/gate.js', import.meta.url), 'utf8');
  assert.match(gate, /\$\('#naver-button'\)\.hidden = !me\.naver;/);
  assert.match(gate, /\$\('#google-button'\)\.hidden = !me\.google;/);
});

test('같은 번호라도 카카오, 네이버, 구글 회원은 서로 다른 사람이다. 카카오 회원번호 모양은 그대로다', async t => {
  const fake = fakeProviders();
  fake.naverId = '4242';
  fake.google.sub = '4242';
  const { client, db } = await startApp(t, { env: keys, fetchImpl: fake.fetch });

  // 카카오 회원 4242 가 먼저 충전한다. 주문과 동의 기록에는 예전처럼 숫자와 'kakao:4242' 가 남는다.
  const kakao = client();
  await kakao.loginAs({ id: '4242', nickname: '카카오 사용자' });
  const { order } = await charge(kakao);
  assert.equal(order.kakao_id, '4242');

  // 같은 번호 4242 로 네이버와 구글에서 들어온 사람은 동의를 새로 하고, 카카오 회원의 주문이 보이지 않는다
  for (const name of ['naver', 'google']) {
    const api = client();
    await signInWith(api, name);
    assert.equal((await api('/api/me')).data.needs_consent, true);
    await api('/api/consent', { agree: all });
    assert.equal((await api('/api/orders')).data.orders.length, 0);
    assert.equal((await api('/api/refund', { orderId: order.orderId })).status, 400);
  }
  const keysSaved = (await db.query('SELECT DISTINCT user_key FROM krws_consents ORDER BY user_key')).rows.map(row => row.user_key);
  assert.deepEqual(keysSaved, ['google:4242', 'kakao:4242', 'naver:4242']);
  assert.equal((await kakao('/api/orders')).data.orders.length, 1);
});
