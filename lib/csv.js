// 내 주문 내역을 CSV 글자로 바꾼다. 엑셀에서 한글이 안 깨지게 맨 앞에 BOM 을 붙인다.
const head = ['주문번호', '주문 시각', '금액(원)', '상태', '결제 수단', '결제 승인 시각', '발행 확인 시각', '소각 확인 시각', '발행 트랜잭션', '소각 트랜잭션', '쓴 금액(KRWS)', '환불 금액(원)'];

// 칸 하나. 쉼표, 따옴표, 줄바꿈이 있으면 따옴표로 감싼다.
// =, +, -, @ 로 시작하면 엑셀이 수식으로 읽을 수 있어서 앞에 작은따옴표를 붙인다.
function cell(value) {
  let text = value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function ordersCsv(rows) {
  const lines = rows.map(o => [o.order_id, o.created_at, o.amount, o.status, o.pay_method, o.paid_at, o.issued_at, o.burned_at, o.issue_tx, o.redeem_tx, o.spent, o.refund_amount].map(cell).join(','));
  return '\ufeff' + [head.join(','), ...lines].join('\r\n') + '\r\n';
}
