import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { startApp } from './helper.js';
import { openOrders, POLICY_VERSION } from '../orders.js';

const readPublic = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');

test('주문: agree 가 없거나 true 가 아니면 400 이고 주문이 만들어지지 않는다', async t => {
  const { api, db } = await startApp(t);
  for (const body of [{ amount: 10000 }, { amount: 10000, agree: false }, { amount: 10000, agree: 'true' }, { amount: 10000, agree: 1 }]) {
    const reply = await api('/api/orders', body);
    assert.equal(reply.status, 400);
    assert.equal(reply.data.message, '주문 내용과 환불 조건을 확인하고 결제에 동의해 주세요.');
  }
  assert.equal((await db.query('SELECT count(*)::int AS n FROM krws_orders')).rows[0].n, 0);
});

test('주문: agree 가 true 면 동의 시각과 환불정책 버전이 주문에 저장된다', async t => {
  const { api, db } = await startApp(t);
  const before = Date.now();
  const reply = await api('/api/orders', { amount: 10000, agree: true });
  assert.equal(reply.status, 201);
  const row = (await db.query('SELECT order_agreed_at, policy_version FROM krws_orders WHERE order_id = $1', [reply.data.orderId])).rows[0];
  assert.equal(row.policy_version, POLICY_VERSION);
  assert.equal(POLICY_VERSION, 'refund-v2'); // 쓰고 남은 만큼 환불하는 내용을 넣으면서 올렸다
  // 방금 동의한 시각이어야 한다 (DB 시계와 몇 초 안쪽)
  assert.ok(Math.abs(new Date(row.order_agreed_at).getTime() - before) < 10000);
});

test('주문: 금액이 틀렸으면 동의했어도 금액 안내로 400 이다', async t => {
  const { api } = await startApp(t);
  const reply = await api('/api/orders', { amount: 1500, agree: true });
  assert.equal(reply.status, 400);
  assert.match(reply.data.message, /충전 금액은/);
});

test('DB: 칸을 더하기 전에 만든 표에도 새 칸이 생기고, 정책 버전 없이 만든 주문은 동의 칸이 비어 있다', async () => {
  const db = new PGlite();
  const orders = openOrders(db);
  await orders.createTables();
  await orders.createTables(); // 두 번 불러도 오류가 없다 (ADD COLUMN IF NOT EXISTS)
  const old = await orders.add('krws_old', 10000, 'mock', 'mock');
  assert.equal(old.order_agreed_at, null);
  assert.equal(old.policy_version, null);
  const agreed = await orders.add('krws_new', 10000, 'mock', 'mock', null, 'refund-v1');
  assert.equal(agreed.policy_version, 'refund-v1');
  assert.ok(agreed.order_agreed_at);
});

test('충전 화면: 결제 버튼 위에 환불 안내 상자와 체크 안 된 동의 칸이 있다', () => {
  const html = readPublic('index.html');
  const box = html.indexOf('class="refund-box"');
  const check = html.indexOf('id="agree"');
  const pay = html.indexOf('id="pay"');
  assert.ok(box > html.indexOf('id="view-charge"') && box < check && check < pay, '안내 상자, 동의 칸, 결제 버튼 순서');
  assert.match(html, /<input type="checkbox" id="agree"[^>]*>/);
  assert.doesNotMatch(html.match(/<input type="checkbox" id="agree"[^>]*>/)[0], /checked/);
  assert.ok(html.includes('주문 내용(금액, 받을 KRWS)과 위 환불 조건을 확인했고 결제에 동의합니다.'));
  const text = html.slice(box, check);
  for (const phrase of ['7일이 청약철회 기간', '남은 KRWS는 환불할 수 있습니다', '그 충전에서 쓰고 남은 만큼만 환불합니다', '환불 탭', '[환불하기]', '소각은 되돌릴 수 없습니다', '오늘 충전 한도는 다시 늘어나지 않습니다', '3영업일 안에 처리하는 것을 목표로 합니다', '테스트 결제', '실제 돈은 나가지 않습니다', 'href="/refund.html"']) {
    assert.ok(text.includes(phrase), phrase);
  }
  // 정책에 없는 약속이나 재 보지 않은 숫자는 쓰지 않는다
  assert.doesNotMatch(text, /부분 환불|수수료|15~30초|1 KRWS/);
});

test('환불 안내 상자의 말이 환불정책 페이지에도 그대로 있다', () => {
  const refund = readPublic('refund.html');
  for (const phrase of ['7일', '청약철회 기간', '남은 KRWS는 환불할 수 있어요', '그 충전에서 쓰고 남은 만큼만 환불합니다', '소각은 되돌릴 수 없습니다', '오늘 충전 한도는 다시 늘어나지 않습니다', '3영업일 안에 처리하는 것을 목표로 합니다', '테스트 결제라 보통 바로 끝납니다']) {
    assert.ok(refund.includes(phrase), phrase);
  }
});

test('결제 버튼: 동의 칸을 체크하기 전에는 꺼 두고, 주문 요청에 agree 를 실어 보낸다', () => {
  const checkout = readPublic('checkout.js');
  // 모의 결제와 토스 결제는 같은 버튼 하나를 쓴다. 버튼 상태를 정하는 한 곳에서 동의 칸을 본다.
  assert.match(checkout, /\$\('#pay'\)\.disabled = [^\n]*!\$\('#agree'\)\.checked/);
  assert.match(checkout, /\$\('#agree'\)\.onchange = drawPay/);
  assert.match(checkout, /post\('\/api\/orders', \{ amount, trial: trialOf\(\), agree: true \}\)/);
  // 금액을 바꿔도 체크는 풀지 않는다
  assert.doesNotMatch(checkout, /#agree'\)\.checked = false/);
  const amount = readPublic('amount.js');
  assert.ok(!/pay\.disabled = false/.test(amount) && !/#pay'\)\.disabled = false/.test(amount), '금액 칸이 동의 없이 버튼을 켜면 안 된다');
});
