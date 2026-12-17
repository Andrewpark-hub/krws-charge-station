// 충전 결과 화면. 내역 탭의 "단계 보기", "이어서 확인" 으로 연다.
// 결제를 마치고 돌아오는 곳은 3단 화면(index.html)이고, 단계 칸은 두 화면이 steps.js 를 같이 쓴다.
import { get } from './api.js';
import { stepsPanel, showUnpaid, trackOrder } from './steps.js';

const $ = selector => document.querySelector(selector);
const query = new URLSearchParams(location.search);
const panel = stepsPanel(true, `
  <a class="button primary back" href="/index.html">충전소로 돌아가기</a>
  <a class="button to-refund" href="/index.html" hidden>이 충전 환불하러 가기</a>`);
$('#result').append(panel);
// 환불하러 가면 충전소가 환불 탭을 열게 이 브라우저 탭에 적어 둔다
panel.querySelector('.to-refund').onclick = () => sessionStorage.setItem('tab', 'refund');

async function init() {
  // 로그인이 풀렸으면 충전소 첫 화면(로그인 화면)으로 보낸다.
  const me = await get('/api/me');
  if (!me.user) return location.replace('/');
  $('#who').textContent = me.user.nickname;
  $('#account').hidden = false;
  const config = await get('/api/config');
  $('#mode').textContent = config.mode === 'mock' ? '모의 결제' : '토스 테스트 결제';
  if (query.has('code') && !query.has('paymentKey')) return showUnpaid(panel, query);
  await trackOrder(panel, config, { orderId: query.get('orderId'), paymentKey: query.get('paymentKey'), amount: Number(query.get('amount')) },
    (order, busy) => {
      panel.querySelector('.back').classList.toggle('secondary', busy);
      if (order) drawReceipt(order, config);
    });
}

// 결제 수단과 단계별 시각. 아직 일어나지 않은 단계는 줄을 숨긴다.
const time = value => new Date(value).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'medium', hour12: false, timeZone: 'Asia/Seoul' });
function drawReceipt(order, config) {
  $('#receipt').hidden = false;
  $('#r-method').textContent = order.pay_method || '확인되지 않음';
  for (const [id, value] of [['paid', order.paid_at], ['issued', order.issued_at], ['burned', order.burned_at]]) {
    $('#r-' + id).textContent = value ? time(value) : '-';
  }
  const hasRefundedAt = Boolean(order.refunded_at);
  $('#r-refunded-label').hidden = $('#r-refunded').hidden = !hasRefundedAt;
  $('#r-refunded').textContent = hasRefundedAt ? time(order.refunded_at) : '';
  // 환불 사유는 고른 주문에만 보인다
  $('#r-reason-label').hidden = $('#r-reason').hidden = !order.refund_reason;
  $('#r-reason').textContent = order.refund_reason || '';
  $('#r-order').textContent = order.order_id;
  $('#r-note').textContent = config.mode === 'toss-test'
    ? '토스 테스트 결제라서 실제 돈은 빠져나가지 않았고, 토스의 카드 영수증(매출전표)도 발급되지 않습니다. 이 확인서는 이 서비스가 기록한 내용입니다.'
    : '모의 결제라서 실제 결제가 아닙니다. 이 확인서는 이 서비스가 기록한 내용입니다.';
}
$('#copy-order').onclick = async () => {
  const button = $('#copy-order');
  try {
    await navigator.clipboard.writeText($('#r-order').textContent);
    button.textContent = '복사했습니다';
  } catch { button.textContent = '복사하지 못했습니다'; }
  setTimeout(() => { button.textContent = '주문번호 복사'; }, 1500);
};
$('#print').onclick = () => window.print();

init().catch(() => { panel.querySelector('.title').textContent = '서버에 연결하지 못했습니다. 새로고침해 주세요.'; });
