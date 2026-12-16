# KRWS 충전소

1만 원을 토스페이먼츠 테스트 결제로 내면 원화 스테이블코인 KRWS 1만 개가 지갑에 들어오는 시연용 웹입니다. 결제 승인, 준비금 확인, KRWS 발행, 잔액 반영이 한 화면에서 차례로 체크됩니다. SeSAC AI 핀테크 서비스 기획자 과정 실습으로 만들었습니다.

실제 돈은 움직이지 않습니다. 결제는 토스 테스트 키로만 하고, KRWS 는 Sepolia 테스트넷에 있습니다.

화면에 나오는 서비스 이름 "정언빗나무"와 나무 로고는 이 실습에 쓰려고 지은 것이고 실제 거래소가 아닙니다. 이 화면은 그 안의 "KRWS 원화 충전" 화면입니다.

## 화면 흐름

화면은 가상자산 거래소의 원화 입금 화면처럼 어두운 바탕의 3단으로 짰습니다. 구조만 참고했고 실제 거래소의 이름, 로고, 고유 색은 쓰지 않았습니다. 잔액과 체인 상태, 충전 내역, 최근 충전은 체인과 DB 에서 읽은 실제 값이고, 참고 시세와 캔들만 빗썸에서 받아 옵니다.

1. 로그인 입구. 로그인하지 않은 사람에게는 이 화면만 보입니다. 아이디와 비밀번호로 로그인하거나 카카오 로그인 버튼을 누릅니다. 회원가입과 비밀번호 찾기 탭이 같이 있습니다. 카카오 키를 넣기 전에는 카카오 버튼 자리에 모의 로그인 버튼이 나옵니다.
2. 맨 위에 로고와 충전, 환불, 내역, 도우미 메뉴, 닉네임, 내 정보, 로그아웃이 나옵니다. 그 아래 띠에 시세 연결 상태(초록 점이면 실시간, 노란 점이면 다시 연결 중), 서버 시각, 흘러가는 시세가 있습니다. 띠는 "시세 띠 멈춤" 단추로 세울 수 있고, 움직임 줄이기를 켠 기기에서는 처음부터 서 있습니다.
3. 왼쪽은 코인 목록입니다. 검색칸이 있고 KRWS 가 고른 상태로 맨 위에, 그 아래에 비트코인, 이더리움, 솔라나, 테더의 현재가와 전일 대비가 나옵니다. 코인을 누르면 가운데 차트가 그 코인으로 바뀝니다. 목록 아래에는 모든 사용자의 최근 충전과 환불 20건이 일어난 시각, 수량, 구분으로 쌓입니다.
4. 가운데는 차트입니다. 코인을 고르면 빗썸 캔들(1분, 15분, 1시간, 일)과 거래량을, KRWS 를 고르면 충전과 환불이 일어날 때마다 발행량이 바뀐 것을 계단 선과 화살표로 그립니다. 차트 아래에 체인 상태 네 칸(준비금, 총 발행량, 오늘 발행량, KYC)과 시연용 스위치, KRWS 도우미가 있습니다. 충전이 막히는 상태면 그 칸이 노란색이 되고 세모 그림이 붙습니다. 체인 상태는 10초마다 다시 읽습니다.
5. 오른쪽은 충전 패널입니다. 맨 위에 시연용 지갑 잔액이 있고 그 아래에 충전, 환불, 내역 탭이 있습니다. 충전 탭은 금액(1만, 3만, 5만 원), 결제 수단, 충전하기 버튼 순서이고, 충전하기 버튼은 화면 아래쪽에 붙어 다녀서 토스 결제위젯이 길게 들어와도 첫 화면에 보입니다. 그 아래에 입금 네트워크, 충전 비율, 최소 금액, 1회 한도, 하루 발행 한도, 오늘 남은 발행 한도, 예상 도착 시간이 한 줄씩 나옵니다. 맨 아래에 펼치는 유의사항이 있습니다. 지금 충전하면 거절될 상태면 금액 아래의 "받습니다" 자리에 어느 단계에서 거절되는지 노란 글자로 나옵니다.
6. 토스 테스트 결제창에서 결제합니다. 토스 키를 넣기 전에는 모의 결제로 넘어갑니다.
7. 결제를 마치면 같은 3단 화면으로 돌아오고, 가운데 칸 맨 위에 네 단계(결제 승인, 준비금 확인, KRWS 발행, 잔액 반영)가 하나씩 체크됩니다. 서버가 한 단계를 끝낼 때마다 오른쪽 잔액, 체인 상태 칸, 최근 충전과 환불 목록, 그 아래 발행량 선을 새로 읽어서 돈이 움직이는 순서와 숫자가 바뀌는 것이 한 화면에 보입니다. 1280 폭 이상에서는 단계 칸을 왼쪽 단계, 오른쪽 해시와 버튼으로 나눠서 발행량 선까지 첫 화면에 들어옵니다. 휴대폰에서는 단계 칸이 맨 위에 옵니다. 끝나면 "차트로 돌아가기"로 단계 칸을 닫고(주소에 붙은 주문 정보도 지웁니다), "이 충전 환불하기"로 환불 탭을 엽니다. 발행이 실패하면 다섯 번째 줄로 결제 취소가 나옵니다. 내역 탭에서 진행 중인 주문의 "이어서 확인"은 이 가운데 칸에서, 끝난 주문의 "단계 보기"는 따로 있는 결과 화면(`result.html`)에서 엽니다. 단계 칸은 두 화면이 `public/steps.js` 를 같이 씁니다.
8. 환불 탭에서 환불하기를 누르면 그 아래에 확인 칸이 열리고, 거기서 "소각하고 환불" 을 눌러야 시작됩니다. 처음 버튼이 있던 자리에는 취소가 오고 소각 버튼은 0.7초 뒤에 켜집니다. 같은 자리를 두 번 눌러서 소각이 시작되지 않게 한 것입니다. KRWS 를 먼저 태우고, 그것이 블록에서 확인된 뒤에 결제를 취소합니다.
9. 맨 아래에 "함께하는 곳" 띠가 있습니다. 다운비트, 빚썸, 영등포 취업사관학교, 코인빵원, 토스트뱅크, 신난은행, 국민연금술사, 우리집은행은 전부 시연용으로 지어낸 이름입니다. 마크는 도형 한두 개로 직접 그렸고 실제 회사의 로고를 따라 그리지 않았습니다. 띠 아래에 "위 회사들은 시연용으로 지어낸 이름이며 실제 회사와 관계없습니다." 라고 적어 두었습니다.
10. 화면 폭이 1080px 보다 좁으면 충전 패널이 오른쪽에 서고 나머지가 왼쪽에 쌓이는 2단이 됩니다. 760px 보다 좁으면 한 줄로 쌓이고 충전 패널, 코인 목록, 차트, 체인 상태, 최근 충전과 환불 순서로 나옵니다.
11. 키보드로 쓰는 사람을 위해 맨 앞에 "충전 패널로 건너뛰기" 링크가 있고(포커스를 받을 때만 보입니다), 탭은 좌우 방향키로 옮길 수 있습니다. 포커스 테두리는 흰색 계열이라 고른 것을 표시하는 주황 테두리와 구분됩니다.

### 화면의 색

- 숫자가 전일보다 오르면 빨강, 내리면 파랑입니다. 코인 목록, 시세 띠, 차트 위의 현재가, 캔들에 같은 규칙을 씁니다. 최근 충전과 환불에서는 발행된 줄이 빨강 +, 소각된 줄이 파랑 - 입니다.
- 충전이 막힌다는 경고와 실패 표시는 노란색과 세모 그림으로 합니다. 빨강은 경고에 쓰지 않습니다.
- 끝난 단계와 끝난 충전은 초록입니다.
- 주황은 로고에서 가져온 색입니다. 충전하기 버튼, 고른 탭과 금액, 링크처럼 누르는 곳과 고른 것에만 씁니다.
- 색과 글꼴은 `public/style.css` 맨 위의 `:root` 에 이름을 붙여 두고 아래에서는 그 이름으로만 씁니다. 차트 색도 `public/chart.js` 가 이 값을 읽어서 씁니다.

`public/logo-full.png` 가 정언빗나무 로고 원본이고, `public/logo.png` 는 거기서 나무 마크만 잘라 바탕을 투명하게 만든 것입니다(192x192). 헤더, 로그인 화면, 파비콘에 씁니다.

## 폴더 구성

| 파일 | 하는 일 |
| --- | --- |
| `index.js` | Vercel 이 읽는 파일. Express 앱을 내보낸다 |
| `local.js` | 내 컴퓨터에서 서버를 켜는 파일 |
| `lib/app.js` | 주문, 충전, 환불, 로그인, 참고 시세, 캔들, 최근 충전, 시연용 스위치 주소 |
| `toss.js` | 토스 결제 승인과 취소 |
| `auth.js` | 카카오 로그인, 로그인 쿠키, 비밀번호를 되찾을 수 없게 바꾸는 함수 |
| `users.js` | 아이디로 가입한 회원 저장 (Postgres) |
| `account.js` | 회원가입, 아이디 로그인, 비밀번호 다시 정하기, 내 정보, 탈퇴 주소 |
| `chain.js` | KRWS 컨트랙트 부르기 (ethers) |
| `orders.js` | 주문 저장 (Postgres) |
| `prices.js` | 빗썸 현재가 읽기 (참고 시세) |
| `candles.js` | 빗썸 캔들 읽기 (차트) |
| `scripts/setup.js`, `scripts/deploy.js` | 키 만들기, 배포, KYC 등록, 준비금 보고 |
| `contracts/` | KRWS 컨트랙트 소스 (Foundry) |
| `public/` | 화면 (HTML, CSS, JS). `checkout.js` 충전 화면, `gate.js` 로그인 입구, `ticker.js` 시세, `chart.js` 차트, `feed.js` 최근 충전과 시계, `ask.js` 도우미, `steps.js` 네 단계 칸(3단 화면과 결과 화면이 같이 씀), `result.js` 결과 화면, `account.js` 내 정보 화면 |
| `public/privacy.html`, `public/terms.html` | 개인정보 처리방침, 이용약관 |
| `public/vendor/` | 차트 라이브러리 파일과 그 라이선스 |
| `test/` | 테스트 |

## 내 컴퓨터에서 연습하기 (anvil)

Node.js 24 와 Foundry(anvil, forge)가 필요합니다. 인터넷 없이도 모의 로그인과 모의 결제로 끝까지 돌아갑니다.

터미널 하나에서 anvil 을 켭니다.

```bash
anvil
```

다른 터미널에서 실행합니다.

```bash
npm install
npm run setup:anvil
npm run start:anvil
```

`npm run setup:anvil` 은 `.env.anvil` 파일을 만들고 지갑 키 세 개를 새로 만든 다음, anvil 에 KRWS 를 배포하고 사용자 KYC 등록과 감사인 준비금 보고까지 합니다. 끝나면 http://localhost:3000 을 엽니다.

anvil 을 껐다 켜면 체인이 비워집니다. 그때는 `npm run setup:anvil` 을 다시 실행합니다.

## Sepolia 에 올리기

```bash
npm run setup
```

이 명령 하나가 아래 일을 순서대로 합니다. 이미 끝난 일은 건너뛰기 때문에 중간에 멈췄으면 다시 실행하면 됩니다.

1. `.env` 가 없으면 `.env.example` 을 복사해서 만든다.
2. 발행사, 감사인, 사용자 지갑의 개인키와 로그인 쿠키 서명 값을 새로 만들어 `.env` 에 넣는다. 값은 화면에 찍지 않는다.
3. 세 지갑 주소와 지금 가스 가격으로 계산한 필요한 ETH 를 보여 준다. 발행사 지갑의 ETH 가 모자라면 여기서 멈춘다.
4. KRWS 를 배포한다.
5. 사용자 지갑과 발행사 지갑을 KYC 등록한다.
6. 감사인과 사용자 지갑에 가스비가 없으면 발행사 지갑에서 나눠 보낸다.
7. 감사인이 준비금 1,000억 원을 보고한다.
8. KRWS 주소를 `.env` 의 `KRWS_ADDRESS` 에 적는다.

처음 실행하면 3번에서 멈춥니다. 화면에 나온 발행사 주소로 Sepolia ETH 를 받은 뒤 같은 명령을 다시 실행합니다. 감사인과 사용자 지갑은 스크립트가 채워 주므로 발행사 주소 하나에만 받으면 됩니다.

Sepolia ETH 는 faucet 에서 받습니다. ethereum.org 의 Sepolia 안내(https://ethereum.org/en/developers/docs/networks/)에 faucet 목록이 있습니다. 2026-12-16 에 확인한 것은 아래 두 곳입니다.

- https://sepolia-faucet.pk910.de 브라우저로 채굴 작업을 조금 하면 받는다. 메인넷 잔액 조건이 안내에 없다.
- https://www.alchemy.com/faucets/ethereum-sepolia 하루에 0.1 ETH. 메인넷에 0.001 ETH 이상 있어야 한다.

Google Cloud 의 faucet(https://cloud.google.com/application/web3/faucet/ethereum/sepolia)은 로그인해야 내용이 보여서 조건을 확인하지 못했습니다.

RPC 주소는 PublicNode 의 공개 주소 `https://ethereum-sepolia-rpc.publicnode.com` 을 기본값으로 넣었습니다. 가입 없이 쓸 수 있고 요청이 많으면 429 로 거절될 수 있다고 안내돼 있습니다(https://ethereum.publicnode.com/?sepolia, 2026-12-16 확인). Alchemy 같은 곳의 주소를 쓰려면 `.env` 의 `RPC_URL` 만 바꾸면 됩니다.

감사인의 준비금 보고는 컨트랙트 규칙상 하루만 유효합니다. 하루가 지나면 충전이 `RESERVE_REPORT_OLD` 로 거절됩니다. 시연 전에 `npm run setup` 을 한 번 더 실행하거나 화면의 시연용 스위치에서 준비금을 정상으로 보고하면 됩니다.

Sepolia 에 올린 뒤 내 컴퓨터에서 서버를 켜려면 `npm start` 를 실행합니다.

## Vercel 에 배포하기

Vercel 무료(Hobby) 요금제와 Neon 무료 요금제 기준입니다. 순서대로 합니다.

1. GitHub 에 올린다. `.env` 와 `.env.anvil` 은 `.gitignore` 에 들어 있어서 올라가지 않는다.
2. Vercel 대시보드에서 New Project 를 누르고 저장소를 고른다. Framework Preset 은 Express 로 둔다. 설정 파일(`vercel.json`)은 필요 없다.
3. DB 를 붙인다. Vercel Marketplace 의 Neon 페이지(https://vercel.com/marketplace/neon)에서 Install 을 누르고, Create New Neon Account, 지역과 요금제(Free) 선택, Create 순서로 진행한 다음 Connect a Project 에서 이 프로젝트를 고른다. 나중에 연결하려면 Storage 에서 DB 를 고르고 Connect to Project 를 누른다. 연결하면 `DATABASE_URL` 이 Vercel 환경 변수에 자동으로 들어간다.
4. 환경 변수를 넣는다. Project Settings 의 Environment Variables 에서 아래 표의 값을 넣는다. `.env` 내용을 Key 칸에 붙여 넣거나 Import .env 로 파일을 고르면 한 줄에 하나씩 만들어진다.
5. 다시 배포한다. 환경 변수와 DB 연결은 그 뒤에 만든 배포부터 적용된다.

표는 처음 켤 때 서버가 알아서 만듭니다. SQL 을 따로 실행할 필요가 없습니다.

### Vercel 에 넣을 환경 변수

| 이름 | 어디서 오는가 |
| --- | --- |
| `PAYMENT_MODE` | 직접 적는다. 토스 테스트 결제면 `toss-test`, 모의 결제면 `mock` |
| `TOSS_CLIENT_KEY` | 토스페이먼츠 개발자센터의 API 키 화면, 결제위젯 연동 키(테스트)의 클라이언트 키 |
| `TOSS_SECRET_KEY` | 같은 화면의 시크릿 키 |
| `KAKAO_REST_API_KEY` | 카카오 개발자 콘솔의 앱, 플랫폼 키, REST API 키 |
| `KAKAO_CLIENT_SECRET` | 같은 화면의 클라이언트 시크릿 |
| `KAKAO_REDIRECT_URI` | 직접 적는다. `https://내주소.vercel.app/api/auth/kakao` |
| `RPC_URL` | `.env` 의 값 그대로 |
| `ISSUER_PRIVATE_KEY` | `npm run setup` 이 `.env` 에 만든 값 |
| `AUDITOR_PRIVATE_KEY` | `npm run setup` 이 `.env` 에 만든 값 |
| `USER_PRIVATE_KEY` | `npm run setup` 이 `.env` 에 만든 값 |
| `KRWS_ADDRESS` | `npm run setup` 이 `.env` 에 적은 컨트랙트 주소 |
| `SESSION_SECRET` | `npm run setup` 이 `.env` 에 만든 값 |
| `DATABASE_URL` | Neon 을 연결하면 자동으로 들어간다. 직접 넣지 않는다 |
| `ANTHROPIC_API_KEY` | Claude Console(https://platform.claude.com)의 API Keys 에서 만든 키. 없으면 도우미만 꺼진다 |
| `ADVISOR_DAILY_LIMIT` | 넣어도 되고 안 넣어도 된다. 한 사람이 하루에 도우미에게 물을 수 있는 횟수, 기본 20 |
| `DEMO_KEY` | 넣어도 되고 안 넣어도 된다. 직접 정한 글자. 넣으면 주소 뒤에 `?demo=그글자` 를 붙인 사람만 시연용 스위치를 쓸 수 있다 |

`PORT` 는 Vercel 에 넣지 않습니다.

### Vercel 에 맞춘 부분

- Express 앱은 `index.js` 에서 default 로 내보냅니다. Vercel 문서가 안내하는 방식 그대로입니다.
- HTML, CSS, JS 는 `public/` 에 있습니다. Vercel 이 이 폴더를 함수를 거치지 않고 정적 파일로 내보냅니다. Vercel 에서는 `express.static()` 이 무시되기 때문에 그 줄은 `local.js` 에만 있습니다.
- 요청 하나는 한 단계만 처리하고 바로 응답합니다. 발행 트랜잭션은 보내고 해시만 돌려준 뒤, 화면이 3초마다 다시 물어서 블록 확인과 잔액 반영을 채웁니다. 결제 승인과 자동 취소도 각각 요청 하나입니다.
- 로그인 상태는 서명된 쿠키에 담습니다. 서버 메모리에 세션을 두지 않아서 함수가 새로 떠도 유지됩니다.

확인한 제한 값입니다 (2026-12-16).

| 항목 | 값 | 문서 |
| --- | --- | --- |
| Hobby 함수 실행 시간 | 기본 300초, 최대 300초 (Fluid compute, 새 프로젝트는 기본으로 켜짐) | https://vercel.com/docs/functions/configuring-functions/duration |
| 함수 묶음 크기 | 250MB | https://vercel.com/docs/frameworks/backend/express |
| 요청 본문 크기 | 4.5MB | https://vercel.com/docs/functions/limitations |
| Hobby 배포 횟수 | 하루 100번 | https://vercel.com/docs/git |
| Neon Free 컴퓨트 | 프로젝트마다 한 달 100 CU-hours | https://neon.com/docs/introduction/plans |
| Neon Free 저장 공간 | 프로젝트마다 1GB | https://neon.com/docs/introduction/plans |
| Neon Free 자동 멈춤 | 5분 동안 요청이 없으면 멈추고, 다음 요청 때 수백 밀리초 안에 다시 켜진다 | https://neon.com/docs/introduction/scale-to-zero |

DB 는 Neon 을 골랐습니다. Vercel Marketplace 에서 프로젝트에 바로 붙일 수 있고 무료 요금제가 있으며, 수업 예제(payment-starter)와 같은 `pg` 패키지와 `DATABASE_URL` 로 연결됩니다. 내 컴퓨터와 테스트에서는 같은 SQL 이 PGlite 로 돌아갑니다.

## 토스 테스트 키 넣는 곳

`.env` 파일의 `TOSS_CLIENT_KEY` 와 `TOSS_SECRET_KEY` 줄입니다(`.env.example` 기준 6번째, 7번째 줄). 토스페이먼츠 개발자센터의 API 키 화면에서 결제위젯 연동 키(테스트)의 클라이언트 키(`test_gck_` 로 시작)와 시크릿 키(`test_gsk_` 로 시작)를 복사해 넣고, 2번째 줄을 `PAYMENT_MODE=toss-test` 로 바꿉니다. anvil 연습용은 `.env.anvil` 의 같은 줄입니다.

`live_` 로 시작하는 키나 짝이 안 맞는 키가 들어 있으면 서버가 켜지지 않습니다.

토스 테스트 결제창에서는 돈이 나가지 않지만 본인 인증은 실제로 해야 합니다. 2026-12-16 에 열어 보니 카드를 고르면 카드사 인증 화면이, 토스페이를 고르면 토스 앱 로그인 화면이 나왔습니다. 결제창을 닫으면 충전 화면에 "취소되었습니다. (USER_CANCEL)" 이 나옵니다.

## 카카오 로그인 설정

`.env` 의 `KAKAO_REST_API_KEY` 가 비어 있으면 모의 로그인으로 돕니다. 카카오 로그인을 쓰려면 카카오 개발자 콘솔(https://developers.kakao.com/console/app)에서 아래를 설정합니다. 메뉴 이름은 공식 문서 기준입니다.

| 콘솔 메뉴 | 할 일 |
| --- | --- |
| 앱, 플랫폼 키, REST API 키 | 키를 복사해 `KAKAO_REST_API_KEY` 에 넣는다 |
| 같은 화면의 카카오 로그인 리다이렉트 URI | `http://localhost:3000/api/auth/kakao` 와 `https://내주소.vercel.app/api/auth/kakao` 를 둘 다 등록한다. 10개까지 등록할 수 있고 글자 하나까지 같아야 한다 |
| 같은 화면의 클라이언트 시크릿 | 켜져 있으면(새 키는 기본으로 켜져 있다) 코드를 복사해 `KAKAO_CLIENT_SECRET` 에 넣는다 |
| 카카오 로그인, 사용 설정 | 상태를 ON 으로 바꾼다 |
| 카카오 로그인, 동의항목 | 닉네임(profile_nickname)을 설정한다. 안 하면 화면에 "카카오 사용자" 로 나온다 |

`KAKAO_REDIRECT_URI` 에는 지금 접속하는 쪽의 주소를 넣습니다. 내 컴퓨터에서는 `http://localhost:3000/api/auth/kakao`, Vercel 에서는 `https://내주소.vercel.app/api/auth/kakao` 입니다. 내 컴퓨터에서 카카오 로그인을 쓸 때는 브라우저 주소도 `http://localhost:3000` 으로 엽니다.

로그인하면 카카오 닉네임이 위에 보이고, 주문에 카카오 회원번호가 같이 저장됩니다. 충전 내역은 내 주문만 보입니다.

## 회원가입과 개인정보

들어오는 방법은 카카오 로그인, 그리고 아이디와 비밀번호 두 가지입니다. 로그인 입구에 로그인, 회원가입, 비밀번호 찾기 탭이 있습니다.

### 받는 것과 저장하는 방법

- 회원가입에서 받는 것은 아이디, 비밀번호, 닉네임 세 가지입니다. 이메일, 전화번호, 이름은 받지 않습니다.
- 아이디는 영문 소문자, 숫자, 밑줄로 4자에서 20자입니다. 비밀번호는 영문과 숫자를 섞어 10자에서 72자입니다.
- 비밀번호는 `auth.js` 의 `hashSecret` 이 scrypt 로 바꾼 값만 `krws_users` 표에 저장합니다. 사람마다 다른 소금을 섞습니다. 설정은 N=2^15, r=8, p=3 이고, OWASP 의 비밀번호 저장 안내가 scrypt 에 권하는 다섯 가지 설정 가운데 하나입니다. 이 컴퓨터에서 한 번 바꾸는 데 204ms 걸렸습니다.
- 비밀번호나 복구 코드를 5번 연달아 틀리면 그 아이디를 5분 동안 잠급니다. 없는 아이디와 틀린 비밀번호는 같은 문구("아이디 또는 비밀번호가 맞지 않습니다.")로 답합니다.
- 공개 주소라서 한 시간에 30명까지만 가입을 받습니다.
- 로그인하면 카카오 로그인과 같은 서명된 쿠키를 굽습니다. 주문에는 `u_` 로 시작하는 무작위 회원 번호가 남습니다.

### 비밀번호 찾기

이메일을 받지 않기 때문에 메일로 찾는 방식은 쓸 수 없습니다. 대신 가입할 때 복구 코드 20자를 한 번 보여 줍니다. 비밀번호 찾기 탭에서 아이디, 복구 코드, 새 비밀번호를 넣으면 비밀번호가 바뀌고 새 복구 코드가 나옵니다. 복구 코드도 scrypt 로 바꾼 값만 저장합니다. 비밀번호와 복구 코드를 모두 잃으면 그 아이디는 되찾을 수 없고, 아이디 찾기도 없습니다.

### 동의

가입하려면 네 가지에 모두 동의해야 합니다. 만 14세 이상, 이용약관, 개인정보 수집과 이용, 나라 밖 서버 보관입니다. 항목마다 체크 상자가 따로 있고, 개인정보 동의 칸 아래에는 목적, 항목, 보유 기간, 거부할 권리와 거부했을 때의 결과가 바로 나옵니다. 하나라도 빠지면 서버가 "필수 동의 항목에 모두 동의해야 가입할 수 있습니다." 로 거절합니다. 동의한 시각은 `agreed_at` 칸에 남습니다.

### 내 정보와 탈퇴

위쪽의 "내 정보" 를 누르면 내 정보 화면(`/account.html`)으로 갑니다. 서버에 저장된 내 정보를 그대로 보여 주고, 비밀번호를 바꾸거나 복구 코드를 새로 받거나 탈퇴할 수 있습니다. 복구 코드를 새로 받으면 예전 코드는 쓸 수 없습니다. 모의 로그인은 모든 사람이 같은 사용자라서 탈퇴할 수 없습니다. 탈퇴하면 로그인 입구로 돌아가고 "탈퇴했습니다. 회원 정보를 지웠습니다." 가 나옵니다. 탈퇴하면 회원 줄을 지우고, 주문에 적힌 회원 번호를 `left` 로 바꿔서 누구의 주문이었는지 알 수 없게 합니다. 카카오로 들어온 사람도 같은 화면에서 주문의 카카오 회원번호를 지울 수 있습니다. 개인정보 처리방침은 `/privacy.html`, 이용약관은 `/terms.html` 이고 모든 화면 맨 아래에 링크가 있습니다.

### 개인정보 보호법에서 확인한 것

| 조문 | 내용 | 이 화면에서 한 것 |
| --- | --- | --- |
| 법 제15조 제2항 | 동의를 받을 때 수집과 이용 목적, 항목, 보유 및 이용 기간, 거부할 권리와 거부에 따른 불이익을 알려야 한다 | 동의 칸 아래에 네 가지를 적었다 |
| 법 제22조 제1항 | 동의 사항을 구분해서 각각 동의를 받아야 한다 | 항목마다 체크 상자를 따로 뒀다 |
| 법 제22조의2 제1항 | 만 14세 미만은 법정대리인의 동의를 받고 확인해야 한다 | 만 14세 이상만 가입하게 했다. 나이를 확인하는 수단은 없고 본인이 체크한다 |
| 법 제28조의8 제1항, 제2항 | 나라 밖으로 옮기려면 별도 동의 등이 있어야 하고, 항목, 나라와 때와 방법, 받는 자, 받는 자의 목적과 기간, 거부 방법과 효과를 알려야 한다 | 따로 동의를 받고 다섯 가지를 적었다 |
| 법 제29조, 고시 「개인정보의 안전성 확보조치 기준」 제7조 제1항 | 비밀번호는 복호화되지 않게 일방향 암호화해서 저장하고, 인증정보를 주고받을 때 암호화한다 | scrypt 로 바꿔 저장, HTTPS |
| 같은 고시 제5조 제6항 | 일정 횟수 이상 인증에 실패하면 접근을 제한한다 | 5번 틀리면 5분 잠금 |
| 법 제30조 제1항 | 개인정보 처리방침에 넣어야 하는 항목 | `/privacy.html` 을 그 항목 순서로 썼다 |
| 법 제35조 | 자기 개인정보의 열람을 요구할 수 있다 | 내 정보 화면 |
| 법 제21조, 제36조, 제37조 | 필요 없어진 개인정보는 지체 없이 파기한다. 삭제와 처리정지를 요구하고 동의를 거둘 수 있다 | 탈퇴하면 그 자리에서 지운다 |

서버와 DB 가 있는 곳은 직접 확인했습니다(2026-12-16). `https://krws-charge-station.vercel.app/api/me` 의 응답 헤더가 `x-vercel-id: icn1::iad1::...` 였고, Vercel 문서의 지역 표에서 `iad1` 은 미국 워싱턴 D.C. 입니다. DB 는 실제 주소의 내 정보 화면에 "저장된 곳 Neon aws-us-east-1" 로 나왔고, Neon 문서의 지역 목록에서 `aws-us-east-1` 은 미국 버지니아 북부입니다. 서버는 DB 주소에 들어 있는 지역 이름만 읽어서 보여 줍니다.

조문을 읽은 곳을 밝혀 둡니다. 국가법령정보센터(law.go.kr)와 개인정보보호위원회(pipc.go.kr)는 이 컴퓨터의 네트워크에서 연결 시간 초과로 열리지 않았습니다(2026-12-16). 그래서 법 조문은 조문 전문을 싣는 casenote.kr 에서 읽었고, 고시는 itwiki.kr 의 제7조 문서(2026-10-05 편집본)와 법률신문 기사(2025. 7. 21. 개정, 2025. 10. 31. 시행)에서 읽었습니다. casenote.kr 에 나온 판은 제15조, 제21조, 제22조, 제22조의2, 제28조의8, 제30조, 제37조가 법률 제19234호(2023. 9. 15. 시행), 제29조가 법률 제21445호(2026. 9. 11. 시행)였습니다. 공식 사이트에서 읽은 것이 아니므로 발표나 실제 운영 전에 law.go.kr 에서 다시 확인해야 합니다.

### 하지 않은 것

- 법률 전문가의 검토를 받지 않았습니다. 조문에서 확인한 항목을 화면에 옮긴 것이고, 법을 전부 지켰다고 보증할 수 없습니다.
- 본인 확인을 하지 않습니다. 한 사람이 아이디를 여러 개 만들 수 있습니다.
- 이메일을 받지 않아서 아이디 찾기와 메일로 비밀번호 찾기가 없습니다. 아이디와 닉네임을 바꾸는 기능도 없습니다.
- 회원가입 화면의 입력칸에는 규칙을 속성으로도 적어서(아이디 글자 종류와 길이, 비밀번호에 영문과 숫자, 필수 체크) 틀린 칸에서 브라우저가 바로 알려 줍니다. 이미 쓰는 아이디도 아이디 칸에 바로 알립니다. 서버도 같은 규칙을 다시 확인합니다.
- 탈퇴한 뒤에도 다른 기기에 남아 있던 로그인 쿠키는 최대 24시간 동안 쓸 수 있습니다. 그 기기에서 내 정보 화면을 열면 그때 로그인이 풀립니다.
- 개인정보 처리방침의 문의처는 GitHub 저장소의 이슈로 적었습니다. 전화번호와 이메일은 넣지 않았습니다.

## KRWS 도우미

충전 화면 가운데 아래의 "KRWS 도우미에게 묻기"에서 스테이블코인의 원리, 이 충전소의 지금 상태, 어떤 용도에 써도 될지를 물을 수 있습니다. `advisor.js` 가 Claude API(모델 `claude-opus-5-5`)를 부릅니다.

- 질문할 때마다 서버가 체인에서 잔액, 총 발행량, 준비금, KYC, 오늘 발행량을 읽어 같이 보냅니다. 그래서 "지금 충전하면 발행될까?" 같은 질문에 실제 상태로 답합니다.
- 투자 권유는 하지 않고, 법과 제도처럼 최신 사실이 필요한 질문은 확실하지 않다고 답하게 했습니다.
- 공개 주소라서 API 사용료가 너무 나가지 않게 한 사람이 하루에 물을 수 있는 횟수를 정했습니다(`ADVISOR_DAILY_LIMIT`, 기본 20). 모의 로그인 사용자는 모두 같은 사람으로 셉니다.
- 답을 거절하면 같은 질문을 Anthropic 이 고른 다른 모델로 한 번 더 돌립니다(server-side fallback).
- 키는 `.env` 와 Vercel 환경 변수의 `ANTHROPIC_API_KEY` 에만 넣습니다. 채팅이나 코드에 붙여 넣지 않습니다.

## 참고 시세

충전 화면 왼쪽의 코인 목록입니다. 맨 위 줄에 KRWS 가 1원 고정으로 나오고, 그 아래에 빗썸 원화 마켓의 비트코인, 이더리움, 솔라나, 테더 현재가와 전일 대비 등락률이 나옵니다. 같은 값이 맨 위 시세 띠와 차트 위의 현재가에도 나옵니다. 읽기만 하는 숫자이고 충전 금액 계산에는 쓰지 않습니다. 충전은 언제나 1원에 1 KRWS 입니다. 빗썸 로고와 브랜드 색은 쓰지 않았고 출처는 글자로만 적었습니다.

값을 받는 길은 두 가지입니다.

- 처음 값은 서버에서 받습니다. 화면이 `GET /api/prices` 를 부르면 서버(`prices.js`)가 빗썸 REST API 를 부르고, 그 결과를 15초 동안 메모리에 기억합니다. 빗썸이 3초 안에 답하지 않으면 기다리지 않고 502 와 "지금은 시세를 불러올 수 없어요." 를 돌려줍니다. 키가 필요 없는 공개 API 입니다.
- 그 뒤로는 브라우저(`public/ticker.js`)가 빗썸 공개 웹소켓에 직접 붙어서, 체결될 때마다 오는 값으로 덮어씁니다. Vercel 함수는 연결을 계속 붙잡고 있을 수 없어서 웹소켓만 브라우저가 직접 붙습니다.
- 웹소켓이 끊기면 마지막 값을 그대로 두고 위쪽 띠의 연결 상태를 노란 점과 "시세 다시 연결 중" 으로 바꿉니다. 다시 붙기 전에 기다리는 시간은 1초에서 시작해 30초까지 두 배씩 늘립니다. 끊겨 있는 동안에는 30초마다 서버에서 값을 받아 오고, 서버에서도 못 받으면 가격 칸을 "-" 로 비우고 목록 아래에 "지금은 시세를 불러올 수 없어요. 충전과 환불은 그대로 됩니다." 를 띄웁니다.

탭이 안 보이면 웹소켓을 끊고 다시 보이면 붙습니다. 가격이 바뀌면 목록의 가격 칸 바탕이 오른 값은 빨강, 내린 값은 파랑으로 0.9초 동안 물들었다가 돌아옵니다. 움직임 줄이기를 켠 기기에서는 물들지 않습니다. Vercel 에서는 함수 인스턴스마다 메모리가 따로라서 15초 기억도 인스턴스마다 따로 합니다.

검색칸에 글자를 쓰면 이름이나 심볼에 그 글자가 들어 있는 코인만 남습니다. 맞는 코인이 없으면 "찾는 코인이 없습니다." 가 나옵니다.

빗썸 문서에서 확인한 내용입니다 (2026-12-16).

| 내용 | 값 | 문서 |
| --- | --- | --- |
| 현재가 조회 (REST) | `GET https://api.bithumb.com/v1/ticker?markets=KRW-BTC,KRW-ETH,KRW-SOL,KRW-USDT`. 인증 없음. 응답은 배열이고 한 번에 200종목까지 | [현재가 조회](https://apidocs.bithumb.com/reference/%ED%98%84%EC%9E%AC%EA%B0%80-%EC%A1%B0%ED%9A%8C) |
| 응답에서 쓰는 칸 | `market`, `trade_price`(현재가), `signed_change_rate`(전일 종가와 비교한 등락률. 전일 종가는 한국 시간 0시 기준) | [현재가 조회](https://apidocs.bithumb.com/reference/%ED%98%84%EC%9E%AC%EA%B0%80-%EC%A1%B0%ED%9A%8C) |
| REST 호출 제한 | Public API 는 현재가, 호가 같은 분류 항목마다 IP 기준 1초에 150번 | [API 요청 수 제한 안내](https://apidocs.bithumb.com/docs/api-%EC%9A%94%EC%B2%AD-%EC%88%98-%EC%A0%9C%ED%95%9C-%EC%95%88%EB%82%B4) |
| 공개 웹소켓 주소 | `wss://ws-api.bithumb.com/websocket/v1`. 인증 없음 | [개요](https://apidocs.bithumb.com/reference/api-%EB%A0%88%ED%8D%BC%EB%9F%B0%EC%8A%A4) |
| 웹소켓 구독 요청 | `[{"ticket":"고유한 값"},{"type":"ticker","codes":["KRW-BTC","KRW-ETH","KRW-SOL","KRW-USDT"]},{"format":"DEFAULT"}]` | [요청 방법 및 포맷](https://apidocs.bithumb.com/reference/%EC%9A%94%EC%B2%AD-%ED%8F%AC%EB%A7%B7), [현재가 스트림](https://apidocs.bithumb.com/reference/%ED%98%84%EC%9E%AC%EA%B0%80-ticker) |
| 웹소켓 연결 제한 | 연결 요청은 IP 기준 1초에 10번. 넘으면 429 가 오고, 계속되면 10분 동안 막힐 수 있음 | [웹소켓 기본 정보](https://apidocs.bithumb.com/reference/%EA%B8%B0%EB%B3%B8-%EC%A0%95%EB%B3%B4) |
| 웹소켓 연결 유지 | 120초쯤 오가는 데이터가 없으면 서버가 끊음. 끊기면 다시 연결하고 다시 구독. 메시지 순서가 바뀌어 올 수 있음 | [연결 관리](https://apidocs.bithumb.com/reference/%EC%97%B0%EA%B2%B0-%EA%B4%80%EB%A6%AC) |

실제로 불러서 본 값입니다 (2026-12-16).

- REST 를 12시 42분에 불렀을 때 비트코인 61,182,000원, 이더리움 1,913,000원, 솔라나 76,250원, 테더 1,366원이 왔습니다. 응답 헤더의 `x-ratelimit-burst-capacity` 와 `x-ratelimit-replenish-rate` 는 둘 다 150 이었습니다.
- 없는 종목(`KRW-NOPE1234`)을 물으면 HTTP 200 에 `{"error":{"name":404,"message":"Code not found"}}` 가 왔습니다. 그래서 서버는 응답이 배열인지, 네 종목의 가격과 등락률이 숫자인지를 확인하고 하나라도 어긋나면 시세를 비웁니다.
- 웹소켓은 붙자마자 네 종목의 값이 `stream_type` `SNAPSHOT` 으로 한 번씩 오고, 그 뒤로는 `REALTIME` 으로 왔습니다. 8초 동안 메시지 10개를 받았습니다. 메시지가 글자가 아닌 바이트로 와서 `TextDecoder` 로 바꿔 읽습니다.
- 같은 와이파이의 여러 화면이 한꺼번에 다시 붙지 않게, 기다리는 시간을 절반에서 한 배 반 사이로 조금씩 다르게 했습니다. 브라우저에서 연결을 세 번 끊어 보니 0.5초, 0.5초, 1.4초 뒤에 다시 연결을 시작했습니다. 한 화면이 가장 빨리 다시 붙어도 0.5초에 한 번이라 웹소켓 연결 제한(1초에 10번)에 걸리지 않습니다.

## 차트

가운데 차트는 TradingView Lightweight Charts 5.4.0 으로 그립니다. 라이선스는 Apache-2.0 입니다. npm 패키지 안의 파일 하나(`lightweight-charts.standalone.production.js`, 199,981바이트)를 `public/vendor/` 에 그대로 넣었고, 빌드 과정이 없는 프로젝트라 `<script>` 로 바로 읽습니다. 라이선스 전문과 NOTICE 파일도 같은 폴더에 있습니다.

출처 표기는 라이브러리 README 의 License 항목을 따랐습니다. NOTICE 파일의 문구와 https://www.tradingview.com/ 링크를 사용자가 보는 페이지에 넣으라고 돼 있고, 차트의 `attributionLogo` 옵션(기본값이 켜짐)을 쓰면 링크 조건이 채워진다고 안내합니다. 그래서 차트 왼쪽 아래의 TradingView 로고를 끄지 않았고, 화면 맨 아래에 NOTICE 문구와 링크를 적었습니다.

코인을 고르면 이렇게 됩니다 (`public/chart.js`).

- 화면이 `GET /api/candles?market=KRW-BTC&unit=15` 를 부릅니다. `unit` 은 `1`, `15`, `60`, `day` 중 하나입니다.
- 서버(`candles.js`)가 빗썸 캔들 API 에서 200개를 받고, 오래된 봉부터 `{ time, open, high, low, close, volume }` 으로 바꿔 돌려줍니다. 분봉은 10초, 일봉은 60초 동안 메모리에 기억합니다. 종목 4개와 봉 단위 4개라서 기억하는 것은 많아야 16가지입니다.
- 목록에 없는 종목이나 봉 단위는 빗썸에 묻지 않고 400 과 "종목과 봉 단위를 확인하세요." 를 돌려줍니다. 빗썸이 3초 안에 답하지 않거나 응답 모양이 다르면 502 와 "지금은 차트를 불러올 수 없어요." 를 돌려주고, 화면은 차트 자리에 "지금은 차트를 불러올 수 없어요. 충전과 환불은 그대로 됩니다." 를 보여 줍니다.
- 화면은 15초마다 캔들을 다시 받아 마지막 봉을 고치고 새 봉을 붙입니다. 그 사이에는 웹소켓으로 온 현재가로 마지막 봉의 종가를 바로 고칩니다.
- 차트 라이브러리는 시각을 UTC 로만 그립니다. 공식 문서의 안내대로 한국 시각을 UTC 인 것처럼 넘겨서 축에 한국 시각이 나오게 했습니다. 빗썸 응답의 `candle_date_time_kst` 글자를 그대로 씁니다.
- 오른 봉은 빨강, 내린 봉은 파랑이고 아래 막대는 거래량입니다.

KRWS 는 언제나 1원이라 가격 차트를 그릴 것이 없습니다. 그래서 KRWS 를 고르면 이 화면에서 끝난 충전과 환불 기록으로 발행량 선을 그립니다. 충전이나 환불이 한 번 일어날 때마다 점 하나를 찍는 계단 모양 선이고, 최근 200번까지 그립니다. 발행이 블록에서 확인된 주문은 그 시각에 선이 금액만큼 올라가고 빨간 위쪽 화살표가 붙습니다. 소각이 확인된 주문은 그만큼 내려가고 파란 아래쪽 화살표가 붙습니다. 점과 점 사이는 시간이 얼마나 지났든 같은 간격이라서, 가로축은 일어난 순서이고 눈금에 그때의 시각이 적힙니다. 봉 단위 단추는 KRWS 에서는 숨깁니다.

차트 위의 큰 숫자는 체인에서 읽은 총 발행량이고 아래 체인 상태 칸의 값과 같습니다. 선의 끝 값은 이 숫자와 다를 수 있습니다. 시연용 스위치가 발행사 지갑으로 찍은 수량과 다른 결제 방식(mock, toss-test)으로 만든 주문은 선에 들어가지 않습니다.

차트 위에서 휠을 굴리거나 손가락으로 위아래로 밀면 차트가 움직이지 않고 페이지가 움직이게 해 두었습니다. 차트는 좌우로 끌어서 옮기고, 두 손가락이나 아래 시간 축을 끌어서 넓히고 좁힙니다.

빗썸 문서에서 확인한 내용입니다 (2026-12-16).

| 내용 | 값 | 문서 |
| --- | --- | --- |
| 분 캔들 | `GET https://api.bithumb.com/v1/candles/minutes/{unit}?market=KRW-BTC&count=200`. 인증 없음. `unit` 은 1, 3, 5, 10, 15, 30, 60, 240 | [분(Minute) 캔들 조회](https://apidocs.bithumb.com/reference/%EB%B6%84minute-%EC%BA%94%EB%93%A4-%EC%A1%B0%ED%9A%8C) |
| 일 캔들 | `GET https://api.bithumb.com/v1/candles/days?market=KRW-BTC&count=200`. 인증 없음 | [일(Day) 캔들 조회](https://apidocs.bithumb.com/reference/%EC%9D%BCday-%EC%BA%94%EB%93%A4-%EC%A1%B0%ED%9A%8C) |
| 두 API 에 같이 있는 것 | `count` 는 최대 200 이고 안 쓰면 1. `to` 를 안 쓰면 가장 최근 봉부터. 응답은 최신 봉이 먼저 오는 배열 | 위 두 문서 |
| 응답에서 쓰는 칸 | `candle_date_time_kst`(봉의 기준 시각, 한국 시각), `opening_price`(시가), `high_price`(고가), `low_price`(저가), `trade_price`(종가), `candle_acc_trade_volume`(거래량) | 위 두 문서 |
| REST 호출 제한 | Public API 는 IP 기준 1초에 150번. 참고 시세와 같은 문서 | [API 요청 수 제한 안내](https://apidocs.bithumb.com/docs/api-%EC%9A%94%EC%B2%AD-%EC%88%98-%EC%A0%9C%ED%95%9C-%EC%95%88%EB%82%B4) |

실제로 불러서 본 값입니다 (2026-12-16 14시).

- `minutes/1?market=KRW-BTC&count=3` 은 14:00, 13:59, 13:58 봉을 이 순서로 줬습니다. 14:00 봉은 시가 61,494,000원, 고가 61,494,000원, 저가 61,440,000원, 종가 61,488,000원이었습니다. 응답 헤더의 `x-ratelimit-burst-capacity` 와 `x-ratelimit-replenish-rate` 는 둘 다 150, `x-ratelimit-remaining` 은 149 였습니다.
- `count=200` 은 14:00 부터 10:41 까지 200개를 줬습니다. `count=201` 과 `count=500` 도 오류 없이 200개만 줬습니다.
- 일 캔들의 `candle_date_time_kst` 는 `2026-12-16T00:00:00`, `candle_date_time_utc` 는 `2026-12-15T15:00:00` 이었습니다. 문서의 예시는 UTC 0시인데 실제로는 한국 시각 0시에 하루가 시작됐습니다. 테더 일 캔들 200개는 2026-05-31 까지 거슬러 올라갔습니다.
- 없는 종목(`KRW-NOPE1234`)은 HTTP 200 에 `{"error":{"name":404,"message":"Code not found"}}`, 없는 분 단위(`minutes/7`)는 HTTP 200 에 `{"error":{"name":400,"message":"Type mismatch error. Check the parameters type!"}}` 가 왔습니다. 그래서 서버는 응답이 배열인지와 값이 숫자인지를 직접 확인합니다.

Lightweight Charts 문서에서 확인한 내용입니다 (2026-12-16).

| 내용 | 값 | 문서 |
| --- | --- | --- |
| 버전과 라이선스 | 5.4.0, Apache-2.0 | https://registry.npmjs.org/lightweight-charts/latest |
| 읽는 방법 | `lightweight-charts.standalone.production.js` 를 `<script>` 로 읽으면 `window.LightweightCharts` 가 생긴다 | https://github.com/tradingview/lightweight-charts 의 README |
| 5 버전에서 선과 캔들 만들기 | `chart.addSeries(LightweightCharts.CandlestickSeries, 옵션)`. 4 버전의 `addCandlestickSeries` 는 없어졌다 | https://github.com/tradingview/lightweight-charts/blob/master/.github/skills/lightweight-charts/SKILL.md |
| 시간대 | 시간대 기능이 없고 모든 시각을 UTC 로 처리한다. 보여 주고 싶은 시간대의 시각을 UTC 인 것처럼 넘기라고 안내한다 | https://tradingview.github.io/lightweight-charts/docs/time-zones |
| 출처 표기 | NOTICE 파일의 문구와 tradingview.com 링크를 페이지에 넣는다. `attributionLogo` 옵션이 링크 조건을 채운다 | README 의 License 항목, https://github.com/tradingview/lightweight-charts/blob/master/NOTICE |

## 최근 충전과 환불, 예상 도착 시간

화면은 5초마다 `GET /api/activity` 를 부릅니다(`public/feed.js`). 서버는 DB 를 5초에 한 번만 읽고 그 사이에 온 요청에는 같은 결과를 줍니다. 탭이 안 보이는 동안에는 부르지 않습니다. 응답에는 세 가지가 들어 있습니다.

- `supply`: 발행과 소각을 일어난 시간 순서로 늘어놓은 것. 한 줄에 시각(`at`), 수량(`amount`, 발행은 +, 소각은 -), 그때의 누적 발행량(`total`)이 있습니다. 모든 사용자의 것이 나오지만 주문번호와 주문한 사람은 넣지 않습니다. 화면은 이 가운데 최근 20건을 "최근 충전과 환불" 목록에 그리고, 최근 200건으로 KRWS 발행량 선을 그립니다. 목록의 시각은 보는 사람의 컴퓨터가 어디에 있든 한국 시각입니다. 새로 생긴 줄은 1.6초 동안 바탕이 밝아졌다가 돌아옵니다.
- `arrival`: 최근 10건에서 결제 승인부터 발행 확인까지 걸린 시간의 평균(초)과 건수.
- `now`: 서버 시각. 위쪽 띠의 시계는 이 값과 내 컴퓨터 시계의 차이를 기억해 두고 1초마다 고칩니다.

체인 상태(`GET /api/status`)는 화면이 10초마다 다시 묻습니다. 이때는 서버가 5초 동안 기억해 둔 값을 줘서 RPC 를 덜 부릅니다. 충전이나 환불 직후처럼 방금 바뀐 값을 봐야 할 때는 화면이 `?fresh=1` 을 붙이고 서버가 체인을 새로 읽습니다.

충전 탭의 예상 도착 시간에는 잰 값만 씁니다. 그래서 주문 표에 결제 승인 시각(`paid_at`), 발행 확인 시각(`issued_at`), 소각 확인 시각(`burned_at`) 칸을 더했습니다. 잰 기록이 있으면 "결제 승인 뒤 약 5초 (최근 1건 평균)" 처럼 나옵니다. 이 칸이 생기기 전의 주문은 비어 있어서 평균에 들어가지 않고, 발행량 차트와 최근 충전과 환불 목록에서는 주문 시각으로 대신합니다.

잰 기록이 아직 없으면 "블록 1~2개 확인 뒤, 12~24초쯤 (아직 잰 기록 없음)" 이라고 범위로 적습니다. 이더리움은 12초마다 블록을 만든다는 ethereum.org 의 설명(https://ethereum.org/en/developers/docs/blocks/, 2026-12-16 확인)으로 계산한 범위이고 직접 잰 값이 아닙니다. 로컬 anvil 에서는 "블록 1개 확인 뒤 (아직 잰 기록 없음)" 이라고만 적습니다.

## 예외 상황 시연 방법

충전 화면 가운데의 체인 상태 아래에 시연용 스위치가 있습니다. `DEMO_KEY` 를 정해 두면 주소 뒤에 `?demo=그글자` 를 붙인 사람에게만 보입니다. KYC, 준비금, 오늘 발행량 스위치는 체인에 실제 트랜잭션을 보내서 상태를 바꿉니다. Sepolia 에서는 누른 뒤 블록에 들어갈 때까지 기다려야 합니다.

스위치가 켜져 있으면 금액 아래에 지금 충전하면 어느 단계에서 거절되는지 미리 나옵니다. 위 메뉴의 "예외" 를 누르면 시연용 예외 칸으로 내려가서 펼쳐집니다. 스위치가 보낸 트랜잭션이 체인에서 실패하면 "트랜잭션이 체인에서 실패했습니다. 체인 상태는 바뀌지 않았습니다." 가 나옵니다.

| 보여 줄 것 | 누르는 순서 | 화면에 나오는 것 |
| --- | --- | --- |
| 금액 조작 | 금액 조작 체크박스를 켜고 충전 | 결제 승인 단계에서 멈춤. "주문 금액은 10,000원인데 결제 금액은 1,000원입니다. 승인하지 않았습니다." |
| 중복 발행 금지 | 충전이 끝난 뒤 가운데 단계 칸에서 "같은 주문으로 다시 요청" | "이미 처리한 주문입니다. 다시 발행하지 않았습니다." 잔액 그대로 |
| 발행 실패: KYC 안 됨 | KYC 해제를 누르고 충전 | KRWS 발행 단계에서 실패. "KYC 등록이 안 된 지갑입니다. (NOT_VERIFIED)" 결제 자동 취소 |
| 발행 실패: 준비금 부족 | 준비금을 부족하게 보고하고 충전 | 준비금 확인 단계에서 실패. "준비금이 부족합니다. (NOT_ENOUGH_RESERVE)" 결제 자동 취소 |
| 발행 실패: 하루 한도 초과 | 오늘 한도 채우기를 누르고 충전 | KRWS 발행 단계에서 실패. "하루 발행 한도 1억 원을 넘습니다. (DAILY_LIMIT)" 결제 자동 취소 |
| 환불 순서 | KYC 해제를 누르고 환불 탭에서 환불하기, 이어서 "소각하고 환불" | 환불 탭 위에 "KYC가 해제돼 있어서 지금은 환불할 수 없습니다. 소각이 거절됩니다." 가 미리 나오고, 눌러 보면 "소각하지 못해서 결제를 취소하지 않았습니다. KYC 등록이 안 된 지갑입니다. (NOT_VERIFIED)" KYC 를 다시 등록하고 환불하면 소각 요청, 블록에서 소각 확인, 결제 취소가 차례로 체크됨 |

발행에 실패한 주문은 단계 칸의 다섯 번째 줄로 결제 취소가 나옵니다.

스위치는 한 번 더 누르면 원래대로 돌아갑니다. 오늘 한도 채우기만 다릅니다. 한도는 날짜가 바뀌어야 풀리는데, anvil 에서는 "다음 날로 넘기기" 버튼으로 시계를 하루 돌릴 수 있고 Sepolia 에서는 한국 시간 오전 9시까지 기다려야 합니다. Sepolia 에서 이 스위치를 누르면 그날은 더 충전할 수 없으니 시연 마지막에 누릅니다. 이때 찍힌 1억 KRWS 가까운 수량은 발행사 지갑에 남습니다.

## 주문 상태

서버는 요청 한 번에 한 단계만 진행하고, 주문 상태를 DB 에 적어 둡니다.

| 상태 | 뜻 |
| --- | --- |
| `created` | 주문만 만든 상태. 결제 전 |
| `paid` | 결제 승인됨. 발행 전 |
| `issuing` | 발행 트랜잭션을 보냄. 블록 확인 전 |
| `issued` | 발행 끝. 충전 완료 |
| `rejected` | 결제 승인이 거절됨 |
| `failed` | 결제는 됐는데 발행 실패. 결제 취소 전 |
| `canceled` | 발행 실패로 결제를 취소함 |
| `redeeming` | 환불 중. 소각 트랜잭션을 보냄 |
| `burned` | 환불 중. 소각 확인됨. 결제 취소 전 |
| `refunded` | 환불 끝 |

중복 발행은 DB 의 기본 키로 막습니다. `krws_sent` 표는 (주문번호, 종류)가 기본 키라서, 발행 트랜잭션을 보내기 전에 넣는 (주문번호, issue) 한 줄을 같은 주문으로 두 번 넣을 수 없습니다. 먼저 넣은 요청만 트랜잭션을 보냅니다. 소각도 (주문번호, redeem) 한 줄로 같은 방식입니다.

## 테스트

```bash
npm test
```

인터넷과 Sepolia 없이 돕니다. 테스트마다 anvil 을 새로 띄우고 KRWS 를 배포하며, DB 는 메모리에서 도는 PGlite, 토스와 카카오와 빗썸은 가짜 응답을 씁니다. Foundry 가 설치돼 있어야 합니다.

테스트는 35개입니다. 파일마다 보는 것은 이렇습니다.

| 파일 | 개수 | 보는 것 |
| --- | --- | --- |
| `test/charge.test.js` | 11 | 충전의 단계, 체인 상태를 5초 기억하는 것, 금액 조작, 중복 발행, 발행 실패와 자동 취소, 체인에서 실패한 스위치 트랜잭션 |
| `test/refund.test.js` | 5 | 환불 순서, 소각 실패, 같은 환불을 여러 번 누를 때 |
| `test/auth.test.js` | 4 | 로그인하지 않았거나 쿠키를 고쳤을 때, 카카오 로그인, live 키를 넣으면 서버가 안 켜지는지, 토스 승인 응답을 읽는 방법 |
| `test/account.test.js` | 5 | 회원가입의 동의와 입력 확인, 비밀번호가 그대로 저장되지 않는지, 5번 틀리면 잠기는지, 복구 코드로 비밀번호 다시 정하기, 복구 코드 새로 받기, 내 정보와 탈퇴 |
| `test/prices.test.js` | 4 | 참고 시세의 15초 기억, 빗썸이 실패하거나 답하지 않을 때 |
| `test/market.test.js` | 3 | 차트 캔들의 순서와 10초 기억, 발행과 소각 기록과 누적 발행량, 도착 시간 |
| `test/advisor.test.js` | 3 | 도우미에게 보내는 내용, 입력 확인과 하루 횟수 제한, 거절했을 때와 키가 없을 때 |

참고 시세는 `test/prices.test.js` 의 4개가 확인합니다. 빗썸 호출을 실패하게 바꿨을 때와 빗썸이 답하지 않을 때(3초 뒤 포기) 시세만 502 로 비고, 같은 서버에서 충전과 환불은 끝까지 되는지를 봅니다. 웹소켓 쪽(`public/ticker.js`)은 자동 테스트가 없습니다. 브라우저에서 연결을 일부러 끊고 막아 가며 끊김 표시, 다시 연결, 서버 값으로 물러나기, 빈 상태, 탭을 숨겼을 때 연결을 끊는 것을 손으로 확인했습니다.

## 스크린샷

`screenshots/live/` 에는 Vercel 주소(https://krws-charge-station.vercel.app)에서 2026-12-16 에 찍은 화면이 있습니다. 로그인한 화면은 본인 카카오 계정을 쓰지 않고 시연용 로그인 쿠키로 열었습니다.

| 파일 | 화면 |
| --- | --- |
| `exchange-1280.png` | 로그인한 3단 화면, KRWS 발행량 캔들 (1280x900) |
| `exchange-btc-1280.png` | 비트코인을 골랐을 때의 캔들 차트 (1280x900) |
| `exchange-390.png` | 휴대폰 폭의 전체 화면 (390 폭, 2배율). 화면 높이씩 내려가며 찍어 이어 붙였고, 충전하기 버튼은 원래 자리(결제위젯 아래)에 두고 찍었습니다 |
| `exchange-390-fold.png` | 휴대폰 첫 화면 (390x844, 2배율). 충전하기 버튼이 화면 아래에 붙어 있는 실제 모습입니다 |
| `gate-1280.png`, `gate-390.png` | 로그인 입구 |
| `signup-1280.png` | 회원가입 탭과 동의 칸 |
| `main-*.png`, `prices-*.png`, `result-*.png` | 화면을 다시 짜기 전에 찍은 것 |

휴대폰 크기 캡처는 헤드리스 크롬에서 배율을 흉내 내면(puppeteer `setViewport` 의 `deviceScaleFactor: 2`) 토스 결제위젯 iframe 이 패널 폭의 절반으로 그려지고 아래쪽이 비어 보였습니다. 같은 때 화면의 iframe 크기를 재 보면 366x527 로 패널 폭을 다 쓰고 있어서 화면이 아니라 찍는 방법의 문제였습니다. 그래서 크롬을 `--force-device-scale-factor=2` 로 띄우고 배율은 흉내 내지 않은 채 화면 크기만 390x844 로 맞춰 찍었습니다(2026-12-16).

`screenshots/order-steps-1280.png` 와 `order-steps-fail-1280.png` 는 결제 뒤 3단 화면 가운데에 네 단계가 뜬 모습입니다(로컬 anvil, 모의 결제, 두 번째는 KYC 를 해제하고 충전해서 결제가 자동으로 취소된 경우).

`screenshots/` 바로 아래의 12장은 화면을 다시 짜기 전에 로컬 anvil 과 모의 결제로 찍은 것입니다.

## 화면 점검에 쓴 도구

- Hallmark (https://github.com/Nutlope/hallmark, MIT). `.claude/skills/hallmark` 에 설치했습니다. `public/style.css` 맨 위의 `Hallmark` 로 시작하는 주석들은 이 도구가 요구하는 표시입니다.
- Impeccable (https://github.com/pbakaus/impeccable, Apache-2.0). `.claude/skills/impeccable` 과 `.claude/agents` 에 설치했습니다. `PRODUCT.md` 와 `.impeccable/` 의 점검 기록이 이 도구가 만든 파일입니다.
- axe-core 4.14.1 (https://github.com/dequelabs/axe-core, MPL-2.0). 접근성 자동 검사에 썼습니다. 레포에는 넣지 않고 검사할 때만 브라우저에 넣어 돌렸습니다.

화면을 다시 짠 뒤 2026-12-16 에 돌린 결과입니다. 로컬 anvil 과 모의 결제 화면을 봤습니다.

| 검사 | 결과 |
| --- | --- |
| Hallmark sloplint (앱 화면 범위, 4개 화면을 그려서 검사) | FAIL 0, REFLEX 0, WARN 1, ANSWERED 1. WARN 은 실시간 시세 숫자가 다시 짜기 전에 적어 둔 숫자와 다르다는 것이고, ANSWERED 는 카카오 로그인의 노란 버튼입니다 |
| Impeccable detect | 화면을 그려서 본 검사에서는 로그인한 메인의 `marquee` 1건뿐입니다. 요청받은 시세 띠이고 멈춤 단추와 움직임 줄이기 처리가 있습니다. 소스만 본 검사에서는 `marquee` 5건이 나오는데 4건은 시세 띠가 없는 화면에서 공용 CSS 만 보고 잡힌 것입니다 |
| Impeccable audit | 16/20 (Good). 접근성 3, 성능 3, 색과 토큰 3, 반응형 3, 구현 일관성 4. P0 0건, P1 0건, P2 3건, P3 4건 |
| Impeccable critique | 세 번 돌렸고 27/40, 27/40, 29/40 이었습니다. 돌릴 때마다 중요한 지적(P1)을 고치고 다시 돌렸습니다. P1 은 3건, 1건, 1건이었고 마지막 1건(토스 스크립트를 못 받으면 잔액과 내역까지 안 뜨던 것)도 그 뒤에 고쳤습니다 |
| axe-core | 8개 화면을 1280 폭과 390 폭에서 돌려 위반 0건 |

고치지 않고 남긴 지적입니다.

- 결제 뒤 네 단계를 3단 화면 가운데에서 보여 주는 것은 모의 결제로만 끝까지 확인했습니다. 토스 테스트 결제는 본인 인증이 필요해서 실제로 결제를 마치고 돌아오는 흐름은 확인하지 못했습니다. 토스가 돌아올 주소(`successUrl`, `failUrl`)를 `/index.html` 로 바꿨고, 결제창을 닫으면 붙어 오는 `code` 와 `message` 는 같은 단계 칸에 "결제를 마치지 못했습니다"로 나옵니다.
- 휴대폰에서는 충전 패널이 맨 위에 보이지만 화면 낭독기가 읽는 순서는 코인 목록이 먼저입니다. 키보드는 건너뛰기 링크로 바로 갑니다.
- 토스 결제위젯은 토스가 그리는 화면이라 어두운 패널 안에 밝은 바탕으로 들어옵니다. 실제 주소에서 위젯 높이는 426px 이었고, 충전하기 버튼은 화면 아래에 붙어서 1280x900 과 390x844 의 첫 화면에 보였습니다.
- 고른 것을 표시하는 방식이 세 가지입니다(코인 줄과 봉 단위는 밝은 바탕, 탭은 주황 밑줄, 금액은 주황 테두리).
- 노랑과 세모가 미리 알림, 발행 실패, 되돌릴 수 없는 일을 모두 맡습니다.
- 비밀번호를 보이게 하는 단추, 탈퇴 전에 환불하지 않은 충전이 몇 건인지 보여 주는 것, 한도 스위치의 화면 안 확인 칸, 해시 복사 단추는 넣지 않았습니다.
- "함께하는 곳" 의 "영등포 취업사관학교" 가 실제 기관 이름과 거의 같다는 지적, 코인 다섯 개에 검색칸이 있다는 지적은 처음에 정한 것이라 그대로 뒀습니다.
- 실제 휴대폰에서는 확인하지 못했습니다. 헤드리스 크롬의 터치 흉내로만 쟀습니다.

## KRWS 컨트랙트

`contracts/src/KRWS.sol` 은 krw-stablecoin-lab 레포의 `src/KRWS.sol` 을 그대로 복사한 것입니다. OpenZeppelin 5.1.0 에서 필요한 파일 6개만 `contracts/lib` 에 같이 넣었습니다.

- 1 KRWS 는 1원이고 소수점이 없다.
- 발행(`issue`)은 발행사만 할 수 있고, 받는 주소가 KYC 등록돼 있어야 한다.
- 감사인의 준비금 보고가 하루 안의 것이어야 하고, 발행 뒤 총량이 준비금을 넘으면 안 된다.
- 하루 발행 한도는 1억이다.
- 소각(`redeem`)은 보유자가 직접 한다. 보유자도 KYC 등록돼 있어야 한다.

## 시연용이라 단순하게 한 것

- 사용자 지갑은 하나이고 로그인한 사람 모두가 같이 씁니다. 카카오 사용자마다 지갑을 만들지 않습니다.
- 사용자와 감사인의 개인키도 서버가 들고 대신 서명합니다. 실제 서비스라면 사용자는 자기 지갑으로 직접 `redeem` 을 보내고, 감사인은 발행사와 다른 기관입니다.
- 컨트랙트 주석은 발행사를 멀티시그로 두라고 하지만 여기서는 지갑 하나가 발행사입니다.
- 발행 트랜잭션을 보내는 요청이 중간에 끊겨서 트랜잭션이 나갔는지 모르게 되는 경우와, 보낸 트랜잭션이 끝내 블록에 안 들어가는 경우는 다루지 않습니다. 주문이 `paid` 나 `issuing` 에 머물면 사람이 Etherscan 과 토스 결제내역을 보고 맞춰야 합니다.
- 주소를 아는 사람은 누구나 충전할 수 있습니다. 충전할 때마다 발행사 지갑의 Sepolia ETH 가 가스비로 조금씩 줄어듭니다.

## 확인한 공식 문서

모두 2026-12-16 에 읽고 확인했습니다.

| 내용 | 주소 |
| --- | --- |
| 토스 결제위젯 연동, SDK 스크립트 주소 `https://js.tosspayments.com/v2/standard` | https://docs.tosspayments.com/guides/v2/payment-widget/integration |
| 토스 결제 승인, 취소, 조회 API | https://docs.tosspayments.com/reference |
| 토스 인증 헤더, 멱등키 | https://docs.tosspayments.com/reference/using-api/authorization |
| 토스 키 종류 | https://docs.tosspayments.com/reference/using-api/api-keys |
| 카카오 로그인 REST API (인가 코드, 토큰, 사용자 정보) | https://developers.kakao.com/docs/ko/kakaologin/rest-api |
| 카카오 로그인 설정하기 | https://developers.kakao.com/docs/ko/kakaologin/prerequisite |
| 카카오 로그인 버튼 디자인 | https://developers.kakao.com/docs/ko/kakaologin/design-guide |
| Vercel 에 Express 올리기 | https://vercel.com/docs/frameworks/backend/express |
| Vercel 함수 실행 시간 | https://vercel.com/docs/functions/configuring-functions/duration |
| Vercel Marketplace 저장소 | https://vercel.com/docs/marketplace-storage |
| Vercel 환경 변수 | https://vercel.com/docs/environment-variables |
| Neon 을 Vercel 에 붙이기, 들어오는 환경 변수 | https://neon.com/docs/guides/vercel-managed-integration |
| Neon 요금제 | https://neon.com/docs/introduction/plans |
| Sepolia 안내와 faucet 목록 | https://ethereum.org/en/developers/docs/networks/ |
| Sepolia 체인 번호 11155111 | https://github.com/eth-clients/sepolia |
| PublicNode Sepolia RPC | https://ethereum.publicnode.com/?sepolia |
| 빗썸 현재가 조회 (REST) | https://apidocs.bithumb.com/reference/%ED%98%84%EC%9E%AC%EA%B0%80-%EC%A1%B0%ED%9A%8C |
| 빗썸 API 요청 수 제한 | https://apidocs.bithumb.com/docs/api-%EC%9A%94%EC%B2%AD-%EC%88%98-%EC%A0%9C%ED%95%9C-%EC%95%88%EB%82%B4 |
| 빗썸 API 개요 (주소, 인증) | https://apidocs.bithumb.com/reference/api-%EB%A0%88%ED%8D%BC%EB%9F%B0%EC%8A%A4 |
| 빗썸 웹소켓 현재가 스트림 | https://apidocs.bithumb.com/reference/%ED%98%84%EC%9E%AC%EA%B0%80-ticker |
| 빗썸 웹소켓 요청 방법 | https://apidocs.bithumb.com/reference/%EC%9A%94%EC%B2%AD-%ED%8F%AC%EB%A7%B7 |
| 빗썸 웹소켓 연결 관리 | https://apidocs.bithumb.com/reference/%EC%97%B0%EA%B2%B0-%EA%B4%80%EB%A6%AC |
| 빗썸 웹소켓 기본 정보 (연결 제한) | https://apidocs.bithumb.com/reference/%EA%B8%B0%EB%B3%B8-%EC%A0%95%EB%B3%B4 |
| 빗썸 분 캔들 조회 | https://apidocs.bithumb.com/reference/%EB%B6%84minute-%EC%BA%94%EB%93%A4-%EC%A1%B0%ED%9A%8C |
| 빗썸 일 캔들 조회 | https://apidocs.bithumb.com/reference/%EC%9D%BCday-%EC%BA%94%EB%93%A4-%EC%A1%B0%ED%9A%8C |
| Lightweight Charts 읽는 방법, 라이선스와 출처 표기 | https://github.com/tradingview/lightweight-charts |
| Lightweight Charts 5 버전 사용법 | https://github.com/tradingview/lightweight-charts/blob/master/.github/skills/lightweight-charts/SKILL.md |
| Lightweight Charts 시간대 | https://tradingview.github.io/lightweight-charts/docs/time-zones |
| 이더리움 블록 간격 12초 | https://ethereum.org/en/developers/docs/blocks/ |
| OWASP 비밀번호 저장 안내 (scrypt 설정) | https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html |
| Vercel 지역 표 (iad1 은 미국 워싱턴 D.C., 함수의 기본 지역) | https://vercel.com/docs/regions |
| Neon 지역 목록 | https://neon.com/docs/introduction/regions |
| Vercel, Neon(Databricks), Anthropic 의 개인정보 문의처 | https://vercel.com/legal/privacy-policy , https://neon.com/privacy-policy , https://www.anthropic.com/legal/privacy |
| 개인정보 보호법 조문 (공식 사이트가 아님, 위 "회원가입과 개인정보" 참고) | https://casenote.kr/법령/개인정보_보호법/제15조 처럼 조 번호를 바꿔 가며 읽음 |
| 고시 「개인정보의 안전성 확보조치 기준」 제7조 (공식 사이트가 아님) | https://itwiki.kr/w/개인정보의_안전성_확보조치_기준_제7조 |
| 같은 고시의 2025년 개정 내용 (기사) | https://www.lawtimes.co.kr/news/articleViewAmp.html?idxno=213530 |

토스 문서에서 확인한 것 가운데 코드에 반영한 내용입니다.

- 결제위젯은 결제위젯 연동 키(`test_gck_`, `test_gsk_`)를 한 쌍으로 쓴다.
- 결제창에서 돌아올 때 주소에 `paymentKey`, `orderId`, `amount` 가 붙는다. 이 `amount` 를 서버에 저장한 주문 금액과 비교한다.
- 결제 승인은 `POST https://api.tosspayments.com/v1/payments/confirm`, 취소는 `POST https://api.tosspayments.com/v1/payments/{paymentKey}/cancel` 이다. 승인은 결제창 인증 뒤 10분 안에 해야 한다.
- `orderId` 로 결제를 조회하는 API 는 결제위젯 연동 키로는 부를 수 없다. 그래서 `paymentKey` 로 조회한다.
