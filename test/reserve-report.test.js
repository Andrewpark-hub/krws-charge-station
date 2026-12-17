import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import { startApp, flip } from './helper.js';
import { chargeBlock, blockHelp } from '../public/rules.js';

// 2026-12-17 배포 주소에서 충전 버튼이 꺼진 일. 감사인의 준비금 보고가 하루 지나 만료됐는데 아무도 다시 보고하지 않았다.
// 이제 서버가 /api/status 를 읽을 때 보고가 20시간 넘게 지났으면 감사인 지갑으로 다시 보고한다.

const HOUR = 3600;
// anvil 시계를 앞당기고 블록을 하나 만든다
async function later(chain, seconds) {
  await chain.provider.send('evm_increaseTime', [seconds]);
  await chain.provider.send('evm_mine', []);
}
// 감사인 지갑이 보낸 트랜잭션 수. 블록에 안 들어간 것도 센다.
const sent = chain => chain.provider.getTransactionCount(chain.auditor.address, 'pending');

test('준비금 보고가 20시간 넘게 지나면 여러 요청이 한꺼번에 와도 서버가 한 번만 다시 보고하고, 블록에 들어가면 충전이 다시 열린다', async t => {
  const { api, chain } = await startApp(t);
  // 19시간까지는 다시 보고하지 않는다
  await later(chain, 19 * HOUR);
  const before = await sent(chain);
  assert.equal((await api('/api/status?fresh=1')).data.reporting, false);
  assert.equal(await sent(chain), before);

  // 25시간이 지나면 보고가 만료돼서 충전이 막힌다
  await later(chain, 6 * HOUR);
  // 블록을 자동으로 만들지 않게 해서, 보고가 블록에 들어가기 전에 요청 다섯 개가 한꺼번에 오는 모습을 만든다
  await chain.provider.send('evm_setAutomine', [false]);
  t.after(() => chain.provider.send('evm_setAutomine', [true]).catch(() => {}));
  const replies = await Promise.all([1, 2, 3, 4, 5].map(() => api('/api/status?fresh=1')));
  for (const { status, data } of replies) {
    assert.equal(status, 200);
    assert.equal(data.reserveFresh, false);
    assert.equal(data.reporting, true, '보고를 보낸 뒤 블록을 기다리는 중이라고 알린다');
  }
  assert.equal(await sent(chain), before + 1, '다섯 요청 가운데 하나만 보고를 보낸다');
  assert.match(blockHelp(chargeBlock(replies[0].data, 10000, 1e8), { reporting: true }), /새로 올리는 중/);

  // 블록에 들어가면 보고가 새것이 되어 막는 이유가 없어진다
  await chain.provider.send('evm_mine', []);
  await chain.provider.send('evm_setAutomine', [true]);
  const fresh = (await api('/api/status?fresh=1')).data;
  assert.equal(fresh.reserveFresh, true);
  assert.equal(fresh.reporting, false);
  assert.equal(chargeBlock(fresh, 10000, 1e8), null);
  assert.equal(await sent(chain), before + 1);
});

test('시연용 스위치로 "부족하게 보고" 한 상태는 20시간이 지나도 서버가 되돌리지 않는다', async t => {
  const { api, chain } = await startApp(t);
  await flip(api, 'reserve');
  const low = (await api('/api/status?fresh=1')).data.reserve;
  await later(chain, 21 * HOUR);
  const before = await sent(chain);
  const data = (await api('/api/status?fresh=1')).data;
  assert.equal(data.reporting, false);
  assert.equal(data.reserve, low);
  assert.equal(await sent(chain), before);
});

test('다시 보고를 보내다 실패해도 체인 상태 응답은 그대로 오고, 10분 안에는 다시 보내지 않는다', async t => {
  const { api, chain } = await startApp(t);
  await later(chain, 21 * HOUR);
  // ETH 가 하나도 없는 지갑으로 바꿔 끼워서 보고가 실패하게 만든다
  const auditor = chain.auditor;
  chain.auditor = ethers.Wallet.createRandom().connect(chain.provider);
  t.after(() => { chain.auditor = auditor; });
  const first = await api('/api/status?fresh=1');
  assert.equal(first.status, 200);
  assert.equal(first.data.reporting, false, '실패했으면 올리는 중이라고 하지 않는다');
  chain.auditor = auditor;
  const before = await sent(chain);
  assert.equal((await api('/api/status?fresh=1')).data.reporting, false);
  assert.equal(await sent(chain), before, '실패한 뒤 10분 동안은 다시 보내지 않는다');
});

test('결제 버튼 위 안내: 꺼진 이유와 다시 켜지는 방법을 같이 알려 준다', () => {
  const status = { reserveFresh: false, reserve: 1e11, totalSupply: 0, kyc: true, issuedToday: 0 };
  const old = chargeBlock(status, 10000, 1e8);
  assert.equal(old.kind, 'old');
  assert.match(blockHelp(old, { switches: true }), /^감사인 준비금 보고가 하루 넘게 지나서 지금은 충전이 멈춰 있어요\. 시연용 스위치에서 \[정상으로 보고\] 버튼을 누르면 다시 열려요\./);
  // 스위치가 안 보이는 사람에게는 스위치 이야기를 하지 않는다
  assert.doesNotMatch(blockHelp(old), /스위치/);
  assert.match(blockHelp(old), /환불과 내역은 그대로 쓸 수 있어요/);
  assert.match(blockHelp(chargeBlock({ ...status, reserveFresh: true, kyc: false }, 10000, 1e8), { switches: true }), /\[KYC 다시 등록\]/);
  assert.match(blockHelp(chargeBlock({ ...status, reserveFresh: true, issuedToday: 1e8 }, 10000, 1e8), { switches: true }), /오전 9시/);
  assert.match(blockHelp(chargeBlock({ ...status, reserveFresh: true, issuedToday: 1e8 }, 10000, 1e8), { switches: true, local: true }), /\[다음 날로 넘기기\]/);
  assert.equal(blockHelp(null), '');

  // 안내 칸은 동의 체크와 결제 버튼 사이에 있고, 버튼의 설명으로 이어져 있다
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('id="agree"') < html.indexOf('id="pay-block"') && html.indexOf('id="pay-block"') < html.indexOf('id="pay"'));
  assert.match(html, /id="pay" disabled aria-describedby="pay-block receive"/);
});

test('직접 입력 칸을 비워도 체인 상태 때문에 꺼 둔 결제 버튼을 켜지 않는다. 버튼은 drawPay 만 켜고 끈다', async () => {
  // 브라우저 없이 쓰는 아주 작은 가짜 요소
  const node = () => {
    const attrs = new Map();
    return { value: '', textContent: '', setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: k => attrs.get(k) ?? null, removeAttribute: k => attrs.delete(k) };
  };
  const nodes = { '#custom': node(), '#custom-note': node(), '#today': node(), '#pay': { ...node(), disabled: true }, '#agree': { checked: true } };
  globalThis.document = { querySelector: selector => nodes[selector] };
  const { setupAmount, clearCustom, badCustom } = await import('../public/amount.js');
  let redraws = 0;
  const picked = [];
  setupAmount({ minAmount: 1000, maxAmount: 100000, unit: 1000 }, value => picked.push(value), () => { redraws++; });
  const input = nodes['#custom'];
  const type = text => { input.value = text; input.oninput(); };

  type('1500'); // 1,000원 단위가 아니다
  assert.equal(badCustom(), true);
  assert.equal(redraws, 1);
  type('');     // 칸을 비운다. 예전에는 여기서 동의만 했으면 버튼을 켰다
  assert.equal(badCustom(), false);
  assert.equal(redraws, 2);
  assert.equal(nodes['#pay'].disabled, true, 'amount.js 는 결제 버튼을 직접 켜지 않는다');
  type('7000');
  assert.deepEqual(picked, [7000]);
  clearCustom();
  assert.equal(nodes['#pay'].disabled, true);
  delete globalThis.document;
});
