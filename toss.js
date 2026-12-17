// 토스페이먼츠 서버에 결제 승인과 취소를 요청한다.
// 주소와 요청 형식은 공식 문서를 읽고 확인했다 (2026-12-16).
//   승인, 취소, 조회  https://docs.tosspayments.com/reference
//   인증, 멱등키      https://docs.tosspayments.com/reference/using-api/authorization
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

// 결제 전액 취소. 취소된 것이 확인되면 true. order 는 DB 의 주문 한 줄이다.
export async function cancelToss(order, reason, secret, fetchImpl) {
  const path = encodeURIComponent(order.payment_key);
  const result = await request(path + '/cancel', {
    method: 'POST', headers: { 'Idempotency-Key': 'krws-cancel-' + order.order_id }, body: JSON.stringify({ cancelReason: reason })
  }, secret, fetchImpl);
  if (result.status === 200 && result.data.status === 'CANCELED') return true;
  // 응답을 못 받았거나 이미 취소된 결제(ALREADY_CANCELED_PAYMENT)일 수 있다. 조회해서 확인한다.
  const current = await request(path, { method: 'GET' }, secret, fetchImpl);
  return current.status === 200 && current.data.status === 'CANCELED';
}
