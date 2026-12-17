// 방문자용 예외 체험. 충전 패널의 "예외 체험하기" 상자에서 고른 조건으로 내 주문 하나만 거절되게 한다.
// 위쪽 시연용 스위치는 체인 상태를 바꿔서 모든 접속자에게 영향을 주므로 배포 주소에서는 잠겨 있다.
// 이 상자는 체인을 건드리지 않아서 누구나 쓸 수 있다. 서버는 주문에 trial 을 적어 두고 그 주문만 거절한다.
import { num } from './api.js';

const notes = {
  tamper: amount => `금액 조작을 골랐습니다. 주문은 ${num(amount)}원인데 결제는 1,000원만 해서 결제 승인 단계에서 거절됩니다.`,
  reserve: () => '준비금 부족을 골랐습니다. 이 주문만 준비금 확인 단계에서 거절되고 결제는 자동으로 취소됩니다.',
  kyc: () => 'KYC 미등록을 골랐습니다. 이 주문만 KRWS 발행 단계에서 거절되고 결제는 자동으로 취소됩니다.',
  limit: () => '하루 한도 초과를 골랐습니다. 이 주문만 KRWS 발행 단계에서 거절되고 결제는 자동으로 취소됩니다.',
};

// 고른 예외. 고르지 않았으면 null
export function trialOf() {
  return document.querySelector('[name=trial]:checked')?.value || null;
}

// 금액 아래에 보여 줄 안내. 고르지 않았으면 빈 글자
export function trialNote(amount) {
  const trial = trialOf();
  return trial ? notes[trial](amount) : '';
}

export function setupTrial(onChange) {
  for (const input of document.querySelectorAll('[name=trial]')) input.onchange = onChange;
}
