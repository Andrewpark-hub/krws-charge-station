// 가운데 차트. 코인을 고르면 빗썸 캔들을, KRWS 를 고르면 이 화면의 충전과 환불 기록으로 만든 발행량 캔들을 그린다.
// KRWS 는 언제나 1원이라 가격 차트를 그릴 것이 없어서 발행량이 어떻게 움직였는지를 대신 보여 준다.
// 차트는 TradingView Lightweight Charts 5.4.0 (Apache-2.0)으로 그린다. 파일은 public/vendor 에 넣어 두었다.
// 사용법은 공식 문서에서 확인했다 (2026-12-16).
//   시작하기  https://tradingview.github.io/lightweight-charts/docs
//   시간대    https://tradingview.github.io/lightweight-charts/docs/time-zones
import { get } from './api.js';
import { show } from './ticker.js';

const $ = selector => document.querySelector(selector);
const Charts = window.LightweightCharts; // 라이브러리 파일을 못 받았으면 undefined 다
const KST = 9 * 3600; // 차트는 시각을 UTC 로만 그린다. 한국 시각으로 보이게 9시간을 더해서 넘긴다
const seconds = { 1: 60, 15: 900, 60: 3600, day: 86400 }; // 봉 하나의 길이
// 색은 style.css 의 :root 에 정해 둔 값을 읽어서 쓴다
const color = name => getComputedStyle(document.documentElement).getPropertyValue('--color-' + name).trim();

let market = 'KRWS';
let unit = '15';
let chart = null;
let series = null;  // 캔들
let volume = null;  // 아래 막대
let last = null;    // 지금 그려 둔 마지막 봉
let changes = null; // feed.js 가 넘겨 준 발행과 소각 [{ at, amount, total }]. 아직 못 받았으면 null
let now = Date.now(); // 서버 시각

// 차트를 지우고 그 자리에 안내 문구를 보여 준다
function clear(text) {
  chart?.remove();
  chart = series = volume = last = null;
  $('#chart').hidden = true;
  $('#chart-note').textContent = text;
}

// 막대 하나. 오른 봉은 빨강, 내린 봉은 파랑
const bar = candle => ({ time: candle.time, value: candle.volume, color: color(candle.close >= candle.open ? 'vol-up' : 'vol-down') });

// 캔들 차트를 새로 만든다. 고른 코인이나 봉 단위가 바뀔 때마다 지우고 다시 만든다.
function makeChart(candles) {
  clear('');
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
    timeScale: { borderColor: color('rule'), timeVisible: unit !== 'day', secondsVisible: false, rightOffset: 2 },
    localization: { locale: 'ko-KR', priceFormatter: price => Math.round(price).toLocaleString('ko-KR') },
    // 차트 위에서 휠을 굴리거나 손가락으로 위아래로 밀면 차트가 아니라 페이지가 움직이게 한다.
    // 차트는 좌우로 끌어서 옮기고, 두 손가락이나 아래 시간 축을 끌어서 넓히고 좁힌다.
    handleScroll: { mouseWheel: false, vertTouchDrag: false },
    handleScale: { mouseWheel: false },
  });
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

// KRWS 의 발행량 캔들 200개를 만든다. 봉 하나는 그 시간 동안 누적 발행량이 움직인 범위다.
// open 은 시작할 때의 값, close 는 끝날 때의 값, high 와 low 는 그 사이에 가장 높았던 값과 낮았던 값,
// volume 은 그 시간에 발행되거나 소각된 수량이다.
function supplyCandles() {
  const size = seconds[unit];
  const end = Math.floor((now / 1000 + KST) / size) * size; // 지금이 들어 있는 봉의 시작
  const candles = [];
  let index = 0;
  let total = 0;
  for (let time = end - size * 199; time <= end; time += size) {
    const candle = { time, open: total, high: total, low: total, close: total, volume: 0 };
    // 이 봉이 끝나기 전에 일어난 발행과 소각을 차례로 반영한다. 봉이 시작하기 전의 것은 시작 값만 바꾼다.
    for (; index < changes.length && Date.parse(changes[index].at) / 1000 + KST < time + size; index++) {
      total = changes[index].total;
      if (Date.parse(changes[index].at) / 1000 + KST < time) {
        candle.open = candle.high = candle.low = total;
      } else {
        candle.high = Math.max(candle.high, total);
        candle.low = Math.min(candle.low, total);
        candle.volume += Math.abs(changes[index].amount);
      }
    }
    candle.close = total;
    candles.push(candle);
  }
  return candles;
}

// 고른 코인과 봉 단위에 맞게 차트를 새로 그린다
async function draw() {
  const wanted = market + unit;
  if (market === 'KRWS') {
    if (!changes) return clear('충전 기록을 불러오는 중입니다.');
    if (!changes.length) return clear('아직 충전 기록이 없습니다. 충전이 끝나면 여기에 발행량이 그려집니다.');
    return makeChart(supplyCandles());
  }
  const candles = await loadCandles();
  if (wanted !== market + unit) return; // 기다리는 사이에 다른 코인이나 봉 단위를 골랐다
  if (!candles) return clear('지금은 차트를 불러올 수 없어요. 충전과 환불은 그대로 됩니다.');
  makeChart(candles);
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
  if (code !== market || !last) return;
  last = { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) };
  series.update(last);
}

// KRWS 를 골랐을 때 차트 위의 큰 숫자. 가격은 언제나 1원이라 지금까지의 누적 발행량을 적는다.
function showSupplyHead() {
  $('#coin-last').dataset.way = '';
  $('#coin-last .price').textContent = changes ? (changes.at(-1)?.total ?? 0).toLocaleString('ko-KR') : '-';
  $('#coin-last .unit').textContent = 'KRWS 누적 발행';
  $('#coin-last .rate').textContent = '1원 고정';
}

// feed.js 가 5초마다 서버에서 받은 발행과 소각 기록을 넘겨 준다. 시간 순서로 온다.
export function setSupply(list, serverNow) {
  const first = !changes;
  changes = list;
  now = serverNow;
  if (market !== 'KRWS') return;
  showSupplyHead();
  if (first || !last) draw(); // 처음 받았거나 아직 그린 것이 없으면 새로 그린다
  else update(supplyCandles());
}

// 코인을 고른다. 목록에서 고른 줄을 표시하고, 차트 위의 이름과 가격, 차트를 바꾼다.
function select(name) {
  market = name;
  for (const coin of document.querySelectorAll('#coins .coin')) coin.setAttribute('aria-pressed', coin.dataset.market === market);
  $('#coin-name').replaceChildren(...$(`#coins [data-market="${market}"] .name`).cloneNode(true).childNodes);
  $('#coin-last').dataset.market = market;
  if (market === 'KRWS') {
    showSupplyHead();
    $('#chart-kind').textContent = '이 화면에서 끝난 충전과 환불 기록으로 그린 발행량 캔들입니다. 봉 하나는 그 시간 동안 누적 발행량이 움직인 범위이고, 아래 막대는 발행되거나 소각된 수량입니다.';
  } else {
    $('#coin-last .unit').textContent = '원';
    show(market);
    $('#chart-kind').textContent = '빗썸 원화 마켓의 캔들입니다. 오른 봉은 빨강, 내린 봉은 파랑이고 아래 막대는 거래량입니다.';
  }
  draw();
}

export function setupChart() {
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
