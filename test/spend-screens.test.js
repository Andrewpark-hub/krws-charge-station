// 사용 탭과 환불 확인 칸의 문구, 환불정책 문서를 본다. 화면 규칙(public/rules.js)은 그대로 불러서 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { leftOf, refundText, spentText, spendProblem } from '../public/rules.js';
import { ordersCsv } from '../lib/csv.js';

const readPublic = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');

test('환불 확인 칸: 환불될 금액을 "충전 M원 중 사용 K원 제외"로 보여 준다', () => {
  const order = { amount: 30000, spent: 10000, status: 'issued' };
  assert.equal(leftOf(order), 20000);
  assert.equal(refundText(order), '환불될 금액 20,000원 (충전 30,000원 중 사용 10,000원 제외)');
  // 하나도 안 쓴 충전은 전액이다. spent 칸이 없는 예전 응답도 0 으로 본다.
  assert.equal(refundText({ amount: 10000, spent: 0 }), '환불될 금액 10,000원 (충전 10,000원 중 사용 0원 제외)');
  assert.equal(refundText({ amount: 10000 }), '환불될 금액 10,000원 (충전 10,000원 중 사용 0원 제외)');
});

test('환불 확인 칸: 금액 입력칸은 없고, 소각 버튼에는 남은 금액이 적힌다', () => {
  const checkout = readPublic('checkout.js');
  assert.match(checkout, /className: 'sub refund-amount', textContent: refundText\(order\)/);
  assert.match(checkout, /\$\{num\(leftOf\(order\)\)\} KRWS 소각하고 환불/);
  // 확인 칸을 만드는 부분에 input 이 없다. 고르는 것은 환불 사유(select)뿐이다.
  const box = checkout.slice(checkout.indexOf('// 확인 칸.'), checkout.indexOf('// 토스가 취소를 거절해서 멈춘 주문.'));
  assert.ok(box.length > 0);
  assert.doesNotMatch(box, /el\('input'/);
  // 다 쓴 충전은 버튼 대신 안내만 보인다
  assert.match(checkout, /const usedUp = order\.status === 'issued' && leftOf\(order\) === 0/);
  assert.ok(checkout.includes('이 충전은 모두 사용했어요. 환불할 KRWS가 남아 있지 않습니다.'));
});

test('주문 줄: 쓴 적이 있는 충전에만 쓴 금액과 남은 금액을 붙인다', () => {
  assert.equal(spentText({ amount: 30000, spent: 0, status: 'issued' }), '');
  assert.equal(spentText({ amount: 30000, spent: 10000, status: 'issued' }), '시연 사용 10,000 KRWS, 남은 20,000 KRWS');
  assert.equal(spentText({ amount: 30000, spent: 10000, status: 'refunded', refund_amount: 20000 }), '시연 사용 10,000 KRWS를 빼고 20,000원 환불');
  assert.equal(spentText({ amount: 30000, spent: 10000, status: 'burned', refund_amount: 20000 }), '시연 사용 10,000 KRWS');
});

test('사용 탭: 입력한 금액이 1,000 단위가 아니거나 남은 KRWS 보다 많으면 이유를 알려 준다', () => {
  assert.equal(spendProblem(10000, 20000), '');
  assert.equal(spendProblem(20000, 20000), '');
  assert.equal(spendProblem(21000, 20000), '남은 KRWS는 20,000개예요. 그보다 많이 쓸 수 없어요.');
  for (const amount of [0, 500, 1500, -1000, NaN, 1000.5]) assert.equal(spendProblem(amount, 20000), '1,000 KRWS 단위로 입력하세요.', String(amount));
  assert.equal(spendProblem(1000, 0), '남은 KRWS는 0개예요. 그보다 많이 쓸 수 없어요.');
});

test('사용 탭: 시연용 사용이라는 말이 늘 보이고, 버튼과 완료 문구에도 시연이라고 적는다', () => {
  const html = readPublic('index.html');
  const view = html.slice(html.indexOf('id="view-spend"'), html.indexOf('id="view-refund"'));
  assert.ok(view.includes('시연용 사용입니다. 실제 가맹점 결제가 아니고, 쓴 만큼의 KRWS를 시연용 지갑에서 소각합니다.'));
  assert.match(view, /<button class="primary" id="spend" disabled>시연 가맹점에서 쓰기<\/button>/);
  assert.match(view, /<input id="spend-amount" type="number"[^>]*step="1000"/);
  for (const phrase of ['오래된 충전부터 차례로 씁니다', '쓴 KRWS는 환불되지 않습니다', '다른 사람의 KRWS는 쓸 수 없습니다']) assert.ok(view.includes(phrase), phrase);
  // 탭과 위 메뉴에 사용이 있다
  assert.match(html, /<button role="tab" id="tab-spend"[^>]*aria-controls="view-spend"[^>]*data-tab="spend">사용<\/button>/);
  assert.match(html, /<a href="#panel" data-tab="spend">사용<\/a>/);
  const spend = readPublic('spend.js');
  assert.ok(spend.includes('KRWS 시연 가맹점에서 쓰기'));
  assert.ok(spend.includes("post('/api/spend', { spendId, amount: value })"));
  // 최근 목록에서는 충전, 환불과 구분해서 사용이라고 적는다
  assert.match(readPublic('feed.js'), /const kinds = \{ issue: '충전', redeem: '환불', spend: '사용' \}/);
});

test('환불정책 v2: "쓰고 남은 만큼 환불"로 바뀌었고, 일부 환불이 없다는 문장은 없다', () => {
  const refund = readPublic('refund.html');
  assert.match(refund, /버전 v2 · 시행일 2026년 12월 17일/);
  assert.ok(refund.includes('KRWS를 썼으면 그 충전에서 쓰고 남은 만큼만 환불합니다.'));
  assert.ok(refund.includes('환불될 금액 ○원 (충전 ○원 중 사용 ○원 제외)'));
  assert.ok(refund.includes('환불은 충전 한 건(주문 한 건) 단위로 합니다. 한 주문에 환불은 한 번입니다.'));
  assert.doesNotMatch(refund, /아직 없고|항상 주문 금액 전체를 환불/);
  const terms = readPublic('terms.html');
  assert.ok(terms.includes('KRWS를 썼으면 그 충전에서 쓰고 남은 만큼만 환불합니다.'));
  assert.ok(terms.includes('시연용 기능입니다'));
  // 결제 전 안내와 환불 탭 유의사항에도 같은 말이 있다
  const html = readPublic('index.html');
  assert.equal(html.split('그 충전에서 쓰고 남은 만큼만 환불합니다').length - 1, 2);
});

test('CSV: 쓴 금액과 환불 금액 칸이 맨 뒤에 붙는다', () => {
  const lines = ordersCsv([{ order_id: 'krws_1', amount: 30000, status: 'refunded', spent: 10000, refund_amount: 20000 }]).trim().split('\r\n');
  assert.ok(lines[0].endsWith('소각 트랜잭션,쓴 금액(KRWS),환불 금액(원)'));
  assert.ok(lines[1].endsWith(',10000,20000'));
});
