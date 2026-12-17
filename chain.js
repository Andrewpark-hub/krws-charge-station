// KRWS 컨트랙트를 ethers 로 부르는 함수들. Sepolia 와 로컬 anvil 에서 똑같이 쓴다.
import { ethers } from 'ethers';

// 서버가 부르는 함수만 적었다. 전체 코드는 contracts/src/KRWS.sol
export const abi = [
  'function issue(address to, uint256 amount)',
  'function redeem(uint256 amount)',
  'function setKyc(address account, bool verified)',
  'function reportReserve(uint256 amount)',
  'function balanceOf(address account) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function reserve() view returns (uint256)',
  'function reserveUpdatedAt() view returns (uint256)',
  'function isVerified(address account) view returns (bool)',
  'function issuedDay() view returns (uint256)',
  'function issuedToday() view returns (uint256)',
  'event RedeemRequested(uint256 indexed requestId, address indexed holder, uint256 amount)',
  'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
];

const DAY = 86400;
export const ANVIL = 31337; // 로컬 anvil 의 체인 번호
export const RESERVE = 100_000_000_000; // 감사인이 보고하는 준비금 1,000억 원
export const DAILY_LIMIT = 100_000_000; // KRWS.sol 의 DAILY_ISSUE_LIMIT 와 같은 값

// 컨트랙트가 거절할 때 내는 코드와 화면에 보여 줄 설명
const reasons = {
  NOT_VERIFIED: 'KYC 등록이 안 된 지갑입니다.',
  NOT_ENOUGH_RESERVE: '준비금이 부족합니다.',
  RESERVE_REPORT_OLD: '감사인의 준비금 보고가 하루 넘게 지났습니다.',
  DAILY_LIMIT: '하루 발행 한도 1억 원을 넘습니다.',
  PAUSED: '컨트랙트가 정지 상태입니다.',
  FROZEN: '동결된 지갑입니다.',
  ERC20InsufficientBalance: '태울 KRWS 잔액이 부족합니다.',
};

// 컨트랙트가 거절한 오류인지 본다. 이때는 트랜잭션이 나가지 않았다.
// ethers 는 가스 계산(eth_estimateGas)에서 난 오류를 노드의 한도 초과 같은 것까지 전부 CALL_EXCEPTION 으로 만든다.
// 그래서 컨트랙트가 돌려준 거절 이유(reason)나 revert 데이터(data)가 있을 때만 거절로 본다.
// 나머지(노드에 묻지 못함, 시간 초과, 한도 초과 등)는 잠깐의 문제일 수 있어서 결제를 취소하지 않고 다시 시도한다.
export const refused = error => error?.code === 'CALL_EXCEPTION' && Boolean(error.reason || error.data);

// 오류에서 컨트랙트의 거절 코드를 찾아 "설명 (코드)" 로 바꾼다. 코드 문자열을 바로 넣어도 된다.
// require 로 거절한 경우는 error.reason 에, ERC20 의 잔액 부족 같은 경우는 error.data 에 들어 있다.
const errors = new ethers.Interface(abi);
export function explain(error) {
  const code = typeof error === 'string' ? error : error?.reason || (error?.data && errors.parseError(error.data)?.name);
  if (!code) return '체인에 요청하지 못했습니다.';
  return `${reasons[code] || '컨트랙트가 거절했습니다.'} (${code})`;
}

// 체인에 연결한다. 발행사, 감사인, 사용자 지갑의 개인키는 .env 에서 온다.
// 감사인과 사용자 키까지 서버가 들고 있는 것은 시연이라서 그렇다.
// 실제 서비스라면 감사인은 다른 기관이고, 사용자는 자기 지갑(메타마스크 등)으로 직접 서명한다.
export function connect(env) {
  const provider = new ethers.JsonRpcProvider(env.RPC_URL || 'http://127.0.0.1:8545', undefined, { cacheTimeout: -1 });
  const issuer = new ethers.Wallet(env.ISSUER_PRIVATE_KEY, provider);
  const auditor = new ethers.Wallet(env.AUDITOR_PRIVATE_KEY, provider);
  const user = new ethers.Wallet(env.USER_PRIVATE_KEY, provider);
  const krws = env.KRWS_ADDRESS ? new ethers.Contract(env.KRWS_ADDRESS, abi, issuer) : null;
  return { provider, issuer, auditor, user, krws };
}

// 화면과 준비금 확인에 쓰는 체인 상태
// 값을 하나씩 따로 읽으면 그 사이에 블록이 생겨서 서로 다른 시점의 값이 섞일 수 있다.
// 그래서 최신 블록을 먼저 정하고, 나머지 값은 전부 그 블록 기준으로 읽는다.
// 물어본 노드가 방금 나온 블록을 아직 못 받았으면 오류가 나므로, 그때는 한 번만 다시 읽는다.
export async function readStatus(chain) {
  try {
    return await readAtLatest(chain);
  } catch {
    return readAtLatest(chain);
  }
}

async function readAtLatest(chain) {
  const { krws, provider, user } = chain;
  const block = await provider.getBlock('latest');
  const at = { blockTag: block.number };
  const [balance, totalSupply, reserve, reportedAt, kyc, issuedDay, issuedToday] = await Promise.all([
    krws.balanceOf(user.address, at), krws.totalSupply(at), krws.reserve(at), krws.reserveUpdatedAt(at),
    krws.isVerified(user.address, at), krws.issuedDay(at), krws.issuedToday(at),
  ]);
  return {
    balance: Number(balance),
    totalSupply: Number(totalSupply),
    reserve: Number(reserve),
    reserveFresh: block.timestamp <= Number(reportedAt) + DAY,
    // 감사인이 마지막으로 보고한 시각과 이 블록의 시각(초). 보고가 몇 초 뒤 만료되는지 셀 때 쓴다.
    reportedAt: Number(reportedAt),
    time: block.timestamp,
    kyc,
    // 컨트랙트는 날짜가 바뀐 뒤 첫 발행 때 issuedToday 를 0으로 되돌린다. 화면에는 미리 0으로 보여 준다.
    issuedToday: Number(issuedDay) === Math.floor(block.timestamp / DAY) ? Number(issuedToday) : 0,
    block: block.number, // 값을 읽은 블록 번호
  };
}

// 운영 상태 화면(status.html)에 쓰는 값. readStatus 와 같은 블록에서 발행사와 시연 지갑의 ETH 잔액을 더 읽는다.
// ETH 는 가스비다. 이게 바닥나면 발행과 환불 트랜잭션을 보낼 수 없다.
export async function readOps(chain) {
  const { provider, issuer, user } = chain;
  const status = await readStatus(chain);
  const at = status.block;
  const [issuerWei, userWei] = await Promise.all([provider.getBalance(issuer.address, at), provider.getBalance(user.address, at)]);
  return {
    ...status,
    issuer: { address: issuer.address, eth: ethers.formatEther(issuerWei) },
    user: { address: user.address, eth: ethers.formatEther(userWei) },
  };
}

// 트랜잭션에 서명만 하고 아직 보내지 않는다. 해시를 DB 에 먼저 적고 나서 보내려고 나눴다.
// 그러면 보내다가 시간 초과가 나도, 실제로 나갔는지를 그 해시로 블록에서 확인할 수 있다.
// data 끝에 주문번호를 붙인다. 컨트랙트는 남는 바이트를 읽지 않아서 동작은 같고,
// 금액이 같은 두 주문의 트랜잭션도 해시가 달라진다. Etherscan 의 Input Data 에서 주문번호도 보인다.
async function sign(chain, wallet, data, orderId) {
  const tx = await wallet.populateTransaction({ to: chain.krws.target, data: ethers.concat([data, ethers.toUtf8Bytes(orderId)]) });
  const raw = await wallet.signTransaction(tx);
  return { raw, hash: ethers.keccak256(raw) };
}

// 발행사가 사용자 지갑으로 KRWS 를 발행하는 트랜잭션
export const signIssue = (chain, amount, orderId) =>
  sign(chain, chain.issuer, chain.krws.interface.encodeFunctionData('issue', [chain.user.address, amount]), orderId);

// 사용자가 자기 KRWS 를 태우는(redeem) 트랜잭션
export const signRedeem = (chain, amount, orderId) =>
  sign(chain, chain.user, chain.krws.interface.encodeFunctionData('redeem', [amount]), orderId);

// 서명해 둔 트랜잭션을 보낸다. 블록에 들어갈 때까지 기다리지 않는다.
// 실패해도 오류를 내지 않는다. 해시를 적어 두었으니 다음 요청이 블록을 보고 판단한다.
export async function broadcast(chain, raw) {
  try {
    await chain.provider.broadcastTransaction(raw);
  } catch (error) {
    console.error('트랜잭션을 보내지 못했습니다.', error.shortMessage || error.message);
  }
}

// 영수증이 없는 트랜잭션이 앞으로도 블록에 못 들어가는지 본다.
// 보낸 지갑이 그 nonce 를 이미 다른 트랜잭션에 썼으면 못 들어간다(true).
// 이때 10블록(Sepolia 에서 약 2분) 전 기준으로 본다. 방금 쓰인 nonce 로 판단하면, 노드가 블록을 늦게 받아
// 이 트랜잭션의 영수증을 아직 못 보여 주는 것을 못 들어간 것으로 잘못 볼 수 있다.
// 못 들어갔다고 하기 전에는 노드가 이 트랜잭션을 잊었을 수도 있으니 같은 것을 한 번 더 보낸다.
// 같은 트랜잭션이라 해시와 nonce 가 같아서 블록에는 한 번만 들어간다.
export const DROP_BLOCKS = 10;
export async function dropped(chain, raw) {
  if (!raw) return false; // 서명한 원문을 적어 두기 전(2026-12-17 전)에 보낸 것은 확인할 수 없어서 기다리기만 한다
  const tx = ethers.Transaction.from(raw);
  const block = await chain.provider.getBlockNumber();
  const used = await chain.provider.getTransactionCount(tx.from, Math.max(0, block - DROP_BLOCKS));
  if (await chain.provider.getTransactionReceipt(tx.hash)) return false;
  if (used > tx.nonce) return true;
  await chain.provider.broadcastTransaction(raw).catch(() => {}); // 노드가 이미 갖고 있으면 오류가 나는데 괜찮다
  return false;
}

// 트랜잭션이 블록에 들어갔는지 본다. 아직이면 null 을 돌려준다.
// 들어갔으면 성공 여부, 블록 번호, 그 블록 기준 사용자 잔액, 태운 수량(RedeemRequested 이벤트)을 돌려준다.
export async function checkTx(chain, hash) {
  const { krws, provider, user } = chain;
  const receipt = await provider.getTransactionReceipt(hash);
  if (!receipt) return null;
  const burn = receipt.logs.map(log => krws.interface.parseLog(log)).find(log => log?.name === 'RedeemRequested' && log.args.holder === user.address);
  try {
    const balance = await krws.balanceOf(user.address, { blockTag: receipt.blockNumber });
    return { ok: receipt.status === 1, block: receipt.blockNumber, balance: Number(balance), redeemed: Number(burn?.args.amount ?? 0) };
  } catch {
    return null; // 물어본 노드가 아직 그 블록을 못 받았다. 조금 뒤 다시 확인한다.
  }
}

// 준비금 보고(reportReserve)에 쓰는 가스 한도. scripts/deploy.js 의 GAS.report 와 같은 값이다.
// 컨트랙트는 보고할 때마다 그때의 블록 시각을 저장한다. ethers 에게 가스 추정을 맡기면,
// 추정하는 순간이 지난 보고와 같은 초일 때 같은 값을 다시 쓰는 것으로 계산돼서 2,800 가스가 적게 나온다.
// 그 한도로 보낸 트랜잭션이 다음 초의 블록에 들어가면 가스가 모자라 실패하고 준비금은 그대로 남는다.
// 그래서 추정하지 않고 넉넉한 값을 정해 둔다. 쓰지 않은 가스는 돌려받는다.
// anvil 에서 재 보니 스위치가 보내는 보고는 많아도 50,070 가스를 썼다 (2026-12-16).
const REPORT_GAS = 70_000;

// 감사인이 준비금을 다시 보고한다. 보고가 하루 지나 충전이 멈추지 않게 서버가 미리 부른다(lib/app.js).
export async function reportAgain(chain, amount) {
  return (await chain.krws.connect(chain.auditor).reportReserve(amount, { gasLimit: REPORT_GAS })).hash;
}

// 시연용 스위치. 체인 상태를 실제로 바꿔서 다음 충전이 거절되게 만든다.
// 누를 때마다 지금 상태의 반대로 바꾸는 트랜잭션 하나를 보내고 해시를 돌려준다.
export async function demoSwitch(chain, name) {
  const { krws, provider, issuer, auditor, user } = chain;
  const now = await readStatus(chain);
  if (name === 'kyc') return (await krws.setKyc(user.address, !now.kyc)).hash;
  if (name === 'reserve') {
    // 정상이면 준비금을 지금 발행량과 같게 보고해서 1개도 더 못 찍게 하고, 아니면 다시 정상으로 보고한다.
    const normal = now.reserveFresh && now.reserve === RESERVE;
    return (await krws.connect(auditor).reportReserve(normal ? now.totalSupply : RESERVE, { gasLimit: REPORT_GAS })).hash;
  }
  if (name === 'limit') {
    // 오늘 남은 한도를 발행사 지갑으로 전부 발행해 버린다.
    if (now.issuedToday < DAILY_LIMIT) return (await krws.issue(issuer.address, DAILY_LIMIT - now.issuedToday)).hash;
    // 한도는 날짜가 바뀌어야 풀린다. anvil 은 시계를 하루 뒤로 돌릴 수 있지만 Sepolia 는 기다려야 한다.
    if ((await provider.getNetwork()).chainId !== BigInt(ANVIL)) throw new Error('Sepolia에서는 한국 시간 오전 9시에 날짜가 바뀌어야 한도가 풀립니다.');
    await provider.send('evm_increaseTime', [DAY]);
    await provider.send('evm_mine', []);
    // 시계를 돌리면 준비금 보고도 하루가 지난 것이 되므로 다시 보고한다.
    return (await krws.connect(auditor).reportReserve(RESERVE, { gasLimit: REPORT_GAS })).hash;
  }
  throw new Error('없는 스위치입니다.');
}
