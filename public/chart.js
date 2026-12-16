// 가운데 차트. 코인을 고르면 빗썸 캔들을, KRWS 를 고르면 이 화면의 충전 기록으로 만든 누적 발행량을 그린다.
// KRWS 는 언제나 1원이라 가격 차트를 그릴 것이 없어서 발행량을 대신 보여 준다.
// 차트는 TradingView Lightweight Charts 5.4.0 (Apache-2.0)으로 그린다. 파일은 public/vendor 에 넣어 두었다.
// 사용법은 공식 문서에서 확인했다 (2026-12-16).
//   시작하기  https://tradingview.github.io/lightweight-charts/docs
//   시간대    https://tradingview.github.io/lightweight-charts/docs/time-zones
import { get } from './api.js';
import { show } from './ticker.js';

const $ = selector => document.querySelector(selector);
const Charts = window.LightweightCharts; // 라이브러리 파일을 못 받았으면 undefined 다
const KST = 9 * 3600; // 차트는 시각을 UTC 로만 그린다. 한국 시각으로 보이게 9시간을 더해서 넘긴다
// 색은 style.css 의 :root 에 정해 둔 값을 읽어서 쓴다
const color = name => getComputedStyle(document.documentElement).getPropertyValue('--color-' + name).trim();

let market = 'KRWS';
let unit = '15';
let chart = null;
let series = null; // 캔들 또는 발행량 선
let volume = null; // 거래량 막대
let last = null;   // 지금 그려 둔 마지막 봉
let supply = [];   // 누적 발행량 [{ time, value }]
let known = -1;    // 지난번에 받은 발행과 소각 건수. 아직 한 번도 못 받았으면 -1

// 차트를 지우고 그 자리에 안내 문구를 보여 준다
function clear(text) {
  chart?.remove();
  chart = series = volume = last = null;
  $('#chart').hidden = true;
  $('#chart-note').textContent = text;
}

// 빈 차트를 만든다. 고른 코인이나 봉 단위가 바뀔 때마다 지우고 새로 만든다.
function makeChart() {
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
    timeScale: { borderColor: color('rule'), timeVisible: unit !== 'day' || market === 'KRWS', secondsVisible: false },
    localization: { locale: 'ko-KR', priceFormatter: price => Math.round(price).toLocaleString('ko-KR') },
  });
}

// 거래량 막대 하나. 오른 봉은 빨강, 내린 봉은 파랑
const bar = candle => ({ time: candle.time, value: candle.volume, color: color(candle.close >= candle.open ? 'vol-up' : 'vol-down') });

async function loadCandles() {
  try {
    return (await get(`/api/candles?market=${market}&unit=${unit}`)).candles;
  } catch {
    return null;
  }
}

// 고른 코인의 캔들 차트를 그린다
async function drawCandles() {
  const wanted = market + unit;
  const candles = await loadCandles();
  if (wanted !== market + unit) return; // 기다리는 사이에 다른 코인이나 봉 단위를 골랐다
  if (!candles) return clear('지금은 차트를 불러올 수 없어요. 충전과 환불은 그대로 됩니다.');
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

// 15초마다 서버에서 캔들을 다시 받아, 마지막 봉을 고치고 새로 생긴 봉을 붙인다
async function refresh() {
  if (document.hidden || market === 'KRWS' || !series) return;
  const wanted = market + unit;
  const candles = await loadCandles();
  if (!candles || !last || wanted !== market + unit) return;
  for (const candle of candles.filter(candle => candle.time >= last.time)) {
    series.update(candle);
    volume.update(bar(candle));
  }
  last = candles.at(-1);
}

// 웹소켓으로 새 가격이 오면 마지막 봉의 종가를 바로 고친다. ticker.js 가 부른다.
export function tick(code, price) {
  if (code !== market || !last) return;
  last = { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) };
  series.update(last);
}

// KRWS 누적 발행량을 계단 모양 선으로 그린다
function drawSupply() {
  if (!supply.length) return clear(known < 0 ? '충전 기록을 불러오는 중입니다.' : '아직 충전 기록이 없습니다. 충전이 끝나면 여기에 누적 발행량이 그려집니다.');
  makeChart();
  if (!chart) return;
  series = chart.addSeries(Charts.AreaSeries, {
    lineType: Charts.LineType.WithSteps, lineColor: color('accent'), lineWidth: 2, topColor: color('chart-fill'), bottomColor: color('paper'),
    priceFormat: { type: 'price', precision: 0, minMove: 1 },
  });
  // 발행량은 0 아래로 내려가지 않는다. 세로축 아래쪽 여백을 없애서 음수 눈금이 안 나오게 한다.
  series.priceScale().applyOptions({ scaleMargins: { top: 0.15, bottom: 0 } });
  series.setData(supply);
  chart.timeScale().fitContent();
}

// feed.js 가 5초마다 서버에서 받은 발행량 변화를 넘겨 준다. changes 는 [{ at, total }] 이고 시간 순서다.
export function setSupply(changes, now) {
  const points = [];
  if (changes.length) {
    // 차트는 점과 점 사이를 같은 간격으로 그린다. 시간이 고르게 보이도록 첫 기록부터 지금까지를 200칸 안쪽으로 나누고,
    // 칸마다 그때까지의 누적 발행량을 찍는다. 한 칸은 1분보다 짧지 않다. 시각은 초로 센다.
    const start = Math.floor(Date.parse(changes[0].at) / 60000) * 60;
    const end = Math.ceil(now / 60000) * 60;
    const step = Math.max(1, Math.ceil((end - start) / 60 / 200)) * 60;
    let index = 0;
    let total = 0;
    for (let time = start; time < end; time += step) {
      while (index < changes.length && Date.parse(changes[index].at) / 1000 <= time) total = changes[index++].total;
      points.push({ time: time + KST, value: total });
    }
    points.push({ time: end + KST, value: changes.at(-1).total }); // 마지막 점은 지금의 값
  }
  const changed = changes.length !== known;
  known = changes.length;
  supply = points;
  if (market !== 'KRWS') return;
  if (changed) drawSupply(); // 새 충전이나 환불이 생겼으면 처음부터 다시 그린다
  else series?.setData(points); // 아니면 선을 지금 시각까지만 늘인다
}

// 코인을 고른다. 목록에서 고른 줄을 표시하고, 차트 위의 이름과 가격, 차트를 바꾼다.
function select(name) {
  market = name;
  for (const coin of document.querySelectorAll('#coins .coin')) coin.setAttribute('aria-pressed', coin.dataset.market === market);
  $('#coin-name').replaceChildren(...$(`#coins [data-market="${market}"] .name`).cloneNode(true).childNodes);
  $('#coin-last').dataset.market = market;
  $('#units').hidden = market === 'KRWS';
  if (market === 'KRWS') {
    $('#coin-last').dataset.way = '';
    $('#coin-last .price').textContent = '1';
    $('#coin-last .rate').textContent = '고정';
    $('#chart-kind').textContent = '누적 발행량 (KRWS). 이 화면에서 끝난 충전과 환불 기록으로 그립니다. 1 KRWS는 언제나 1원이라 가격 차트는 없습니다.';
    drawSupply();
  } else {
    show(market);
    $('#chart-kind').textContent = '빗썸 원화 마켓의 캔들입니다. 오른 봉은 빨강, 내린 봉은 파랑이고 아래 막대는 거래량입니다.';
    drawCandles();
  }
}

export function setupChart() {
  for (const coin of document.querySelectorAll('#coins .coin')) coin.onclick = () => select(coin.dataset.market);
  for (const button of document.querySelectorAll('#units button')) {
    button.onclick = () => {
      unit = button.dataset.unit;
      for (const other of document.querySelectorAll('#units button')) other.setAttribute('aria-pressed', other === button);
      drawCandles();
    };
  }
  setInterval(refresh, 15000);
  select('KRWS');
}
