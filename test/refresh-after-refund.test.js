// 사용과 환불이 끝난 직후 화면이 바로 바뀌는지 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, charge, refund, spend } from './helper.js';

const readPublic = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');

test('활동 기록: fresh=1 이면 5초 기억을 건너뛰고 방금 환불한 것까지 준다', async t => {
  const { api } = await startApp(t);
  const first = await charge(api);
  assert.equal((await api('/api/activity')).data.total, 10000); // 5초 기억이 생긴다
  await refund(api, first.orderId);
  assert.equal((await api('/api/activity')).data.total, 10000, '그냥 부르면 기억해 둔 값');
  assert.equal((await api('/api/activity?fresh=1')).data.total, 0);
  assert.equal((await api('/api/activity')).data.total, 0, '새로 읽은 값이 기억으로 남는다');
});

test('사용 직후: 내역 요약의 사용 합계가 바로 늘어 있다', async t => {
  const { api } = await startApp(t);
  await charge(api);
  await spend(api, 3000);
  const { mine } = (await api('/api/orders')).data;
  assert.equal(mine.spent, 3000);
});

// 브라우저 없이 발행량 비교 칸만 확인하려고 문서를 흉내 낸다
test('발행량 비교: 환불이나 사용이 진행 중일 때는 경고 대신 처리 중이라고 보여 준다', async () => {
  const notes = {};
  const node = id => notes[id] ??= {
    hidden: false, textContent: '', classList: { toggle(_name, on) { node(id).error = on; } },
    replaceChildren() {}, cloneNode() { return { childNodes: [] }; }, setAttribute() {}, dataset: {},
  };
  globalThis.document = { querySelector: selector => node(selector), querySelectorAll: () => [] };
  const { setTotalSupply, setSupply, setPending } = await import('../public/chart.js');
  setSupply([], Date.now(), 60000); // 충전 기록 합계 60,000
  setTotalSupply(67000);            // 체인 67,000
  assert.equal(node('#supply-compare').error, true, '진행 중인 일이 없으면 경고');
  setPending('refund', true);
  assert.equal(node('#supply-compare').error, false);
  assert.match(node('#supply-compare').textContent, /처리하는 중/);
  setPending('refund', false);
  setPending('spend', true);
  assert.match(node('#supply-compare').textContent, /처리하는 중/);
  setPending('spend', false);
  assert.equal(node('#supply-compare').error, true);
  delete globalThis.document;
});

test('화면 코드: 사용과 환불이 끝나면 요약, 잔액, 발행량 비교, 가운데 패널을 바로 다시 불러온다', () => {
  const spendJs = readPublic('spend.js');
  // 200 이면 목록을 다시 읽기 전에 changed(요약, 잔액, 최근 목록 새로 읽기)를 먼저 부른다
  assert.ok(spendJs.indexOf("if (last.status === 200) changed();") < spendJs.indexOf('await reload()'));
  const checkout = readPublic('checkout.js');
  const refundFn = checkout.slice(checkout.indexOf('async function refund('));
  assert.match(refundFn, /orderPanel\.refresh\(\)/);
  assert.match(refundFn, /loadOrders\(\)/);
  assert.match(refundFn, /loadFeed\(\)/);
  // 환불로 넘어간 주문이면 가운데 패널의 환불 버튼을 숨긴다
  assert.match(checkout, /shown\.status !== 'issued'\) orderPanel\.querySelector\('\.to-refund'\)\.hidden = true/);
  assert.match(readPublic('feed.js'), /\/api\/activity' \+ \(fresh \? '\?fresh=1' : ''\)/);
});
