// KRWS 차트의 보기 전환. 누적 발행량(chart.js 가 그리는 계단 선), 일별 충전·환불 막대, 하루 발행 한도 소진율.
// 막대 두 가지는 이 파일이 #chart-view 에 따로 그린다. 코인을 고르면 다시 원래 차트로 돌아간다.
// 차트 라이브러리(약 65KB)는 로그인한 뒤에만 받으려고 여기서 script 태그를 만들어 붙인다.
import { get } from './api.js';

const $ = selector => document.querySelector(selector);
const color = name => getComputedStyle(document.documentElement).getPropertyValue('--color-' + name).trim();
const views = [['supply', '누적 발행량'], ['daily', '일별 충전·환불'], ['limit', '한도 소진율']];
const notes = {
  daily: '하루(한국 시각 0시부터 24시) 동안 확인된 충전(빨강, 위)과 환불(파랑, 아래) 금액입니다. 최근 30일입니다. 시연용 스위치로 발행한 수량과 시연용으로 쓴 수량은 들어가지 않습니다.',
  limit: '하루 발행 한도 1억 원 가운데 그날 충전으로 발행된 몫(%)입니다. 한도는 컨트랙트 기준으로 매일 오전 9시(한국 시각)에 새로 풀리고, 날짜는 그 기준(UTC 날짜)입니다. 가운데 점선이 한도 100%입니다. 시연용 스위치로 발행한 수량은 들어가지 않습니다.',
};

let Charts = null;
let view = 'supply';
let chart = null;
let supplyKind = ''; // 누적 발행량 보기의 설명 문구

let loading = null;
// 라이브러리를 한 번만 받아서 돌려준다. 못 받으면 null
export function loadCharts() {
  loading ??= new Promise(resolve => {
    const script = document.createElement('script');
    script.src = '/vendor/lightweight-charts.standalone.production.js';
    script.onload = () => resolve(window.LightweightCharts ?? null);
    script.onerror = () => resolve(null);
    document.head.append(script);
  });
  return loading;
}

function clearView() {
  chart?.remove();
  chart = null;
  $('#chart-view').hidden = true;
}

function makeChart(percent) {
  $('#chart-view').hidden = false;
  chart = Charts.createChart($('#chart-view'), {
    autoSize: true,
    layout: { background: { color: color('paper') }, textColor: color('muted'), fontFamily: getComputedStyle(document.body).fontFamily },
    grid: { vertLines: { color: color('rule') }, horzLines: { color: color('rule') } },
    rightPriceScale: { borderColor: color('rule') },
    timeScale: { borderColor: color('rule'), rightOffset: 2 },
    localization: { locale: 'ko-KR', priceFormatter: value => Math.round(value).toLocaleString('ko-KR') + (percent ? '%' : '') },
    handleScroll: { mouseWheel: false, vertTouchDrag: false },
    handleScale: { mouseWheel: false },
  });
}

// 막대 하나. time 은 'YYYY-MM-DD' 문자열을 그대로 쓴다
function drawDaily(days) {
  makeChart(false);
  const options = { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false };
  chart.addSeries(Charts.HistogramSeries, { ...options, color: color('vol-up') }).setData(days.map(d => ({ time: d.day, value: d.issued })));
  chart.addSeries(Charts.HistogramSeries, { ...options, color: color('vol-down') }).setData(days.map(d => ({ time: d.day, value: -d.burned })));
  chart.timeScale().fitContent();
}

function drawLimit(days, limit) {
  makeChart(true);
  const series = chart.addSeries(Charts.HistogramSeries, {
    color: color('vol-up'), priceFormat: { type: 'price', precision: 1, minMove: 0.1 }, priceLineVisible: false, lastValueVisible: false,
  });
  series.setData(days.map(d => ({ time: d.day, value: d.issued / limit * 100 })));
  series.createPriceLine({ price: 100, color: color('muted'), lineWidth: 1, lineStyle: Charts.LineStyle.Dashed, axisLabelVisible: true, title: '한도' });
  chart.timeScale().fitContent();
}

async function show(name) {
  const before = view;
  view = name;
  for (const button of document.querySelectorAll('#views button')) button.setAttribute('aria-pressed', button.dataset.view === name);
  clearView();
  $('#chart').style.display = name === 'supply' ? '' : 'none';
  if (name === 'supply') {
    $('#chart-kind').textContent = supplyKind;
    return void ($('#chart-note').textContent = '');
  }
  if (before === 'supply') supplyKind = $('#chart-kind').textContent; // 되돌아올 때 쓸 원래 설명
  $('#chart-kind').textContent = notes[name];
  $('#chart-note').textContent = '불러오는 중입니다.';
  let data;
  try {
    data = await get('/api/daily');
  } catch {
    if (view === name) $('#chart-note').textContent = '지금은 일별 기록을 불러올 수 없어요. 충전과 환불은 그대로 됩니다.';
    return;
  }
  if (view !== name) return; // 기다리는 사이에 다른 보기를 골랐다
  if (!data.days.length) return void ($('#chart-note').textContent = '아직 충전 기록이 없습니다.');
  $('#chart-note').textContent = '';
  if (name === 'daily') drawDaily(data.days);
  else drawLimit(data.limitDays, data.limit);
}

// 코인을 골랐을 때 원래 차트로 돌아간다. 설명 문구는 chart.js 가 이미 새로 적었으니 건드리지 않는다.
function reset() {
  view = 'supply';
  clearView();
  $('#chart').style.display = '';
  $('#chart-note').textContent = '';
  for (const button of document.querySelectorAll('#views button')) button.setAttribute('aria-pressed', button.dataset.view === 'supply');
}

// 보기 버튼을 만든다. 라이브러리를 못 받았으면 버튼을 보이지 않는다.
export function setupViews(library) {
  Charts = library;
  const box = $('#views');
  if (!Charts || box.children.length) return;
  for (const [name, label] of views) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = name;
    button.textContent = label;
    button.setAttribute('aria-pressed', name === view);
    button.onclick = () => show(name);
    box.append(button);
  }
  box.hidden = $('#coins [data-market][aria-pressed="true"]')?.dataset.market !== 'KRWS';
  // 코인을 고르면 보기 버튼을 숨기고 원래 차트로, KRWS 로 돌아오면 누적 발행량부터 보인다
  for (const coin of document.querySelectorAll('#coins .coin')) {
    coin.addEventListener('click', () => {
      box.hidden = coin.dataset.market !== 'KRWS';
      if (view !== 'supply') reset();
    });
  }
}
