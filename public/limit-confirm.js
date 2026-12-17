// Sepolia 에서 시연용 하루 발행 한도를 채우기 전에 띄우는 자체 확인 칸.
// 브라우저 confirm() 대신 환불 탭과 같은 모양(.confirm)으로 한 번 더 묻는다.

let box = null;

export const hasLimitConfirm = () => Boolean(box?.isConnected);

export function clearLimitConfirm() {
  box?.remove();
  box = null;
}

export function toggleLimitConfirm(button, onConfirm, doc = globalThis.document) {
  if (hasLimitConfirm()) {
    clearLimitConfirm();
    button.textContent = '오늘 한도 채우기';
    return;
  }
  button.textContent = '취소';
  const warn = Object.assign(doc.createElement('p'), {
    className: 'sub',
    textContent: 'Sepolia에서는 내일 오전 9시까지 충전이 막힙니다. 한도를 채울까요?',
  });
  const go = Object.assign(doc.createElement('button'), {
    type: 'button',
    className: 'small danger',
    textContent: '한도 채우기',
  });
  go.onclick = () => {
    clearLimitConfirm();
    onConfirm();
  };
  box = Object.assign(doc.createElement('div'), { className: 'confirm', id: 'limit-confirm' });
  box.append(warn, go);
  button.parentElement.append(box);
}
