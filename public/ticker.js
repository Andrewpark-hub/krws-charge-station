// 참고 시세. 왼쪽 코인 목록, 맨 위 시세 띠, 차트 위의 현재가가 모두 여기서 받은 값으로 채워진다.
// 처음 값은 우리 서버(/api/prices)에서 받고, 그 뒤로는 빗썸 공개 웹소켓이 보내 주는 값으로 덮어쓴다.
// 웹소켓 주소와 요청 모양은 공식 문서를 읽고 실제로 붙어서 확인했다 (2026-12-16).
//   현재가 스트림  https://apidocs.bithumb.com/reference/현재가-ticker
//   요청 방법      https://apidocs.bithumb.com/reference/요청-포맷
//   연결 관리      https://apidocs.bithumb.com/reference/연결-관리
import { get, num } from './api.js';

const $ = selector => document.querySelector(selector);
const markets = typeof document === 'undefined' ? [] : [...document.querySelectorAll('#coins [data-market^="KRW-"]')].map(row => row.dataset.market);
let socket = null;
let retry = null;  // 다시 연결하려고 걸어 둔 타이머
let delay = 1000;  // 다시 연결하기 전에 기다리는 시간
let onTick = null; // 값이 올 때마다 부를 함수. 차트가 마지막 봉을 고치는 데 쓴다
const newest = {}; // 종목마다 마지막으로 보여 준 값의 시각
export const latest = {}; // 종목마다 마지막으로 받은 { price, rate }
const isLive = () => socket?.readyState === WebSocket.OPEN;

// 한 종목의 가격과 등락률을 그 종목이 나오는 모든 곳(목록, 시세 띠, 차트 위)에 적는다.
// 전일보다 올랐으면 빨강, 내렸으면 파랑이 되게 data-way 를 붙인다. 색은 style.css 가 입힌다.
export function show(market) {
  const coin = latest[market];
  for (const row of document.querySelectorAll(`[data-market="${market}"]`)) {
    row.dataset.way = !coin || !coin.rate ? '' : coin.rate > 0 ? 'up' : 'down';
    row.querySelector('.price').textContent = coin ? num(coin.price) : '-';
    row.querySelector('.rate').textContent = coin ? (coin.rate > 0 ? '+' : '') + (coin.rate * 100).toFixed(2) + '%' : '-';
    // 화면 낭독기는 목록의 머리글 줄을 읽지 않는다. 버튼 이름 뒤에 숫자가 무엇인지 덧붙인다.
    // 보이는 글자를 그대로 앞에 두어야 음성으로 누르는 사람이 보이는 대로 말해서 누를 수 있다.
    if (row.matches('.coin')) row.setAttribute('aria-label', `${row.textContent.replace(/\s+/g, ' ').trim()}, 현재가와 전일 대비`);
  }
}

// 새 값을 받았을 때. 목록의 가격 칸은 오른 값이면 빨강, 내린 값이면 파랑 바탕으로 잠깐 깜빡인다.
function update(market, price, rate) {
  const before = latest[market]?.price;
  latest[market] = { price, rate };
  show(market);
  $('#price-note').textContent = '';
  onTick?.(market, price);
  if (!before || before === price) return;
  const cell = $(`#coins [data-market="${market}"] .price`);
  cell.classList.remove('tick-up', 'tick-down');
  void cell.offsetWidth; // 칸을 한 번 다시 그리게 해서, 같은 쪽으로 연달아 바뀌어도 깜빡임이 처음부터 시작되게 한다
  cell.classList.add(price > before ? 'tick-up' : 'tick-down');
}

// 연결 상태를 위쪽 띠에 점과 글자로 적는다
function setState(live) {
  $('#price-state').textContent = live ? '시세 실시간' : '시세 다시 연결 중';
  $('#price-state').classList.toggle('live', live);
}

// 우리 서버에서 시세를 받는다. 서버는 빗썸 REST API 를 부른 결과를 15초 동안 기억해 둔다.
async function loadRest() {
  try {
    for (const coin of (await get('/api/prices')).prices) update(coin.market, coin.price, coin.changeRate);
  } catch {
    // 서버에서도 못 받고 웹소켓도 끊겨 있으면 보여 줄 값이 없다. 시세 칸만 비우고 충전과 환불은 그대로 둔다.
    if (isLive()) return;
    for (const market of markets) {
      delete latest[market];
      show(market);
    }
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
    update(tick.code, tick.trade_price, tick.signed_change_rate);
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

// 넓은 화면에서는 흐르는 시세 띠를 멈추고 다시 흐르게 하고, 휴대폰 폭에서는 기본으로 숨겨 둔 띠를 펴고 숨긴다.
export function bindTapeToggle(strip, tape, toggle, narrow = matchMedia('(max-width: 759px)')) {
  const sync = () => {
    if (narrow.matches) {
      const open = strip.classList.contains('tape-open');
      toggle.setAttribute('aria-pressed', String(open));
      toggle.textContent = open ? '시세 띠 숨기기' : '시세 띠 보기';
    } else {
      const paused = tape.classList.contains('paused');
      toggle.setAttribute('aria-pressed', String(paused));
      toggle.textContent = paused ? '시세 띠 다시 흐르게' : '시세 띠 멈춤';
    }
  };
  toggle.onclick = () => {
    if (narrow.matches) strip.classList.toggle('tape-open');
    else tape.classList.toggle('paused');
    sync();
  };
  narrow.addEventListener('change', sync);
  sync();
}

// 맨 위에 흘러가는 시세 띠. 코인 목록의 줄을 베껴서 만들고, 끊기지 않고 이어지게 같은 묶음을 여러 번 넣는다.
function setupTape() {
  const items = [...document.querySelectorAll('#coins .coin')].map(coin => {
    const item = document.createElement('li');
    item.dataset.market = coin.dataset.market;
    for (const name of ['name', 'price', 'rate']) {
      const part = coin.querySelector('.' + name).cloneNode(true);
      part.querySelector('small')?.remove();
      item.append(part);
    }
    return item;
  });
  for (let copy = 0; copy < 6; copy++) $('#tape').append(...items.map(item => item.cloneNode(true)));
  bindTapeToggle($('#strip'), $('#tape'), $('#tape-toggle'));
}

// 검색칸에 쓴 글자가 이름이나 심볼에 들어 있는 코인만 남긴다
function setupSearch() {
  const empty = Object.assign(document.createElement('li'), { className: 'empty', textContent: '찾는 코인이 없습니다.', hidden: true });
  $('#coins').append(empty);
  $('#coin-search').oninput = () => {
    const word = $('#coin-search').value.trim().toLowerCase();
    let shown = 0;
    for (const coin of document.querySelectorAll('#coins .coin')) {
      const match = (coin.querySelector('.name').textContent + coin.dataset.market).toLowerCase().includes(word);
      coin.parentElement.hidden = !match;
      if (match) shown++;
    }
    empty.hidden = shown > 0;
  };
}

// tick 은 값이 올 때마다 (종목, 가격) 으로 부르는 함수다
export function setupPrices(tick) {
  onTick = tick;
  setupTape();
  setupSearch();
  if (!document.hidden) start();
  // 탭이 안 보이면 연결을 끊고, 다시 보이면 붙는다
  document.addEventListener('visibilitychange', () => {
    stop();
    if (!document.hidden) start();
  });
  // 웹소켓이 붙어 있지 않은 동안에는 30초마다 서버에서 받아 온다
  setInterval(() => { if (!document.hidden && !isLive()) loadRest(); }, 30000);
}
