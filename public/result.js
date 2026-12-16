// 충전 결과 화면. 내역 탭의 "단계 보기", "이어서 확인" 으로 연다.
// 결제를 마치고 돌아오는 곳은 3단 화면(index.html)이고, 단계 칸은 두 화면이 steps.js 를 같이 쓴다.
import { get } from './api.js';
import { stepsPanel, showUnpaid, trackOrder } from './steps.js';

const $ = selector => document.querySelector(selector);
const query = new URLSearchParams(location.search);
const panel = stepsPanel(true, `
  <a class="button primary back" href="/index.html">충전소로 돌아가기</a>
  <a class="button to-refund" href="/index.html" hidden>이 충전 환불하러 가기</a>`);
$('#result').append(panel);
// 환불하러 가면 충전소가 환불 탭을 열게 이 브라우저 탭에 적어 둔다
panel.querySelector('.to-refund').onclick = () => sessionStorage.setItem('tab', 'refund');

async function init() {
  // 로그인이 풀렸으면 충전소 첫 화면(로그인 화면)으로 보낸다.
  const me = await get('/api/me');
  if (!me.user) return location.replace('/');
  $('#who').textContent = me.user.nickname;
  $('#account').hidden = false;
  const config = await get('/api/config');
  $('#mode').textContent = config.mode === 'mock' ? '모의 결제' : '토스 테스트 결제';
  if (query.has('code') && !query.has('paymentKey')) return showUnpaid(panel, query);
  await trackOrder(panel, config, { orderId: query.get('orderId'), paymentKey: query.get('paymentKey'), amount: Number(query.get('amount')) },
    (_order, busy) => panel.querySelector('.back').classList.toggle('secondary', busy));
}

init().catch(() => { panel.querySelector('.title').textContent = '서버에 연결하지 못했습니다. 새로고침해 주세요.'; });
