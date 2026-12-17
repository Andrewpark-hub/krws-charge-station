// 단계 칸(steps.js) 테스트. 브라우저 없이 돌리려고 칸을 흉내 낸 가짜 객체와 가짜 fetch 를 쓴다.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { trackOrder } from '../public/steps.js';

// 칸 하나. 글자, 숨김, 클래스 정도만 흉내 낸다.
function fakeNode() {
  const cache = {};
  return {
    textContent: '', className: '', hidden: false, disabled: false, onclick: null,
    classList: { toggle() {} },
    replaceChildren() {},
    querySelector: selector => (cache[selector] ??= fakeNode()),
    querySelectorAll: () => [],
  };
}

// 단계 칸 전체. 같은 선택자는 항상 같은 칸을 돌려준다. 단계 줄은 다섯 개다.
function fakePanel() {
  const cache = {};
  const root = {
    isConnected: true,
    querySelector: selector => {
      if (!cache[selector]) {
        cache[selector] = selector === '.steps'
          ? { children: Array.from({ length: 5 }, () => fakeNode()) }
          : fakeNode();
      }
      return cache[selector];
    },
    querySelectorAll: () => [],
  };
  return root;
}

const config = { chainId: 31337, dailyLimit: 1e9 };
const body = { orderId: 'krws_test', paymentKey: 'mock_krws_test', amount: 10000 };

// /api/confirm 응답 하나를 돌려주는 가짜 fetch
function stubConfirm(t, replies) {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    // 체인 상태를 읽는 요청(/api/status)은 세지 않고 빈 값만 돌려준다
    if (url !== '/api/confirm') return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    const { status, json } = typeof replies === 'function' ? replies(calls) : replies;
    calls++;
    return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  });
  return () => calls;
}

test('차트로 돌아가기로 칸을 닫으면 요청을 더 보내지 않고 타이머도 멈춘다', async t => {
  // 블록 확인을 기다리는 주문(paid)을 흉내 낸다. 계속 진행해야 하는 상태라서 닫지 않으면 다시 묻는다.
  const calls = stubConfirm(t, () => ({ status: 200, json: { order: { status: 'paid', order_id: 'krws_test', amount: 10000, steps: [] } } }));
  const timers = [];
  t.mock.method(globalThis, 'setInterval', fn => { timers.push(fn); return timers.length; });
  const cleared = [];
  t.mock.method(globalThis, 'clearInterval', id => cleared.push(id));

  const root = fakePanel();
  const done = trackOrder(root, config, body);
  // 첫 응답이 온 뒤 사용자가 칸을 닫는다. 단계 칸은 화면에서 떨어져 나간다.
  await new Promise(resolve => setTimeout(resolve, 100));
  root.isConnected = false;
  await done;

  assert.equal(calls(), 1, '닫은 뒤에는 /api/confirm 을 다시 보내지 않는다');
  assert.equal(timers.length, 1);
  cleared.length = 0;
  timers[0](); // 닫힌 칸에서 타이머가 한 번 돌면 스스로 멈춘다
  assert.deepEqual(cleared, [1]);
});

test('끝난 주문을 다시 열면 누르지 않아도 이미 끝난 주문이라는 안내를 보여 준다', async t => {
  stubConfirm(t, { status: 200, json: { order: { status: 'issued', order_id: 'krws_test', amount: 10000, steps: [] }, repeated: true } });
  const root = fakePanel();
  await trackOrder(root, config, body);
  assert.equal(root.querySelector('.note').textContent, '이미 끝난 주문입니다. 다시 결제하거나 발행하지 않았습니다.');
});
