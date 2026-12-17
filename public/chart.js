// 가운데 차트. 코인을 고르면 빗썸 캔들을, KRWS 를 고르면 이 화면의 충전과 환불 기록으로 만든 발행량 계단 선을 그린다.
// KRWS 는 언제나 1원이라 가격 차트를 그릴 것이 없어서 발행량이 어떻게 움직였는지를 대신 보여 준다.
// 차트는 TradingView Lightweight Charts 5.4.0 (Apache-2.0)으로 그린다. 파일은 public/vendor 에 넣어 두었다.
// 사용법은 공식 문서에서 확인했다 (2026-12-16).
//   시작하기  https://tradingview.github.io/lightweight-charts/docs
//   시간대    https://tradingview.github.io/lightweight-charts/docs/time-zones
import { get, say, num } from './api.js';
import { show } from './ticker.js';
import { loadCharts, setupViews } from './chart-views.js';

const $ = selector => document.querySelector(selector);
let Charts; // 로그인한 뒤 setupChart 가 라이브러리를 받아 채운다. 못 받았으면 undefined 다
const KST = 9 * 3600; // 차트는 시각을 UTC 로만 그린다. 한국 시각으로 보이게 9시간을 더해서 넘긴다
// 색은 style.css 의 :root 에 정해 둔 값을 읽어서 쓴다
const color = name => getComputedStyle(document.documentElement).getPropertyValue('--color-' + name).trim();

let market = 'KRWS';
let unit = '15';
let chart = null;
let series = null;  // 캔들 또는 발행량 선
let volume = null;  // 아래 막대
let last = null;    // 지금 그려 둔 마지막 봉
let changes = null; // feed.js 가 넘겨 준 발행과 소각 [{ at, amount, total }]. 아직 못 받았으면 null
let now = Date.now(); // 서버 시각
let supply = null;  // 체인에서 읽은 총 발행량. checkout.js 가 넘겨 준다
const pending = { refund: false, spend: false }; // 블록 확인 전인 환불이나 사용이 있으면 참
let dbTotal = null; // 충전 기록(DB)의 발행량 합계. feed.js 가 넘겨 준다

// 차트를 지우고 그 자리에 안내 문구를 보여 준다
function clear(text) {
  chart?.remove();
  chart = series = volume = last = null;
  $('#chart').hidden = true;
  $('#chart-note').textContent = text;
}

// 막대 하나. 오른 봉은 빨강, 내린 봉은 파랑
const bar = candle => ({ time: candle.time, value: candle.volume, color: color(candle.close >= candle.open ? 'vol-up' : 'vol-down') });

// 빈 차트를 새로 만든다. 고른 코인이나 봉 단위가 바뀔 때마다 지우고 다시 만든다.
function makeChart() {
  clear('');
  if (Charts === undefined) return clear('차트를 불러오는 중입니다.'); // 로그인 직후 라이브러리를 받는 동안
  if (!Charts) return clear('차트 라이브러리를 불러오지 못했습니다. 충전과 환불은 그대로 됩니다.');
  $('#chart').hidden = false;
  chart = Charts.createChart($('#chart'), {
    autoSize: true,
    layout: {
      background: { color: color('paper') }, textColor: color('muted'), fontFamily: getComputedStyle(document.body).fontFamily,
      panes: { separatorColor: color('rule'), enableResize: false },
    },
    grid: { vertLines: { color: color('rule') }, horzLines: { color: color('rule') } },
    rightPriceScale: { borderColor: color('rule') },
    timeScale: { borderColor: color('rule'), timeVisible: unit !== 'day' || market === 'KRWS', secondsVisible: false, rightOffset: 2, allowBoldLabels: false },
    localization: { locale: 'ko-KR', priceFormatter: price => Math.round(price).toLocaleString('ko-KR') },
    // 차트 위에서 휠을 굴리거나 손가락으로 위아래로 밀면 차트가 아니라 페이지가 움직이게 한다.
    // 차트는 좌우로 끌어서 옮기고, 두 손가락이나 아래 시간 축을 끌어서 넓히고 좁힌다.
    handleScroll: { mouseWheel: false, vertTouchDrag: false },
    handleScale: { mouseWheel: false },
  });
}

// 코인의 캔들과 거래량을 그린다
function drawCandles(candles) {
  makeChart();
  if (!chart) return;
  series = chart.addSeries(Charts.CandlestickSeries, {
    upColor: color('up'), wickUpColor: color('up'), downColor: color('down'), wickDownColor: color('down'), borderVisible: false,
    priceFormat: { type: 'price', precision: 0, minMove: 1 },
  });
  // 거래량은 아래 칸(1번 칸)에 따로 그린다. 높이는 캔들 칸의 4분의 1
  volume = chart.addSeries(Charts.HistogramSeries, { priceFormat: { type: 'volume' } }, 1);
  chart.panes()[0].setStretchFactor(4);
  chart.panes()[1].setStretchFactor(1);
  series.setData(candles);
  volume.setData(candles.map(bar));
  last = candles.at(-1);
}

// KRWS 의 발행량을 계단 선으로 그린다. 충전이나 환불이 한 번 일어날 때마다 점 하나를 찍는다.
// 발행은 선이 올라가고 빨간 화살표, 소각은 선이 내려가고 파란 화살표다. 최근 200번까지 그린다.
function drawSupply() {
  makeChart();
  if (!chart) return;
  const recent = changes.slice(-200);
  // 차트는 시각이 겹치면 안 된다. 같은 초에 두 번 일어났으면 뒤의 것을 1초씩 민다.
  let time = 0;
  const points = recent.map(change => {
    time = Math.max(time + 1, Math.floor(Date.parse(change.at) / 1000) + KST);
    return { time, value: change.total, amount: change.amount };
  });
  // 선이 어디서 시작해서 지금 어디인지 보이게 맨 앞과 맨 뒤에 점을 하나씩 더한다
  const first = { time: points[0].time - 60, value: points[0].value - points[0].amount };
  const end = { time: Math.max(points.at(-1).time + 1, Math.floor(now / 1000) + KST), value: points.at(-1).value };
  series = chart.addSeries(Charts.LineSeries, {
    lineType: Charts.LineType.WithSteps, color: color('ink-2'), lineWidth: 2, priceLineVisible: false,
    priceFormat: { type: 'price', precision: 0, minMove: 1 },
    // 발행량은 0 아래로 내려가지 않는다. 세로축이 0 에서 시작하게 해서 음수 눈금이 안 나오게 한다.
    autoscaleInfoProvider: original => {
      const info = original();
      if (info) info.priceRange.minValue = 0;
      return info;
    },
  });
  series.priceScale().applyOptions({ scaleMargins: { top: 0.2, bottom: 0.08 } });
  series.setData([first, ...points.map(({ time, value }) => ({ time, value })), end]);
  Charts.createSeriesMarkers(series, points.map(point => point.amount > 0
    ? { time: point.time, position: 'belowBar', shape: 'arrowUp', color: color('up') }
    : { time: point.time, position: 'aboveBar', shape: 'arrowDown', color: color('down') }),
    // 화살표 크기만큼 세로축을 넓히지 않게 한다. 넓히면 0 아래에 음수 눈금이 생긴다. 위쪽은 여백을 넉넉히 줘서 화살표가 잘리지 않는다.
    { autoScale: false });
  // 전체가 한눈에 들어오게 맞추되 양옆에 점 두 개만큼 여백을 둔다. 여백이 없으면 첫 시각 글자가 잘린다.
  chart.timeScale().setVisibleLogicalRange({ from: -2, to: points.length + 3 });
}

// 이미 그려 둔 차트에 새로 받은 캔들을 반영한다. 마지막 봉을 고치고 새로 생긴 봉을 붙인다.
function update(candles) {
  for (const candle of candles.filter(candle => candle.time >= last.time)) {
    series.update(candle);
    volume.update(bar(candle));
  }
  last = candles.at(-1);
}

async function loadCandles() {
  try {
    return (await get(`/api/candles?market=${market}&unit=${unit}`)).candles;
  } catch {
    return null;
  }
}

// 고른 코인과 봉 단위에 맞게 차트를 새로 그린다
async function draw() {
  const wanted = market + unit;
  if (market === 'KRWS') {
    if (!changes) return clear('충전 기록을 불러오는 중입니다.');
    if (!changes.length) return clear('아직 충전 기록이 없습니다. 충전이 끝나면 여기에 발행량이 그려집니다.');
    return drawSupply();
  }
  const candles = await loadCandles();
  if (wanted !== market + unit) return; // 기다리는 사이에 다른 코인이나 봉 단위를 골랐다
  if (!candles) return clear('지금은 차트를 불러올 수 없어요. 충전과 환불은 그대로 됩니다.');
  drawCandles(candles);
}

// 15초마다 서버에서 코인 캔들을 다시 받는다
async function refresh() {
  if (document.hidden || market === 'KRWS' || !last) return;
  const wanted = market + unit;
  const candles = await loadCandles();
  if (candles && last && wanted === market + unit) update(candles);
}

// 웹소켓으로 새 가격이 오면 마지막 봉의 종가를 바로 고친다. ticker.js 가 부른다.
export function tick(code, price) {
  if (code !== market || !last) return; // KRWS 를 보고 있을 때는 last 가 없다
  last = { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) };
  series.update(last);
}

// KRWS 를 골랐을 때 차트 위의 큰 숫자. 가격은 언제나 1원이라 체인에서 읽은 총 발행량을 적는다.
// 아래 체인 상태 칸의 총 발행량과 같은 값이다.
function showSupplyHead() {
  $('#coin-last').dataset.way = '';
  $('#coin-last .price').textContent = supply === null ? '-' : supply.toLocaleString('ko-KR');
  $('#coin-last .unit').textContent = 'KRWS 총 발행량';
  $('#coin-last .rate').textContent = '1원 고정';
}

// 체인의 총 발행량과 충전 기록(DB)의 합계를 나란히 적고, 다르면 경고한다.
// 차트 위 큰 숫자는 체인 값이고 선은 DB 기록으로 그리기 때문에, 둘이 다르면 선 끝이 큰 숫자와 어긋난다.
function showCompare() {
  const note = $('#supply-compare');
  note.hidden = market !== 'KRWS';
  if (note.hidden || supply === null || dbTotal === null) return say(note, '');
  // 환불이나 사용이 블록 확인 전이면 둘이 달라도 이상한 것이 아니다. 경고 대신 처리 중이라고 알린다.
  if (supply !== dbTotal && (pending.refund || pending.spend)) return say(note, '환불이나 사용을 처리하는 중입니다. 블록에 들어가면 체인 총 발행량과 충전 기록 합계가 같아집니다.');
  if (supply === dbTotal) return say(note, `체인 총 발행량 ${num(supply)} KRWS와 충전 기록 합계 ${num(dbTotal)} KRWS가 같습니다.`);
  say(note, `체인 총 발행량은 ${num(supply)} KRWS인데 충전 기록 합계는 ${num(dbTotal)} KRWS입니다. ${num(Math.abs(supply - dbTotal))} KRWS 차이가 납니다. ` +
    '방금 충전하거나 환불하거나 시연용으로 썼다면 몇 초 뒤 같아집니다. 계속 다르면 시연용 스위치로 발행했거나 기록이 체인과 맞지 않는 것입니다.', true);
}

// 환불이나 사용이 진행 중인지 알려 준다. kind 는 'refund' 또는 'spend' 이다.
export function setPending(kind, on) {
  if (pending[kind] === on) return;
  pending[kind] = on;
  showCompare();
}

// checkout.js 가 체인 상태를 읽을 때마다 총 발행량을 넘겨 준다
export function setTotalSupply(value) {
  supply = value;
  if (market === 'KRWS') showSupplyHead();
  showCompare();
}

// feed.js 가 5초마다 서버에서 받은 발행과 소각 기록과 DB 의 발행량 합계를 넘겨 준다. 시간 순서로 온다.
// 서버는 최근 200건만 주므로 건수만 비교하면 200건이 찬 뒤로는 바뀐 것을 모른다. 마지막 기록까지 같이 비교한다.
export function setSupply(list, serverNow, total) {
  const latest = list.at(-1);
  const changed = !changes || changes.length !== list.length || changes.at(-1)?.at !== latest?.at || changes.at(-1)?.total !== latest?.total;
  changes = list;
  now = serverNow;
  dbTotal = total;
  showCompare();
  if (market === 'KRWS' && changed) draw();
}

// 코인을 고른다. 목록에서 고른 줄을 표시하고, 차트 위의 이름과 가격, 차트를 바꾼다.
function select(name) {
  market = name;
  for (const coin of document.querySelectorAll('#coins .coin')) coin.setAttribute('aria-pressed', coin.dataset.market === market);
  $('#coin-name').replaceChildren(...$(`#coins [data-market="${market}"] .name`).cloneNode(true).childNodes);
  $('#coin-last').dataset.market = market;
  $('#units').hidden = market === 'KRWS'; // 발행량 선에는 봉 단위가 없다
  showCompare();
  if (market === 'KRWS') {
    showSupplyHead();
    $('#chart-kind').textContent = '이 화면에서 끝난 충전과 환불이 한 번 일어날 때마다 발행량이 어떻게 바뀌었는지 그린 선입니다. 빨간 화살표가 충전(발행), 파란 화살표가 환불이나 시연 사용(소각)입니다. 시연용 스위치로 발행한 수량은 이 선에 들어가지 않습니다.';
  } else {
    $('#coin-last .unit').textContent = '원';
    show(market);
    $('#chart-kind').textContent = '빗썸 원화 마켓의 캔들입니다. 오른 봉은 빨강, 내린 봉은 파랑이고 아래 막대는 거래량입니다.';
  }
  draw();
}

export async function setupChart() {
  Charts = await loadCharts();
  setupViews(Charts);
  for (const coin of document.querySelectorAll('#coins .coin')) coin.onclick = () => select(coin.dataset.market);
  for (const button of document.querySelectorAll('#units button')) {
    button.onclick = () => {
      unit = button.dataset.unit;
      for (const other of document.querySelectorAll('#units button')) other.setAttribute('aria-pressed', other === button);
      draw();
    };
  }
  setInterval(refresh, 15000);
  select('KRWS');
}
