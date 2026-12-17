// 내역 탭. 상태 필터, 30건씩 더 보기, CSV 내려받기, 내 보유분(잔액 아래 세 줄).
// 주문 한 줄을 그리는 일은 checkout.js 의 orderItem 이 하고, 여기서는 받아서 쓴다.
import { get, num } from './api.js';

const $ = selector => document.querySelector(selector);

export function setupHistory(drawItem) {
  let status = '';   // 지금 고른 필터. 빈 글자는 전체
  let shown = [];    // 지금까지 불러온 주문
  let more = false;  // 서버에 다음 쪽이 있는지

  const query = extra => new URLSearchParams({ ...(status && { status }), ...extra }).toString();

  function draw() {
    const empty = status ? '이 상태의 내역이 없습니다.' : '아직 충전 내역이 없습니다.';
    const rows = shown.map(drawItem);
    if (!rows.length) rows.push(Object.assign(document.createElement('li'), { className: 'empty', textContent: empty }));
    $('#history').replaceChildren(...rows);
    $('#more').hidden = !more;
    $('#csv').href = '/api/orders.csv' + (status ? '?' + query() : '');
    for (const button of document.querySelectorAll('#filters button')) button.setAttribute('aria-pressed', button.dataset.status === status);
  }

  function drawMine(mine) {
    $('#mine').hidden = false;
    $('#mine-charged').textContent = num(mine.charged) + ' 원';
    $('#mine-spent').textContent = num(mine.spent) + ' KRWS';
    $('#mine-refunded').textContent = num(mine.refunded) + ' 원';
    $('#mine-held').textContent = `${num(mine.unsettled.amount)} KRWS (${mine.unsettled.count}건)`;
  }

  // 첫 쪽을 다시 읽는다. checkout.js 가 방금 같은 주소를 읽었으면 그 응답을 넘겨 받아서 쓴다.
  async function reload(reply) {
    if (!reply || status) reply = await get('/api/orders' + (status ? '?' + query() : ''));
    shown = reply.orders;
    more = reply.more;
    if (reply.mine) drawMine(reply.mine);
    draw();
  }

  $('#filters').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    status = button.dataset.status;
    reload();
  };
  $('#more').onclick = async () => {
    $('#more').disabled = true;
    try {
      const reply = await get('/api/orders?' + query({ offset: shown.length }));
      shown = shown.concat(reply.orders);
      more = reply.more;
      draw();
    } finally { $('#more').disabled = false; }
  };
  return { reload };
}
