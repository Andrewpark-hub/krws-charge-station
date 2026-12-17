// 충전의 네 단계(결제 승인, 준비금 확인, KRWS 발행, 잔액 반영)를 하나씩 채우는 칸.
// 결제 뒤 돌아온 3단 화면의 가운데 칸(checkout.js)과 결과 화면(result.js)이 같이 쓴다.
// 서버에 같은 요청을 끝날 때까지 다시 보내고, 응답이 올 때마다 화면을 고친다.
import { get, follow, sleep, num, short, txLink, say } from './api.js';
import { refundStuck, tossMessage } from './rules.js';

const names = ['결제 승인', '준비금 확인', 'KRWS 발행', '잔액 반영'];
const working = ['created', 'paid', 'issuing', 'failed']; // 서버가 할 일이 남은 상태
const words = { ok: '완료', fail: '실패', now: '진행 중', '': '대기' };
const step = name => `<li><i class="mark" aria-hidden="true"></i><b>${name}</b><span class="visually-hidden">대기</span><p></p></li>`;

// 단계 칸의 틀을 만든다. 글자는 전부 이 파일에 적힌 것이라 innerHTML 로 넣는다.
// withChain 이 참이면 체인 상태 네 칸도 같이 만든다(결과 화면). 3단 화면에는 체인 상태 칸이 따로 있다.
// actions 는 맨 아래 버튼들이다. 두 화면이 서로 다른 버튼을 넣는다.
export function stepsPanel(withChain, actions) {
  const root = document.createElement('div');
  root.className = 'order-steps';
  root.innerHTML = `
    <h2 class="title" aria-live="polite">확인하는 중입니다</h2>
    <p class="gain" hidden></p>
    <ol class="steps">${[...names, '결제 취소'].map(step).join('')}</ol>
    ${withChain ? `
    <h2 class="chain-title">지금 체인 상태</h2>
    <dl class="stats">
      <div><dt>준비금</dt><dd class="stat-reserve">-</dd></div>
      <div><dt>총 발행량 (KRWS)</dt><dd class="stat-supply">-</dd></div>
      <div><dt>오늘 발행량 (KRWS)</dt><dd class="stat-today">-</dd></div>
      <div><dt>시연용 지갑 잔액 (KRWS)</dt><dd class="stat-balance">-</dd></div>
    </dl>` : ''}
    <dl class="summary" hidden>
      <dt>충전 전 잔액</dt><dd class="before"></dd>
      <dt>충전 후 잔액</dt><dd class="after"></dd>
      <dt class="wide">발행 트랜잭션</dt><dd class="wide tx"></dd>
      <dt class="wide burn" hidden>소각 트랜잭션 (환불)</dt><dd class="wide burn" hidden></dd>
      <dt class="wide">주문번호</dt><dd class="wide order"></dd>
    </dl>
    <p class="sub summary-empty">발행 트랜잭션을 보내면 여기에 해시와 잔액이 나옵니다.</p>
    <div class="actions">
      <p class="note" role="status"></p>
      ${actions}
      <button class="small resume-refund" hidden>환불 이어서 하기</button>
      <button class="small repeat" hidden>같은 주문으로 다시 요청</button>
      <p class="sub repeat-hint" hidden>같은 주문을 한 번 더 보내도 다시 발행되지 않는지 확인합니다.</p>
    </div>`;
  root.querySelector('.steps').lastElementChild.hidden = true; // 결제 취소 줄은 발행이 실패했을 때만 보인다
  return root;
}

// 토스 결제창에서 결제를 마치지 못하고 돌아왔을 때. 주소에 code 와 message 가 붙어 온다.
export function showUnpaid(root, query) {
  const code = query.get('code');
  const toss = tossMessage(code, query.get('message'));
  root.querySelector('.title').textContent = toss.cancel ? '결제를 취소했습니다' : '결제를 마치지 못했습니다';
  root.querySelector('.summary-empty').textContent = '결제를 마치지 않아서 발행 트랜잭션을 보내지 않았습니다.';
  // 직접 취소한 것은 오류가 아니다. 알려 둔 코드는 한글 안내만, 모르는 코드는 코드도 같이 적는다.
  say(root.querySelector('.note'), toss.known ? toss.text : `${toss.text} (${code})`, !toss.cancel);
}

// 주문 하나를 끝까지 진행하면서 단계를 채운다. body 는 /api/confirm 에 보낼 { orderId, paymentKey, amount } 다.
// 응답이 올 때마다 onUpdate(order, busy) 를 부른다. 3단 화면은 이때 잔액과 목록을 다시 읽는다.
export function trackOrder(root, config, body, onUpdate = () => {}) {
  const $ = selector => root.querySelector(selector);
  const items = [...$('.steps').children];
  let shown = 0;        // 화면에 결과를 그린 단계 수
  let waitingSince = 0; // 블록 확인을 기다리기 시작한 시각
  // 칸이 화면에서 지워지면(차트로 돌아가기) 서버에 더 묻지 않고 멈춘다
  const stopped = () => !root.isConnected;

  // 한 단계의 모양(완료, 실패, 진행 중)과 설명을 바꾼다.
  function paint(index, state, text = '') {
    items[index].className = state;
    items[index].querySelector('.visually-hidden').textContent = words[state];
    items[index].querySelector('p').replaceChildren(...[text].flat());
  }

  // 체인 상태 네 칸(결과 화면에만 있다). 서버가 한 단계를 끝낼 때마다 체인을 새로 읽는다.
  async function drawChain() {
    if (!$('.stat-reserve')) return;
    try {
      const status = await get('/api/status?fresh=1');
      $('.stat-reserve').textContent = status.reserveFresh ? short(status.reserve) + ' 원' : '보고 만료';
      $('.stat-supply').textContent = short(status.totalSupply);
      $('.stat-today').textContent = `${short(status.issuedToday)} / ${short(config.dailyLimit)}`;
      $('.stat-balance').textContent = num(status.balance);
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
    if (refused && !steps.some(one => !one.ok)) steps.push({ name: names[steps.length], ok: false, text: data.message });

    // 새로 끝난 단계를 하나씩 그린다.
    for (; shown < steps.length; shown++) {
      if (shown) await sleep(800);
      paint(shown, steps[shown].ok ? 'ok' : 'fail', steps[shown].text);
    }
    if (busy && shown < names.length && !steps.some(one => !one.ok)) {
      // 다음 단계는 진행 중으로 보여 준다. 발행 트랜잭션을 보낸 뒤에는 해시와 기다린 시간도 보여 준다.
      let waiting = '진행 중입니다';
      if (order.status === 'issuing') {
        waitingSince ||= Date.now();
        const seconds = Math.round((Date.now() - waitingSince) / 1000);
        waiting = ['트랜잭션을 보냈습니다. 블록 확인을 기다리는 중입니다 (', Object.assign(document.createElement('span'), { className: 'elapsed', textContent: seconds }), '초 지남). ', txLink(order.issue_tx, config.chainId, true)];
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
      refund_stuck: '환불이 멈춘 주문입니다',
    };
    $('.title').textContent = refused ? titles.rejected
      : busy && order.status !== 'failed' ? '충전하는 중입니다'
      : titles[order?.status] || '아직 끝나지 않았습니다';

    const note = $('.note');
    if (refused) {
      const tampered = steps.some(one => /주문 금액은/.test(one.text || ''));
      say(note, tampered ? '결제되지 않았습니다. 금액 조작 때문에 거절됐습니다.' : '결제되지 않았습니다. 다시 시도하세요.');
    }
    // 발행 트랜잭션이 없는 채로 끝난 주문은 왜 없는지 적는다
    if (refused || order?.status === 'rejected') $('.summary-empty').textContent = '결제 승인에서 멈춰서 발행 트랜잭션을 보내지 않았습니다.';
    else if (['failed', 'canceled'].includes(order?.status) && !order.issue_tx) $('.summary-empty').textContent = '발행이 거절돼서 발행 트랜잭션을 보내지 않았습니다.';
    else if (busy) say(note, '끝날 때까지 이 화면을 열어 두세요.');
    else if (refundStuck.includes(order?.status)) say(note, '환불이 아직 끝나지 않았습니다. 아래 단추로 이어서 끝낼 수 있습니다.');
    // 토스가 결제 취소를 거절해서 멈춘 주문은 다시 보내지 않고 이유와 문의 방법을 보여 준다
    else if (order?.status === 'refund_stuck') say(note, order.reason, true);
    else if (working.includes(order?.status)) say(note, (data.message || '') + ' 아직 끝나지 않았습니다. 충전 내역에서 이어서 확인할 수 있습니다.', true);
    else if (data.repeated && pressed && order.status === 'issued') say(note, `이미 처리한 주문입니다. 다시 발행하지 않았습니다. 지금 잔액은 ${num((await get('/api/status?fresh=1')).balance)} KRWS입니다.`);
    // 같은 successUrl 로 새로고침해 끝난 주문을 다시 열면 누르지 않아도 이 안내를 보여 준다
    else if (data.repeated) say(note, '이미 끝난 주문입니다. 다시 결제하거나 발행하지 않았습니다.');
    else say(note, '');

    if (order?.issue_tx) {
      $('.summary').hidden = false;
      $('.summary-empty').hidden = true;
      // 충전이 끝나면 늘어난 KRWS 를 크게 보여 준다
      $('.gain').hidden = order.status !== 'issued' || order.balance_after === null;
      $('.gain').textContent = `+${num(order.amount)} KRWS`;
      $('.before').textContent = num(order.balance_before) + ' KRWS';
      $('.after').textContent = order.balance_after === null ? '확인 중' : num(order.balance_after) + ' KRWS';
      $('.tx').replaceChildren(txLink(order.issue_tx, config.chainId, false));
      $('.order').textContent = order.order_id;
      // 환불한 주문이면 소각 트랜잭션도 같이 보여 준다
      for (const node of root.querySelectorAll('.burn')) node.hidden = !order.redeem_tx;
      if (order.redeem_tx) $('dd.burn').replaceChildren(txLink(order.redeem_tx, config.chainId, false));
    }
    // 충전이 끝난 주문만 환불하러 갈 수 있다
    if ($('.to-refund')) $('.to-refund').hidden = busy || order?.status !== 'issued';
    // 끝난 주문은 같은 요청을 다시 보내 볼 수 있다. 중복 발행이 막히는지 확인하는 버튼이다.
    $('.resume-refund').hidden = !refundStuck.includes(order?.status);
    $('.repeat').hidden = $('.repeat-hint').hidden = busy || refused || !order || working.includes(order.status) || refundStuck.includes(order.status);
    onUpdate(order, busy);
  }

  async function run(pressed) {
    $('.repeat').disabled = true;
    // 기다리는 동안 지난 초를 1초마다 고친다. 칸을 닫거나 요청이 끝나면 멈춘다.
    const timer = setInterval(() => {
      if (stopped()) return clearInterval(timer);
      const elapsed = $('.elapsed');
      if (elapsed && waitingSince) elapsed.textContent = Math.round((Date.now() - waitingSince) / 1000);
    }, 1000);
    await follow('/api/confirm', body, working, (reply, running) => show(reply, running, pressed), stopped);
    clearInterval(timer);
    $('.repeat').disabled = false;
  }
  $('.repeat').onclick = () => run(true);
  // 환불이 중간에 멈춘 주문(redeeming, burned)은 서버의 환불 요청을 다시 보내서 끝낸다. 이미 보낸 소각은 다시 보내지 않는다.
  const doing = { redeeming: '소각을 블록에서 확인하는 중입니다', burned: '결제를 취소하는 중입니다' };
  $('.resume-refund').onclick = async () => {
    $('.resume-refund').disabled = true;
    const last = await follow('/api/refund', { orderId: body.orderId }, refundStuck, ({ data }) => {
      say($('.note'), (doing[data.order?.status] || '환불을 이어서 진행하는 중입니다') + '. 끝날 때까지 이 화면을 열어 두세요.');
    }, stopped);
    if (stopped()) return;
    $('.resume-refund').disabled = false;
    // 저장된 주문을 다시 읽어서 제목과 소각 트랜잭션을 고친다
    await run(false);
    if (last.data.order?.status === 'refunded') say($('.note'), '소각을 확인한 뒤 결제를 취소했습니다.');
    else say($('.note'), last.data.message || '아직 끝나지 않았습니다. 다시 눌러 주세요.', true);
  };
  paint(0, 'now', '진행 중입니다');
  return run(false);
}
