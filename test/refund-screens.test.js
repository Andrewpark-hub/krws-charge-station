// 환불 화면 규칙, 단계 칸, 영수증, 배지 스타일 시험
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withdrawInfo, withdrawText, refundStepStates } from '../public/rules.js';
import { trackOrder } from '../public/steps.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const readPublic = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');

// 브라우저 없이 steps.js 의 trackOrder 를 돌리기 위한 가짜 단계 칸
function makeFakePanel() {
  const makeStep = () => {
    const stepNodes = {};
    return {
      textContent: '', className: '', hidden: false,
      querySelector: sel => (stepNodes[sel] ??= { textContent: '', replaceChildren(...items) { this.textContent = items.join(''); } }),
    };
  };
  const cache = {};
  const burnNodes = [{ hidden: true }, { hidden: true, replaceChildren() {} }];
  return {
    isConnected: true,
    querySelector: sel => {
      if (!cache[sel]) {
        if (sel === '.steps') cache[sel] = { children: Array.from({ length: 5 }, makeStep) };
        else if (sel === '.refund-steps') cache[sel] = { children: Array.from({ length: 3 }, makeStep) };
        else if (sel === 'dd.burn') cache[sel] = burnNodes[1];
        else cache[sel] = {
          textContent: '', className: '', hidden: false, disabled: false, onclick: null,
          classList: { toggle() {} },
          replaceChildren() {},
        };
      }
      return cache[sel];
    },
    querySelectorAll: sel => (sel === '.burn' ? burnNodes : []),
  };
}

test('청약철회 기한 계산: refund_until 우선, 없으면 paid_at 또는 created_at + 7일', () => {
  const paid = '2026-12-17T05:00:00.000Z'; // 한국 시간 2026년 12월 17일 14:00
  const now = Date.parse(paid);

  // 1) refund_until 이 없을 때 paid_at + 7일로 계산한다
  const fromPaid = withdrawInfo({ paid_at: paid, created_at: '2026-12-16T05:00:00.000Z' }, now);
  assert.equal(fromPaid.open, true);
  assert.equal(fromPaid.dDay, 'D-7');
  assert.match(fromPaid.fullWhen, /2026년 12월 24일 14:00/);
  assert.equal(withdrawText({ paid_at: paid }, now), '청약철회 D-7, 12월 24일 14:00까지(한국 시간)');

  // 2) paid_at 도 없으면 created_at + 7일로 계산한다
  const fromCreated = withdrawInfo({ paid_at: null, created_at: paid }, now);
  assert.equal(fromCreated.dDay, 'D-7');
  assert.match(fromCreated.fullWhen, /2026년 12월 24일 14:00/);

  // 3) 서버가 내려준 refund_until 이 있으면 그 값을 우선 쓴다
  const customUntil = '2026-12-20T05:00:00.000Z';
  const fromServer = withdrawInfo({ refund_until: customUntil, paid_at: paid }, now);
  assert.equal(fromServer.dDay, 'D-3');
  assert.match(fromServer.fullWhen, /2026년 12월 20일 14:00/);
});

test('청약철회 경계: 6일 23시간, 7일, 8일, 한국 시간(KST) 자정 넘김', () => {
  const paid = Date.parse('2026-12-17T05:00:00.000Z'); // 한국 시간 12월 17일 14:00 -> 마감 12월 24일 14:00
  const order = { paid_at: new Date(paid).toISOString() };

  // 6일 23시간 경과(마감 1시간 전, 한국 12월 24일 13:00): 아직 기간 안이고 D-day 다
  const at6d23h = withdrawInfo(order, paid + 6 * DAY + 23 * HOUR);
  assert.equal(at6d23h.open, true);
  assert.equal(at6d23h.dDay, 'D-day');
  assert.equal(withdrawText(order, paid + 6 * DAY + 23 * HOUR), '청약철회 D-day, 12월 24일 14:00까지(한국 시간)');

  // 정확히 7일 경과(한국 12월 24일 14:00): 기간은 지났지만 환불 가능 문구로 바뀐다
  const at7d = withdrawInfo(order, paid + 7 * DAY);
  assert.equal(at7d.open, false);
  assert.equal(at7d.dDay, null);
  assert.equal(withdrawText(order, paid + 7 * DAY), '청약철회 기간은 지났지만 남은 KRWS는 환불할 수 있어요.');

  // 8일 경과(한국 12월 25일 14:00): 기간 지남 유지
  const at8d = withdrawInfo(order, paid + 8 * DAY);
  assert.equal(at8d.open, false);
  assert.equal(withdrawText(order, paid + 8 * DAY), '청약철회 기간은 지났지만 남은 KRWS는 환불할 수 있어요.');

  // 한국 시간 자정 넘김: 한국 12월 17일 23:30 결제(UTC 14:30)
  // UTC 날짜는 둘 다 12월 17일이지만, 한국 자정(UTC 15:00)을 넘기면 D-7 에서 D-6 으로 줄어든다
  const nightOrder = { paid_at: '2026-12-17T14:30:00.000Z' };
  assert.equal(withdrawInfo(nightOrder, Date.parse('2026-12-17T14:59:00.000Z')).dDay, 'D-7'); // 한국 17일 23:59
  assert.equal(withdrawInfo(nightOrder, Date.parse('2026-12-17T15:01:00.000Z')).dDay, 'D-6'); // 한국 18일 00:01
  // UTC 자정(한국 18일 오전 9시)을 넘길 때는 날짜가 그대로라 D-6 이 유지된다
  assert.equal(withdrawInfo(nightOrder, Date.parse('2026-12-18T00:05:00.000Z')).dDay, 'D-6');
});

test('환불 3단계 상태: 결제 취소에서 멈춘 burned 와 refund_stuck 은 빈 원 대신 멈춤(fail)으로 표시한다', () => {
  assert.deepEqual(refundStepStates({ status: 'issued' }, true).map(s => s.state), ['now', '', '']);
  assert.deepEqual(refundStepStates({ status: 'redeeming' }, true).map(s => s.state), ['ok', 'now', '']);
  assert.deepEqual(refundStepStates({ status: 'redeeming' }, false).map(s => s.state), ['ok', 'fail', '']);
  assert.deepEqual(refundStepStates({ status: 'burned' }, true).map(s => s.state), ['ok', 'ok', 'now']);

  const burnedStopped = refundStepStates({ status: 'burned' }, false);
  assert.deepEqual(burnedStopped.map(s => s.state), ['ok', 'ok', 'fail']);
  assert.equal(burnedStopped[2].word, '멈춤');

  const permanentStuck = refundStepStates({ status: 'refund_stuck' }, true);
  assert.deepEqual(permanentStuck.map(s => s.state), ['ok', 'ok', 'fail']);
  assert.equal(permanentStuck[2].word, '멈춤');

  assert.deepEqual(refundStepStates({ status: 'refunded' }, false).map(s => s.state), ['ok', 'ok', 'ok']);
});

test('단계 칸(steps.js): 충전 완료 시 청약철회 안내를 띄우고, 환불 뒤 refresh 하면 환불 단계로 바뀌며 시험 버튼을 숨긴다', async t => {
  globalThis.document = {
    createElement: tag => ({ tagName: tag, textContent: '', href: '', target: '', rel: '', append() {} }),
  };
  t.after(() => { delete globalThis.document; });

  let currentOrder = {
    order_id: 'krws_screen_1',
    status: 'issued',
    amount: 30000,
    balance_before: 0,
    balance_after: 30000,
    issue_tx: '0x' + 'a'.repeat(64),
    paid_at: '2026-12-17T05:00:00.000Z',
    issued_at: '2026-12-17T05:00:10.000Z',
    steps: [
      { name: '결제 승인', ok: true, text: '30,000원 승인' },
      { name: '준비금 확인', ok: true, text: '준비금 확인' },
      { name: 'KRWS 발행', ok: true, text: '발행 완료' },
      { name: '잔액 반영', ok: true, text: '0 → 30,000 KRWS' },
    ],
  };

  t.mock.method(globalThis, 'fetch', async url => {
    if (url !== '/api/confirm') return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ order: currentOrder, repeated: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  const root = makeFakePanel();
  const config = { chainId: 31337, dailyLimit: 1e8 };
  await trackOrder(root, config, { orderId: 'krws_screen_1', paymentKey: 'mock_krws_screen_1', amount: 30000 });

  // 1) issued 상태: 청약철회 안내와 주문번호, 환불 버튼, 다시 요청 시험 버튼이 보인다
  assert.match(root.querySelector('.title').textContent, /30,000 KRWS 충전을 완료했습니다/);
  assert.equal(root.querySelector('.withdraw-guide').hidden, false);
  assert.match(root.querySelector('.withdraw-deadline').textContent, /2026년 12월 24일 14:00까지\(D-/);
  assert.equal(root.querySelector('.withdraw-order').textContent, 'krws_screen_1');
  assert.equal(root.querySelector('.to-refund').hidden, false);
  assert.equal(root.querySelector('.refund-progress').hidden, true);
  assert.equal(root.querySelector('.repeat').hidden, false);

  // 2) 오른쪽 환불 탭에서 환불이 끝난 뒤 가운데 #order-pane 의 root.refresh() 를 부른 경우
  currentOrder = {
    ...currentOrder,
    status: 'refunded',
    redeem_tx: '0x' + 'b'.repeat(64),
    burned_at: '2026-12-17T05:05:00.000Z',
    refunded_at: '2026-12-17T05:05:03.000Z',
  };
  await root.refresh();

  assert.equal(root.querySelector('.title').textContent, '환불한 주문입니다');
  assert.equal(root.querySelector('.gain').hidden, true);
  assert.equal(root.querySelector('.to-refund').hidden, true);
  assert.equal(root.querySelector('.withdraw-guide').hidden, true);
  assert.equal(root.querySelector('.refund-progress').hidden, false);
  const rSteps = root.querySelector('.refund-steps').children;
  assert.deepEqual(rSteps.map(s => s.className), ['ok', 'ok', 'ok']);
  assert.match(rSteps[1].querySelector('p').textContent, /소각 확인 시각: 2026년 12월 17일 14:05:00/);
  assert.match(rSteps[2].querySelector('p').textContent, /30,000원 결제 취소 완료 \(2026년 12월 17일 14:05:03\)/);
  assert.equal(root.querySelector('.repeat').hidden, true);
  assert.equal(root.querySelector('.repeat-hint').hidden, true);

  // 3) 결제 취소 단계에서 멈춘 상태(burned): 3번째 단계가 fail 이고 다음 행동 안내와 이어서 하기 버튼이 열린다
  currentOrder = { ...currentOrder, status: 'burned', refunded_at: null };
  await root.refresh();
  assert.deepEqual(rSteps.map(s => s.className), ['ok', 'ok', 'fail']);
  assert.equal(root.querySelector('.stuck-guide').hidden, false);
  assert.equal(root.querySelector('.resume-refund').hidden, false);
  assert.equal(root.querySelector('.repeat').hidden, true);
});

test('화면 마크업과 스크립트: 정책·고객센터 링크, 영수증 refunded_at, KYC 비활성화, loadFeed 동기화, 환불 배지 색', () => {
  const stepsJs = readPublic('steps.js');
  const checkoutJs = readPublic('checkout.js');
  const resultHtml = readPublic('result.html');
  const resultJs = readPublic('result.js');
  const css = readPublic('style.css');

  // 충전 완료 칸 청약철회 안내에 환불정책과 고객센터 링크가 들어 있다
  assert.match(stepsJs, /href="\/refund\.html"/);
  assert.match(stepsJs, /href="\/support\.html"/);

  // 환불 탭: 연도 표시, KYC 해제 시 버튼 disabled + 이유 한 줄, 환불 후 loadFeed 및 orderPanel.refresh 호출
  assert.match(checkoutJs, /year:\s*'numeric'/);
  assert.match(checkoutJs, /disabled:\s*kycBlocked/);
  assert.match(checkoutJs, /kyc-reason/);
  assert.match(checkoutJs, /loadFeed\(\)/);
  assert.match(checkoutJs, /orderPanel\.refresh\(\)/);

  // 영수증(result.html, result.js): 소각 확인 시각과 환불 완료 시각(refunded_at)을 표시한다
  assert.match(resultHtml, /id="r-burned"/);
  assert.match(resultHtml, /id="r-refunded"/);
  assert.match(resultJs, /order\.refunded_at/);

  // 내역 배지(.tag.refunded)에 구분되는 파란 계열 색이 지정되어 있다
  assert.match(css, /\.tag\.refunded\s*\{[^}]*--color-down/);
});
