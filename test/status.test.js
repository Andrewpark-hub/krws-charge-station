import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { startApp, charge, refund, flip } from './helper.js';
import { readStatus } from '../chain.js';
import { openOrders } from '../orders.js';

test('운영 상태: 로그인한 사람에게만 주고, 체인 값과 ETH 잔액과 충전 기록의 합계를 한꺼번에 준다', async t => {
  const { api, client, status } = await startApp(t);
  assert.equal((await client()('/api/ops')).status, 401);

  const first = await charge(api);
  await charge(api, 'mock', 30000);
  await refund(api, first.orderId);
  const ops = (await api('/api/ops')).data;
  const chain = await status();
  assert.equal(ops.totalSupply, 30000);
  assert.deepEqual([ops.reserve, ops.reserveFresh, ops.chainId], [chain.reserve, true, 31337]);
  // 감사 보고 시각과 블록 시각으로 만료까지 남은 시간을 셀 수 있다
  assert.ok(ops.reportedAt <= ops.time && ops.time - ops.reportedAt < 86400);
  // 두 지갑의 ETH 잔액은 숫자 모양의 글자(ETH 단위)로 온다
  for (const wallet of [ops.issuer, ops.user]) {
    assert.match(wallet.address, /^0x[0-9a-fA-F]{40}$/);
    assert.ok(Number(wallet.eth) > 0, 'anvil 에서 만든 지갑에는 ETH 가 들어 있다');
  }
  // 누적 발행은 충전 두 건, 누적 소각은 환불 한 건
  assert.deepEqual(ops.db, { issued: 40000, burned: 10000 });
});

test('발행량 대조: 활동 기록의 마지막 합계는 DB 전체 합계이고, 시연용 스위치로 발행한 수량만큼 체인과 달라진다', async t => {
  const { api } = await startApp(t);
  await charge(api);
  const same = (await api('/api/activity?fresh=1')).data;
  assert.equal(same.total, 10000);
  assert.equal(same.supply.at(-1).total, same.total);
  assert.equal((await api('/api/status?fresh=1')).data.totalSupply, same.total);

  // 한도 채우기 스위치는 발행사 지갑으로 발행하므로 체인 발행량만 늘고 충전 기록은 그대로다
  await flip(api, 'limit');
  const chainSupply = (await api('/api/status?fresh=1')).data.totalSupply;
  assert.equal(chainSupply, 100_000_000);
  assert.equal((await api('/api/activity')).data.total, 10000);
});

test('최근 활동: 가장 최근 N건만 주되 앞부분은 잘려 나간 옛 기록의 합에서 이어진다', async t => {
  const { api } = await startApp(t, { env: { ACTIVITY_LIMIT: '3' } });
  const first = await charge(api);
  await charge(api, 'mock', 30000);
  await charge(api, 'mock', 50000);
  await refund(api, first.orderId);
  // 변화는 모두 4건(+10000 +30000 +50000 -10000). 3건만 오면 맨 앞 +10000 이 빠진다.
  const data = (await api('/api/activity?fresh=1')).data;
  assert.deepEqual(data.supply.map(point => [point.amount, point.total]), [[30000, 40000], [50000, 90000], [-10000, 80000]]);
  assert.equal(data.total, 80000);
});

test('orders.activity: 최근 limit 건을 오래된 것부터 주고 전체 발행과 소각 합계는 따로 센다', async t => {
  const orders = openOrders(new PGlite());
  await orders.createTables();
  // 주문 5건. 모두 발행됐고 마지막 두 건은 소각도 됐다.
  for (let i = 1; i <= 5; i++) {
    await orders.add('o' + i, 10000 * i, 'mock', 'mock');
    const at = `2026-12-1${i}T00:00:00Z`;
    await orders.update('o' + i, 'created', { status: 'issued', issue_block: i, issued_at: at, ...(i >= 4 && { redeem_block: i, burned_at: `2026-12-1${i}T01:00:00Z` }) });
  }
  const { changes, issued, burned } = await orders.activity('mock', 4);
  // 변화는 모두 7건(발행 5, 소각 2). 시각 순서로 맨 뒤 4건은 4일 발행, 4일 소각, 5일 발행, 5일 소각이다.
  assert.deepEqual(changes.map(change => change.amount), [40000, -40000, 50000, -50000]);
  assert.deepEqual([issued, burned], [150000, 90000]);
  assert.deepEqual(await orders.activity('mock', 0).then(all => all.changes), []);
  assert.equal((await orders.activity('toss-test')).issued, 0);
});

test('체인 상태: 값을 전부 같은 블록에서 읽는다. 읽는 도중 블록이 생겨도 섞이지 않는다', async t => {
  const { chain, api } = await startApp(t);
  await charge(api);
  // 모든 컨트랙트 호출이 같은 블록 번호를 달고 나가는지 본다
  const tags = new Set();
  const call = chain.provider.call.bind(chain.provider);
  chain.provider.call = tx => { tags.add(tx.blockTag); return call(tx); };
  const before = await readStatus(chain);
  assert.deepEqual([...tags], [before.block]);

  // 최신 블록을 정한 직후에 발행이 하나 더 들어간 상황. 새 발행은 보이지 않아야 한다.
  const getBlock = chain.provider.getBlock.bind(chain.provider);
  chain.provider.getBlock = async tag => {
    const block = await getBlock(tag);
    chain.provider.getBlock = getBlock;
    await (await chain.krws.issue(chain.user.address, 777)).wait();
    return block;
  };
  const during = await readStatus(chain);
  assert.equal(during.block, before.block);
  assert.equal(during.totalSupply, before.totalSupply);
  assert.equal((await readStatus(chain)).totalSupply, before.totalSupply + 777);
});
