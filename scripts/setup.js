// npm run setup        Sepolia 용. 설정 파일은 .env
// npm run setup:anvil  내 컴퓨터의 anvil 연습용. 설정 파일은 .env.anvil
// 키 만들기 → 가스비 확인 → KRWS 배포 → KYC 등록 → 준비금 보고 → 주소 저장까지 한 번에 한다.
import { ethers } from 'ethers';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { prepareChain } from './deploy.js';

const file = process.argv[2] || '.env';
const local = file !== '.env';

// 설정 파일의 NAME= 줄을 새 값으로 바꾼다. 값은 화면에 찍지 않는다.
function save(name, value) {
  const line = new RegExp(`^${name}=.*$`, 'm');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, line.test(text) ? text.replace(line, `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`, { mode: 0o600 });
  process.env[name] = value;
}

if (!existsSync(file)) {
  copyFileSync('.env.example', file);
  console.log(`${file} 파일을 만들었습니다.`);
}
process.loadEnvFile(file); // 이미 적혀 있는 값을 읽는다
if (local) save('RPC_URL', 'http://127.0.0.1:8545');

// 지갑 세 개의 개인키를 새로 만든다. 이미 있으면 그대로 쓴다.
// anvil 이 알려 주는 기본 개인키는 누구나 아는 값이라 Sepolia 에서 쓰면 안 된다.
for (const name of ['ISSUER_PRIVATE_KEY', 'AUDITOR_PRIVATE_KEY', 'USER_PRIVATE_KEY']) {
  if (!process.env[name]) {
    save(name, ethers.Wallet.createRandom().privateKey);
    console.log(`${name} 를 새로 만들어 ${file} 에 저장했습니다.`);
  }
}

// 로그인 쿠키에 서명할 때 쓰는 값도 없으면 만든다.
if (!process.env.SESSION_SECRET) save('SESSION_SECRET', randomBytes(32).toString('hex'));

let address;
try {
  address = await prepareChain(process.env, console.log);
} catch (error) {
  console.error('\n멈췄습니다. ' + (error.shortMessage || error.message));
  if (error.code === 'ECONNREFUSED' || /connect|detect network/i.test(error.message)) {
    console.error(local ? '다른 터미널에서 anvil 을 먼저 켜세요.' : `${file} 의 RPC_URL 을 확인하세요.`);
  }
  process.exit(1);
}
if (address !== process.env.KRWS_ADDRESS) save('KRWS_ADDRESS', address);

console.log(`\n끝났습니다. KRWS 주소 ${address} 를 ${file} 에 저장했습니다.`);
console.log(local ? 'npm run start:anvil 로 서버를 켜세요.' : 'npm start 로 서버를 켜거나, 같은 값을 Vercel 환경 변수에 넣고 배포하세요.');
