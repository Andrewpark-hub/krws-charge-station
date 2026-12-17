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
  if (!status.reserveFresh) return { kind: 'old', reason: '감사인의 준비금 보고가 하루 넘게 지났습니다.', step: '준비금 확인' };
  if (status.totalSupply + amount > status.reserve) return { kind: 'low', reason: '준비금이 부족하게 보고돼 있습니다.', step: '준비금 확인' };
  if (!status.kyc) return { kind: 'kyc', reason: 'KYC가 해제돼 있습니다.', step: 'KRWS 발행' };
  if (status.issuedToday + amount > dailyLimit) return { kind: 'limit', reason: '오늘 발행 한도가 찼습니다.', step: 'KRWS 발행' };
  return null;
}

// 결제 버튼이 chargeBlock 때문에 꺼졌을 때 버튼 바로 위에 보여 줄 문장. 왜 꺼졌는지와 어떻게 하면 다시 켜지는지를 같이 적는다.
// switches 는 이 화면에 시연용 스위치가 보이는지, local 은 anvil 인지, reporting 은 서버가 준비금 보고를 다시 올리는 중인지다.
const blockWhy = {
  old: '감사인 준비금 보고가 하루 넘게 지나서 지금은 충전이 멈춰 있어요.',
  low: '준비금이 발행량보다 적게 보고돼 있어서 지금은 충전이 멈춰 있어요.',
  kyc: '지갑의 KYC가 해제돼 있어서 지금은 충전이 멈춰 있어요.',
  limit: '이 금액이면 오늘 발행 한도를 넘어서 지금은 충전이 멈춰 있어요.',
};
const switchName = { old: '정상으로 보고', low: '정상으로 보고', kyc: 'KYC 다시 등록', limit: '다음 날로 넘기기' };
export function blockHelp(block, { switches = false, local = false, reporting = false } = {}) {
  if (!block) return '';
  let next;
  if (block.kind === 'old' && reporting) next = '서버가 준비금 보고를 새로 올리는 중이에요. 블록에 들어가면 버튼이 저절로 다시 켜져요.';
  else if (block.kind === 'limit' && !local) next = '한국 시간 오전 9시에 날짜가 바뀌면 다시 열려요.';
  else if (switches) next = `시연용 스위치에서 [${switchName[block.kind]}] 버튼을 누르면 다시 열려요.`;
  else next = '운영자가 체인 상태를 되돌리면 다시 열려요.';
  return `${blockWhy[block.kind]} ${next} 환불과 내역은 그대로 쓸 수 있어요.`;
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

// 청약철회 기간 안내. 서버가 주문에 붙인 마감 시각(refund_until)이 있으면 그대로 쓰고, 없으면 paid_at(없으면 created_at) + 7일로 계산한다.
// 남은 날(D-n)은 한국 날짜로 센다. 마감 날이면 D-day 다. 기간이 지나도 환불은 되므로 문구만 바꾼다.
const DAY = 24 * 60 * 60 * 1000;
export function withdrawInfo(order, now = Date.now()) {
  if (!order) return null;
  const base = order.paid_at ?? order.created_at;
  const until = order.refund_until ? Date.parse(order.refund_until) : base ? Date.parse(base) + 7 * DAY : NaN;
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(until) || !Number.isFinite(nowMs)) return null;
  const open = order.withdraw_open !== false && nowMs < until;
  const koreaDay = time => Date.parse(new Date(time + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)); // 한국 날짜의 0시
  const left = open ? Math.max(0, Math.round((koreaDay(until) - koreaDay(nowMs)) / DAY)) : null;
  const dDay = !open ? null : left > 0 ? 'D-' + left : 'D-day';
  const when = new Date(until).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
  const fullWhen = new Date(until).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
  return { until, open, left, dDay, when, fullWhen };
}

export function withdrawText(order, now = Date.now()) {
  const info = withdrawInfo(order, now);
  if (!info) return '';
  if (!info.open) return '청약철회 기간은 지났지만 남은 KRWS는 환불할 수 있어요.';
  return `청약철회 ${info.dDay}, ${info.when}까지(한국 시간)`;
}

// 환불 세 단계의 모양을 정한다. 결제 취소에서 멈춘 주문(burned, refund_stuck)은 빈 원 대신 멈춤(fail)으로 보여 준다.
export function refundStepStates(order, active = false) {
  const names = ['KRWS 소각 요청', '블록에서 소각 확인', '결제 취소'];
  const status = order?.status;
  const reached = status === 'refund_stuck' ? 2 : ['issued', 'redeeming', 'burned', 'refunded'].indexOf(status);
  return names.map((name, index) => {
    let state = '';
    if (index < reached) state = 'ok';
    else if (index === reached) state = active && status !== 'refund_stuck' ? 'now' : status !== 'issued' ? 'fail' : '';
    const word = { ok: '완료', now: '진행 중', fail: '멈춤', '': '대기' }[state];
    return { name, state, word };
  });
}

// 여기부터 시연용 사용과, 쓰고 남은 만큼만 돌려주는 환불에 쓰는 규칙.
const won = value => Number(value).toLocaleString('ko-KR');
// 충전 한 건에서 쓰고 남은 금액. spent 는 서버가 주문에 붙여 준 값으로, 그 충전에서 쓴 금액이다.
export const leftOf = order => order.amount - (order.spent || 0);
// 환불 확인 칸에 보여 주는 문구. 금액은 화면에서 입력받지 않고, 서버가 같은 식으로 다시 세어 그만큼만 환불한다.
export const refundText = order => `환불될 금액 ${won(leftOf(order))}원 (충전 ${won(order.amount)}원 중 사용 ${won(order.spent || 0)}원 제외)`;
// 주문 줄에 붙이는 사용 안내. 쓴 적이 없는 충전이면 빈 글자다.
export function spentText(order) {
  if (!order.spent) return '';
  if (order.status === 'issued') return `시연 사용 ${won(order.spent)} KRWS, 남은 ${won(leftOf(order))} KRWS`;
  if (order.status === 'refunded') return `시연 사용 ${won(order.spent)} KRWS를 빼고 ${won(order.refund_amount ?? leftOf(order))}원 환불`;
  return `시연 사용 ${won(order.spent)} KRWS`;
}
// 사용 탭에 입력한 금액이 맞는지 본다. 맞으면 빈 글자, 아니면 안내 문구를 돌려준다. 서버도 같은 것을 다시 확인한다.
export function spendProblem(amount, left, unit = 1000) {
  if (!Number.isInteger(amount) || amount < unit || amount % unit !== 0) return `${won(unit)} KRWS 단위로 입력하세요.`;
  if (amount > left) return `남은 KRWS는 ${won(left)}개예요. 그보다 많이 쓸 수 없어요.`;
  return '';
}
