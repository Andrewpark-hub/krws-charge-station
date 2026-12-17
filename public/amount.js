// 충전 금액 직접 입력과 오늘 충전 합계 표시.
// 서버가 최종 검증을 하므로 여기 검사는 눈으로 먼저 알려 주는 용도다.
import { get, num } from './api.js';

// 입력한 값이 쓸 수 있는 금액이면 숫자를, 아니면 알려 줄 문장을 돌려준다.
export function checkAmount(text, { minAmount, maxAmount, unit }) {
  const value = Number(String(text).replace(/,/g, ''));
  if (!text || !Number.isInteger(value)) return { message: '숫자만 입력하세요.' };
  if (value < minAmount || value > maxAmount) return { message: `${num(minAmount)}원에서 ${num(maxAmount)}원까지 입력하세요.` };
  if (value % unit !== 0) return { message: `${num(unit)}원 단위로 입력하세요.` };
  return { value };
}

// 오늘 합계 문장
export function todayText({ used, limit }) {
  return `오늘 충전 ${num(used)}원 / 하루 한도 ${num(limit)}원 (남은 한도 ${num(Math.max(limit - used, 0))}원)`;
}

// config 는 /api/config, onPick(금액) 은 쓸 수 있는 금액을 입력했을 때 불린다.
// redraw 는 결제 버튼을 다시 그리는 함수(checkout.js 의 drawPay)다. 버튼을 켤지 끌지는 거기서만 정한다.
// 여기서 버튼을 직접 켜면 체인 상태 때문에 꺼 둔 버튼이 입력 칸을 비우는 순간 켜진다.
// 돌려주는 함수를 부르면 오늘 합계를 다시 읽는다.
export function setupAmount(config, onPick, redraw) {
  const input = document.querySelector('#custom');
  const note = document.querySelector('#custom-note');
  const today = document.querySelector('#today');
  input.min = config.minAmount;
  input.max = config.maxAmount;
  input.step = config.unit;
  input.oninput = () => {
    if (!input.value) {
      note.textContent = '';
      input.removeAttribute('aria-invalid');
      return redraw();
    }
    const { value, message } = checkAmount(input.value, config);
    note.textContent = message || '';
    // 잘못된 금액이면 이전 금액으로 결제되지 않게 표시해 둔다. drawPay 가 이 표시를 보고 충전하기를 막는다.
    input.setAttribute('aria-invalid', Boolean(message));
    if (value) onPick(value);
    else redraw();
  };
  async function refresh() {
    today.textContent = todayText(await get('/api/today'));
  }
  return refresh;
}

// 직접 입력 칸에 쓸 수 없는 금액이 들어 있는지
export const badCustom = () => document.querySelector('#custom').getAttribute('aria-invalid') === 'true';

// 빠른 버튼을 눌렀을 때 입력 칸을 비운다
export function clearCustom() {
  document.querySelector('#custom').value = '';
  document.querySelector('#custom-note').textContent = '';
  document.querySelector('#custom').removeAttribute('aria-invalid');
}
