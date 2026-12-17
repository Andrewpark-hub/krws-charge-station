// 최근 충전과 환불 목록, 서버 시계, 예상 도착 시간, 발행량 차트의 값. 5초마다 우리 서버(/api/activity)에 묻는다.
// 다른 사람의 충전도 같이 보이지만 서버가 시각과 수량만 준다. 누가 충전했는지는 오지 않는다.
import { get, num } from './api.js';
import { setSupply } from './chart.js';

const $ = selector => document.querySelector(selector);
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);
const key = change => change.at + change.amount;
// 시각은 보는 사람의 컴퓨터가 어느 나라에 있든 한국 시각으로 적는다. 위쪽 시계와 차트도 한국 시각이다.
const kst = (time, options) => new Date(time).toLocaleString('en-GB', { timeZone: 'Asia/Seoul', ...options });
let offset = 0;  // 서버 시계에서 이 컴퓨터 시계를 뺀 값(ms)
let seen = null; // 지난번에 그린 줄들. 새로 생긴 줄을 깜빡이게 하는 데 쓴다
let local = false;

// 오늘 것은 시:분:초, 그 전 것은 월.일 시:분 으로 적는다
function when(text) {
  const day = kst(text, { month: '2-digit', day: '2-digit' }); // "16/12" 모양
  if (day === kst(Date.now() + offset, { month: '2-digit', day: '2-digit' })) return kst(text, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `${day.split('/').reverse().join('.')} ${kst(text, { hour: '2-digit', minute: '2-digit' })}`;
}

// 한 줄은 발행이나 소각 한 번이다. 충전이 끝나 발행된 줄은 빨강 +, 환불이나 시연 사용으로 소각된 줄은 파랑 - 로 적는다.
const kinds = { issue: '충전', redeem: '환불', spend: '사용' };
function row(change, fresh) {
  const up = change.amount > 0;
  const line = el('tr', { className: fresh ? 'new' : '' });
  line.append(
    el('td', { textContent: when(change.at) }),
    el('td', { textContent: (up ? '+' : '-') + num(Math.abs(change.amount)), className: up ? 'up' : 'down' }),
    el('td', { textContent: kinds[change.kind] }));
  return line;
}

// 결제 단계가 바뀌었을 때 checkout.js 가 5초를 기다리지 않고 바로 부른다. 서버의 5초 기억을 건너뛰고 새로 읽는다.
export const load = () => read(true);

async function read(fresh) {
  if (document.hidden) return;
  let data;
  try {
    data = await get('/api/activity' + (fresh ? '?fresh=1' : ''));
  } catch {
    return; // 못 받으면 지난번 값을 그대로 둔다
  }
  offset = data.now - Date.now();
  // 서버는 오래된 것부터 준다. 최근 20건을 새것부터 그린다.
  const recent = data.supply.slice(-20).reverse();
  const rows = recent.map(change => row(change, seen && !seen.has(key(change))));
  if (!rows.length) rows.push(el('tr', { innerHTML: '<td colspan="3" class="empty">아직 충전이 없습니다.</td>' }));
  $('#feed-rows').replaceChildren(...rows);
  seen = new Set(recent.map(key));
  // 예상 도착 시간. 실제로 잰 값이 있으면 그 값을, 없으면 블록 간격으로 범위만 적는다.
  // 이더리움은 12초마다 블록을 만든다 (https://ethereum.org/en/developers/docs/blocks/, 2026-12-16 확인).
  $('#info-arrival').textContent = data.arrival.count
    ? `결제 승인 뒤 약 ${data.arrival.seconds}초 (최근 ${data.arrival.count}건 평균)`
    : local ? '블록 1개 확인 뒤 (아직 잰 기록 없음)' : '블록 1~2개 확인 뒤, 12~24초쯤 (아직 잰 기록 없음)';
  setSupply(data.supply, data.now, data.total);
}

// isLocal 은 체인이 로컬 anvil 인지다. anvil 은 트랜잭션이 오면 바로 블록을 만들어서 12초 간격이 아니다.
export function setupFeed(isLocal) {
  local = isLocal;
  setInterval(() => {
    $('#clock').textContent = new Date(Date.now() + offset).toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul' }); // 14:02:11 모양
  }, 1000);
  read(false);
  setInterval(() => read(false), 5000);
  document.addEventListener('visibilitychange', () => read(false));
}
