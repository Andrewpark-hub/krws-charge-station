// 충전 결과 화면. 서버에 같은 요청을 끝날 때까지 다시 보내면서 네 단계를 하나씩 채운다.
import { get, follow, sleep, num, short, txLink, say } from './api.js';

const $ = selector => document.querySelector(selector);
const names = ['결제 승인', '준비금 확인', 'KRWS 발행', '잔액 반영'];
const working = ['created', 'paid', 'issuing', 'failed']; // 서버가 할 일이 남은 상태
const words = { ok: '완료', fail: '실패', now: '진행 중', '': '대기' };
const query = new URLSearchParams(location.search);
const items = [...$('#steps').children];
let config;
let shown = 0; // 화면에 결과를 그린 단계 수
let waitingSince = 0; // 블록 확인을 기다리기 시작한 시각
// 기다리는 동안 지난 초를 1초마다 고친다
setInterval(() => {
  const elapsed = document.querySelector('.elapsed');
  if (elapsed && waitingSince) elapsed.textContent = Math.round((Date.now() - waitingSince) / 1000);
}, 1000);

// 한 단계의 모양(완료, 실패, 진행 중)과 설명을 바꾼다.
function paint(index, state, text = '') {
  items[index].className = state;
  items[index].querySelector('.visually-hidden').textContent = words[state];
  items[index].querySelector('p').replaceChildren(...[text].flat());
}

// 단계 아래의 체인 상태 네 칸. 서버가 한 단계를 끝낼 때마다 체인을 새로 읽어서 숫자가 바뀌는 것을 보여 준다.
async function drawChain() {
  try {
    const status = await get('/api/status?fresh=1');
    $('#stat-reserve').textContent = status.reserveFresh ? short(status.reserve) + ' 원' : '보고 만료';
    $('#stat-supply').textContent = short(status.totalSupply);
    $('#stat-today').textContent = `${short(status.issuedToday)} / ${short(config.dailyLimit)}`;
    $('#stat-balance').textContent = num(status.balance);
  } catch {} // 체인을 못 읽어도 단계 표시는 그대로 둔다
}

// 응답 하나를 화면에 그린다. running 은 아직 다시 요청할 예정인지, pressed 는 버튼을 눌러서 보낸 요청인지를 뜻한다.
async function show({ status: http, data }, running, pressed) {
  drawChain();
  const order = data.order;
  const steps = [...(order?.steps ?? [])];
  const refused = http >= 400 && http < 500;
  const busy = running && !refused && working.includes(order?.status);
  // 서버가 단계를 저장하지 않고 거절한 경우(금액 조작 등)는 그 단계에 이유를 적는다.
  if (refused && !steps.some(step => !step.ok)) steps.push({ name: names[steps.length], ok: false, text: data.message });

  // 새로 끝난 단계를 하나씩 그린다.
  for (; shown < steps.length; shown++) {
    if (shown) await sleep(800);
    paint(shown, steps[shown].ok ? 'ok' : 'fail', steps[shown].text);
  }
  if (busy && shown < names.length && !steps.some(step => !step.ok)) {
    // 다음 단계는 진행 중으로 보여 준다. 발행 트랜잭션을 보낸 뒤에는 해시와 기다린 시간도 보여 준다.
    let waiting = '진행 중입니다';
    if (order.status === 'issuing') {
      waitingSince ||= Date.now();
      const seconds = Math.round((Date.now() - waitingSince) / 1000);
      waiting = [`트랜잭션을 보냈습니다. 블록 확인을 기다리는 중입니다 (`, Object.assign(document.createElement('span'), { className: 'elapsed', textContent: seconds }), '초 지남). ', txLink(order.issue_tx, config.chainId, true)];
    }
    paint(shown, 'now', waiting);
  }
  // 발행에 실패한 주문은 다섯 번째 줄에 결제 취소가 어떻게 됐는지 보여 준다.
  if (['failed', 'canceled'].includes(order?.status)) {
    items[4].hidden = false;
    if (order.status === 'canceled') paint(4, 'ok', `${num(order.amount)}원 결제를 취소했습니다. KRWS는 발행되지 않았습니다.`);
    else if (busy) paint(4, 'now', '결제를 취소하는 중입니다');
    else paint(4, 'fail', '결제 취소를 아직 확인하지 못했습니다');
  }

  const titles = {
    issued: `${num(order?.amount ?? 0)} KRWS 충전을 완료했습니다`, rejected: '충전하지 못했습니다',
    failed: '발행에 실패해서 결제를 취소하는 중입니다', canceled: '발행에 실패해서 결제를 취소했습니다',
    redeeming: '환불 중인 주문입니다', burned: '환불 중인 주문입니다', refunded: '환불한 주문입니다',
  };
  $('#title').textContent = refused ? titles.rejected
    : busy && order.status !== 'failed' ? '충전하는 중입니다'
    : titles[order?.status] || '아직 끝나지 않았습니다';

  if (refused) {
    // 금액 조작으로 거절된 경우에만 조작을 끄라고 안내한다
    const tampered = steps.some(step => /주문 금액은/.test(step.text || ''));
    say($('#note'), tampered ? '결제되지 않았습니다. 금액 조작 때문에 거절됐습니다. 충전소로 돌아가면 금액 조작은 꺼져 있습니다.' : '결제되지 않았습니다. 충전소로 돌아가서 다시 시도하세요.');
  }
  // 발행 트랜잭션이 없는 채로 끝난 주문은 왜 없는지 적는다
  if (refused || order?.status === 'rejected') $('#summary-empty').textContent = '결제 승인에서 멈춰서 발행 트랜잭션을 보내지 않았습니다.';
  else if (['failed', 'canceled'].includes(order?.status) && !order.issue_tx) $('#summary-empty').textContent = '발행이 거절돼서 발행 트랜잭션을 보내지 않았습니다.';
  else if (busy) say($('#note'), '끝날 때까지 이 화면을 열어 두세요.');
  else if (working.includes(order?.status)) say($('#note'), (data.message || '') + ' 아직 끝나지 않았습니다. 충전 내역에서 이어서 확인할 수 있습니다.', true);
  else if (data.repeated && pressed && order.status === 'issued') say($('#note'), `이미 처리한 주문입니다. 다시 발행하지 않았습니다. 지금 잔액은 ${num((await get('/api/status')).balance)} KRWS입니다.`);
  else if (data.repeated && pressed) say($('#note'), '이미 끝난 주문입니다. 다시 결제하거나 발행하지 않았습니다.');
  else say($('#note'), '');

  if (order?.issue_tx) {
    $('#summary').hidden = false;
    $('#summary-empty').hidden = true;
    // 충전이 끝나면 늘어난 KRWS 를 크게 보여 준다
    $('#gain').hidden = order.status !== 'issued' || order.balance_after === null;
    $('#gain').textContent = `+${num(order.amount)} KRWS`;
    $('#before').textContent = num(order.balance_before) + ' KRWS';
    $('#after').textContent = order.balance_after === null ? '확인 중' : num(order.balance_after) + ' KRWS';
    $('#tx').replaceChildren(txLink(order.issue_tx, config.chainId, false));
    $('#order').textContent = order.order_id;
    // 환불한 주문이면 소각 트랜잭션도 같이 보여 준다
    $('#burn-label').hidden = $('#burn').hidden = !order.redeem_tx;
    if (order.redeem_tx) $('#burn').replaceChildren(txLink(order.redeem_tx, config.chainId, false));
  }
  // 충전이 끝난 주문은 바로 환불 탭으로 갈 수 있다. 충전 화면이 열 탭을 이 브라우저 탭에 적어 두고 넘어간다.
  $('#to-refund').hidden = busy || order?.status !== 'issued';
  $('#to-refund').onclick = () => sessionStorage.setItem('tab', 'refund');
  // 끝난 주문은 같은 요청을 다시 보내 볼 수 있다. 중복 발행이 막히는지 확인하는 버튼이다.
  $('#repeat').hidden = $('#repeat-hint').hidden = busy || refused || !order || working.includes(order.status);
  $('#back').classList.toggle('secondary', busy);
}

async function run(pressed) {
  $('#repeat').disabled = true;
  await follow('/api/confirm', {
    orderId: query.get('orderId'), paymentKey: query.get('paymentKey'), amount: Number(query.get('amount'))
  }, working, (reply, running) => show(reply, running, pressed));
  $('#repeat').disabled = false;
}

async function init() {
  // 로그인이 풀렸으면 충전소 첫 화면(로그인 화면)으로 보낸다.
  const me = await get('/api/me');
  if (!me.user) return location.replace('/');
  $('#who').textContent = me.user.nickname;
  $('#account').hidden = false;
  config = await get('/api/config');
  $('#mode').textContent = config.mode === 'mock' ? '모의 결제' : '토스 테스트 결제';
  $('#mode').hidden = false;
  // 토스 결제창에서 결제를 마치지 못하면 code 와 message 가 붙어서 돌아온다.
  if (query.has('code') && !query.has('paymentKey')) {
    $('#title').textContent = '결제를 마치지 못했습니다';
    $('#summary-empty').textContent = '결제를 마치지 않아서 발행 트랜잭션을 보내지 않았습니다.';
    say($('#note'), `${query.get('message') || ''} (${query.get('code')})`);
    drawChain();
    return;
  }
  paint(0, 'now', '진행 중입니다');
  $('#repeat').onclick = () => run(true);
  await run(false);
}

init().catch(() => { $('#title').textContent = '서버에 연결하지 못했습니다. 새로고침해 주세요.'; });
