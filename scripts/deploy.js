// KRWS 를 배포하고 충전에 필요한 준비(KYC 등록, 가스비 나누기, 준비금 보고)를 한다.
// npm run setup 과 테스트가 같이 쓴다. 이미 된 단계는 건너뛰므로 중간에 멈췄으면 다시 돌리면 된다.
import { ethers } from 'ethers';
import { readFileSync } from 'node:fs';
import { abi, connect, ANVIL, RESERVE } from '../chain.js';

// anvil 에서 잰 가스 사용량을 올림한 값 (2026-12-16)
const GAS = { deploy: 1_400_000n, kyc: 50_000n, report: 70_000n, issue: 135_000n, redeem: 70_000n };
// 지갑마다 이만큼의 일을 할 가스비를 준비한다. 시연 한 번에 충전과 환불 30건, 스위치 20번을 넉넉하게 잡았다.
const WORK = {
  issuer: GAS.kyc * 2n + GAS.issue * 30n + GAS.issue * 20n,
  auditor: GAS.report * 20n,
  user: GAS.redeem * 30n,
};

export async function prepareChain(env, log = () => {}) {
  const { provider, issuer, auditor, user } = connect(env);
  const chainId = Number((await provider.getNetwork()).chainId);
  const eth = wei => ethers.formatEther(wei) + ' ETH';
  log(`체인 번호 ${chainId}`);
  log(`발행사 ${issuer.address}\n감사인 ${auditor.address}\n사용자 ${user.address}`);

  // anvil 은 연습용 체인이라 ETH 를 그냥 채워 넣을 수 있다. Sepolia 에서는 faucet 으로 받아야 한다.
  if (chainId === ANVIL) {
    for (const wallet of [issuer, auditor, user]) await provider.send('anvil_setBalance', [wallet.address, ethers.toBeHex(ethers.parseEther('10'))]);
  }

  const deployed = env.KRWS_ADDRESS && await provider.getCode(env.KRWS_ADDRESS) !== '0x';
  // 가스비는 지금 체인의 가스 가격으로 계산한다. maxFeePerGas 는 기본 요금의 2배쯤이라 여유가 있다.
  const fee = await provider.getFeeData();
  const price = fee.maxFeePerGas ?? fee.gasPrice;
  const need = {
    issuer: (WORK.issuer + (deployed ? 0n : GAS.deploy)) * price,
    auditor: WORK.auditor * price,
    user: WORK.user * price,
  };
  const has = {
    issuer: await provider.getBalance(issuer.address),
    auditor: await provider.getBalance(auditor.address),
    user: await provider.getBalance(user.address),
  };
  // 감사인과 사용자 지갑이 모자라면 발행사 지갑에서 보내 준다. 그래서 발행사 주소 하나에만 받아도 된다.
  const short = { auditor: need.auditor > has.auditor ? need.auditor - has.auditor : 0n, user: need.user > has.user ? need.user - has.user : 0n };
  // 가스 가격이 오를 때를 생각해서 계산한 양의 2배가 있어야 시작한다.
  const total = (need.issuer + short.auditor + short.user) * 2n;
  log(`가스 가격 ${ethers.formatUnits(price, 'gwei')} gwei 기준 필요한 가스비`);
  log(`  발행사 ${eth(need.issuer)} (지금 ${eth(has.issuer)})`);
  log(`  감사인 ${eth(need.auditor)} (지금 ${eth(has.auditor)})`);
  log(`  사용자 ${eth(need.user)} (지금 ${eth(has.user)})`);
  if (has.issuer < total) {
    throw new Error(`발행사 지갑에 ETH 가 모자랍니다. ${issuer.address} 로 ${eth(total - has.issuer)} 이상 받은 뒤 다시 실행하세요.\n` +
      '가스 가격은 자주 바뀝니다. faucet 한 번 분량(0.05 ETH 안팎)을 받아 두면 넉넉합니다.');
  }

  // 1. 배포
  let address = env.KRWS_ADDRESS;
  if (deployed) {
    log(`KRWS 는 이미 배포돼 있음  ${address}`);
  } else {
    const artifact = JSON.parse(readFileSync(new URL('../contracts/out/KRWS.sol/KRWS.json', import.meta.url), 'utf8'));
    const contract = await new ethers.ContractFactory(artifact.abi, artifact.bytecode.object, issuer).deploy(issuer.address, auditor.address);
    await contract.waitForDeployment();
    address = await contract.getAddress();
    log(`KRWS 배포  ${address}  tx ${contract.deploymentTransaction().hash}`);
  }
  const krws = new ethers.Contract(address, abi, issuer);
  const done = async (title, sending) => {
    const tx = await sending;
    await tx.wait();
    log(`${title}  tx ${tx.hash}`);
  };

  // 2. KYC 등록. 발행사 지갑도 등록한다(시연에서 하루 한도를 채울 때 발행분을 받는 지갑).
  if (!await krws.isVerified(user.address)) await done('사용자 KYC 등록', krws.setKyc(user.address, true));
  if (!await krws.isVerified(issuer.address)) await done('발행사 KYC 등록', krws.setKyc(issuer.address, true));

  // 3. 가스비 나누기. 가스 가격이 자주 바뀌어서 딱 맞게 보내지 않는다.
  //    모자란 양과 발행사 잔액의 10분의 1 중 큰 쪽을 보낸다.
  const gift = lack => lack > has.issuer / 10n ? lack : has.issuer / 10n;
  if (short.auditor > 0n) await done(`감사인에게 가스비 ${eth(gift(short.auditor))}`, issuer.sendTransaction({ to: auditor.address, value: gift(short.auditor) }));
  if (short.user > 0n) await done(`사용자에게 가스비 ${eth(gift(short.user))}`, issuer.sendTransaction({ to: user.address, value: gift(short.user) }));

  // 4. 감사인이 준비금을 보고한다. 보고는 하루만 유효해서 다시 돌릴 때마다 새로 한다.
  //    가스 한도는 추정에 맡기지 않고 정해서 보낸다. 추정한 순간과 블록에 들어간 순간의 초가 다르면
  //    추정값이 2,800 가스 모자라서 실패할 수 있다(chain.js 의 REPORT_GAS 설명 참고).
  await done(`준비금 보고 ${RESERVE.toLocaleString('ko-KR')}원`, krws.connect(auditor).reportReserve(RESERVE, { gasLimit: GAS.report }));
  return address;
}
