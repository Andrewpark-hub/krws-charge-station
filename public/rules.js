// 화면이 판단할 때 쓰는 규칙. 화면 요소를 건드리지 않아서 테스트에서 그대로 불러 쓴다.

// 충전이나 환불이 중간에 멈춘 주문 상태 (서버 orders.js, lib/app.js 의 상태 이름과 같다)
export const chargeStuck = ['paid', 'issuing', 'failed']; // 결제는 됐고 발행이나 결제 취소가 안 끝남
export const refundStuck = ['redeeming', 'burned'];       // 소각을 보냈고 블록 확인이나 결제 취소가 안 끝남

// 로그인했을 때 알림 배너로 알릴 주문. skip 은 지금 화면에서 이미 진행 중인 주문번호들이다.
export function stuckOrders(orders, skip = []) {
  return orders.filter(order => [...chargeStuck, ...refundStuck].includes(order.status) && !skip.includes(order.order_id));
}

// 지금 충전하면 거절되는 상태인지 본다. 거절되면 { reason, step } 을 돌려주고 아니면 null 이다.
// 결제 버튼을 끄는 데 쓴다. step 은 거절되는 단계 이름이다.
export function chargeBlock(status, amount, dailyLimit) {
  if (!status) return null;
  if (!status.reserveFresh) return { reason: '감사인의 준비금 보고가 하루 넘게 지났습니다.', step: '준비금 확인' };
  if (status.totalSupply + amount > status.reserve) return { reason: '준비금이 부족하게 보고돼 있습니다.', step: '준비금 확인' };
  if (!status.kyc) return { reason: 'KYC가 해제돼 있습니다.', step: 'KRWS 발행' };
  if (status.issuedToday + amount > dailyLimit) return { reason: '오늘 발행 한도가 찼습니다.', step: 'KRWS 발행' };
  return null;
}

// 토스 결제창이 돌려주는 오류 코드를 한글 안내로 바꾼다. cancel 이 참이면 사용자가 직접 닫은 것이라 오류로 보이지 않는다.
// 코드와 뜻은 토스페이먼츠 공식 문서 https://docs.tosspayments.com/reference/error-codes 에서 확인했다 (2026-12-17).
// PAY_PROCESS_CANCELED 는 https://docs.tosspayments.com/guides/v2/payment-widget/integration 에서 확인했다 (2026-12-17).
//   PAY_PROCESS_CANCELED  구매자가 결제를 취소함 (failUrl 에는 orderId 가 안 붙어 온다)
//   PAY_PROCESS_ABORTED   결제가 진행되지 않았거나 실패함
//   REJECT_CARD_COMPANY   카드사가 승인을 거절함
//   REJECT_CARD_PAYMENT   카드 한도 초과나 잔액 부족
//   EXCEED_MAX_DAILY_PAYMENT_COUNT 하루 결제 가능 횟수 초과
const tossTexts = {
  PAY_PROCESS_CANCELED: '결제를 취소했습니다. 다시 충전할 수 있습니다.',
  PAY_PROCESS_ABORTED: '결제가 진행되지 않았습니다. 다시 충전해 주세요.',
  REJECT_CARD_COMPANY: '카드사가 결제를 승인하지 않았습니다. 다른 카드로 다시 시도하거나 카드사에 문의하세요.',
  REJECT_CARD_PAYMENT: '카드 한도를 넘었거나 잔액이 부족해서 결제하지 못했습니다.',
  EXCEED_MAX_DAILY_PAYMENT_COUNT: '하루에 결제할 수 있는 횟수를 넘었습니다. 내일 다시 시도하세요.',
};
// message 는 토스가 같이 준 문구다. 우리가 한글로 바꿔 둔 코드가 아니면 그 문구를 그대로 쓴다.
export function tossMessage(code, message) {
  return {
    text: tossTexts[code] || message || '결제 수단과 약관 동의를 확인한 뒤 다시 시도하세요.',
    cancel: code === 'PAY_PROCESS_CANCELED',
    known: code in tossTexts,
  };
}

// 환불 탭에 보이는 청약철회 기간 안내. 서버가 주문에 붙인 마감 시각(refund_until)과 기간 안인지(withdraw_open)로 만든다.
// 남은 날(D-n)은 한국 날짜로 센다. 마감 날이면 D-day 다. 기간이 지나도 환불은 되므로 문구만 바꾼다.
const DAY = 24 * 60 * 60 * 1000;
export function withdrawText(order, now = Date.now()) {
  if (!order.refund_until) return '';
  if (!order.withdraw_open) return '청약철회 기간은 지났지만 남은 KRWS는 환불할 수 있어요.';
  const until = Date.parse(order.refund_until);
  const koreaDay = time => Date.parse(new Date(time + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)); // 한국 날짜의 0시
  const left = Math.round((koreaDay(until) - koreaDay(now)) / DAY);
  const when = new Date(until).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
  return `청약철회 ${left > 0 ? 'D-' + left : 'D-day'}, ${when}까지(한국 시간)`;
}
