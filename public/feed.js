// 최근 충전 목록, 서버 시계, 예상 도착 시간, 발행량 차트의 값. 5초마다 우리 서버(/api/activity)에 묻는다.
// 다른 사람의 충전도 같이 보이지만 서버가 시각, 금액, 상태만 준다. 누가 충전했는지는 오지 않는다.
import { get, num } from './api.js';
import { setSupply } from './chart.js';

const $ = selector => document.querySelector(selector);
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);
const labels = {
  paid: '결제 승인', issuing: '발행 중', issued: '충전 완료', rejected: '결제 거절', failed: '발행 실패',
  canceled: '결제 취소', redeeming: '환불 중', burned: '환불 중', refunded: '환불 완료',
};
const pad = value => String(value).padStart(2, '0');
let offset = 0;  // 서버 시계에서 이 컴퓨터 시계를 뺀 값(ms)
let seen = null; // 지난번에 그린 주문들의 시각. 새로 생긴 줄을 깜빡이게 하는 데 쓴다
let local = false;

// 오늘 것은 시:분:초, 그 전 것은 월.일 시:분 으로 적는다
function when(text) {
  const at = new Date(text);
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  if (at.toDateString() === new Date().toDateString()) return `${clock}:${pad(at.getSeconds())}`;
  return `${pad(at.getMonth() + 1)}.${pad(at.getDate())} ${clock}`;
}

// 충전이 끝나 발행량이 늘어난 줄은 빨강 +, 환불이 끝나 줄어든 줄은 파랑 - 로 적는다. 나머지는 색 없이 금액만 적는다.
function row(order, fresh) {
  const sign = order.status === 'issued' ? '+' : order.status === 'refunded' ? '-' : '';
  const line = el('tr', { className: fresh ? 'new' : '' });
  line.append(
    el('td', { textContent: when(order.created_at) }),
    el('td', { textContent: sign + num(order.amount), className: sign === '+' ? 'up' : sign === '-' ? 'down' : '' }),
    el('td', { textContent: labels[order.status] || order.status }));
  return line;
}

async function load() {
  if (document.hidden) return;
  let data;
  try {
    data = await get('/api/activity');
  } catch {
    return; // 못 받으면 지난번 값을 그대로 둔다
  }
  offset = data.now - Date.now();
  const rows = data.recent.map(order => row(order, seen && !seen.has(order.created_at)));
  if (!rows.length) rows.push(el('tr', { innerHTML: '<td colspan="3" class="empty">아직 충전이 없습니다.</td>' }));
  $('#feed-rows').replaceChildren(...rows);
  seen = new Set(data.recent.map(order => order.created_at));
  // 예상 도착 시간. 실제로 잰 값이 있으면 그 값을, 없으면 블록 간격으로 범위만 적는다.
  // 이더리움은 12초마다 블록을 만든다 (https://ethereum.org/en/developers/docs/blocks/, 2026-12-16 확인).
  $('#info-arrival').textContent = data.arrival.count
    ? `결제 승인 뒤 약 ${data.arrival.seconds}초 (최근 ${data.arrival.count}건 평균)`
    : local ? '블록 1개 확인 뒤 (아직 잰 기록 없음)' : '블록 1~2개 확인 뒤, 12~24초쯤 (아직 잰 기록 없음)';
  setSupply(data.supply, data.now);
}

// isLocal 은 체인이 로컬 anvil 인지다. anvil 은 트랜잭션이 오면 바로 블록을 만들어서 12초 간격이 아니다.
export function setupFeed(isLocal) {
  local = isLocal;
  setInterval(() => {
    $('#clock').textContent = new Date(Date.now() + offset).toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul' }); // 14:02:11 모양
  }, 1000);
  load();
  setInterval(load, 5000);
  document.addEventListener('visibilitychange', load);
}
