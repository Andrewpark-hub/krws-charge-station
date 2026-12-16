// 참고 시세 칸. 처음 값은 우리 서버(/api/prices)에서 받고, 그 뒤로는 빗썸 공개 웹소켓이 보내 주는 값으로 덮어쓴다.
// 웹소켓 주소와 요청 모양은 공식 문서를 읽고 실제로 붙어서 확인했다 (2026-12-16).
//   현재가 스트림  https://apidocs.bithumb.com/reference/현재가-ticker
//   요청 방법      https://apidocs.bithumb.com/reference/요청-포맷
//   연결 관리      https://apidocs.bithumb.com/reference/연결-관리
import { get, num } from './api.js';

const $ = selector => document.querySelector(selector);
const markets = [...document.querySelectorAll('[data-market]')].map(row => row.dataset.market);
let socket = null;
let retry = null;  // 다시 연결하려고 걸어 둔 타이머
let delay = 1000;  // 다시 연결하기 전에 기다리는 시간
const newest = {}; // 종목마다 마지막으로 보여 준 값의 시각
const isLive = () => socket?.readyState === WebSocket.OPEN;

// 한 종목의 가격과 등락률을 적는다. 가격이 바뀌었으면 오른 값은 빨강, 내린 값은 파랑으로 잠깐 깜빡인다.
function show(market, price, rate) {
  const row = $(`[data-market="${market}"]`);
  if (!row) return;
  const [, priceCell, rateCell] = row.children;
  const before = Number(row.dataset.price);
  row.dataset.price = price;
  priceCell.textContent = num(price) + '원';
  rateCell.textContent = (rate > 0 ? '+' : '') + (rate * 100).toFixed(2) + '%';
  $('#price-rows').hidden = false;
  $('#price-note').textContent = '';
  if (!before || before === price) return;
  priceCell.classList.remove('up', 'down');
  void priceCell.offsetWidth; // 칸을 한 번 다시 그리게 해서, 같은 쪽으로 연달아 바뀌어도 깜빡임이 처음부터 시작되게 한다
  priceCell.classList.add(price > before ? 'up' : 'down');
}

// 연결 상태를 제목 옆에 작게 적는다
function setState(live) {
  $('#price-state').textContent = live ? '실시간' : '연결 끊김, 다시 연결 중';
  $('#price-state').className = 'tag ' + (live ? 'live' : 'wait');
}

// 우리 서버에서 시세를 받는다. 서버는 빗썸 REST API 를 부른 결과를 15초 동안 기억해 둔다.
async function loadRest() {
  try {
    for (const coin of (await get('/api/prices')).prices) show(coin.market, coin.price, coin.changeRate);
  } catch {
    // 서버에서도 못 받고 웹소켓도 끊겨 있으면 보여 줄 값이 없다. 시세 칸만 비우고 충전과 환불은 그대로 둔다.
    if (isLive()) return;
    $('#price-rows').hidden = true;
    $('#price-note').textContent = '지금은 시세를 불러올 수 없어요. 충전과 환불은 그대로 됩니다.';
  }
}

// 빗썸 공개 웹소켓에 붙는다. 붙자마자 네 종목의 지금 값이 한 번 오고, 그 뒤로는 체결될 때마다 온다.
function connect() {
  socket = new WebSocket('wss://ws-api.bithumb.com/websocket/v1');
  socket.binaryType = 'arraybuffer'; // 빗썸은 메시지를 바이트로 보낸다. 아래에서 글자로 바꿔 읽는다
  socket.onopen = () => {
    delay = 1000;
    setState(true);
    socket.send(JSON.stringify([{ ticket: crypto.randomUUID() }, { type: 'ticker', codes: markets }, { format: 'DEFAULT' }]));
  };
  socket.onmessage = event => {
    const tick = JSON.parse(new TextDecoder().decode(event.data));
    // 메시지 순서가 바뀌어 올 수 있다고 문서에 적혀 있다. 이미 보여 준 값보다 오래된 것은 버린다.
    if (tick.type !== 'ticker' || tick.timestamp < newest[tick.code]) return;
    newest[tick.code] = tick.timestamp;
    show(tick.code, tick.trade_price, tick.signed_change_rate);
  };
  // 끊기면 마지막 값은 그대로 두고 조금 뒤에 다시 붙는다. 기다리는 시간은 1초에서 시작해 30초까지 두 배씩 늘린다.
  // 빗썸은 연결 요청을 IP 마다 1초에 10번까지만 받는다. 같은 와이파이를 쓰는 여러 사람이 한꺼번에 다시 붙지 않게
  // 기다리는 시간을 절반에서 한 배 반 사이로 조금씩 다르게 한다.
  socket.onclose = () => {
    setState(false);
    retry = setTimeout(connect, delay * (0.5 + Math.random()));
    delay = Math.min(delay * 2, 30000);
  };
}

function start() {
  loadRest();
  connect();
}

function stop() {
  clearTimeout(retry);
  if (!socket) return;
  socket.onclose = null; // 내가 끊은 것이라 다시 연결하지 않는다
  socket.close();
  socket = null;
}

export function setupPrices() {
  if (!document.hidden) start();
  // 탭이 안 보이면 연결을 끊고, 다시 보이면 붙는다
  document.addEventListener('visibilitychange', () => {
    stop();
    if (!document.hidden) start();
  });
  // 웹소켓이 붙어 있지 않은 동안에는 30초마다 서버에서 받아 온다
  setInterval(() => { if (!document.hidden && !isLive()) loadRest(); }, 30000);
}
