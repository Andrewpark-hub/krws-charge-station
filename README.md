# KRWS 충전소

1만 원을 토스페이먼츠 테스트 결제로 내면 원화 스테이블코인 KRWS 1만 개가 지갑에 들어오는 시연용 웹입니다. 결제 승인, 준비금 확인, KRWS 발행, 잔액 반영이 한 화면에서 차례로 체크됩니다. SeSAC AI 핀테크 서비스 기획자 과정 실습으로 만들었습니다.

실제 돈은 움직이지 않습니다. 결제는 토스 테스트 키로만 하고, KRWS 는 Sepolia 테스트넷에 있습니다.

## 화면 흐름

화면은 가상자산 거래소의 원화 입금 화면 구조를 참고했습니다. 잔액과 체인 상태, 충전 내역은 체인과 DB 에서 읽은 실제 값이고, 참고 시세만 빗썸에서 받아 옵니다.

1. 카카오 로그인. 카카오 키를 넣기 전에는 모의 로그인 버튼이 나옵니다.
2. 위 내비게이션에 충전, 내역, 도우미 메뉴와 카카오 닉네임이 나옵니다.
3. 왼쪽에는 내 KRWS 평가(잔액과 원화 환산, 시연용 지갑 주소)와 체인 상태 네 칸(준비금, 총 발행량, 오늘 발행량, KYC)이 있습니다. 충전이 막히는 상태면 그 칸이 빨간색이 됩니다.
4. 체인 상태 아래의 참고 시세 칸에 KRWS 1원 고정과 빗썸 원화 마켓의 비트코인, 이더리움, 솔라나, 테더 현재가가 나란히 나옵니다. 읽기만 하는 숫자입니다.
5. 오른쪽 "원화로 KRWS 충전" 패널에 충전, 환불, 내역 탭이 있습니다. 충전 탭에서 결제 수단, 금액(1만, 3만, 5만 원), 오늘 남은 발행 한도를 보고 충전합니다.
6. 토스 테스트 결제창에서 결제합니다. 토스 키를 넣기 전에는 모의 결제로 넘어갑니다.
7. 결과 화면에서 네 단계가 하나씩 체크됩니다. 오른쪽에 발행 트랜잭션 해시와 충전 전후 잔액이 나옵니다.
8. 환불 탭에서 환불하기를 누르면 KRWS 를 먼저 태우고, 그것이 블록에서 확인된 뒤에 결제를 취소합니다.
9. 휴대폰에서는 평가, 충전 패널, 체인 상태, 참고 시세, 도우미 순서로 한 줄로 쌓입니다.

## 폴더 구성

| 파일 | 하는 일 |
| --- | --- |
| `index.js` | Vercel 이 읽는 파일. Express 앱을 내보낸다 |
| `local.js` | 내 컴퓨터에서 서버를 켜는 파일 |
| `lib/app.js` | 주문, 충전, 환불, 로그인, 참고 시세, 시연용 스위치 주소 |
| `toss.js` | 토스 결제 승인과 취소 |
| `auth.js` | 카카오 로그인과 로그인 쿠키 |
| `chain.js` | KRWS 컨트랙트 부르기 (ethers) |
| `orders.js` | 주문 저장 (Postgres) |
| `prices.js` | 빗썸 현재가 읽기 (참고 시세) |
| `scripts/setup.js`, `scripts/deploy.js` | 키 만들기, 배포, KYC 등록, 준비금 보고 |
| `contracts/` | KRWS 컨트랙트 소스 (Foundry) |
| `public/` | 화면 (HTML, CSS, JS) |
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

## KRWS 도우미

충전 화면 아래의 "KRWS 도우미에게 묻기"에서 스테이블코인의 원리, 이 충전소의 지금 상태, 어떤 용도에 써도 될지를 물을 수 있습니다. `advisor.js` 가 Claude API(모델 `claude-opus-5-5`)를 부릅니다.

- 질문할 때마다 서버가 체인에서 잔액, 총 발행량, 준비금, KYC, 오늘 발행량을 읽어 같이 보냅니다. 그래서 "지금 충전하면 발행될까?" 같은 질문에 실제 상태로 답합니다.
- 투자 권유는 하지 않고, 법과 제도처럼 최신 사실이 필요한 질문은 확실하지 않다고 답하게 했습니다.
- 공개 주소라서 API 사용료가 너무 나가지 않게 한 사람이 하루에 물을 수 있는 횟수를 정했습니다(`ADVISOR_DAILY_LIMIT`, 기본 20). 모의 로그인 사용자는 모두 같은 사람으로 셉니다.
- 답을 거절하면 같은 질문을 Anthropic 이 고른 다른 모델로 한 번 더 돌립니다(server-side fallback).
- 키는 `.env` 와 Vercel 환경 변수의 `ANTHROPIC_API_KEY` 에만 넣습니다. 채팅이나 코드에 붙여 넣지 않습니다.

## 참고 시세

충전 화면 왼쪽의 체인 상태 아래에 있는 칸입니다. 맨 위 줄에 KRWS 가 1원 고정으로 나오고, 그 아래에 빗썸 원화 마켓의 비트코인, 이더리움, 솔라나, 테더 현재가와 전일 대비 등락률이 나옵니다. 읽기만 하는 숫자이고 충전 금액 계산에는 쓰지 않습니다. 충전은 언제나 1원에 1 KRWS 입니다. 빗썸 로고와 브랜드 색은 쓰지 않았고 출처는 글자로만 적었습니다.

값을 받는 길은 두 가지입니다.

- 처음 값은 서버에서 받습니다. 화면이 `GET /api/prices` 를 부르면 서버(`prices.js`)가 빗썸 REST API 를 부르고, 그 결과를 15초 동안 메모리에 기억합니다. 빗썸이 3초 안에 답하지 않으면 기다리지 않고 502 와 "지금은 시세를 불러올 수 없어요." 를 돌려줍니다. 키가 필요 없는 공개 API 입니다.
- 그 뒤로는 브라우저(`public/ticker.js`)가 빗썸 공개 웹소켓에 직접 붙어서, 체결될 때마다 오는 값으로 덮어씁니다. Vercel 함수는 연결을 계속 붙잡고 있을 수 없어서 웹소켓만 브라우저가 직접 붙습니다.
- 웹소켓이 끊기면 마지막 값을 그대로 두고 제목 옆에 "연결 끊김, 다시 연결 중" 을 띄웁니다. 다시 붙기 전에 기다리는 시간은 1초에서 시작해 30초까지 두 배씩 늘립니다. 끊겨 있는 동안에는 30초마다 서버에서 값을 받아 오고, 서버에서도 못 받으면 시세 칸만 "지금은 시세를 불러올 수 없어요. 충전과 환불은 그대로 됩니다." 로 바뀝니다.

탭이 안 보이면 웹소켓을 끊고 다시 보이면 붙습니다. 가격이 바뀌면 오른 값은 빨강, 내린 값은 파랑으로 1초 동안 깜빡입니다. 움직임 줄이기를 켠 기기에서는 깜빡이지 않습니다. Vercel 에서는 함수 인스턴스마다 메모리가 따로라서 15초 기억도 인스턴스마다 따로 합니다.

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

## 예외 상황 시연 방법

충전 화면 왼쪽의 체인 상태 아래에 시연용 스위치가 있습니다. `DEMO_KEY` 를 정해 두면 주소 뒤에 `?demo=그글자` 를 붙인 사람에게만 보입니다. KYC, 준비금, 오늘 발행량 스위치는 체인에 실제 트랜잭션을 보내서 상태를 바꿉니다. Sepolia 에서는 누른 뒤 블록에 들어갈 때까지 기다려야 합니다.

스위치가 켜져 있으면 결제 버튼 아래에 지금 충전하면 어느 단계에서 거절되는지 미리 나옵니다.

| 보여 줄 것 | 누르는 순서 | 화면에 나오는 것 |
| --- | --- | --- |
| 금액 조작 | 금액 조작 체크박스를 켜고 충전 | 결제 승인 단계에서 멈춤. "주문 금액은 10,000원인데 결제 금액은 1,000원입니다. 승인하지 않았습니다." |
| 중복 발행 금지 | 충전이 끝난 결과 화면에서 "같은 주문으로 다시 요청" | "이미 처리한 주문입니다. 다시 발행하지 않았습니다." 잔액 그대로 |
| 발행 실패: KYC 안 됨 | KYC 해제를 누르고 충전 | KRWS 발행 단계에서 실패. "KYC 등록이 안 된 지갑입니다. (NOT_VERIFIED)" 결제 자동 취소 |
| 발행 실패: 준비금 부족 | 준비금을 부족하게 보고하고 충전 | 준비금 확인 단계에서 실패. "준비금이 부족합니다. (NOT_ENOUGH_RESERVE)" 결제 자동 취소 |
| 발행 실패: 하루 한도 초과 | 오늘 한도 채우기를 누르고 충전 | KRWS 발행 단계에서 실패. "하루 발행 한도 1억 원을 넘습니다. (DAILY_LIMIT)" 결제 자동 취소 |
| 환불 순서 | KYC 해제를 누르고 환불 탭에서 환불하기 | "소각하지 못해서 결제를 취소하지 않았습니다. KYC 등록이 안 된 지갑입니다. (NOT_VERIFIED)" KYC 를 다시 등록하고 환불하면 소각 요청, 블록에서 소각 확인, 결제 취소가 차례로 체크됨 |

발행에 실패한 주문의 결과 화면에는 다섯 번째 줄로 결제 취소가 나옵니다.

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

테스트는 25개입니다. 참고 시세는 `test/prices.test.js` 의 4개가 확인합니다. 빗썸 호출을 실패하게 바꿨을 때와 빗썸이 답하지 않을 때(3초 뒤 포기) 시세만 502 로 비고, 같은 서버에서 충전과 환불은 끝까지 되는지를 봅니다. 웹소켓 쪽(`public/ticker.js`)은 자동 테스트가 없습니다. 브라우저에서 연결을 일부러 끊고 막아 가며 끊김 표시, 다시 연결, 서버 값으로 물러나기, 빈 상태, 탭을 숨겼을 때 연결을 끊는 것을 손으로 확인했습니다.

## 스크린샷

`screenshots/` 폴더에 로컬 anvil 과 모의 결제로 찍은 화면이 있습니다. 로그인, 충전 화면, 진행 중, 충전 완료, 중복 요청, 금액 조작, 발행 실패 세 가지, 환불 거절, 환불 완료, 넓은 화면 순서입니다.

`screenshots/live/` 에는 Vercel 주소(https://krws-charge-station.vercel.app)에서 찍은 화면이 있습니다. 참고 시세 칸은 `prices-1280.png`(PC 크기)와 `prices-390.png`(휴대폰 크기)에 있고, 2026-12-16 에 실시간으로 연결된 상태에서 찍었습니다. `screenshots/` 바로 아래의 로컬 화면은 참고 시세 칸을 넣기 전에 찍은 것입니다.

## 화면 점검에 쓴 도구

- Hallmark (https://github.com/Nutlope/hallmark, MIT). `.claude/skills/hallmark` 에 설치했습니다. `public/style.css` 첫 줄의 주석은 이 도구가 요구하는 표시입니다.
- Impeccable (https://github.com/pbakaus/impeccable, Apache-2.0). `.claude/skills/impeccable` 과 `.claude/agents` 에 설치했습니다. `PRODUCT.md` 와 `.impeccable/` 의 점검 기록이 이 도구가 만든 파일입니다.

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

토스 문서에서 확인한 것 가운데 코드에 반영한 내용입니다.

- 결제위젯은 결제위젯 연동 키(`test_gck_`, `test_gsk_`)를 한 쌍으로 쓴다.
- 결제창에서 돌아올 때 주소에 `paymentKey`, `orderId`, `amount` 가 붙는다. 이 `amount` 를 서버에 저장한 주문 금액과 비교한다.
- 결제 승인은 `POST https://api.tosspayments.com/v1/payments/confirm`, 취소는 `POST https://api.tosspayments.com/v1/payments/{paymentKey}/cancel` 이다. 승인은 결제창 인증 뒤 10분 안에 해야 한다.
- `orderId` 로 결제를 조회하는 API 는 결제위젯 연동 키로는 부를 수 없다. 그래서 `paymentKey` 로 조회한다.
