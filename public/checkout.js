// 충전 화면. 로그인, 금액 고르기, 결제창 열기, 충전 내역과 환불, 시연용 스위치
import { get, post, follow, sleep, num, short, shortHash, txLink, say, arrowTabs } from './api.js';
import { setupAdvisor } from './ask.js';
import { setupPrices } from './ticker.js';
import { setupChart, tick, setTotalSupply, setPending } from './chart.js';
import { setupFeed, load as loadFeed } from './feed.js';
import { stepsPanel, showUnpaid, trackOrder } from './steps.js';
import { setupGate, askConsent } from './gate.js';
import { trialOf, trialNote, setupTrial } from './demo.js';
import { setupAmount, clearCustom, badCustom } from './amount.js';
import { setupHistory } from './history.js';
import { setupSpend } from './spend.js';
import { refundStuck, stuckOrders, chargeBlock, blockHelp, tossMessage, withdrawText, refundStepStates, leftOf, refundText, spentText } from './rules.js';
import { appendWatchButton } from './wallet.js';
import { toggleLimitConfirm, clearLimitConfirm, hasLimitConfirm } from './limit-confirm.js';

const $ = selector => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const labels = {
  paid: '결제 승인, 발행 전', issuing: '발행 확인 중', issued: '충전 완료', rejected: '결제 거절',
  failed: '발행 실패, 결제 취소 중', canceled: '발행 실패, 결제 취소 완료',
  redeeming: '환불 중', burned: '환불 중', refunded: '환불 완료', refund_stuck: '환불 멈춤, 문의 필요',
};
const refunding = ['issued', 'redeeming', 'burned']; // 환불이 아직 안 끝난 상태
const demoKey = new URLSearchParams(location.search).get('demo');
let config, status, amount, mock, local, refreshToday;
let orders = [];
let historyTab; // 내역 탭(history.js). 브라우저의 history 와 이름이 겹치지 않게 한다
let spendTab;   // 사용 탭(spend.js)
const running = {}; // 지금 환불을 진행 중인 주문번호
let confirming = null; // 환불 확인을 기다리는 주문번호
let reason = ''; // 환불 확인 칸에서 고른 사유. 비어 있으면 고르지 않은 것이다
const messages = {}; // 주문번호별 환불 결과 문구
let payReady = false; // 결제위젯이 뜨고 충전할 수 있는 회원이면 참
let paying = false;   // 주문을 만들고 결제창을 여는 중이면 참
// 결제를 마치고 돌아온 주문이면 가운데 칸에서 진행 중이라 위쪽 알림 배너에서는 뺀다
let tracking = new URLSearchParams(location.search).get('orderId');
let orderPanel = null; // 가운데에 열려 있는 단계 칸(stepsPanel)

async function init() {
  // 로그인 안 했으면 로그인 입구만 보여 준다.
  const me = await get('/api/me');
  if (!me.user) return setupGate(me);
  // 카카오로 처음 들어왔거나 약관이 바뀐 사람은 동의 칸부터 본다. 동의하지 않고 넘어가도 환불과 내역은 쓸 수 있다.
  if (me.needs_consent) me.needs_consent = !await askConsent();
  $('#who').textContent = me.user.nickname;
  $('#menu').hidden = $('#account').hidden = $('#strip').hidden = $('#skip').hidden = false;
  $('#logout').onclick = async () => {
    await post('/api/auth/logout', {});
    location.assign('/');
  };

  config = await get('/api/config');
  mock = config.mode === 'mock';
  local = config.chainId === 31337;
  $('#mode').textContent = mock ? '모의 결제' : '토스 테스트 결제';
  $('#method-text').textContent = mock ? '모의 결제. 결제창 없이 바로 승인되고 실제 돈은 나가지 않습니다.' : '토스페이먼츠 테스트 결제. 실제 돈은 나가지 않습니다.';
  const address = config.chainId === 11155111
    ? el('a', { href: 'https://sepolia.etherscan.io/address/' + config.user, target: '_blank', rel: 'noreferrer' }, el('code', { textContent: shortHash(config.user) }))
    : el('code', { textContent: shortHash(config.user) });
  $('#wallet').replaceChildren('시연용 지갑 ', address);
  appendWatchButton($('#wallet'), config);
  $('#info-network').textContent = local ? '로컬 연습 체인 (anvil)' : 'Sepolia 테스트넷';
  // 입금 정보. 금액은 서버가 정한 직접 입력 범위다.
  $('#info-min').textContent = num(config.minAmount) + '원';
  $('#info-max').textContent = num(config.maxAmount) + '원';
  $('#info-daily').textContent = short(config.dailyLimit) + ' KRWS (모든 사용자 합계)';

  // 사용 탭(시연용 "가맹점에서 쓰기"). 쓰고 나면 지갑 잔액, 충전마다 남은 금액, 최근 목록이 바뀌므로 새로 읽는다.
  // 탈퇴를 신청한 사람은 쓸 수 없다. 서버도 받지 않는다.
  spendTab = setupSpend(config, me.left ? '탈퇴를 신청한 계정이라 KRWS를 쓸 수 없습니다. 남은 충전은 환불할 수 있습니다.' : '', () => {
    loadStatus().catch(() => {});
    loadOrders().catch(() => {});
    loadFeed();
  });
  // 탭. 충전, 사용, 환불, 내역 중 하나만 보인다. 위 메뉴의 충전, 내역 링크도 같은 탭을 연다.
  for (const tab of document.querySelectorAll('[data-tab]')) tab.onclick = () => setTab(tab.dataset.tab);
  arrowTabs($('.panel .tabs'));
  // 충전하고 결과 화면에서 돌아와도 보던 탭이 그대로 열리게 한다. 탈퇴를 신청한 사람은 환불 탭부터 연다.
  setTab(me.left ? 'refund' : sessionStorage.getItem('tab') || 'charge');
  $('#left-note').hidden = !me.left;
  $('#no-consent-note').hidden = !me.needs_consent;

  // 충전 금액 버튼
  let widgets;
  // 금액을 정하면 표시와 결제창 금액을 바꾼다. button 은 눌린 빠른 버튼이고, 직접 입력이면 없다.
  function pick(value, button) {
    amount = value;
    for (const other of $('#amounts').children) {
      other.classList.toggle('on', other === button);
      other.setAttribute('aria-pressed', other === button);
    }
    if (button) clearCustom();
    $('#amount-value').textContent = num(amount);
    drawPay();
    if (widgets) widgets.setAmount({ currency: 'KRW', value: amount });
  }
  for (const value of config.amounts) {
    const button = el('button', { type: 'button', className: 'amount', textContent: value / 10000 + '만 원' });
    button.onclick = () => pick(value, button);
    $('#amounts').append(button);
  }
  refreshToday = setupAmount(config, value => pick(value), drawPay);
  refreshToday();
  $('#amounts').firstChild.click();
  $('#loading').hidden = true;
  $('#app').hidden = false;
  setupAdvisor(config.advisor);
  // 참고 시세, 차트, 최근 충전. 여기서 오류가 나도 충전 화면은 그대로 떠야 해서 따로 받는다.
  try {
    setupChart();
    setupPrices(tick);
    setupFeed(local);
  } catch {}

  $('#agree').onchange = drawPay;
  $('#pay').onclick = async () => {
    if (!$('#agree').checked) return;
    paying = true;
    drawPay();
    say($('#note'), '주문을 만드는 중입니다.');
    try {
      // 금액은 서버가 주문에 저장한다. 결제가 끝난 뒤 서버가 이 금액과 결제 금액을 비교한다.
      // 예외 체험을 골랐으면 주문에 같이 적는다. 서버가 그 주문만 거절한다.
      const { status: http, data: order } = await post('/api/orders', { amount, trial: trialOf(), agree: true });
      if (http !== 201) throw new Error(order.message);
      // 금액 조작 체험. 주문은 고른 금액 그대로 두고 결제만 1,000원으로 바꾼다.
      const payAmount = trialOf() === 'tamper' ? 1000 : order.amount;
      // 결제를 마치면 이 화면으로 돌아온다. 토스는 이 주소 뒤에 paymentKey, orderId, amount 를 붙여 준다.
      const result = new URL('/index.html', location.origin);
      if (mock) {
        result.search = new URLSearchParams({ orderId: order.orderId, paymentKey: 'mock_' + order.orderId, amount: payAmount });
        location.assign(result);
        return;
      }
      await widgets.setAmount({ currency: 'KRW', value: payAmount });
      await widgets.requestPayment({ orderId: order.orderId, orderName: order.orderName, successUrl: result.href, failUrl: result.href });
    } catch (error) {
      // 결제창을 직접 닫은 것은 오류가 아니라 안내로 보여 준다. 알려 둔 토스 코드는 한글로 바꾼다.
      const toss = tossMessage(error.code, error.message);
      const code = !toss.known && typeof error.code === 'string' && /^[A-Z_]+$/.test(error.code) ? ` (${error.code})` : '';
      say($('#note'), toss.text + code, !toss.cancel);
      paying = false;
      drawPay();
    }
  };
  // 결제창에서 뒤로가기로 돌아오면 브라우저가 이 화면을 멈춰 둔 그대로 되살린다(bfcache). 버튼이 꺼진 채로 남으니 다시 켠다.
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    if (paying) say($('#note'), '결제창에서 돌아왔습니다. 다시 충전할 수 있습니다.');
    paying = false;
    drawPay();
    loadStatus().catch(() => {});
  });

  // 시연용 스위치. 서버에 DEMO_KEY 가 있으면 주소에 ?demo=값 을 붙인 사람에게만 보인다.
  $('#demo').hidden = $('#menu-demo').hidden = config.demoLocked && !demoKey;
  // 위 메뉴의 "예외" 를 누르면 시연용 예외 칸으로 내려가고, 접혀 있으면 펼친다
  $('#menu-demo').onclick = () => { if ($('#demo-body').hidden) $('#demo-toggle').click(); };
  for (const button of document.querySelectorAll('[data-switch]')) button.onclick = () => flip(button.dataset.switch);
  setupTrial(drawPay);
  // 시연용 예외 칸은 평소에 접어 둔다
  $('#demo-toggle').onclick = () => {
    const open = $('#demo-body').hidden;
    $('#demo-body').hidden = !open;
    $('#demo-toggle').setAttribute('aria-expanded', open);
    $('#demo-toggle').textContent = open ? '접기' : '펼치기';
    sessionStorage.setItem('demo', open ? 'open' : '');
    drawPay(); // 예외 칸을 열면 막힌 상태에서도 결제 버튼을 눌러 볼 수 있다
  };
  // 펼쳐 둔 채로 충전하고 돌아오면 다시 펼쳐 둔다
  if (sessionStorage.getItem('demo') && !$('#demo').hidden) $('#demo-toggle').click();
  // 다른 사람이 같은 지갑으로 충전했을 수 있으니 화면으로 돌아올 때 잔액을 다시 읽는다.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadStatus(); });
  // 다른 사람이 스위치를 누르거나 충전하면 체인 상태가 바뀐다. 10초마다 다시 읽어서 경고와 숫자를 맞춘다.
  setInterval(() => {
    if (document.hidden) return;
    loadStatus(false).catch(() => { $('#stat-block').textContent = '체인 상태를 다시 읽지 못했습니다. 아래 값은 조금 전 것입니다.'; });
  }, 10000);

  await Promise.all([loadStatus(), loadOrders()]);
  // 결제를 마치고 돌아왔으면 가운데 칸에 네 단계를 띄운다. 결제위젯을 기다리지 않고 바로 시작한다.
  const query = new URLSearchParams(location.search);
  if (query.get('code') === 'PAY_PROCESS_CANCELED') {
    // 구매자가 결제창을 닫은 것이다. 단계 칸 없이 안내만 하고, 새로고침해도 다시 뜨지 않게 주소의 정보를 지운다.
    history.replaceState(null, '', '/index.html');
    if (!me.left) setTab('charge');
    say($('#note'), tossMessage('PAY_PROCESS_CANCELED').text);
  } else if (query.has('orderId') || query.has('code')) showOrder(query);

  // 토스 결제위젯은 맨 마지막에 띄운다. 스크립트를 못 받아도 잔액, 내역, 환불은 이미 떠 있다.
  // 스크립트 주소와 함수 이름은 공식 문서에서 확인했다 (2026-12-16).
  // https://docs.tosspayments.com/guides/v2/payment-widget/integration
  if (!mock) {
    try {
      await new Promise((resolve, reject) => {
        document.head.append(el('script', { src: 'https://js.tosspayments.com/v2/standard', onload: resolve, onerror: reject }));
      });
      widgets = window.TossPayments(config.clientKey).widgets({ customerKey: window.TossPayments.ANONYMOUS });
      await widgets.setAmount({ currency: 'KRW', value: amount });
      await Promise.all([
        widgets.renderPaymentMethods({ selector: '#payment-method', variantKey: 'DEFAULT' }),
        widgets.renderAgreement({ selector: '#agreement', variantKey: 'AGREEMENT' })
      ]);
    } catch {
      // 결제창이 없으면 충전은 할 수 없다. 버튼은 꺼 둔 채로 이유를 알린다.
      return say($('#note'), '토스 결제창을 불러오지 못했습니다. 새로고침해 주세요. 환불과 내역은 그대로 쓸 수 있습니다.', true);
    }
  }
  // 탈퇴를 신청한 사람은 새로 충전할 수 없다. 버튼을 꺼 둔 채로 둔다. 서버도 주문을 받지 않는다.
  if (me.left || me.needs_consent) return; // 약관에 동의하지 않은 사람도 충전 버튼을 꺼 둔다
  payReady = true;
  drawPay();
}

// 결제 뒤의 네 단계를 가운데 칸 맨 위에 띄운다. 차트는 그 아래에 그대로 두어서,
// 단계가 끝날 때마다 발행량 선, 오른쪽 잔액, 체인 상태 칸, 최근 충전과 환불 목록이 같이 바뀌는 것이 한 화면에 보인다.
function showOrder(query) {
  const pane = el('section', { className: 'pane', id: 'order-pane', ariaLabel: '충전 진행 단계' });
  const panel = stepsPanel(false, `
    <button type="button" class="back">차트로 돌아가기</button>
    <button type="button" class="to-refund" hidden>이 충전 환불하기</button>`);
  pane.append(panel);
  $('.center').prepend(pane);
  tracking = query.get('orderId');
  orderPanel = panel;
  drawResume();
  // 닫으면 주소에 붙은 주문 정보도 지운다. 새로고침해도 단계 칸이 다시 뜨지 않는다.
  panel.querySelector('.back').onclick = () => {
    pane.remove();
    history.replaceState(null, '', '/index.html');
    tracking = null;
    orderPanel = null;
    drawResume();
  };
  panel.querySelector('.to-refund').onclick = () => {
    setTab('refund');
    const target = $(`#refund-list [data-order="${tracking}"] button:not(:disabled)`);
    (target || $('#panel')).focus();
    $('#panel').scrollIntoView({ block: 'start' });
  };
  pane.scrollIntoView({ block: 'start' });
  if (query.has('code') && !query.has('paymentKey')) return showUnpaid(panel, query);
  const body = { orderId: query.get('orderId'), paymentKey: query.get('paymentKey'), amount: Number(query.get('amount')) };
  return trackOrder(panel, config, body, () => {
    // 서버가 한 단계를 끝낼 때마다 잔액, 체인 상태, 내역, 최근 목록과 발행량 선을 새로 읽는다
    loadStatus().catch(() => {});
    loadOrders().catch(() => {});
    loadFeed();
  });
}

// 결제 버튼 글자와 금액 아래의 안내. 지금 충전하면 거절될 상태면 버튼을 끄고 이유를 알려 준다.
// 시연용 예외 칸을 펼쳐 둔 경우에만 막힌 상태에서도 눌러서 거절되는 모습을 볼 수 있다.
function drawPay() {
  const tamper = trialOf() === 'tamper';
  $('#pay').textContent = tamper ? '1,000원만 결제하기' : trialOf() ? `${num(amount)}원으로 예외 체험하기` : `${num(amount)}원 충전하기`;
  $('#amount-box').classList.toggle('tampered', tamper);
  const block = chargeBlock(status, amount, config.dailyLimit);
  const demoOpen = !$('#demo').hidden && !$('#demo-body').hidden;
  // 환불 조건에 동의(체크)하기 전에는 모의 결제도 토스 결제도 누를 수 없다. 직접 입력한 금액이 잘못됐을 때도 막는다.
  $('#pay').disabled = !payReady || paying || !$('#agree').checked || badCustom() || (Boolean(block) && !demoOpen);
  // 스위치가 하나라도 켜져 있으면 접힌 시연 칸 제목 옆에 알려 준다
  if (status) $('#demo-state').textContent = block ? '켜진 예외가 있습니다' : '';
  // 금액 아래(#receive)에는 방문자가 고른 예외 체험 안내나, 시연 칸을 열어 둔 채 막힌 상태의 안내를 보여 준다.
  // 체인 상태 때문에 꺼졌으면 이유와 다시 켜지는 방법은 결제 버튼 바로 위 칸(#pay-block)에 따로 보여 준다.
  let warning = '';
  if (trialOf()) warning = trialNote(amount);
  else if (block && demoOpen) warning = `${block.reason} 시연용 예외 칸이 열려 있어서 누를 수는 있고, 누르면 ${block.step} 단계에서 거절됩니다.`;
  say($('#receive'), warning || `${num(amount)}원 결제하면 ${num(amount)} KRWS를 받습니다`, Boolean(warning));
  const help = block && !demoOpen ? blockHelp(block, { switches: !$('#demo').hidden, local, reporting: status.reporting }) : '';
  if ($('#pay-block').textContent !== help) $('#pay-block').textContent = help; // 10초마다 같은 문장을 다시 읽지 않게 바뀔 때만 쓴다
  $('#pay-block').hidden = !help;
}

// 잔액과 체인 상태. fresh 가 참이면 서버가 체인을 새로 읽고, 거짓이면 서버가 5초 동안 기억해 둔 값을 받는다.
async function loadStatus(fresh = true) {
  const before = status?.balance;
  const prevKyc = status?.kyc;
  status = await get('/api/status' + (fresh ? '?fresh=1' : ''));
  if (!status.kyc && confirming) confirming = null;
  if (prevKyc !== status.kyc && orders.length) drawOrders();
  const full = status.issuedToday >= config.dailyLimit;
  const normal = status.reserveFresh && status.reserve === config.normalReserve;
  // 값이 같으면 다시 쓰지 않는다. 화면 낭독기가 10초마다 같은 잔액을 다시 읽지 않게 하려는 것이다.
  if (before !== status.balance) $('#balance').textContent = num(status.balance);
  // 잔액이 바뀌었으면 숫자 바탕을 잠깐 물들여서 알린다
  if (before !== undefined && before !== status.balance) {
    $('#balance').classList.remove('changed');
    void $('#balance').offsetWidth;
    $('#balance').classList.add('changed');
  }
  setTotalSupply(status.totalSupply);
  // KYC 가 해제돼 있으면 소각이 거절된다. 환불 탭에서 눌러 보기 전에 미리 알린다.
  say($('#refund-note'), status.kyc ? '' : 'KYC가 해제돼 있어서 지금은 환불할 수 없습니다. 소각이 거절됩니다.', true);
  const reserveLow = status.totalSupply + amount > status.reserve;
  const limitFull = status.issuedToday + amount > config.dailyLimit;
  $('#stat-reserve').textContent = !status.reserveFresh ? '보고 만료' : short(status.reserve) + ' 원' + (reserveLow ? ' (부족)' : '');
  $('#stat-supply').textContent = short(status.totalSupply);
  $('#stat-today').textContent = `${short(status.issuedToday)} / ${short(config.dailyLimit)}` + (limitFull ? ' (한도 참)' : '');
  $('#stat-kyc').textContent = status.kyc ? '등록됨' : '해제됨';
  // 충전이 막히는 상태면 그 칸을 노란색과 세모 그림으로 알린다. 빨강은 시세가 올랐다는 뜻으로만 쓴다.
  $('#stat-reserve').parentElement.classList.toggle('warn', !status.reserveFresh || reserveLow);
  $('#stat-today').parentElement.classList.toggle('warn', limitFull);
  $('#stat-kyc').parentElement.classList.toggle('warn', !status.kyc);
  $('#stat-kyc').parentElement.classList.toggle('good', status.kyc);
  $('#stat-block').textContent = `블록 ${num(status.block)}, ${new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul' })} 확인`;
  $('#left-today').textContent = num(Math.max(0, config.dailyLimit - status.issuedToday));
  $('#kyc-state').textContent = status.kyc ? '등록됨' : '해제됨';
  $('[data-switch=kyc]').textContent = status.kyc ? 'KYC 해제' : 'KYC 다시 등록';
  $('#reserve-state').textContent = !status.reserveFresh ? '보고한 지 하루가 지남'
    : `준비금 ${short(status.reserve)} 원, 총 발행량 ${short(status.totalSupply)} KRWS`;
  $('[data-switch=reserve]').textContent = normal ? '부족하게 보고' : '정상으로 보고';
  $('#limit-state').textContent = `오늘 ${short(status.issuedToday)} KRWS 발행, 한도 ${short(config.dailyLimit)} KRWS`
    + (full && !local ? '. 한국 시간 오전 9시에 풀립니다.' : '');
  if (full) clearLimitConfirm();
  $('[data-switch=limit]').textContent = hasLimitConfirm() ? '취소' : full && local ? '다음 날로 넘기기' : '오늘 한도 채우기';
  $('[data-switch=limit]').disabled = full && !local;
  drawPay();
}

// 스위치를 누르면 서버가 트랜잭션을 보내고 해시를 돌려준다. 블록에 들어갈 때까지 3초마다 확인한다.
async function flip(name, confirmed = false) {
  if (name === 'limit' && !local && !confirmed) return toggleLimitConfirm($('[data-switch=limit]'), () => flip('limit', true));
  clearLimitConfirm();
  const buttons = document.querySelectorAll('[data-switch]');
  for (const button of buttons) button.disabled = true;
  say($('#demo-note'), '트랜잭션을 보내는 중입니다.');
  const { status: http, data } = await post('/api/demo', { name, key: demoKey });
  if (http === 200) {
    say($('#demo-note'), '블록에 들어가기를 기다리는 중입니다.');
    let tx = { done: false };
    for (let round = 0; round < 40 && !tx.done; round++) {
      if (round) await sleep(3000);
      try { tx = await get('/api/tx/' + data.hash); } catch {} // 잠깐의 오류는 다시 묻는다
    }
    // 블록에 들어갔어도 체인에서 실패한 트랜잭션이면 상태가 그대로다. 성공으로 알리지 않는다.
    if (!tx.done) say($('#demo-note'), '아직 블록에 들어가지 않았습니다. 조금 뒤 새로고침해서 체인 상태를 확인하세요.', true);
    else if (!tx.ok) say($('#demo-note'), '트랜잭션이 체인에서 실패했습니다. 체인 상태는 바뀌지 않았습니다.', true);
    else say($('#demo-note'), '체인 상태를 바꿨습니다.');
  } else {
    say($('#demo-note'), data.message, true);
  }
  for (const button of buttons) button.disabled = false;
  await loadStatus();
}

// 충전 내역
async function loadOrders() {
  const reply = await get('/api/orders');
  orders = reply.orders;
  drawOrders();
  if (refreshToday) refreshToday().catch(() => {});
  historyTab ??= setupHistory(order => orderItem(order, false));
  historyTab.reload(reply);
  // 충전이 끝나면 내 남은 KRWS 가 늘어난다. 사용 탭의 숫자도 같이 맞춘다.
  spendTab?.reload();
}

// 탭을 바꾼다. 위 메뉴의 같은 이름 링크에도 지금 보는 탭이라고 표시하고, 고른 탭을 이 브라우저 탭에 기억해 둔다.
function setTab(name) {
  for (const tab of document.querySelectorAll('.panel [role=tab]')) {
    tab.setAttribute('aria-selected', tab.dataset.tab === name);
    tab.tabIndex = tab.dataset.tab === name ? 0 : -1; // 선택된 탭만 Tab 키로 들어가게 맞춘다
  }
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== 'view-' + name;
  for (const link of document.querySelectorAll('.menu [data-tab]')) link.toggleAttribute('aria-current', link.dataset.tab === name);
  sessionStorage.setItem('tab', name);
  // 충전이나 환불을 하면 남은 KRWS 가 바뀌므로 사용 탭을 열 때마다 다시 읽는다
  if (name === 'spend') spendTab?.reload();
}

// 주문 한 줄. withRefund 가 참이면 환불 버튼과 환불 단계를 같이 보여 준다.
function orderItem(order, withRefund) {
  const id = order.order_id;
  const when = new Date(order.created_at).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
  const item = el('li', {},
    el('div', { className: 'row' },
      el('b', { textContent: num(order.amount) + '원' }),
      el('span', { className: 'tag ' + order.status, textContent: labels[order.status] || order.status })),
    el('p', { className: 'sub', textContent: when }));
  item.dataset.order = id;
  if (order.issue_tx) item.append(el('p', { className: 'sub' }, '발행 ', txLink(order.issue_tx, config.chainId, true)));
  if (order.redeem_tx) item.append(el('p', { className: 'sub' }, '소각 ', txLink(order.redeem_tx, config.chainId, true)));
  // 예외 체험으로 만든 주문은 상태 옆에 체험이라고 붙여서 보통 충전과 구분한다
  if (order.trial) item.querySelector('.tag').after(' ', el('span', { className: 'tag trial', textContent: '체험' }));
  if (order.reason) item.append(el('p', { className: 'sub', textContent: order.reason }));
  if (order.refund_reason) item.append(el('p', { className: 'sub', textContent: '환불 사유: ' + order.refund_reason }));
  // 시연용으로 쓴 적이 있는 충전에는 쓴 금액과 남은 금액(환불했으면 환불 금액)을 보여 준다
  if (spentText(order)) item.append(el('p', { className: 'sub', textContent: spentText(order) }));
  if (withRefund) {
    // 아직 환불하지 않은 충전에는 청약철회 기간(D-n, 마감 시각)을 보여 준다
    if (order.status === 'issued') item.append(el('p', { className: 'sub', textContent: withdrawText(order) }));
    // 환불 중이거나 결제 취소에서 멈춘 주문은 세 단계가 어디까지 왔는지 보여 준다.
    if (running[id] || ['redeeming', 'burned', 'refund_stuck'].includes(order.status)) item.append(refundSteps(order, running[id]));
    if (messages[id]) item.append(el('p', { className: 'note' + (messages[id].error ? ' error' : ''), textContent: messages[id].text }));
    // 다 쓴 충전은 환불할 KRWS 가 없어서 버튼을 두지 않는다. 서버도 409 로 거절한다.
    const usedUp = order.status === 'issued' && leftOf(order) === 0;
    if (usedUp) item.append(el('p', { className: 'sub', textContent: '이 충전은 모두 사용했어요. 환불할 KRWS가 남아 있지 않습니다.' }));
    if (refunding.includes(order.status) && !running[id] && !usedUp) {
      const kycBlocked = order.status === 'issued' && Boolean(status && !status.kyc);
      const row = item.querySelector('.row');
      if (confirming !== id || kycBlocked) {
        // 소각은 되돌릴 수 없어서 첫 클릭에는 바로 시작하지 않고 아래에 확인 칸을 연다. KYC 해제 상태면 버튼을 비활성화한다.
        const button = el('button', {
          className: 'small',
          textContent: order.status === 'issued' ? '환불하기' : '환불 이어서 하기',
          disabled: kycBlocked,
        });
        button.onclick = () => {
          if (order.status !== 'issued') return refund(id);
          confirming = id;
          reason = '';
          drawOrders();
          // 목록을 다시 그리면 누른 버튼이 사라진다. 키보드로 쓰는 사람이 길을 잃지 않게 취소 버튼으로 포커스를 옮긴다.
          $('#refund-list .confirm').parentElement.querySelector('.row button').focus();
        };
        row.append(button);
        if (kycBlocked) {
          item.append(el('p', { className: 'sub kyc-reason', textContent: '지갑의 KYC가 해제돼 있어 소각할 수 없으므로 환불할 수 없습니다.' }));
        }
      } else {
        // 확인 칸. 처음 버튼이 있던 자리에는 취소를 두고, 소각 버튼은 아래 줄에 따로 둔다.
        // 같은 자리를 두 번 눌러서 소각이 시작되는 일을 막으려는 것이다. 소각 버튼은 0.7초 뒤에 켜진다.
        const cancel = el('button', { className: 'small', textContent: '취소' });
        cancel.onclick = () => { confirming = null; drawOrders(); };
        row.append(cancel);
        // 환불 금액은 입력받지 않는다. 이 충전에서 쓰고 남은 만큼이고, 서버가 다시 세어 그만큼만 소각하고 결제를 취소한다.
        const burn = el('button', { className: 'small danger', textContent: `${num(leftOf(order))} KRWS 소각하고 환불`, disabled: true });
        burn.onclick = () => { confirming = null; refund(id, reason); };
        setTimeout(() => { burn.disabled = false; }, 700);
        // 사유는 고르지 않아도 환불된다
        const pick = el('select', { id: 'refund-reason-' + id, onchange: () => { reason = pick.value; } },
          el('option', { value: '', textContent: '선택 안 함' }), ...config.refundReasons.map(text => el('option', { value: text, textContent: text, selected: text === reason })));
        item.append(el('div', { className: 'confirm' }, el('p', { className: 'sub refund-amount', textContent: refundText(order) }),
          el('p', { className: 'sub', textContent: '소각은 되돌릴 수 없습니다.' }),
          el('label', { className: 'sub reason' }, '환불 사유(선택) ', pick), burn));
      }
    }
    // 토스가 취소를 거절해서 멈춘 주문. 운영자가 토스에서 직접 취소한 뒤 누르면 서버가 조회해서 환불 완료로 맞춘다.
    if (order.status === 'refund_stuck' && !running[id]) {
      const check = el('button', { className: 'small', textContent: '취소됐는지 다시 확인' });
      check.onclick = () => refund(id);
      item.querySelector('.row').append(check);
    }
  } else {
    // 끝난 주문도 결과 화면을 다시 열어서 어느 단계까지 갔는지 볼 수 있다
    // 끝난 주문은 결과 화면을 따로 열어서 어느 단계까지 갔는지 본다. 진행 중인 주문은 이 화면 가운데에서 이어서 진행한다.
    const working = ['paid', 'issuing', 'failed', ...refundStuck].includes(order.status); // 환불이 멈춘 주문도 이어서 끝낸다
    item.querySelector('.row').append(el('a', { className: 'small', href: (working ? '/index.html?orderId=' : '/result.html?orderId=') + id, textContent: working ? '이어서 확인' : '단계 보기' }));
  }
  return item;
}

// 내역 탭에는 모든 주문을, 환불 탭에는 지금 환불할 수 있거나 환불 중인 주문만 그린다.
// 방금 환불을 끝낸 주문은 결과 문구가 보이게 이 화면을 떠날 때까지 환불 탭에 남긴다.
function drawOrders() {
  const empty = text => el('li', { className: 'empty', textContent: text });
  // 토스가 결제 취소를 거절해서 멈춘 주문(refund_stuck)도 이유와 문의 방법이 보이게 남긴다. 버튼은 토스 취소를 다시 조회하는 것만 있다.
  const refundable = orders.filter(order => refunding.includes(order.status) || order.status === 'refund_stuck' || messages[order.order_id]);
  // 환불이 블록 확인 전이면 발행량 비교가 잠깐 다를 수 있다
  setPending('refund', orders.some(order => ['redeeming', 'burned'].includes(order.status)) || Object.keys(running).length > 0);
  // 가운데 패널의 주문이 환불로 넘어갔으면 [이 충전 환불하기] 를 숨긴다
  const shown = orders.find(order => order.order_id === tracking);
  if (orderPanel && shown && shown.status !== 'issued') orderPanel.querySelector('.to-refund').hidden = true;
  $('#refund-list').replaceChildren(...(refundable.length ? refundable.map(order => orderItem(order, true)) : [empty('환불할 수 있는 충전이 없습니다. 내가 충전한 것만 여기에 나옵니다.')]));
  drawResume();
}

// 끝나지 않은 주문이 있으면 화면 맨 위에 알리고 이어하기 단추를 둔다. 지금 이 화면에서 진행 중인 주문은 뺀다.
function drawResume() {
  const list = stuckOrders(orders, [tracking, ...Object.keys(running)]);
  $('#resume').hidden = !list.length;
  $('#resume-list').replaceChildren(...list.map(order => {
    const button = el('button', { className: 'small', textContent: '이어하기' });
    button.onclick = () => resume(order);
    return el('li', {}, el('span', { textContent: `${num(order.amount)}원 충전, ${labels[order.status]}` }), button);
  }));
}

// 환불이 멈춘 주문은 환불 탭에서 서버의 환불 요청을 다시 보내고, 충전이 멈춘 주문은 가운데 칸에서 단계를 이어서 본다.
function resume(order) {
  if (refundStuck.includes(order.status)) {
    setTab('refund');
    $('#panel').scrollIntoView({ block: 'start' });
    return refund(order.order_id);
  }
  $('#order-pane')?.remove();
  showOrder(new URLSearchParams({ orderId: order.order_id }));
}

// 환불의 세 단계. 소각이 블록에서 확인된 뒤에만 결제 취소로 넘어간다.
// 중간에 멈췄으면 빈 원 대신 멈춤 표시(fail)와 다음 행동을 보여 준다.
function refundSteps(order, active) {
  return el('ol', { className: 'steps compact' }, ...refundStepStates(order, active).map((one, index) => {
    const row = el('li', { className: one.state },
      el('i', { className: 'mark', ariaHidden: 'true' }),
      el('b', { textContent: one.name }),
      el('span', { className: 'visually-hidden', textContent: one.word }));
    if (one.state === 'fail' && index === 2) {
      const guide = el('p', {});
      if (order.status === 'burned') {
        guide.append('결제 취소에서 멈췄습니다. [환불 이어서 하기]를 누르거나 ', el('a', { href: '/support.html', textContent: '고객센터' }), '로 문의해 주세요.');
      } else {
        guide.append(`자동 취소하지 못해 멈췄습니다. 주문번호(${order.order_id})를 적어 `, el('a', { href: '/support.html', textContent: '고객센터' }), '로 문의하거나 취소 뒤 [취소됐는지 다시 확인]을 눌러 주세요.');
      }
      row.append(guide);
    } else if (one.state === 'fail' && index === 1) {
      row.append(el('p', { textContent: '소각 확인에서 멈췄습니다. [환불 이어서 하기]를 눌러 주세요.' }));
    }
    return row;
  }));
}

// 환불. 서버는 소각 → 블록 확인 → 결제 취소 순서로 요청 한 번에 한 단계씩 진행한다.
async function refund(id, why = '') {
  const before = status.balance;
  const wasStuck = orders.find(order => order.order_id === id)?.status === 'refund_stuck';
  running[id] = true;
  delete messages[id];
  drawOrders();
  const last = await follow('/api/refund', { orderId: id, ...(why && { reason: why }) }, refunding, ({ data }) => {
    if (data.order) orders = orders.map(order => order.order_id === id ? data.order : order);
    drawOrders();
  });
  delete running[id];
  // 가운데 패널은 다른 요청과 같이 바로 다시 불러 그린다
  const panelDone = tracking === id && orderPanel?.refresh ? orderPanel.refresh() : null;
  loadFeed();
  if (last.data.order?.status === 'refunded') {
    const ordersDone = loadOrders().catch(() => {}); // 요약(환불 금액)과 환불 탭 목록
    await loadStatus();
    messages[id] = { text: wasStuck ? '토스에서 결제 취소를 확인했습니다.' : `소각을 확인한 뒤 결제를 취소했습니다. 잔액 ${num(before)} → ${num(status.balance)} KRWS` };
    await ordersDone;
  } else {
    await loadStatus().catch(() => {});
    if (wasStuck) {
      messages[id] = { text: '토스에서 아직 결제 취소가 확인되지 않았습니다.', error: true };
    } else if (last.data.order?.status !== 'refund_stuck') {
      // 환불이 멈춘 주문은 주문 줄에 이유(reason)가 이미 보이므로 같은 문구를 또 붙이지 않는다
      messages[id] = { text: last.data.message || '아직 끝나지 않았습니다. 다시 눌러 주세요.', error: true };
    }
  }
  await panelDone;
  drawOrders();
}

init().catch(() => {
  $('#loading').hidden = true;
  $('#boot-note').textContent = '서버에 연결하지 못했습니다. 새로고침해 주세요.';
});
