// 토스페이먼츠 서버에 결제 승인과 취소를 요청한다.
// 주소와 요청 형식은 공식 문서를 읽고 확인했다 (2026-12-16).
//   승인, 취소, 조회  https://docs.tosspayments.com/reference
//   인증, 멱등키      https://docs.tosspayments.com/reference/using-api/authorization
import { createHmac, timingSafeEqual } from 'node:crypto';

const api = 'https://api.tosspayments.com/v1/payments/';

// 시크릿 키 뒤에 콜론을 붙여 base64 로 바꾼 값이 인증 헤더다.
// 응답을 못 받으면 status 0 으로 돌려준다.
async function request(path, options, secret, fetchImpl) {
  try {
    const response = await fetchImpl(api + path, {
      ...options,
      headers: {
        Authorization: 'Basic ' + Buffer.from(secret + ':').toString('base64'),
        'Content-Type': 'application/json',
        ...options.headers
      },
      redirect: 'error', signal: AbortSignal.timeout(8000)
    });
    return { status: response.status, data: await response.json() };
  } catch {
    return { status: 0, data: {} };
  }
}

// 결제 승인. outcome 은 셋 중 하나다.
//   paid      승인됨. totalAmount 는 토스가 실제로 승인한 금액
//   declined  승인 안 됨
//   pending   결과를 모름. 같은 주문으로 다시 확인해야 한다
export async function confirmToss(input, secret, fetchImpl) {
  const { orderId, paymentKey } = input;
  const mine = data => data?.orderId === orderId && data.paymentKey === paymentKey && data.currency === 'KRW';
  // method 는 카드, 간편결제 같은 결제 수단. 간편결제면 토스페이 같은 업체 이름도 붙인다.
  const paid = data => ({ outcome: 'paid', totalAmount: data.totalAmount, ...(data.method && { method: data.method + (data.easyPay?.provider ? `(${data.easyPay.provider})` : '') }) });

  // 같은 주문을 다시 요청해도 승인이 두 번 되지 않게 멱등키를 붙인다.
  const result = await request('confirm', {
    method: 'POST', headers: { 'Idempotency-Key': 'krws-confirm-' + orderId }, body: JSON.stringify(input)
  }, secret, fetchImpl);
  if (result.status === 200 && mine(result.data) && result.data.status === 'DONE') return paid(result.data);

  // 응답을 못 받았거나 거절됐으면 결제를 조회해서 판정한다.
  // 결제위젯 키(test_gsk_)로는 orderId 조회를 쓸 수 없어서 paymentKey 로 조회한다.
  const current = await request(encodeURIComponent(paymentKey), { method: 'GET' }, secret, fetchImpl);
  if (current.status === 200 && mine(current.data) && current.data.status === 'DONE') return paid(current.data);
  const declined = { outcome: 'declined', code: result.data?.code };
  if (current.status === 200 && mine(current.data) && ['ABORTED', 'EXPIRED', 'CANCELED'].includes(current.data.status)) return declined;
  // 토스가 오류 코드를 달아 거절했고(4xx), 조회해 보니 그런 결제가 없다.
  // 결제가 아직 인증 상태(IN_PROGRESS)로 남아 있으면 거절로 단정하지 않고 pending 으로 둔다.
  if (result.status >= 400 && result.status < 500 && current.status === 404) return declined;
  return { outcome: 'pending' };
}

// 환불할 금액. 환불을 시작할 때 주문에 적은 refund_amount(그 충전에서 쓰고 남은 금액)다.
// 이 칸이 생기기 전에 환불을 시작한 주문은 비어 있어서 주문 금액 전액으로 본다.
export const refundAmountOf = order => order.refund_amount ?? order.amount;

// 취소가 끝났는지 본다. 전액 취소(CANCELED)거나, 부분 취소(PARTIAL_CANCELED)이고 취소 이력(cancels)의 합계가 환불 금액 이상이면 끝난 것이다.
// 필드 이름과 상태 값은 https://docs.tosspayments.com/reference 의 Payment 객체에서 확인했다 (2026-12-17).
function canceled(payment, amount) {
  if (payment?.status === 'CANCELED') return true;
  const sum = (payment?.cancels || []).reduce((total, one) => total + one.cancelAmount, 0);
  return payment?.status === 'PARTIAL_CANCELED' && sum >= amount;
}

// 다시 보내도 결과가 바뀌지 않는 취소 오류. 이 코드를 받으면 사람이 직접 처리해야 한다.
// 코드와 뜻은 https://docs.tosspayments.com/reference/error-codes 에서 확인했다 (2026-12-17).
//   EXCEED_MAX_REFUND_DUE       환불 가능한 기간이 지났다
//   NOT_CANCELABLE_PAYMENT      취소할 수 없는 결제다
//   NOT_CANCELABLE_AMOUNT       취소할 수 없는 금액이다
//   NOT_ALLOWED_PARTIAL_REFUND  에스크로, 현금 카드 결제는 부분 환불이 안 된다
//   REFUND_REJECTED             결제사가 환불을 거절했다
//   ALREADY_REFUND_PAYMENT      이미 환불된 결제다 (조회해서 취소된 게 확인되면 성공으로 본다)
export const stuckCodes = ['EXCEED_MAX_REFUND_DUE', 'NOT_CANCELABLE_PAYMENT', 'NOT_CANCELABLE_AMOUNT', 'NOT_ALLOWED_PARTIAL_REFUND', 'REFUND_REJECTED', 'ALREADY_REFUND_PAYMENT'];

// 소각하기 전에 결제를 조회해서 지금 취소할 수 있는지 본다.
//   { ok: true }               취소할 수 있다
//   { ok: false, reason }      취소할 수 없다. 소각하면 안 된다
//   { ok: false, unknown }     조회하지 못했다. 잠시 뒤 다시 본다
export async function checkCancelable(order, secret, fetchImpl) {
  const current = await request(encodeURIComponent(order.payment_key), { method: 'GET' }, secret, fetchImpl);
  if (current.status !== 200) return { ok: false, unknown: true };
  const { status, balanceAmount, isPartialCancelable } = current.data;
  if (!['DONE', 'PARTIAL_CANCELED'].includes(status)) return { ok: false, reason: `토스 결제 상태가 ${status} 라서 취소할 수 없습니다.` };
  const amount = refundAmountOf(order);
  if (!(balanceAmount >= amount)) return { ok: false, reason: `토스 결제에서 취소할 수 있는 금액이 ${balanceAmount}원이라 ${amount}원을 취소할 수 없습니다.` };
  // 쓰고 남은 만큼만 돌려주려면 부분 취소가 돼야 한다. isPartialCancelable 이 false 인 결제는 전액 취소만 된다.
  // (https://docs.tosspayments.com/reference 의 Payment 객체, 2026-12-17 확인. 에스크로, 현금 카드 결제가 그렇다)
  if (amount < order.amount && isPartialCancelable === false) return { ok: false, reason: '이 결제 수단은 일부만 취소할 수 없어서 쓰고 남은 금액을 자동으로 환불하지 못합니다.' };
  return { ok: true };
}

// 토스 취소 요청에 적는 사유(cancelReason, 최대 200자). 사용자가 고른 사유가 있으면 뒤에 붙인다.
export const cancelReasonOf = order => ('고객 환불 요청' + (order.refund_reason ? ` (${order.refund_reason})` : '')).slice(0, 200);

// 결제를 조회만 해서 이 주문이 진짜 취소됐는지 본다. 취소를 다시 요청하지는 않는다.
// 웹훅을 받았을 때(웹훅 본문은 믿지 않는다), 그리고 토스가 거절해서 멈춘 주문(refund_stuck)을 운영자가 토스 콘솔에서 직접 취소했는지 볼 때 쓴다.
//   { canceled: true }    토스에서 취소된 것을 확인했다
//   { canceled: false }   조회했더니 취소되지 않았다(웹훅이 틀렸거나 다른 결제다)
//   { unknown: true }     조회하지 못했다
export async function lookupCanceled(order, secret, fetchImpl) {
  const current = await request(encodeURIComponent(order.payment_key), { method: 'GET' }, secret, fetchImpl);
  if (current.status !== 200) return { unknown: true };
  const mine = current.data.paymentKey === order.payment_key && current.data.orderId === order.order_id;
  return { canceled: mine && canceled(current.data, refundAmountOf(order)) };
}

// 결제 취소. order 는 DB 의 주문 한 줄이다. 결과는 셋 중 하나다.
//   { ok: true }                취소된 것을 확인했다
//   { ok: false, stuck: true }  다시 보내도 안 되는 오류(code)를 받았다
//   { ok: false }               응답을 못 받았거나 잠깐 난 오류다. 다시 보내면 된다
export async function cancelToss(order, reason, secret, fetchImpl) {
  const path = encodeURIComponent(order.payment_key);
  const amount = refundAmountOf(order);
  // 환불 금액이 주문 금액보다 적을 때만 cancelAmount 를 넣는다. 없으면 토스가 전액 취소한다.
  const body = { cancelReason: reason, ...(amount < order.amount && { cancelAmount: amount }) };
  const result = await request(path + '/cancel', {
    method: 'POST', headers: { 'Idempotency-Key': 'krws-cancel-' + order.order_id }, body: JSON.stringify(body)
  }, secret, fetchImpl);
  if (result.status === 200 && canceled(result.data, amount)) return { ok: true };
  // 응답을 못 받았거나 이미 취소된 결제(ALREADY_CANCELED_PAYMENT, ALREADY_REFUND_PAYMENT)일 수 있다. 조회해서 확인한다.
  const current = await request(path, { method: 'GET' }, secret, fetchImpl);
  if (current.status === 200 && canceled(current.data, amount)) return { ok: true };
  const code = result.data?.code;
  return { ok: false, code, stuck: stuckCodes.includes(code) };
}

// 웹훅 서명 확인. 공식 문서(2026-12-17 확인)
//   https://docs.tosspayments.com/guides/v2/webhook
//   https://docs.tosspayments.com/reference/using-api/webhook-events#웹훅-헤더
// 서명 대상은 "{받은 본문 원문}:{tosspayments-webhook-transmission-time}" 이고, 개발자센터의 보안 키로 HMAC SHA-256 을 한다.
// 서명 헤더는 "v1:base64,v1:base64" 모양이라 서명이 둘 이상일 수 있고, 하나라도 맞으면 토스가 보낸 것이다.
// 전송 시각이 지금과 5분 넘게 차이 나면 예전 웹훅을 다시 보낸 것일 수 있어서 받지 않는다.
const WEBHOOK_MAX_AGE = 5 * 60 * 1000;
export function verifyWebhook(rawBody, headers, secret, now = Date.now()) {
  const signature = headers['tosspayments-webhook-signature'];
  const sentAt = headers['tosspayments-webhook-transmission-time'];
  if (typeof signature !== 'string' || typeof sentAt !== 'string') return false;
  // 문서의 헤더 예시는 2024-09-05T12:19:21+09:00 처럼 시간대가 붙어 있다. 혹시 시간대가 없으면 서버 시간대(Vercel 은 UTC)로 읽지 않고
  // 한국 시간(+09:00)으로 읽는다. 토스의 createdAt 도 시간대 없이 오고 KST 기준으로 읽으라고 적혀 있다.
  const time = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/i.test(sentAt) ? sentAt : sentAt + '+09:00');
  if (Number.isNaN(time) || Math.abs(now - time) > WEBHOOK_MAX_AGE) return false;
  const expected = createHmac('sha256', secret).update(rawBody).update(':' + sentAt).digest();
  return signature.split(',').some(part => {
    const [version, value] = part.trim().split(':');
    if (version !== 'v1' || !value) return false;
    const given = Buffer.from(value, 'base64');
    // timingSafeEqual 은 길이가 다르면 오류를 내므로 길이를 먼저 본다
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
