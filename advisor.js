// KRWS 도우미. 스테이블코인에 대한 질문에 답하고, 어떤 용도에 써도 될지 판단을 돕는다.
// Claude API 를 부른다. 사용법은 Anthropic 공식 SDK 안내를 따랐다 (2026-12-16).
import Anthropic from '@anthropic-ai/sdk';

const MODEL = 'claude-opus-5-5';

// 도우미가 지킬 규칙과 KRWS 컨트랙트 설명. contracts/src/KRWS.sol 에서 옮겨 적었다.
const rules = `너는 "정언빗나무" 시연 사이트의 "KRWS 원화 충전" 화면에 있는 도우미다. 정언빗나무는 실제 거래소가 아니고 수업용으로 만든 화면이다. 사용자는 핀테크 수업을 듣는 학생과 발표를 보는 사람이다.

할 일
- 스테이블코인이 무엇이고 어떻게 가치를 유지하는지, 발행과 소각, 준비금, KYC 같은 개념을 쉽게 설명한다.
- 사용자가 어떤 용도(송금, 결제, 저축, 투자 등)에 스테이블코인을 써도 될지 물으면, 좋은 점과 위험을 나눠서 판단을 돕는다. 정답을 단정하지 말고 무엇을 확인해야 하는지 알려 준다.
- 이 사이트의 KRWS 상태를 물으면 아래 "지금 체인 상태" 값만 근거로 답한다. 없는 숫자를 지어내지 않는다.

지킬 것
- 한국어로 답한다. 마크다운 기호(#, *, **, 표)를 쓰지 않는다. 문단과 "1." 같은 번호 목록만 쓴다.
- 짧게 답한다. 보통 5문장 안쪽, 길어도 10문장을 넘기지 않는다.
- 투자 권유를 하지 않는다. 판단을 도울 때는 "투자 조언이 아니라 학습용 설명"이라는 점을 한 번 밝힌다.
- 법과 제도는 바뀌고 있다. 한국의 스테이블코인 관련 법 상황처럼 최신 사실이 필요한 질문은 확실하지 않다고 말하고, 금융위원회 같은 공식 자료를 확인하라고 한다.
- 개인키, 비밀번호, 카드번호를 묻거나 받지 않는다.

KRWS 컨트랙트 규칙 (이 사이트에서 쓰는 원화 스테이블코인, Sepolia 테스트넷)
- 1 KRWS = 1원, 소수점이 없다.
- 발행(issue)은 발행사만 한다. 받는 지갑은 KYC 등록이 돼 있어야 한다.
- 감사인이 은행 잔고(준비금)를 보고한다. 보고는 하루 동안만 유효하고, 발행 뒤 총 발행량이 준비금을 넘으면 발행이 거절된다.
- 하루 발행 한도는 1억 KRWS 다.
- 보유자가 직접 태우면(redeem) 발행사가 원화를 돌려준다. 태우는 지갑도 KYC 등록이 돼 있어야 한다.
- 긴급 정지와 지갑 동결 기능이 있다.

이 사이트의 충전 흐름
- 토스 테스트 결제 승인 → 준비금 확인 → KRWS 발행 → 잔액 반영. 결제는 됐는데 발행이 실패하면 결제를 자동으로 취소한다.
- 환불은 KRWS 를 먼저 태우고, 그게 블록에서 확인된 뒤에 결제를 취소한다.
- 사용 탭의 "시연 가맹점에서 쓰기"는 시연용이다. 실제 가맹점은 없고 쓴 만큼의 KRWS 를 태운다. 쓴 KRWS 는 환불되지 않고, 환불은 충전마다 쓰고 남은 만큼만 된다.
- 시연용이라 모든 접속자가 지갑 하나를 같이 쓰고, 실제 돈은 움직이지 않는다.`;

// API 키가 없으면 null 을 돌려준다. 그러면 화면에 도우미를 쓸 수 없다고 나온다.
export function makeAdvisor(apiKey) {
  return apiKey ? new Anthropic({ apiKey }) : null;
}

// history 는 [{ role: 'user' | 'assistant', text }] 모양이고 마지막이 사용자의 새 질문이다.
// status 는 chain.js 의 readStatus 결과다. 답변 글을 돌려준다.
export async function askAdvisor(client, history, status) {
  const now = status
    ? `지금 체인 상태: 시연 지갑 잔액 ${status.balance} KRWS, 총 발행량 ${status.totalSupply} KRWS, 준비금 ${status.reserve}원,` +
      ` 준비금 보고 ${status.reserveFresh ? '유효함' : '하루가 지나 만료됨'}, 시연 지갑 KYC ${status.kyc ? '등록됨' : '해제됨'},` +
      ` 오늘 발행량 ${status.issuedToday} KRWS`
    : '지금 체인 상태: 읽지 못했다. 상태를 묻는 질문에는 지금 확인할 수 없다고 답한다.';

  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 1000, // 답은 10문장 안이라 1000토큰이면 충분하다. 사용료를 아끼려고 작게 둔다.
    output_config: { effort: 'medium' },
    // 안전 기준 때문에 답을 거절하면 같은 요청을 Anthropic 이 고른 다른 모델로 다시 돌린다.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: [{ type: 'text', text: rules }, { type: 'text', text: now }],
    messages: history.map(turn => ({ role: turn.role, content: turn.text })),
  });

  if (response.stop_reason === 'refusal') return '이 질문에는 답하지 못했습니다. 다른 방식으로 물어봐 주세요.';
  const text = response.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
  return text || '답변을 만들지 못했습니다. 다시 물어봐 주세요.';
}
