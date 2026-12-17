import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge } from './helper.js';

const agree = { age: true, terms: true, privacy: true, overseas: true };
const form = { loginId: 'sesac01', password: 'krws-pass-2026', nickname: '새싹', agree };
const login = { loginId: form.loginId, password: form.password };

// 같은 회원이 기기 두 대(폰, 노트북)로 로그인한 상태를 만든다
async function twoDevices(t, options) {
  const app = await startApp(t, options);
  const phone = app.client();
  const recoveryCode = (await phone('/api/auth/signup', form)).data.recoveryCode;
  const laptop = app.client();
  await laptop('/api/auth/signin', login);
  return { ...app, phone, laptop, recoveryCode };
}
const signedIn = async device => (await device('/api/me')).data.user !== null;

test('모든 기기에서 로그아웃: 이 기기와 다른 기기의 쿠키가 모두 쓸 수 없게 되고, 다시 로그인하면 된다', async t => {
  const { phone, laptop, client, db } = await twoDevices(t);
  assert.ok(await signedIn(phone) && await signedIn(laptop));
  assert.equal((await phone('/api/account/logout-all', {})).status, 200);
  assert.equal(await signedIn(phone), false);
  assert.equal(await signedIn(laptop), false);
  assert.equal((await laptop('/api/account')).status, 401);
  assert.equal((await laptop('/api/orders')).status, 401);
  assert.equal((await db.query('SELECT session_no FROM krws_users')).rows[0].session_no, 1);
  // 새로 로그인하면 새 번호가 쿠키에 들어간다
  const again = client();
  assert.equal((await again('/api/auth/signin', login)).status, 200);
  assert.ok(await signedIn(again));
  // 로그아웃한 사람은 이 주소를 쓸 수 없다
  assert.equal((await client()('/api/account/logout-all', {})).status, 401);
});

test('모든 기기에서 로그아웃: 아이디로 가입하지 않은 사람은 쓸 수 없다', async t => {
  const { api } = await startApp(t); // 모의 로그인
  const reply = await api('/api/account/logout-all', {});
  assert.equal(reply.status, 400);
  assert.equal(reply.data.message, '아이디로 가입한 회원만 모든 기기에서 로그아웃할 수 있습니다.');
  assert.equal((await api('/api/me')).data.user.nickname, '모의 사용자');
});

test('세션 번호: 비밀번호를 바꾸면 다른 기기는 끊기고 바꾼 기기는 그대로 로그인돼 있다', async t => {
  const { phone, laptop } = await twoDevices(t);
  assert.equal((await phone('/api/account/password', { current: form.password, password: 'next-pass-2027' })).status, 200);
  assert.ok(await signedIn(phone));
  assert.equal(await signedIn(laptop), false);
  // 틀린 비밀번호로 바꾸려다 실패하면 번호가 오르지 않는다
  const other = await twoDevices(t);
  assert.equal((await other.phone('/api/account/password', { current: 'wrong-pass-1', password: 'next-pass-2027' })).status, 401);
  assert.ok(await signedIn(other.laptop));
});

test('세션 번호: 복구 코드로 비밀번호를 다시 정하거나 복구 코드를 새로 받으면 다른 기기는 끊긴다', async t => {
  const { phone, laptop } = await twoDevices(t);
  assert.equal((await phone('/api/account/recovery', { password: form.password })).status, 200);
  assert.ok(await signedIn(phone));
  assert.equal(await signedIn(laptop), false);

  const second = await twoDevices(t);
  const stranger = second.client();
  const reset = await stranger('/api/auth/reset', { loginId: form.loginId, recoveryCode: second.recoveryCode, password: 'next-pass-2027' });
  assert.equal(reset.status, 200);
  assert.ok(await signedIn(stranger));
  assert.equal(await signedIn(second.phone), false);
  assert.equal(await signedIn(second.laptop), false);
});

test('세션 번호: 탈퇴하면 다른 기기의 쿠키도 쓸 수 없고, 탈퇴를 신청만 해도 다른 기기는 끊긴다', async t => {
  const { phone, laptop, db } = await twoDevices(t);
  assert.equal((await phone('/api/account/leave', { password: form.password })).status, 200);
  assert.equal(await signedIn(laptop), false);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_users')).rows[0].n, 0);

  // 환불하지 않은 충전이 있어서 신청만 받으면 회원 줄이 남는다. 그래도 다른 기기는 끊는다.
  const kept = await twoDevices(t);
  await charge(kept.phone);
  assert.equal((await kept.phone('/api/account/leave', { password: form.password, keep: true })).data.kept, true);
  assert.equal(await signedIn(kept.laptop), false);
  // 신청한 사람이 다시 로그인하는 것은 된다
  const back = kept.client();
  assert.equal((await back('/api/auth/signin', login)).status, 200);
  assert.ok(await signedIn(back));
});

test('세션 번호: 번호가 없는 예전 쿠키는 0번으로 보고, 번호가 맞지 않는 쿠키는 거절한다', async t => {
  const { client, db } = await startApp(t);
  await client()('/api/auth/signup', form);
  const { user_id } = (await db.query('SELECT user_id FROM krws_users')).rows[0];
  const old = client();
  old.loginAs({ id: user_id, nickname: '새싹' }); // ver 가 없다
  assert.ok(await signedIn(old));
  const wrong = client();
  wrong.loginAs({ id: user_id, nickname: '새싹', ver: 7 });
  assert.equal(await signedIn(wrong), false);
  // 카카오와 모의 로그인은 회원 줄이 없어도 번호를 보지 않는다
  const kakao = client();
  kakao.loginAs({ id: '4242', nickname: '카카오 사용자' });
  assert.ok(await signedIn(kakao));
});

test('닉네임 바꾸기: 1자에서 12자까지, 아이디로 가입한 사람만 바꾸고 쿠키에도 반영한다', async t => {
  const { phone, laptop, db, api, client } = await twoDevices(t);
  for (const nickname of ['', '   ', '가'.repeat(13), undefined]) {
    const reply = await phone('/api/account/nickname', { nickname });
    assert.equal(reply.status, 400);
    assert.equal(reply.data.message, '닉네임은 1자에서 12자까지 쓸 수 있습니다.');
  }
  const reply = await phone('/api/account/nickname', { nickname: '  바꾼이름  ' });
  assert.equal(reply.status, 200);
  assert.equal(reply.data.nickname, '바꾼이름');
  assert.equal((await db.query('SELECT nickname FROM krws_users')).rows[0].nickname, '바꾼이름');
  assert.equal((await phone('/api/me')).data.user.nickname, '바꾼이름');
  // 닉네임을 바꿔도 다른 기기는 끊기지 않는다
  assert.ok(await signedIn(laptop));
  assert.equal((await phone('/api/account')).data.nickname, '바꾼이름');
  // 모의 로그인과 로그아웃한 사람은 바꿀 수 없다
  assert.equal((await api('/api/account/nickname', { nickname: '가짜' })).status, 400);
  assert.equal((await client()('/api/account/nickname', { nickname: '가짜' })).status, 401);
});

test('도우미: 오늘 남은 질문 수를 알려 주고, 질문하면 줄어든다', async t => {
  const claude = { beta: { messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '답' }] }) } } };
  const { api, client } = await startApp(t, { advisor: claude, env: { ADVISOR_DAILY_LIMIT: '3' } });
  assert.deepEqual((await api('/api/advisor/left')).data, { left: 3, limit: 3 });
  await api('/api/advisor', { history: [{ role: 'user', text: '질문' }] });
  assert.deepEqual((await api('/api/advisor/left')).data, { left: 2, limit: 3 });
  // 세기만 하고 질문으로 적지 않는다
  await api('/api/advisor/left');
  assert.equal((await api('/api/advisor/left')).data.left, 2);
  for (let i = 0; i < 4; i++) await api('/api/advisor', { history: [{ role: 'user', text: '질문' }] });
  assert.equal((await api('/api/advisor/left')).data.left, 0);
  assert.equal((await client()('/api/advisor/left')).status, 401);
});
