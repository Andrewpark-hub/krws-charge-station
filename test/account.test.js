import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, charge, refund } from './helper.js';
import { hashSecret, checkSecret, newRecoveryCode } from '../auth.js';

const agree = { age: true, terms: true, privacy: true, overseas: true };
const form = { loginId: 'sesac01', password: 'krws-pass-2026', nickname: '새싹', agree };

test('회원가입: 동의와 입력을 확인하고, 비밀번호는 되찾을 수 없는 값으로만 저장한다', async t => {
  const { client, db } = await startApp(t);
  const visitor = client();
  // 필수 동의가 하나라도 빠지면 가입되지 않는다
  for (const name of Object.keys(agree)) {
    const reply = await visitor('/api/auth/signup', { ...form, agree: { ...agree, [name]: false } });
    assert.equal(reply.status, 400);
    assert.equal(reply.data.message, '필수 동의 항목에 모두 동의해야 가입할 수 있습니다.');
  }
  assert.equal((await visitor('/api/auth/signup', { ...form, loginId: 'ab' })).data.message, '아이디는 영문 소문자, 숫자, 밑줄(_)로 4자에서 20자까지 쓸 수 있습니다.');
  for (const password of ['short1', 'onlyletters', '1234567890', 'sesac01']) {
    assert.equal((await visitor('/api/auth/signup', { ...form, password })).data.message, '비밀번호는 영문과 숫자를 섞어 10자 이상으로 정하세요. 아이디와 같으면 안 됩니다.');
  }
  assert.equal((await visitor('/api/auth/signup', { ...form, nickname: ' ' })).data.message, '닉네임은 1자에서 12자까지 쓸 수 있습니다.');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_users')).rows[0].n, 0);

  // 가입하면 바로 로그인되고 복구 코드를 한 번 받는다. 아이디의 대문자는 소문자로 바꿔 저장한다.
  const joined = await visitor('/api/auth/signup', { ...form, loginId: 'SeSAC01' });
  assert.equal(joined.status, 201);
  assert.match(joined.data.recoveryCode, /^([A-HJ-NP-Z2-9]{4}-){4}[A-HJ-NP-Z2-9]{4}$/);
  assert.deepEqual((await visitor('/api/me')).data.user, { nickname: '새싹' });
  const saved = (await db.query('SELECT * FROM krws_users')).rows[0];
  assert.equal(saved.login_id, 'sesac01');
  assert.ok(saved.agreed_at instanceof Date, '동의한 시각을 적어 둔다');
  // DB 에는 비밀번호와 복구 코드가 그대로 들어 있지 않다
  const row = JSON.stringify(saved);
  assert.ok(!row.includes(form.password) && !row.includes(joined.data.recoveryCode) && !row.includes(joined.data.recoveryCode.replaceAll('-', '')));
  assert.ok(await checkSecret(form.password, saved.password_hash));
  // 같은 아이디로는 다시 가입할 수 없다
  const again = await client()('/api/auth/signup', form);
  assert.equal(again.status, 409);
  assert.equal(again.data.message, '이미 쓰고 있는 아이디입니다.');
  // 가입한 사람은 충전할 수 있고, 주문에는 u_ 로 시작하는 회원 번호가 남는다
  const { order } = await charge(visitor);
  assert.equal(order.status, 'issued');
  assert.equal(order.kakao_id, saved.user_id);
  assert.match(saved.user_id, /^u_[0-9a-f]{24}$/);
});

test('아이디 로그인: 틀리면 이유를 가리지 않고 거절하고, 다섯 번 연달아 틀리면 5분 동안 잠근다', async t => {
  const { client } = await startApp(t);
  assert.equal((await client()('/api/auth/signup', form)).status, 201);
  const visitor = client();
  // 없는 아이디와 틀린 비밀번호의 답이 같다
  const wrong = { status: 401, message: '아이디 또는 비밀번호가 맞지 않습니다.' };
  for (const body of [{ loginId: 'nobody99', password: form.password }, { loginId: form.loginId, password: 'wrong-pass-1' }, { loginId: form.loginId }]) {
    const reply = await visitor('/api/auth/signin', body);
    assert.deepEqual({ status: reply.status, message: reply.data.message }, wrong);
  }
  assert.equal((await visitor('/api/me')).data.user, null);
  // 맞으면 로그인되고 틀린 횟수가 지워진다
  assert.equal((await visitor('/api/auth/signin', { loginId: form.loginId, password: form.password })).status, 200);
  assert.deepEqual((await visitor('/api/me')).data.user, { nickname: '새싹' });

  const attacker = client();
  for (let round = 0; round < 5; round++) assert.equal((await attacker('/api/auth/signin', { loginId: form.loginId, password: 'guess-' + round + '-0000' })).status, 401);
  // 잠긴 동안에는 맞는 비밀번호도 받지 않는다
  const locked = await attacker('/api/auth/signin', { loginId: form.loginId, password: form.password });
  assert.equal(locked.status, 429);
  assert.equal(locked.data.message, '5번 연달아 틀려서 5분 동안 잠겼습니다. 조금 뒤 다시 시도하세요.');
});

test('비밀번호 다시 정하기: 복구 코드가 맞아야 바뀌고, 쓴 코드는 다시 쓸 수 없다', async t => {
  const { client } = await startApp(t);
  const { data: joined } = await client()('/api/auth/signup', form);
  const visitor = client();
  const password = 'new-pass-2027';
  const bad = await visitor('/api/auth/reset', { loginId: form.loginId, recoveryCode: 'AAAA-BBBB-CCCC-DDDD-EEEE', password });
  assert.equal(bad.status, 401);
  assert.equal(bad.data.message, '아이디 또는 복구 코드가 맞지 않습니다.');
  assert.equal((await visitor('/api/auth/reset', { loginId: 'nobody99', recoveryCode: joined.recoveryCode, password })).status, 401);
  assert.equal((await visitor('/api/auth/reset', { loginId: form.loginId, recoveryCode: joined.recoveryCode, password: 'short' })).status, 400);
  // 줄표 없이 소문자로 적어도 받는다
  const done = await visitor('/api/auth/reset', { loginId: form.loginId, recoveryCode: joined.recoveryCode.replaceAll('-', '').toLowerCase(), password });
  assert.equal(done.status, 200);
  assert.notEqual(done.data.recoveryCode, joined.recoveryCode);
  assert.deepEqual((await visitor('/api/me')).data.user, { nickname: '새싹' });
  // 예전 비밀번호와 예전 복구 코드는 더 통하지 않는다
  assert.equal((await client()('/api/auth/signin', { loginId: form.loginId, password: form.password })).status, 401);
  assert.equal((await client()('/api/auth/signin', { loginId: form.loginId, password })).status, 200);
  assert.equal((await client()('/api/auth/reset', { loginId: form.loginId, recoveryCode: joined.recoveryCode, password: 'third-pass-2028' })).status, 401);
});

test('내 정보와 탈퇴: 저장된 정보를 보여 주고, 탈퇴하면 회원 줄을 지우고 주문에서 회원 번호를 지운다', async t => {
  const { api, client, db } = await startApp(t);
  const member = client();
  await member('/api/auth/signup', form);
  const mine = (await member('/api/account')).data;
  assert.deepEqual([mine.via, mine.loginId, mine.nickname], ['id', 'sesac01', '새싹']);
  assert.ok(Date.parse(mine.createdAt) && Date.parse(mine.agreedAt));
  // 모의 로그인(또는 카카오)으로 들어온 사람은 회원 줄이 없다
  const none = { count: 0, amount: 0 };
  assert.deepEqual((await api('/api/account')).data, { via: 'mock', nickname: '모의 사용자', place: '이 컴퓨터', unsettled: none, left: null, consent: null });
  assert.equal((await client()('/api/account')).status, 401);

  // 비밀번호 바꾸기는 지금 비밀번호가 맞아야 한다
  assert.equal((await member('/api/account/password', { current: 'wrong-pass-1', password: 'next-pass-2027' })).status, 401);
  assert.equal((await member('/api/account/password', { current: form.password, password: 'short' })).status, 400);
  assert.equal((await member('/api/account/password', { current: form.password, password: 'next-pass-2027' })).status, 200);
  assert.equal((await api('/api/account/password', { current: 'x', password: 'next-pass-2027' })).status, 400);

  // 복구 코드를 새로 받으면 예전 코드는 못 쓴다. 모의 로그인은 받을 수 없고 탈퇴도 할 수 없다.
  assert.equal((await member('/api/account/recovery', { password: 'wrong-pass-1' })).status, 401);
  const fresh = await member('/api/account/recovery', { password: 'next-pass-2027' });
  assert.match(fresh.data.recoveryCode, /^([A-HJ-NP-Z2-9]{4}-){4}[A-HJ-NP-Z2-9]{4}$/);
  assert.equal((await api('/api/account/recovery', { password: 'x' })).status, 400);
  assert.equal((await api('/api/account/leave', {})).data.message, '모의 로그인은 탈퇴할 수 없습니다.');

  const { orderId } = await charge(member);
  // 탈퇴도 비밀번호를 확인한다
  assert.equal((await member('/api/account/leave', { password: form.password })).status, 401);
  // 환불하지 않은 충전이 있으면 바로 지우지 않고 건수를 알려 준다
  assert.deepEqual((await member('/api/account')).data.unsettled, { count: 1, amount: 10000 });
  const owed = await member('/api/account/leave', { password: 'next-pass-2027' });
  assert.equal(owed.status, 409);
  assert.equal(owed.data.message, '환불하지 않은 충전이 1건(10,000 KRWS) 있습니다. 먼저 환불하거나, 기록을 남기고 탈퇴를 신청하세요.');
  // 환불을 마치면 정산할 것이 없어서 바로 지운다
  assert.equal((await refund(member, orderId)).order.status, 'refunded');
  assert.deepEqual((await member('/api/account')).data.unsettled, none);
  assert.equal((await member('/api/account/leave', { password: 'next-pass-2027' })).status, 200);
  assert.equal((await member('/api/me')).data.user, null);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_users')).rows[0].n, 0);
  assert.equal((await db.query('SELECT kakao_id FROM krws_orders WHERE order_id = $1', [orderId])).rows[0].kakao_id, 'left');
  assert.equal((await client()('/api/auth/signin', { loginId: form.loginId, password: 'next-pass-2027' })).status, 401);
});

test('미정산 탈퇴: 기록을 남기고 탈퇴를 신청하면, 다시 로그인해서 환불만 할 수 있고 정산을 마치면 지운다', async t => {
  const { client, db } = await startApp(t);
  const member = client();
  await member('/api/auth/signup', form);
  const { orderId } = await charge(member);

  // 본인이 한 번 더 확인(keep)하면 탈퇴 신청으로 받고 로그인을 푼다. 회원 줄과 주문의 회원 번호는 그대로 둔다.
  const kept = await member('/api/account/leave', { password: form.password, keep: true });
  assert.equal(kept.status, 200);
  assert.equal(kept.data.kept, true);
  assert.equal((await member('/api/me')).data.user, null);
  const { user_id } = (await db.query('SELECT user_id FROM krws_users')).rows[0];
  assert.equal((await db.query('SELECT kakao_id FROM krws_orders WHERE order_id = $1', [orderId])).rows[0].kakao_id, user_id);
  // 보관 기한은 신청한 때부터 5년 뒤다
  const row = (await db.query("SELECT keep_until = left_at + interval '5 years' AS five FROM krws_left WHERE user_id = $1", [user_id])).rows[0];
  assert.equal(row.five, true);

  // 같은 아이디와 비밀번호로 다시 들어오면 탈퇴 신청 상태가 보이고, 새로 충전할 수는 없다
  const back = client();
  assert.equal((await back('/api/auth/signin', { loginId: form.loginId, password: form.password })).status, 200);
  assert.equal((await back('/api/me')).data.left, true);
  const mine = (await back('/api/account')).data;
  assert.deepEqual(mine.unsettled, { count: 1, amount: 10000 });
  assert.ok(Date.parse(mine.left.leftAt) && Date.parse(mine.left.keepUntil));
  const blocked = await back('/api/orders', { amount: 10000, agree: true });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.message, '탈퇴를 신청한 계정이라 새로 충전할 수 없습니다. 남은 충전은 환불할 수 있습니다.');
  // 환불은 할 수 있다
  assert.equal((await refund(back, orderId)).order.status, 'refunded');
  // 정산을 마치고 탈퇴를 누르면 그때 지운다
  assert.equal((await back('/api/account/leave', { password: form.password })).status, 200);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_users')).rows[0].n, 0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_left')).rows[0].n, 0);
  assert.equal((await db.query('SELECT kakao_id FROM krws_orders WHERE order_id = $1', [orderId])).rows[0].kakao_id, 'left');

  // 카카오로 들어온 사람도 같다. 카카오로 다시 로그인하면 같은 회원번호라서 남은 충전이 보인다.
  const kakao = client();
  kakao.loginAs({ id: '4242', nickname: '카카오 사용자' });
  const second = await charge(kakao);
  assert.equal((await kakao('/api/account/leave', {})).status, 409);
  assert.equal((await kakao('/api/account/leave', { keep: true })).data.kept, true);
  const again = client();
  again.loginAs({ id: '4242', nickname: '카카오 사용자' });
  assert.equal((await again('/api/me')).data.left, true);
  assert.equal((await again('/api/orders', { amount: 10000, agree: true })).status, 403);
  assert.equal((await refund(again, second.orderId)).order.status, 'refunded');
  assert.equal((await again('/api/account/leave', {})).status, 200);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM krws_orders WHERE kakao_id = '4242'")).rows[0].n, 0);
});

test('비밀번호 저장: 같은 비밀번호도 저장되는 값이 다르고, 틀린 값은 통과하지 못한다', async () => {
  const [first, second] = [await hashSecret('krws-pass-2026'), await hashSecret('krws-pass-2026')];
  assert.notEqual(first, second);
  assert.ok(await checkSecret('krws-pass-2026', first) && await checkSecret('krws-pass-2026', second));
  assert.equal(await checkSecret('krws-pass-2027', first), false);
  assert.notEqual(newRecoveryCode(), newRecoveryCode());
});
