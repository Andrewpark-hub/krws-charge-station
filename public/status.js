// 운영 상태 화면. 체인의 준비금, 발행량, 감사 보고 시각, 가스비 잔액과 충전 기록의 합계를 보여 준다.
import { post, say, num } from './api.js';

const $ = selector => document.querySelector(selector);
const DAY = 86400;
const LOW_ETH = 0.01; // 이보다 적으면 가스비가 모자랄 수 있다고 알린다. 내가 정한 기준이다.

// 남은 초를 "12시간 5분" 모양으로
function span(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return hours ? `${hours}시간 ${minutes}분` : `${minutes}분`;
}

// Sepolia 면 주소를 Etherscan 링크로, 로컬 anvil 이면 글자로 보여 준다
function wallet(node, eth, address, chainId) {
  const name = chainId === 11155111
    ? Object.assign(document.createElement('a'), { href: 'https://sepolia.etherscan.io/address/' + address, target: '_blank', rel: 'noreferrer', textContent: address.slice(0, 8) + '…' + address.slice(-6) })
    : Object.assign(document.createElement('code'), { textContent: address.slice(0, 8) + '…' + address.slice(-6) });
  node.replaceChildren(`${Number(eth).toFixed(4)} ETH `, name);
}

function draw(ops) {
  $('#block-line').textContent = `블록 ${num(ops.block)} 기준, ${new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul' })} 확인`;

  // 준비금과 담보 비율
  $('#reserve').textContent = num(ops.reserve) + ' 원';
  $('#supply').textContent = num(ops.totalSupply) + ' KRWS';
  const ratio = ops.totalSupply ? Math.round(ops.reserve / ops.totalSupply * 100) : null;
  $('#ratio').textContent = ratio === null ? '발행량이 0이라 계산하지 않습니다' : num(ratio) + '%';
  // 보고 시각에서 하루가 지나면 만료. 남은 시간은 이 블록의 시각 기준이다.
  const left = ops.reportedAt + DAY - ops.time;
  $('#expires').textContent = left > 0 ? `${span(left)} 남음` : `${span(-left)} 전에 만료됨`;
  const problems = [];
  if (left <= 0) problems.push('감사 보고가 만료됐습니다. 새로 발행할 수 없습니다.');
  if (ops.reserve < ops.totalSupply) problems.push('총 발행량이 준비금보다 많습니다.');
  say($('#reserve-note'), problems.join(' '), problems.length > 0);

  // 가스비
  wallet($('#issuer-eth'), ops.issuer.eth, ops.issuer.address, ops.chainId);
  wallet($('#user-eth'), ops.user.eth, ops.user.address, ops.chainId);
  const low = [];
  if (Number(ops.issuer.eth) < LOW_ETH) low.push('발행사 지갑');
  if (Number(ops.user.eth) < LOW_ETH) low.push('시연 지갑');
  say($('#gas-note'), low.length ? `${low.join('과 ')}의 ETH 가 ${LOW_ETH} 아래입니다. 가스비가 모자라면 ${low.includes('발행사 지갑') ? '충전(발행)' : '환불(소각)'}이 멈춥니다.` : '', low.length > 0);

  // 누적 발행과 소각, 체인 총 발행량과의 대조
  const net = ops.db.issued - ops.db.burned;
  $('#issued').textContent = num(ops.db.issued) + ' KRWS';
  $('#burned').textContent = num(ops.db.burned) + ' KRWS';
  $('#net').textContent = num(net) + ' KRWS';
  say($('#total-note'), net === ops.totalSupply ? '' : `충전 기록으로 센 ${num(net)} KRWS가 체인 총 발행량 ${num(ops.totalSupply)} KRWS와 다릅니다.`, net !== ops.totalSupply);

  // 환불 대조. 지갑 잔액은 환불 안 한 주문의 합계와 같아야 한다.
  const check = ops.reconcile;
  const lost = check.burnedOnly;
  $('#wallet-krws').textContent = num(check.wallet) + ' KRWS';
  $('#held').textContent = num(check.held) + ' 원';
  $('#redeeming-sum').textContent = num(check.redeeming) + ' 원';
  $('#spent-sum').textContent = num(check.spent) + ' KRWS' + (check.spending ? ` (블록 확인 전 ${num(check.spending)})` : '');
  $('#stuck').textContent = lost.count ? `${num(lost.count)}건, ${num(lost.amount)} 원 (${lost.ids.join(', ')})` : '0건';
  $('#slow').textContent = num(check.slowRedeeming) + '건';
  const warnings = [];
  const expected = check.held + check.redeeming + check.spending; // 환불 중인 주문과 블록 확인 전인 사용은 아직 지갑에 남아 있을 수 있다
  if (check.wallet !== expected) warnings.push(`지갑 잔액 ${num(check.wallet)} KRWS 가 환불 안 한 주문과 환불 중인 주문의 합계 ${num(expected)} 원과 다릅니다.`);
  if (lost.count) warnings.push('소각은 됐지만 돈이 나가지 않은 주문이 있습니다.');
  if (check.slowRedeeming) warnings.push('10분 넘게 환불 중인 주문이 있습니다.');
  say($('#check-note'), warnings.join(' '), warnings.length > 0);
}

async function load() {
  if (document.hidden) return;
  const reply = await fetch('/api/ops');
  // 로그인이 풀렸으면 로그인 입구로 보낸다
  if (reply.status === 401) return location.replace('/');
  if (!reply.ok) return say($('#boot-note'), '운영 상태를 읽지 못했습니다. 잠시 뒤 다시 시도됩니다.', true);
  say($('#boot-note'), '');
  draw(await reply.json());
}

$('#logout').onclick = async () => {
  await post('/api/auth/logout', {});
  location.assign('/');
};
const tryLoad = () => load().catch(() => say($('#boot-note'), '서버에 연결하지 못했습니다. 새로고침해 주세요.', true));
tryLoad();
setInterval(tryLoad, 10000);
document.addEventListener('visibilitychange', tryLoad);
