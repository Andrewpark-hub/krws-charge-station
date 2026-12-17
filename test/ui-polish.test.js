import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bindTapeToggle } from '../public/ticker.js';
import { findMetaMask, watchKrws, appendWatchButton } from '../public/wallet.js';
import { toggleLimitConfirm, clearLimitConfirm, hasLimitConfirm } from '../public/limit-confirm.js';

const readPublic = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');

// 브라우저 없이 단추와 확인 칸을 시험하기 위한 간단한 가짜 DOM 요소
function fakeDoc() {
  function makeNode(tag) {
    const classes = new Set();
    const attrs = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      textContent: '',
      disabled: false,
      hidden: false,
      onclick: null,
      parentElement: null,
      children: [],
      get isConnected() {
        return Boolean(this.parentElement);
      },
      set className(value) {
        classes.clear();
        for (const one of String(value).split(/\s+/).filter(Boolean)) classes.add(one);
      },
      get className() {
        return [...classes].join(' ');
      },
      classList: {
        contains: name => classes.has(name),
        toggle: name => (classes.has(name) ? (classes.delete(name), false) : (classes.add(name), true)),
      },
      setAttribute: (name, value) => attrs.set(name, String(value)),
      getAttribute: name => attrs.get(name) ?? null,
      append(...items) {
        for (const item of items) {
          if (typeof item === 'object' && item !== null) item.parentElement = node;
          node.children.push(item);
        }
      },
      remove() {
        if (!node.parentElement) return;
        node.parentElement.children = node.parentElement.children.filter(child => child !== node);
        node.parentElement = null;
      },
    };
    return node;
  }
  return { createElement: makeNode };
}

test('모바일 시세 띠: 좁은 화면에서는 기본으로 접고 멈추며, 단추로 펴고 숨길 수 있다', () => {
  const doc = fakeDoc();
  const strip = doc.createElement('div');
  const tape = doc.createElement('ul');
  const toggle = doc.createElement('button');
  let onChange = null;
  const narrow = {
    matches: true,
    addEventListener: (_type, fn) => { onChange = fn; },
  };

  bindTapeToggle(strip, tape, toggle, narrow);
  assert.equal(strip.classList.contains('tape-open'), false);
  assert.equal(toggle.textContent, '시세 띠 보기');
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');

  toggle.onclick();
  assert.equal(strip.classList.contains('tape-open'), true);
  assert.equal(toggle.textContent, '시세 띠 숨기기');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');

  // 화면이 넓어지면 데스크톱용 멈춤 단추 문구로 바뀐다
  narrow.matches = false;
  onChange();
  assert.equal(toggle.textContent, '시세 띠 멈춤');
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');

  toggle.onclick();
  assert.equal(tape.classList.contains('paused'), true);
  assert.equal(toggle.textContent, '시세 띠 다시 흐르게');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');

  const css = readPublic('style.css');
  const mobileBlock = css.slice(css.indexOf('@media (max-width: 759px)'));
  assert.match(mobileBlock, /\.tape\s*\{[^}]*display:\s*none/);
  assert.match(mobileBlock, /\.tape-track\s*\{[^}]*animation-play-state:\s*paused/);
});

test('화면 마크업과 스타일: 시연 도구 메뉴 이름, 로그인 입구 폭 제한, 로딩 skeleton 을 갖춘다', () => {
  const html = readPublic('index.html');
  const css = readPublic('style.css');

  // (b) "예외" 대신 뜻이 보이는 "시연 도구"
  assert.match(html, /id="menu-demo"[^>]*>시연 도구<\/a>/);
  assert.doesNotMatch(html, /id="menu-demo"[^>]*>예외<\/a>/);

  // (d) 데스크톱 로그인 입구 카드 폭 제한과 가운데 정렬
  const desktopBlock = css.slice(css.indexOf('@media (min-width: 760px)'), css.indexOf('@media (min-width: 1080px)'));
  assert.match(desktopBlock, /\.gate\s*\{[^}]*max-width:\s*920px;[^}]*margin:\s*[^;]*auto/);

  // (e) 초기 로딩 구간 세 곳에 skeleton 과 화면 낭독기용 글자가 함께 들어 있다
  assert.match(html, /id="loading"[^>]*>[\s\S]*?visually-hidden">불러오는 중입니다\.<\/span>[\s\S]*?class="skeleton/);
  assert.match(html, /id="feed-rows"><tr><td[^>]*class="skeleton-cell"[\s\S]*?class="skeleton"/);
  assert.match(html, /id="history"><li class="skeleton-item">[\s\S]*?class="skeleton/);
  assert.match(css, /\.skeleton\s*\{/);
  assert.match(css, /\.skeleton-title\s*\{/);
  assert.match(css, /\.skeleton-short\s*\{/);
  const reducedMotion = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reducedMotion, /\.skeleton[^{]*\{[^}]*animation:\s*none/);
});

test('시연 한도 채우기 확인 칸: 브라우저 confirm() 대신 자체 확인 칸으로 묻고 취소할 수 있다', () => {
  const checkoutJs = readPublic('checkout.js');
  assert.doesNotMatch(checkoutJs, /\bconfirm\s*\(/);

  const doc = fakeDoc();
  const row = doc.createElement('li');
  const button = doc.createElement('button');
  button.textContent = '오늘 한도 채우기';
  row.append(button);

  let confirmed = 0;
  // 첫 클릭에는 바로 실행하지 않고 확인 칸만 연다
  toggleLimitConfirm(button, () => { confirmed++; }, doc);
  assert.equal(confirmed, 0);
  assert.equal(hasLimitConfirm(), true);
  assert.equal(button.textContent, '취소');
  assert.equal(row.children.length, 2);
  const box = row.children[1];
  assert.equal(box.id, 'limit-confirm');
  assert.match(box.children[0].textContent, /오전 9시까지 충전이 막힙니다/);

  // 원래 자리(취소)를 다시 누르면 실행하지 않고 닫는다
  toggleLimitConfirm(button, () => { confirmed++; }, doc);
  assert.equal(confirmed, 0);
  assert.equal(hasLimitConfirm(), false);
  assert.equal(button.textContent, '오늘 한도 채우기');
  assert.equal(row.children.length, 1);

  // 다시 열고 확인 단추를 누르면 그때 한 번만 실행하고 칸을 닫는다
  toggleLimitConfirm(button, () => { confirmed++; }, doc);
  const goButton = row.children[1].children[1];
  assert.equal(goButton.textContent, '한도 채우기');
  goButton.onclick();
  assert.equal(confirmed, 1);
  assert.equal(hasLimitConfirm(), false);
  clearLimitConfirm();
});

test('메타마스크 토큰 추가: 메타마스크가 없으면 단추를 숨기고, 있으면 체인 전환 뒤 KRWS 를 추가한다', async () => {
  const doc = fakeDoc();
  const config = { chainId: 11155111, contract: '0x1234567890abcdef1234567890abcdef12345678' };

  // 메타마스크가 없거나 isMetaMask 가 아니면 숨긴다
  assert.equal(findMetaMask(undefined), null);
  assert.equal(findMetaMask({ isMetaMask: false, request: async () => {} }), null);
  const emptyWallet = doc.createElement('p');
  const hiddenButton = appendWatchButton(emptyWallet, config, undefined, doc);
  assert.equal(hiddenButton.hidden, true);

  // 여러 지갑 확장 프로그램이 겹쳐 providers 배열에 들어 있는 경우도 찾는다
  const calls = [];
  let chainHex = '0x1';
  const metamask = {
    isMetaMask: true,
    request: async req => {
      calls.push(req);
      if (req.method === 'eth_chainId') return chainHex;
      if (req.method === 'wallet_switchEthereumChain') {
        chainHex = req.params[0].chainId;
        return null;
      }
      if (req.method === 'wallet_watchAsset') return true;
      return null;
    },
  };
  assert.equal(findMetaMask({ providers: [{ isMetaMask: false }, metamask] }), metamask);

  // 다른 네트워크에 있으면 Sepolia(0xaa36a7)로 먼저 바꾼 뒤 wallet_watchAsset 을 부른다
  const added = await watchKrws(metamask, config, 'https://krws-charge-station.vercel.app');
  assert.equal(added, true);
  assert.deepEqual(calls, [
    { method: 'eth_chainId' },
    { method: 'wallet_switchEthereumChain', params: [{ chainId: '0xaa36a7' }] },
    {
      method: 'wallet_watchAsset',
      params: {
        type: 'ERC20',
        options: {
          address: config.contract,
          symbol: 'KRWS',
          decimals: 0,
          image: 'https://krws-charge-station.vercel.app/logo.png',
        },
      },
    },
  ]);

  // 로컬 http 주소에서는 image 를 빼고 보내고, 단추를 누르면 문구가 바뀐다
  calls.length = 0;
  const walletNode = doc.createElement('p');
  const button = appendWatchButton(walletNode, config, metamask, doc);
  assert.equal(button.hidden, false);
  assert.equal(button.textContent, '메타마스크에 KRWS 추가');
  await button.onclick();
  assert.equal(button.textContent, 'KRWS 추가됨');
  assert.equal(button.disabled, false);
  assert.equal(calls.at(-1).params.options.image, undefined);

  // 등록되지 않은 체인 오류(4902)는 안내 문구를 보여 주고, 사용자 취소(4001)는 조용히 넘긴다
  const failProvider = code => ({
    isMetaMask: true,
    request: async () => { throw Object.assign(new Error('rpc error'), { code }); },
  });
  const missingChainWallet = doc.createElement('p');
  const missingBtn = appendWatchButton(missingChainWallet, config, failProvider(4902), doc);
  await missingBtn.onclick();
  assert.match(missingChainWallet.children[1].textContent, /네트워크가 등록돼 있지 않습니다/);

  const cancelWallet = doc.createElement('p');
  const cancelBtn = appendWatchButton(cancelWallet, config, failProvider(4001), doc);
  await cancelBtn.onclick();
  assert.equal(cancelWallet.children[1].textContent, '');
});
