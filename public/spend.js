// 사용 탭. 시연용 "가맹점에서 쓰기".
// 실제 가맹점은 없다. 서버가 쓴 만큼의 KRWS 를 시연용 지갑에서 소각하고, 누가 어느 충전에서 썼는지 장부에 적는다.
import { get, post, sleep, num, say, txLink } from './api.js';
import { spendProblem } from './rules.js';
import { setPending } from './chart.js';

const $ = selector => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

// 사용 번호. 서버는 같은 번호가 다시 오면 새로 쓰지 않고 그 건을 이어서 확인한다.
// 그래서 버튼을 누를 때 번호를 하나 만들고, 끝날 때까지 그 번호로만 다시 보낸다.
const newId = () => 'spend_' + [...crypto.getRandomValues(new Uint8Array(12))].map(byte => byte.toString(16).padStart(2, '0')).join('');

// blocked 는 쓸 수 없는 계정이면 그 이유다(탈퇴를 신청한 계정). changed 는 쓴 뒤에 잔액과 내역을 새로 읽으라고 부르는 함수다.
export function setupSpend(config, blocked, changed) {
  let left = 0;         // 내 남은 KRWS
  let unit = 1000;      // 쓸 수 있는 단위
  let busy = false;     // 쓰는 중이면 참
  const amount = () => Number($('#spend-amount').value);

  // 버튼을 켜거나 끄고, 입력한 금액이 틀렸으면 그 이유를 돌려준다. 아직 아무것도 안 적었으면 버튼만 꺼 둔다.
  function drawButton() {
    const empty = $('#spend-amount').value === '';
    const problem = empty ? '' : spendProblem(amount(), left, unit);
    const ready = !empty && !problem;
    $('#spend').disabled = busy || Boolean(blocked) || !ready;
    $('#spend').textContent = ready ? `${num(amount())} KRWS 시연 가맹점에서 쓰기` : '시연 가맹점에서 쓰기';
    return problem;
  }

  function drawList(spends) {
    const rows = spends.map(one => el('li', {},
      el('div', { className: 'row' },
        el('b', { textContent: num(one.amount) + ' KRWS' }),
        el('span', { className: 'tag' + (one.block ? ' issued' : ''), textContent: one.block ? '시연 사용 완료' : '블록 확인 중' })),
      el('p', { className: 'sub', textContent: new Date(one.at).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' }) }),
      el('p', { className: 'sub' }, '소각 ', txLink(one.tx, config.chainId, true))));
    if (!rows.length) rows.push(el('li', { className: 'empty', textContent: '아직 쓴 내역이 없습니다.' }));
    $('#spend-list').replaceChildren(...rows);
  }

  // 내 남은 KRWS 와 쓴 내역을 다시 읽는다. 탭을 열 때와 쓴 뒤에 부른다.
  async function reload() {
    const data = await get('/api/spends');
    left = data.left;
    unit = data.unit;
    $('#spend-left').textContent = num(left);
    drawList(data.spends);
    drawButton();
    return data.spends;
  }

  // 서버에 쓰기를 요청하고, 소각이 블록에 들어갈 때까지(202) 같은 요청을 다시 보낸다. 잠깐의 오류(연결 끊김, 5xx)도 다시 보낸다.
  async function run(spendId, value) {
    busy = true;
    setPending('spend', true);
    drawButton();
    say($('#spend-note'), '소각 트랜잭션을 보내는 중입니다.');
    let last;
    for (let round = 0; round < 60; round++) {
      last = await post('/api/spend', { spendId, amount: value });
      if (last.status !== 202 && last.status !== 0 && last.status < 500) break;
      if (last.status === 202) say($('#spend-note'), '블록에 들어가기를 기다리는 중입니다.');
      await sleep(round ? 3000 : 1000);
    }
    busy = false;
    setPending('spend', false);
    // 200 이 오면 목록을 다시 읽기를 기다리지 않고 요약, 잔액, 발행량 비교부터 바로 새로 읽는다
    if (last.status === 200) changed();
    if (last.status === 200) {
      $('#spend-amount').value = '';
      say($('#spend-note'), `시연 가맹점에서 ${num(last.data.spend.amount)} KRWS를 썼습니다. 그만큼 소각됐습니다.`);
    } else if (last.status === 202) {
      say($('#spend-note'), '아직 블록에 들어가지 않았습니다. 조금 뒤 이 탭을 다시 열면 이어서 확인합니다.', true);
    } else {
      say($('#spend-note'), last.data.message || '쓰지 못했습니다. 다시 시도해 주세요.', true);
    }
    await reload().catch(() => {});
    changed();
  }

  $('#spend-amount').oninput = () => {
    const problem = drawButton();
    say($('#spend-note'), problem, Boolean(problem));
  };
  $('#spend').onclick = () => run(newId(), amount());
  if (blocked) say($('#spend-note'), blocked, true);

  // 화면을 닫아서 확인이 안 끝난 사용이 있으면 이어서 확인한다
  reload().then(spends => {
    const waiting = spends.find(one => !one.block);
    if (waiting) run(waiting.id, waiting.amount);
  }).catch(() => {});

  return { reload: () => busy ? null : reload().catch(() => {}) };
}
