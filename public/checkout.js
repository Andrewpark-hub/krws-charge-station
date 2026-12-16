// 충전 화면. 로그인, 금액 고르기, 결제창 열기, 충전 내역과 환불, 시연용 스위치
import { get, post, follow, sleep, num, shortHash, txLink, say } from './api.js';
import { setupAdvisor } from './ask.js';
import { setupPrices } from './ticker.js';
import { setupChart, tick } from './chart.js';
import { setupFeed } from './feed.js';

const $ = selector => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const labels = {
  paid: '결제 승인, 발행 전', issuing: '발행 확인 중', issued: '충전 완료', rejected: '결제 거절',
  failed: '발행 실패, 결제 취소 중', canceled: '발행 실패, 결제 취소 완료',
  redeeming: '환불 중', burned: '환불 중', refunded: '환불 완료',
};
const refunding = ['issued', 'redeeming', 'burned']; // 환불이 아직 안 끝난 상태
const demoKey = new URLSearchParams(location.search).get('demo');
// 카카오 로그인 버튼에 넣는 말풍선 심볼. 카카오 디자인 가이드가 버튼에 심볼을 넣으라고 한다.
const kakaoSymbol = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path fill="#000" d="M9 1.5C4.6 1.5 1 4.3 1 7.8c0 2.2 1.5 4.2 3.7 5.3l-.9 3.3c-.1.3.2.5.5.3l3.9-2.6c.3 0 .5.1.8.1 4.4 0 8-2.8 8-6.4S13.4 1.5 9 1.5z"/></svg>';

// 큰 금액은 억 단위로 줄여 쓴다. 1억으로 나누어떨어지지 않으면 그대로 쓴다.
const short = value => value >= 1e8 && value % 1e8 === 0 ? num(value / 1e8) + '억' : num(value);

let config, status, amount, mock, local;
let orders = [];
let showAll = false; // 충전 내역을 전부 볼지, 최근 3건만 볼지
const running = {}; // 지금 환불을 진행 중인 주문번호
let confirming = null; // 환불 확인을 기다리는 주문번호
const messages = {}; // 주문번호별 환불 결과 문구

async function init() {
  // 로그인 안 했으면 로그인 화면만 보여 준다.
  const me = await get('/api/me');
  if (!me.user) {
    const button = $('#login-button');
    if (me.kakao) {
      button.classList.add('kakao');
      button.innerHTML = kakaoSymbol + '<span>카카오 로그인</span>';
    } else {
      button.textContent = '모의 로그인';
      $('#login-text').textContent = '카카오 로그인 키가 없어서 모의 사용자로 들어갑니다.';
    }
    if (new URLSearchParams(location.search).has('login')) $('#login-note').textContent = '로그인하지 못했습니다. 다시 시도해 주세요.';
    $('#login').hidden = false;
    return;
  }
  $('#who').textContent = me.user.nickname;
  $('#menu').hidden = $('#account').hidden = $('#strip').hidden = false;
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
  $('#network').textContent = $('#info-network').textContent = local ? '로컬 anvil' : 'Sepolia 테스트넷';
  // 입금 정보. 금액은 서버가 정한 세 가지 가운데 가장 작은 것과 큰 것이다.
  $('#info-min').textContent = num(Math.min(...config.amounts)) + '원';
  $('#info-max').textContent = num(Math.max(...config.amounts)) + '원';
  $('#info-daily').textContent = short(config.dailyLimit) + ' KRWS (모든 사용자 합계)';

  // 탭. 충전, 환불, 내역 중 하나만 보인다. 위 메뉴의 충전, 내역 링크도 같은 탭을 연다.
  for (const tab of document.querySelectorAll('[data-tab]')) tab.onclick = () => setTab(tab.dataset.tab);

  // 충전 금액 버튼
  let widgets;
  for (const value of config.amounts) {
    const button = el('button', { type: 'button', className: 'amount', textContent: value / 10000 + '만 원' });
    button.onclick = () => {
      amount = value;
      for (const other of $('#amounts').children) {
        other.classList.toggle('on', other === button);
        other.setAttribute('aria-pressed', other === button);
      }
      $('#amount-value').textContent = num(amount);
      drawPay();
      if (widgets) widgets.setAmount({ currency: 'KRW', value: amount });
    };
    $('#amounts').append(button);
  }
  $('#amounts').firstChild.click();
  $('#app').hidden = false;
  setupAdvisor(config.advisor);
  // 참고 시세, 차트, 최근 충전. 여기서 오류가 나도 충전 화면은 그대로 떠야 해서 따로 받는다.
  try {
    setupChart();
    setupPrices(tick);
    setupFeed(local);
  } catch {}

  // 토스 결제위젯. 스크립트 주소와 함수 이름은 공식 문서에서 확인했다 (2026-12-16).
  // https://docs.tosspayments.com/guides/v2/payment-widget/integration
  if (!mock) {
    await new Promise((resolve, reject) => {
      document.head.append(el('script', { src: 'https://js.tosspayments.com/v2/standard', onload: resolve, onerror: reject }));
    });
    widgets = window.TossPayments(config.clientKey).widgets({ customerKey: window.TossPayments.ANONYMOUS });
    await widgets.setAmount({ currency: 'KRW', value: amount });
    await Promise.all([
      widgets.renderPaymentMethods({ selector: '#payment-method', variantKey: 'DEFAULT' }),
      widgets.renderAgreement({ selector: '#agreement', variantKey: 'AGREEMENT' })
    ]);
  }

  $('#pay').onclick = async () => {
    $('#pay').disabled = true;
    say($('#note'), '주문을 만드는 중입니다.');
    try {
      // 금액은 서버가 주문에 저장한다. 결제가 끝난 뒤 서버가 이 금액과 결제 금액을 비교한다.
      const { status: http, data: order } = await post('/api/orders', { amount });
      if (http !== 201) throw new Error(order.message);
      // 시연용 금액 조작. 주문은 고른 금액 그대로 두고 결제만 1,000원으로 바꾼다.
      const payAmount = $('#tamper').checked ? 1000 : order.amount;
      const result = new URL('/result.html', location.origin);
      if (mock) {
        result.search = new URLSearchParams({ orderId: order.orderId, paymentKey: 'mock_' + order.orderId, amount: payAmount });
        location.assign(result);
        return;
      }
      await widgets.setAmount({ currency: 'KRW', value: payAmount });
      await widgets.requestPayment({ orderId: order.orderId, orderName: order.orderName, successUrl: result.href, failUrl: result.href });
    } catch (error) {
      const code = typeof error.code === 'string' && /^[A-Z_]+$/.test(error.code) ? ` (${error.code})` : '';
      say($('#note'), (error.message || '결제 수단과 약관 동의를 확인한 뒤 다시 시도하세요.') + code, true);
      $('#pay').disabled = false;
    }
  };
  $('#pay').disabled = false;

  // 시연용 스위치. 서버에 DEMO_KEY 가 있으면 주소에 ?demo=값 을 붙인 사람에게만 보인다.
  $('#demo').hidden = config.demoLocked && !demoKey;
  for (const button of document.querySelectorAll('[data-switch]')) button.onclick = () => flip(button.dataset.switch);
  $('#tamper').onchange = drawPay;
  // 시연용 예외 칸은 평소에 접어 둔다
  $('#demo-toggle').onclick = () => {
    const open = $('#demo-body').hidden;
    $('#demo-body').hidden = !open;
    $('#demo-toggle').setAttribute('aria-expanded', open);
    $('#demo-toggle').textContent = open ? '접기' : '펼치기';
  };
  $('#more').onclick = () => { showAll = !showAll; drawOrders(); };
  // 다른 사람이 같은 지갑으로 충전했을 수 있으니 화면으로 돌아올 때 잔액을 다시 읽는다.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadStatus(); });

  await Promise.all([loadStatus(), loadOrders()]);
}

// 결제 버튼 글자와 그 아래 안내. 지금 충전하면 거절될 상태면 미리 알려 준다.
function drawPay() {
  const tamper = $('#tamper').checked;
  $('#pay').textContent = tamper ? '1,000원만 결제하기' : `${num(amount)}원 충전하기`;
  $('#amount-box').classList.toggle('tampered', tamper);
  $('#receive').textContent = tamper ? `금액 조작: 주문은 ${num(amount)}원, 실제 결제는 1,000원` : `${num(amount)}원 결제하면 ${num(amount)} KRWS를 받습니다`;
  $('#receive').classList.toggle('error', tamper);
  // 스위치가 하나라도 켜져 있으면 접힌 시연 칸 제목 옆에 알려 준다
  if (status) $('#demo-state').textContent = tamper || !status.kyc || status.totalSupply + amount > status.reserve || status.issuedToday + amount > config.dailyLimit ? '켜진 예외가 있습니다' : '';
  let warning = '';
  if (tamper) warning = '금액 조작이 켜져 있습니다. 결제 승인 단계에서 거절됩니다.';
  else if (!status) warning = '';
  else if (!status.reserveFresh) warning = '감사인의 준비금 보고가 하루 넘게 지났습니다. 지금 충전하면 준비금 확인 단계에서 거절됩니다.';
  else if (status.totalSupply + amount > status.reserve) warning = '준비금이 부족하게 보고돼 있습니다. 지금 충전하면 준비금 확인 단계에서 거절됩니다.';
  else if (!status.kyc) warning = 'KYC가 해제돼 있습니다. 지금 충전하면 KRWS 발행 단계에서 거절됩니다.';
  else if (status.issuedToday + amount > config.dailyLimit) warning = '오늘 발행 한도가 찼습니다. 지금 충전하면 KRWS 발행 단계에서 거절됩니다.';
  say($('#note'), warning, true);
}

// 잔액과 체인 상태
async function loadStatus() {
  status = await get('/api/status');
  const full = status.issuedToday >= config.dailyLimit;
  const normal = status.reserveFresh && status.reserve === config.normalReserve;
  $('#balance').textContent = num(status.balance);
  $('#won').textContent = `원화 환산 ${num(status.balance)}원 (1 KRWS = 1원)`;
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
  $('#stat-block').textContent = '블록 ' + num(status.block);
  $('#left-today').textContent = num(Math.max(0, config.dailyLimit - status.issuedToday));
  $('#kyc-state').textContent = status.kyc ? '등록됨' : '해제됨';
  $('[data-switch=kyc]').textContent = status.kyc ? 'KYC 해제' : 'KYC 다시 등록';
  $('#reserve-state').textContent = !status.reserveFresh ? '보고한 지 하루가 지남'
    : `준비금 ${short(status.reserve)} 원, 총 발행량 ${short(status.totalSupply)} KRWS`;
  $('[data-switch=reserve]').textContent = normal ? '부족하게 보고' : '정상으로 보고';
  $('#limit-state').textContent = `오늘 ${short(status.issuedToday)} KRWS 발행, 한도 ${short(config.dailyLimit)} KRWS`
    + (full && !local ? '. 한국 시간 오전 9시에 풀립니다.' : '');
  $('[data-switch=limit]').textContent = full && local ? '다음 날로 넘기기' : '오늘 한도 채우기';
  $('[data-switch=limit]').disabled = full && !local;
  drawPay();
}

// 스위치를 누르면 서버가 트랜잭션을 보내고 해시를 돌려준다. 블록에 들어갈 때까지 3초마다 확인한다.
async function flip(name) {
  if (name === 'limit' && !local && !confirm('Sepolia에서는 내일 오전 9시까지 충전이 막힙니다. 한도를 채울까요?')) return;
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
  orders = (await get('/api/orders')).orders;
  drawOrders();
}

// 탭을 바꾼다
function setTab(name) {
  for (const tab of document.querySelectorAll('[role=tab]')) tab.setAttribute('aria-selected', tab.dataset.tab === name);
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== 'view-' + name;
}

// 주문 한 줄. withRefund 가 참이면 환불 버튼과 환불 단계를 같이 보여 준다.
function orderItem(order, withRefund) {
  const id = order.order_id;
  const when = new Date(order.created_at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const item = el('li', {},
    el('div', { className: 'row' },
      el('b', { textContent: num(order.amount) + '원' }),
      el('span', { className: 'tag ' + order.status, textContent: labels[order.status] || order.status })),
    el('p', { className: 'sub', textContent: when }));
  if (order.issue_tx) item.append(el('p', { className: 'sub' }, '발행 ', txLink(order.issue_tx, config.chainId, true)));
  if (order.redeem_tx) item.append(el('p', { className: 'sub' }, '소각 ', txLink(order.redeem_tx, config.chainId, true)));
  if (order.reason) item.append(el('p', { className: 'sub', textContent: order.reason }));
  if (withRefund) {
    // 환불 중이면 세 단계가 어디까지 왔는지 보여 준다.
    if (running[id] || ['redeeming', 'burned'].includes(order.status)) item.append(refundSteps(order, running[id]));
    if (messages[id]) item.append(el('p', { className: 'note' + (messages[id].error ? ' error' : ''), textContent: messages[id].text }));
    if (refunding.includes(order.status) && !running[id]) {
      // 소각은 되돌릴 수 없어서 첫 클릭은 확인으로 바꾸고, 두 번째 클릭에 환불을 시작한다
      const label = confirming === id ? `${num(order.amount)} KRWS 소각하고 환불` : order.status === 'issued' ? '환불하기' : '환불 이어서 하기';
      const button = el('button', { className: 'small' + (confirming === id ? ' danger' : ''), textContent: label });
      button.onclick = () => {
        if (confirming !== id && order.status === 'issued') { confirming = id; return drawOrders(); }
        confirming = null;
        refund(id);
      };
      item.querySelector('.row').append(button);
      if (confirming === id) {
        const cancel = el('button', { className: 'link', textContent: '취소' });
        cancel.onclick = () => { confirming = null; drawOrders(); };
        item.querySelector('.row').append(cancel);
      }
    }
  } else if (['paid', 'issuing', 'failed'].includes(order.status)) {
    item.querySelector('.row').append(el('a', { className: 'small', href: '/result.html?orderId=' + id, textContent: '이어서 확인' }));
  }
  return item;
}

// 내역 탭에는 모든 주문을, 환불 탭에는 환불할 수 있거나 환불한 주문을 그린다.
function drawOrders() {
  const empty = text => el('li', { className: 'empty', textContent: text });
  const shownOrders = showAll ? orders : orders.slice(0, 5);
  $('#history').replaceChildren(...(orders.length ? shownOrders.map(order => orderItem(order, false)) : [empty('아직 충전 내역이 없습니다.')]));
  const refundable = orders.filter(order => [...refunding, 'refunded'].includes(order.status));
  $('#refund-list').replaceChildren(...(refundable.length ? refundable.map(order => orderItem(order, true)) : [empty('환불할 수 있는 충전이 없습니다.')]));
  $('#more').hidden = orders.length <= 5;
  $('#more').textContent = showAll ? '최근 5건만 보기' : `내역 더 보기 (${orders.length}건)`;
}

// 환불의 세 단계. 소각이 블록에서 확인된 뒤에만 결제 취소로 넘어간다.
function refundSteps(order, active) {
  const reached = ['issued', 'redeeming', 'burned', 'refunded'].indexOf(order.status); // 끝난 단계 수
  const names = ['KRWS 소각 요청', '블록에서 소각 확인', '결제 취소'];
  return el('ol', { className: 'steps compact' }, ...names.map((name, index) => {
    const state = index < reached ? 'ok' : index === reached && active ? 'now' : '';
    const word = { ok: '완료', now: '진행 중', '': '대기' }[state];
    return el('li', { className: state }, el('i', { className: 'mark', ariaHidden: 'true' }), el('b', { textContent: name }), el('span', { className: 'visually-hidden', textContent: word }));
  }));
}

// 환불. 서버는 소각 → 블록 확인 → 결제 취소 순서로 요청 한 번에 한 단계씩 진행한다.
async function refund(id) {
  const before = status.balance;
  running[id] = true;
  delete messages[id];
  drawOrders();
  const last = await follow('/api/refund', { orderId: id }, refunding, ({ data }) => {
    if (data.order) orders = orders.map(order => order.order_id === id ? data.order : order);
    drawOrders();
  });
  delete running[id];
  if (last.data.order?.status === 'refunded') {
    await loadStatus();
    messages[id] = { text: `소각을 확인한 뒤 결제를 취소했습니다. 잔액 ${num(before)} → ${num(status.balance)} KRWS` };
  } else {
    messages[id] = { text: last.data.message || '아직 끝나지 않았습니다. 다시 눌러 주세요.', error: true };
  }
  drawOrders();
}

init().catch(() => { $('#boot-note').textContent = '서버에 연결하지 못했습니다. 새로고침해 주세요.'; });
