// 남용 막기: 로그인 잠금은 아이디와 접속지 조합마다, 가입은 접속지마다 제한하고, 주문 생성 횟수를 제한하고,
// 탈퇴한 회원의 쿠키로는 주문을 만들 수 없다. Vercel 에서는 x-real-ip 로 접속지를 읽으므로 VERCEL 을 켜고 시험한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helper.js';

const agree = { age: true, terms: true, privacy: true, overseas: true };
const form = { loginId: 'sesac01', password: 'krws-pass-2026', nickname: '새싹', agree };
const from = ip => ({ 'x-real-ip': ip });

test('로그인 잠금: 남이 일부러 틀려도 그 사람의 접속지만 잠기고, 나는 그대로 들어간다', async t => {
  const { client } = await startApp(t, { env: { VERCEL: '1' } });
  assert.equal((await client(from('10.0.0.1'))('/api/auth/signup', form)).status, 201);
  const attacker = client(from('10.0.0.2'));
  for (let round = 0; round < 5; round++) assert.equal((await attacker('/api/auth/signin', { loginId: form.loginId, password: 'guess-' + round + '-0000' })).status, 401);
  const locked = await attacker('/api/auth/signin', { loginId: form.loginId, password: form.password });
  assert.equal(locked.status, 429);
  // 같은 접속지에서 비밀번호를 다시 정하는 것도 막힌다
  assert.equal((await attacker('/api/auth/reset', { loginId: form.loginId, recoveryCode: 'AAAA-BBBB-CCCC-DDDD-EEEE', password: 'new-pass-2027' })).status, 429);
  // 다른 접속지에서는 맞는 비밀번호로 바로 로그인된다
  const owner = client(from('10.0.0.1'));
  assert.equal((await owner('/api/auth/signin', { loginId: form.loginId, password: form.password })).status, 200);
  // 다른 아이디는 같은 접속지에서도 잠기지 않는다 (아이디 + 접속지 조합마다 센다)
  assert.equal((await attacker('/api/auth/signin', { loginId: 'other_id', password: 'whatever-1234' })).status, 401);
});

test('로그인 잠금: 없는 아이디도 똑같이 잠겨서 잠금 여부로 가입한 아이디를 알 수 없고, 성공하면 횟수가 지워진다', async t => {
  const { client } = await startApp(t, { env: { VERCEL: '1' } });
  await client(from('10.0.0.1'))('/api/auth/signup', form);
  const visitor = client(from('10.0.0.3'));
  for (let round = 0; round < 5; round++) await visitor('/api/auth/signin', { loginId: 'nobody99', password: 'guess-' + round + '-0000' });
  const ghost = await visitor('/api/auth/signin', { loginId: 'nobody99', password: 'guess-x-0000' });
  assert.deepEqual([ghost.status, ghost.data.message], [429, '5번 연달아 틀려서 5분 동안 잠겼습니다. 조금 뒤 다시 시도하세요.']);
  // 네 번 틀리고 맞으면 횟수가 0 으로 돌아가서, 이어서 네 번 더 틀려도 잠기지 않는다
  const user = client(from('10.0.0.4'));
  for (let round = 0; round < 4; round++) await user('/api/auth/signin', { loginId: form.loginId, password: 'guess-' + round + '-0000' });
  assert.equal((await user('/api/auth/signin', { loginId: form.loginId, password: form.password })).status, 200);
  for (let round = 0; round < 4; round++) assert.equal((await user('/api/auth/signin', { loginId: form.loginId, password: 'again-' + round + '-0000' })).status, 401);
  assert.equal((await user('/api/auth/signin', { loginId: form.loginId, password: form.password })).status, 200);
});

test('접속지: Vercel 이 아닌 곳에서는 x-real-ip 머리글을 믿지 않아서, 꾸며 보내도 잠금을 피하지 못한다', async t => {
  const { client } = await startApp(t);
  await client()('/api/auth/signup', form);
  let last;
  for (let round = 0; round < 6; round++) last = await client(from('10.9.9.' + round))('/api/auth/signin', { loginId: form.loginId, password: 'guess-' + round + '-0000' });
  assert.equal(last.status, 429);
});

test('IP 를 그대로 저장하지 않는다', async t => {
  const { client, db } = await startApp(t, { env: { VERCEL: '1' } });
  await client(from('203.0.113.7'))('/api/auth/signup', form);
  await client(from('203.0.113.7'))('/api/auth/signin', { loginId: form.loginId, password: 'wrong-pass-1' });
  const saved = JSON.stringify([...(await db.query('SELECT * FROM krws_signups')).rows, ...(await db.query('SELECT * FROM krws_tries')).rows]);
  assert.ok(saved.includes('sesac01') && !saved.includes('203.0.113.7'));
});

test('가입 제한: 한 곳에서는 한 시간에 5명까지이고, 다른 곳에서는 계속 가입할 수 있다', async t => {
  const { client } = await startApp(t, { env: { VERCEL: '1' } });
  const bot = client(from('10.1.1.1'));
  for (let i = 0; i < 5; i++) assert.equal((await bot('/api/auth/signup', { ...form, loginId: 'bot_user_' + i })).status, 201);
  const blocked = await bot('/api/auth/signup', { ...form, loginId: 'bot_user_9' });
  assert.deepEqual([blocked.status, blocked.data.message], [429, '지금은 가입이 많습니다. 한 시간쯤 뒤에 다시 시도하세요.']);
  assert.equal((await client(from('10.1.1.2'))('/api/auth/signup', { ...form, loginId: 'real_user' })).status, 201);
});

test('가입 제한: 가입한 기록은 하루가 지나면 지워지고, 한 시간이 지나면 다시 가입할 수 있다', async t => {
  const { client, db } = await startApp(t, { env: { VERCEL: '1' } });
  const bot = client(from('10.1.1.1'));
  for (let i = 0; i < 5; i++) await bot('/api/auth/signup', { ...form, loginId: 'bot_user_' + i });
  assert.equal((await bot('/api/auth/signup', { ...form, loginId: 'bot_user_9' })).status, 429);
  await db.query("UPDATE krws_signups SET created_at = now() - interval '2 hours'");
  await db.query("UPDATE krws_users SET created_at = now() - interval '2 hours'");
  assert.equal((await bot('/api/auth/signup', { ...form, loginId: 'bot_user_9' })).status, 201);
  // 하루 넘은 기록은 다음 가입 때 지워진다
  await db.query("UPDATE krws_signups SET created_at = now() - interval '2 days'");
  await bot('/api/auth/signup', { ...form, loginId: 'bot_user_8' });
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_signups')).rows[0].n, 1);
});

test('주문 만들기: 한 사람이 1분에 10건까지이고 다른 사람은 영향이 없다', async t => {
  const { api, client, db } = await startApp(t);
  for (let i = 0; i < 10; i++) assert.equal((await api('/api/orders', { amount: 10000, agree: true })).status, 201);
  const blocked = await api('/api/orders', { amount: 10000, agree: true });
  assert.deepEqual([blocked.status, blocked.data.message], [429, '주문을 너무 많이 만들었습니다. 1분 뒤에 다시 시도하세요.']);
  const other = client();
  other.loginAs({ id: '4242', nickname: '카카오 사용자' });
  assert.equal((await other('/api/orders', { amount: 10000, agree: true })).status, 201);
  // 1분이 지나면 다시 만들 수 있다
  await db.query("UPDATE krws_orders SET created_at = now() - interval '2 minutes'");
  assert.equal((await api('/api/orders', { amount: 10000, agree: true })).status, 201);

});

test('오래된 주문 정리: 하루 지난 created 주문만 지우고, 결제까지 간 주문은 오래돼도 둔다', async t => {
  const { api, db } = await startApp(t);
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await api('/api/orders', { amount: 10000, agree: true })).data.orderId);
  const age = (orderId, interval, status = 'created') => db.query(`UPDATE krws_orders SET created_at = now() - interval '${interval}', status = $2 WHERE order_id = $1`, [orderId, status]);
  await age(ids[0], '2 days'); // 지워진다
  await age(ids[1], '23 hours'); // 하루가 안 됐으니 남는다
  await age(ids[2], '2 days', 'issued'); // 결제까지 간 주문은 남는다
  const left = (await api('/api/orders', { amount: 10000, agree: true })).data.orderId; // 이때 정리한다
  const rows = (await db.query('SELECT order_id FROM krws_orders')).rows.map(row => row.order_id).sort();
  assert.deepEqual(rows, [ids[1], ids[2], ids[3], left].sort());
});

test('탈퇴한 회원의 쿠키: 남아 있어도 주문을 만들 수 없고 로그인이 풀린다', async t => {
  const { client, db } = await startApp(t);
  const member = client();
  await member('/api/auth/signup', form);
  assert.equal((await member('/api/orders', { amount: 10000, agree: true })).status, 201);
  // 다른 기기에 남아 있는 것처럼 쿠키를 따로 챙겨 둔다
  const device = client();
  device.cookies.set('krws_session', member.cookies.get('krws_session'));
  assert.equal((await device('/api/orders', { amount: 10000, agree: true })).status, 201);
  assert.equal((await member('/api/account/leave', { password: form.password })).status, 200);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_users')).rows[0].n, 0);

  const before = (await db.query('SELECT count(*)::int AS n FROM krws_orders')).rows[0].n;
  const reply = await device('/api/orders', { amount: 10000, agree: true });
  assert.equal(reply.status, 401);
  assert.equal(device.cookies.get('krws_session'), '', '쿠키를 지운다');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_orders')).rows[0].n, before, '주문이 만들어지지 않았다');
  // 카카오와 모의 로그인은 회원 줄이 없어도 주문을 만든다
  const kakao = client();
  kakao.loginAs({ id: '4242', nickname: '카카오 사용자' });
  assert.equal((await kakao('/api/orders', { amount: 10000, agree: true })).status, 201);
});
