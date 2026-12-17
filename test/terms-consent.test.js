// 약관 동의 기록(krws_consents)과 카카오 첫 로그인 동의
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, charge, refund } from './helper.js';
import { TERMS_VERSION } from '../users.js';

const readPublic = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
const all = { age: true, terms: true, privacy: true, overseas: true };
const rowsOf = async (db, key) => (await db.query('SELECT item, version, agreed FROM krws_consents WHERE user_key = $1 ORDER BY id', [key])).rows;

test('카카오 첫 로그인: 동의 전에는 충전만 막히고, 네 항목에 모두 동의하면 기록 4줄이 남고 충전된다', async t => {
  const { client, db } = await startApp(t);
  const kakao = client();
  kakao.loginAs({ id: '7777', nickname: '카카오 사용자' }, { agreed: false });
  assert.equal((await kakao('/api/me')).data.needs_consent, true);
  assert.equal((await kakao('/api/account')).data.consent, null);

  // 동의 전에는 주문을 만들 수 없다
  const blocked = await kakao('/api/orders', { amount: 10000, agree: true });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.message, '이용약관과 개인정보 처리에 동의해야 충전할 수 있습니다. 새로고침하면 동의 화면이 나옵니다.');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_orders')).rows[0].n, 0);
  // 내역 보기는 막지 않는다
  assert.equal((await kakao('/api/orders')).status, 200);

  // 하나라도 체크하지 않았으면 400 이고 아무것도 적지 않는다
  for (const name of Object.keys(all)) {
    const reply = await kakao('/api/consent', { agree: { ...all, [name]: false } });
    assert.equal(reply.status, 400);
    assert.equal(reply.data.message, '필수 동의 항목에 모두 동의해야 충전할 수 있습니다.');
  }
  assert.equal((await kakao('/api/consent', {})).status, 400);
  assert.equal((await kakao('/api/consent', { agree: { ...all, terms: 'true' } })).status, 400);
  assert.deepEqual(await rowsOf(db, 'kakao:7777'), []);

  assert.equal((await kakao('/api/consent', { agree: all })).status, 200);
  assert.deepEqual(await rowsOf(db, 'kakao:7777'), ['age', 'terms', 'privacy', 'overseas'].map(item => ({ item, version: TERMS_VERSION, agreed: true })));
  assert.equal((await kakao('/api/me')).data.needs_consent, false);
  assert.equal((await kakao('/api/account')).data.consent.version, TERMS_VERSION);
  assert.equal((await charge(kakao)).order.status, 'issued');

  // 로그인하지 않았으면 동의를 보낼 수 없다
  assert.equal((await client()('/api/consent', { agree: all })).status, 401);
});

test('약관 버전이 바뀌면 다시 동의를 받는다. 그동안 환불은 된다', async t => {
  const { client, db } = await startApp(t);
  const kakao = client();
  await kakao.loginAs({ id: '8888', nickname: '카카오 사용자' });
  const { orderId } = await charge(kakao);

  // 예전 버전에 동의한 사람으로 만든다
  await db.query("UPDATE krws_consents SET version = 'v1' WHERE user_key = 'kakao:8888'");
  assert.equal((await kakao('/api/me')).data.needs_consent, true);
  assert.equal((await kakao('/api/orders', { amount: 10000, agree: true })).status, 403);
  // 환불은 동의하지 않아도 끝까지 된다
  assert.equal((await refund(kakao, orderId)).order.status, 'refunded');

  // 다시 동의하면 예전 줄은 그대로 두고 새 버전 네 줄이 더해진다
  await kakao('/api/consent', { agree: all });
  const rows = await rowsOf(db, 'kakao:8888');
  assert.deepEqual(rows.map(row => row.version), ['v1', 'v1', 'v1', 'v1', TERMS_VERSION, TERMS_VERSION, TERMS_VERSION, TERMS_VERSION]);
  assert.equal((await kakao('/api/me')).data.needs_consent, false);
});

test('아이디 가입: 필수 네 항목을 약관 버전과 같이 동의 기록에 적고, 바로 충전할 수 있다', async t => {
  const { client, db } = await startApp(t);
  const member = client();
  const signup = await member('/api/auth/signup', { loginId: 'consent01', password: 'sesac-pass-2026', nickname: '새싹', agree: all });
  assert.equal(signup.status, 201);
  const { user_id } = (await db.query("SELECT user_id FROM krws_users WHERE login_id = 'consent01'")).rows[0];
  assert.deepEqual((await rowsOf(db, user_id)).map(row => [row.item, row.version]), [['age', TERMS_VERSION], ['terms', TERMS_VERSION], ['privacy', TERMS_VERSION], ['overseas', TERMS_VERSION]]);
  assert.equal((await member('/api/me')).data.needs_consent, false);
  assert.equal((await member('/api/orders', { amount: 10000, agree: true })).status, 201);
});

test('탈퇴: 정산을 마치고 탈퇴하면 동의 기록도 지운다', async t => {
  const { client, db } = await startApp(t);
  const kakao = client();
  await kakao.loginAs({ id: '9999', nickname: '카카오 사용자' });
  assert.equal((await rowsOf(db, 'kakao:9999')).length, 4);
  assert.equal((await kakao('/api/account/leave', {})).status, 200);
  assert.deepEqual(await rowsOf(db, 'kakao:9999'), []);
});

test('화면: 약관 버전이 terms.html 과 같고, 동의 칸은 미리 체크하지 않은 필수 네 항목을 펼쳐 볼 수 있다', () => {
  assert.match(readPublic('terms.html'), new RegExp(`버전 ${TERMS_VERSION} `));
  const html = readPublic('index.html');
  const form = html.slice(html.indexOf('<form class="fields" id="consent-form">'), html.indexOf('</form>', html.indexOf('id="consent-form"')));
  assert.ok(form.length > 0);
  assert.doesNotMatch(form, /checked/);
  for (const name of Object.keys(all)) assert.match(form, new RegExp(`<input type="checkbox" name="${name}" required>`));
  assert.equal(form.match(/<details/g).length, 4);
  assert.match(form, /선택 항목은 없습니다/);
  assert.match(form, new RegExp(`이용약관 ${TERMS_VERSION}\\)`));
});
