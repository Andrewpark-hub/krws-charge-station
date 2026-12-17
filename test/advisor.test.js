import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helper.js';

// 가짜 Claude. 받은 요청을 적어 두고 정해진 답을 돌려준다.
function fakeClaude(reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: '준비금이 발행량보다 많아서 1원을 지킵니다.' }] }) {
  const calls = [];
  return { calls, beta: { messages: { create: async params => { calls.push(params); return reply; } } } };
}

test('도우미: 질문과 지금 체인 상태를 Claude 에 보내고 답을 돌려준다', async t => {
  const claude = fakeClaude();
  const { api } = await startApp(t, { advisor: claude });
  assert.equal((await api('/api/config')).data.advisor, true);
  const reply = await api('/api/advisor', { history: [{ role: 'user', text: '스테이블코인은 어떻게 1원을 지켜?' }] });
  assert.equal(reply.status, 200);
  assert.equal(reply.data.answer, '준비금이 발행량보다 많아서 1원을 지킵니다.');
  const sent = claude.calls[0];
  assert.equal(sent.model, 'claude-opus-5-5');
  assert.deepEqual(sent.messages, [{ role: 'user', content: '스테이블코인은 어떻게 1원을 지켜?' }]);
  assert.match(sent.system[1].text, /준비금 100000000000원/);
  assert.match(sent.system[1].text, /KYC 등록됨/);
});

test('도우미: 로그인, 질문 모양, 길이, 하루 횟수를 확인한다', async t => {
  const claude = fakeClaude();
  const { api, client } = await startApp(t, { advisor: claude, env: { ADVISOR_DAILY_LIMIT: '2' } });
  assert.equal((await client()('/api/advisor', { history: [{ role: 'user', text: '안녕' }] })).status, 401);
  for (const history of [[], [{ role: 'assistant', text: '안녕' }], [{ role: 'user', text: '' }], 'x']) {
    assert.equal((await api('/api/advisor', { history })).status, 400);
  }
  assert.equal((await api('/api/advisor', { history: [{ role: 'user', text: '가'.repeat(501) }] })).status, 400);
  const ask = () => api('/api/advisor', { history: [{ role: 'user', text: '질문' }] });
  assert.equal((await ask()).status, 200);
  assert.equal((await ask()).status, 200);
  const third = await ask();
  assert.equal(third.status, 429);
  assert.equal(third.data.message, '도우미는 한 사람이 하루 2번까지 쓸 수 있습니다. 내일 다시 물어봐 주세요.');
  assert.equal(claude.calls.length, 2);
});

test('도우미: 거절하면 안내 문구를 돌려주고, API 키가 없으면 꺼져 있다', async t => {
  const { api } = await startApp(t, { advisor: fakeClaude({ stop_reason: 'refusal', content: [] }) });
  assert.equal((await api('/api/advisor', { history: [{ role: 'user', text: '질문' }] })).data.answer, '이 질문에는 답하지 못했습니다. 다른 방식으로 물어봐 주세요.');
  const off = await startApp(t);
  assert.equal((await off.api('/api/config')).data.advisor, false);
  assert.equal((await off.api('/api/advisor', { history: [{ role: 'user', text: '질문' }] })).status, 503);
});

test('도우미: 답 길이를 1000토큰으로 제한한다', async t => {
  const claude = fakeClaude();
  const { api } = await startApp(t, { advisor: claude });
  await api('/api/advisor', { history: [{ role: 'user', text: '질문' }] });
  assert.equal(claude.calls[0].max_tokens, 1000);
});

test('도우미: 모든 사람 합계 하루 한도에 걸리면 안내하고 Claude 를 부르지 않는다', async t => {
  const claude = fakeClaude();
  const { api } = await startApp(t, { advisor: claude, env: { ADVISOR_TOTAL_DAILY_LIMIT: '2' } });
  const ask = () => api('/api/advisor', { history: [{ role: 'user', text: '질문' }] });
  assert.equal((await ask()).status, 200);
  assert.equal((await ask()).status, 200);
  const third = await ask();
  assert.equal(third.status, 429);
  assert.equal(third.data.message, '오늘은 도우미를 쓰는 사람이 많아 질문을 더 받지 못합니다. 내일 다시 물어봐 주세요.');
  assert.equal(claude.calls.length, 2);
});
