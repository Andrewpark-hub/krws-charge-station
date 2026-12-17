// KRWS 도우미 대화창. 대화는 이 화면이 들고 있다가 질문할 때 최근 것만 서버로 보낸다.
import { get, post } from './api.js';

const $ = selector => document.querySelector(selector);
// 새로고침해도 대화가 남도록 sessionStorage 에 같이 적어 둔다. 탭을 닫으면 사라진다.
const history = (() => { // [{ role: 'user' | 'assistant', text }]
  try {
    const saved = JSON.parse(sessionStorage.getItem('chat'));
    // 질문과 답이 짝으로 저장돼 있어야 한다. 모양이 이상하면 버린다.
    return Array.isArray(saved) && saved.length % 2 === 0 && saved.every(turn => typeof turn?.text === 'string') ? saved : [];
  } catch {
    return [];
  }
})();
const save = () => sessionStorage.setItem('chat', JSON.stringify(history));

// 오늘 남은 질문 수. 못 읽으면 글자를 비워 둔다.
async function showLeft() {
  try {
    const { left, limit } = await get('/api/advisor/left');
    $('#ask-left').textContent = `오늘 남은 질문 ${left}회 / ${limit}회`;
  } catch {
    $('#ask-left').textContent = '';
  }
}

function addBubble(role, text, scroll = true) {
  const bubble = Object.assign(document.createElement('li'), { className: 'bubble ' + role, textContent: text });
  $('#chat').append(bubble);
  if (scroll) bubble.scrollIntoView({ block: 'nearest' });
  return bubble;
}

async function ask(question) {
  question = question.trim();
  if (!question) return;
  $('#ask-button').disabled = $('#question').disabled = true;
  $('#ask-note').textContent = '';
  addBubble('user', question);
  history.push({ role: 'user', text: question });
  const waiting = addBubble('assistant waiting', '답변을 쓰는 중입니다. 10초쯤 걸립니다.');
  const { status, data } = await post('/api/advisor', { history });
  waiting.remove();
  if (status === 200) {
    addBubble('assistant', data.answer);
    history.push({ role: 'assistant', text: data.answer });
    save();
    $('#question').value = '';
  } else {
    history.pop(); // 답을 못 받은 질문은 대화에서 뺀다
    save();
    $('#ask-note').textContent = data.message || '도우미가 답하지 못했습니다.';
  }
  $('#ask-button').disabled = $('#question').disabled = false;
  $('#question').focus();
  showLeft();
}

export function setupAdvisor(enabled) {
  // 키가 없으면 도우미 카드와 위 메뉴의 도우미 링크를 아예 숨긴다
  $('#advisor').hidden = !enabled;
  $('#menu-advisor').hidden = !enabled;
  if (!enabled) return;
  // 로그아웃하면 대화를 지운다
  $('#logout')?.addEventListener('click', () => sessionStorage.removeItem('chat'));
  for (const turn of history) addBubble(turn.role === 'user' ? 'user' : 'assistant', turn.text, false);
  showLeft();
  $('#ask-form').onsubmit = event => {
    event.preventDefault();
    ask($('#question').value);
  };
  for (const example of document.querySelectorAll('#examples button')) example.onclick = () => ask(example.textContent);
}
