// KRWS 도우미 대화창. 대화는 이 화면이 들고 있다가 질문할 때 최근 것만 서버로 보낸다.
import { post } from './api.js';

const $ = selector => document.querySelector(selector);
const history = []; // [{ role: 'user' | 'assistant', text }]

function addBubble(role, text) {
  const bubble = Object.assign(document.createElement('li'), { className: 'bubble ' + role, textContent: text });
  $('#chat').append(bubble);
  bubble.scrollIntoView({ block: 'nearest' });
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
    $('#question').value = '';
  } else {
    history.pop(); // 답을 못 받은 질문은 대화에서 뺀다
    $('#ask-note').textContent = data.message || '도우미가 답하지 못했습니다.';
  }
  $('#ask-button').disabled = $('#question').disabled = false;
  $('#question').focus();
}

export function setupAdvisor(enabled) {
  $('#advisor').hidden = false;
  if (!enabled) {
    $('#ask-form').hidden = $('#examples').hidden = true;
    $('#ask-note').textContent = 'ANTHROPIC_API_KEY 를 넣기 전이라 도우미를 쓸 수 없습니다.';
    return;
  }
  $('#ask-form').onsubmit = event => {
    event.preventDefault();
    ask($('#question').value);
  };
  for (const example of document.querySelectorAll('#examples button')) example.onclick = () => ask(example.textContent);
}
