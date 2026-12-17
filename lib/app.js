import express from 'express';
import pg from 'pg';
import { randomBytes, createHmac } from 'node:crypto';
import { confirmToss, cancelToss, checkCancelable, lookupCanceled, cancelReasonOf, refundAmountOf, verifyWebhook } from '../toss.js';
import { sealSession, readSession, sameSession, kakaoLoginUrl, kakaoUser, naverLoginUrl, naverUser, googleLoginUrl, googleUser } from '../auth.js';
import { openOrders, split, POLICY_VERSION, REFUND_REASONS } from '../orders.js';
import { ordersCsv } from './csv.js';
import { openUsers, consentKey } from '../users.js';
import { accountRoutes } from '../account.js';
import { makeAdvisor, askAdvisor } from '../advisor.js';
import { readPrices, markets } from '../prices.js';
import { readCandles, units } from '../candles.js';
import { connect, readStatus, readOps, signIssue, signRedeem, broadcast, checkTx, dropped, demoSwitch, reportAgain, explain, refused, DAILY_LIMIT, RESERVE } from '../chain.js';

const amounts = [10000, 30000, 50000]; // 빠른 선택 버튼
const MIN_AMOUNT = 1000, MAX_AMOUNT = 100000, UNIT = 1000; // 직접 입력 범위와 단위
const personalLimit = env => Number(env.PERSONAL_DAILY_LIMIT || 300000); // 한 사람이 하루에 충전할 수 있는 합계(원)
// 방문자용 예외 체험에서 고를 수 있는 조건. 체인은 그대로 두고 이 주문 하나만 거절된다.
// tamper 는 화면이 결제 금액을 1,000원으로 바꾸는 것이라 서버는 표시만 남긴다.
const trials = ['tamper', 'reserve', 'kyc', 'limit'];
const REPORT_AGAIN = 20 * 60 * 60; // 감사인 보고가 이만큼(20시간, 초) 지나면 서버가 다시 보고한다. 보고는 24시간 동안 유효하다
const LATE_BURN = 10 * 60 * 1000; // 소각을 보낸 뒤 이만큼(10분) 지나도 블록에 없으면 늦어지고 있다고 알린다
const won = amount => Number(amount).toLocaleString('ko-KR') + '원';
// 1억으로 나누어떨어지는 큰 금액은 억 단위로 줄여 쓴다
const short = amount => amount >= 1e8 && amount % 1e8 === 0 ? (amount / 1e8).toLocaleString('ko-KR') + '억 원' : won(amount);

export function createApp(env = {}, { fetchImpl = fetch, db, advisor, chain: given } = {}) {
  const mode = env.PAYMENT_MODE || 'mock';
  if (!['mock', 'toss-test'].includes(mode)) throw new Error('PAYMENT_MODE 값을 확인하세요.');
  const ck = env.TOSS_CLIENT_KEY || '';
  const sk = env.TOSS_SECRET_KEY || '';
  // 테스트 키 한 쌍만 받는다. live 키가 들어 있으면 서버가 켜지지 않는다.
  if ((ck || sk || mode === 'toss-test') && !(/^test_gck_[A-Za-z0-9_]+$/.test(ck) && /^test_gsk_[A-Za-z0-9_]+$/.test(sk))) {
    throw new Error('토스 결제위젯 테스트 키 한 쌍(test_gck_, test_gsk_)을 입력하세요.');
  }
  for (const name of ['ISSUER_PRIVATE_KEY', 'AUDITOR_PRIVATE_KEY', 'USER_PRIVATE_KEY', 'KRWS_ADDRESS', 'SESSION_SECRET']) {
    if (!env[name]) throw new Error(name + ' 가 없습니다. npm run setup 을 먼저 실행하세요.');
  }
  // 카카오 키가 있으면 카카오 로그인, 없으면 모의 로그인으로 돈다.
  const kakao = Boolean(env.KAKAO_REST_API_KEY);
  if (kakao && !env.KAKAO_REDIRECT_URI) throw new Error('KAKAO_REDIRECT_URI 에 카카오 콘솔에 등록한 리다이렉트 URI 를 넣으세요.');
  // 네이버, 구글 로그인은 아이디와 시크릿이 둘 다 있을 때만 켠다. 없으면 버튼을 숨기고 주소도 404 로 둔다.
  const naver = Boolean(env.NAVER_CLIENT_ID && env.NAVER_CLIENT_SECRET);
  const google = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  for (const name of ['NAVER', 'GOOGLE']) {
    if (Boolean(env[name + '_CLIENT_ID']) !== Boolean(env[name + '_CLIENT_SECRET'])) console.warn(name + '_CLIENT_ID 와 ' + name + '_CLIENT_SECRET 가운데 하나만 있어서 이 로그인 버튼을 숨깁니다.');
  }
  if (!db && !env.DATABASE_URL) throw new Error('DATABASE_URL 이 없습니다. Vercel 프로젝트에 Postgres(Neon)를 붙이세요.');

  const chain = given ?? connect(env); // 테스트는 트랜잭션 보내기를 바꿔 끼우려고 직접 넘긴다
  // KRWS 도우미(Claude). ANTHROPIC_API_KEY 가 없으면 도우미만 꺼진다.
  const claude = advisor ?? makeAdvisor(env.ANTHROPIC_API_KEY);
  const questionLimit = Number(env.ADVISOR_DAILY_LIMIT || 20);
  const totalQuestionLimit = Number(env.ADVISOR_TOTAL_DAILY_LIMIT || 200); // 모든 사람을 합친 하루 한도
  // Vercel 에서는 Neon 에 연결한다. 함수가 여러 개 떠도 연결이 쌓이지 않게 적게 열고 빨리 닫는다.
  const pool = db ?? new pg.Pool({ connectionString: env.DATABASE_URL, max: 2, connectionTimeoutMillis: 5000, idleTimeoutMillis: 5000 });
  // Neon 은 5분 동안 요청이 없으면 쉬는 연결을 끊는다. 그때 나는 오류로 서버가 죽지 않게 받아 둔다.
  if (!db) pool.on('error', error => console.error('DB 연결이 끊겼습니다.', error.message));
  const orders = openOrders(pool);
  const users = openUsers(pool);
  // 서버가 켜질 때 한 번만 하는 준비. 표를 만들고 체인 번호를 읽는다.
  // 실패하면 기억해 두지 않고 다음 요청에서 다시 시도한다(쉬던 Neon 이 깨어나다 연결이 끊길 때가 있다).
  let ready = null;
  const prepare = () => (ready ??= Promise.all([orders.createTables().then(users.createTables), chain.provider.getNetwork()]).catch(error => {
    console.error('서버 준비에 실패했습니다.', error.message);
    ready = null;
    throw error;
  }));

  // 모의 결제에서는 토스 서버를 부르지 않는다. 승인, 취소 가능 확인, 취소, 취소 조회가 바로 성공한 것으로 본다.
  const toss = mode === 'mock'
    ? { confirm: async input => ({ outcome: 'paid', totalAmount: input.amount, method: '모의 결제' }), check: async () => ({ ok: true }), cancel: async () => ({ ok: true }), lookup: async () => ({ canceled: true }) }
    : {
      confirm: input => confirmToss(input, sk, fetchImpl),
      check: order => checkCancelable(order, sk, fetchImpl),
      cancel: (order, why) => cancelToss(order, why, sk, fetchImpl),
      lookup: order => lookupCanceled(order, sk, fetchImpl),
    };

  const app = express();
  app.disable('x-powered-by');

  // 토스 웹훅. 토스 서버가 부르는 주소라서 로그인이 필요 없다. 아래 로그인 확인보다 먼저 둔다.
  // 결제 정보가 통째로 오므로 다른 주소보다 큰 본문을 받는다.
  // 공식 문서(https://docs.tosspayments.com/guides/v2/webhook, 2026-12-17 확인): 10초 안에 200 을 보내야 하고, 못 보내면 최대 7번 다시 보낸다.
  // 문서는 웹훅을 받은 뒤에도 결제 조회 API 로 상태를 한 번 더 확인하라고 한다. 그래서 웹훅 본문은 믿지 않고,
  // 소각은 끝났는데 환불이 안 끝난 주문(burned, refund_stuck)만 토스에 다시 물어서 진짜 취소됐을 때에만 refunded 로 바꾼다.
  // 서명은 받은 본문 원문 그대로 계산한 것이라서, json 이 파싱하기 전에 원문 바이트를 따로 보관한다.
  // TOSS_WEBHOOK_SECRET(개발자센터 API 개별 키의 보안 키)이 있으면 서명이 맞지 않는 요청은 401 로 거절한다.
  // 서명이 맞아도 아래의 결제 재조회는 그대로 한다(문서 권장). 보안 키가 없으면 서명을 보지 않고, 서버 로그에 한 번만 알린다.
  //   https://docs.tosspayments.com/guides/v2/webhook, https://docs.tosspayments.com/reference/using-api/webhook-events (2026-12-17 확인)
  const keepRawBody = (req, _res, buf) => { req.rawBody = buf; };
  let warnedNoSecret = false;
  app.post('/api/toss/webhook', express.json({ limit: '64kb', verify: keepRawBody }), async (req, res) => {
    if (env.TOSS_WEBHOOK_SECRET) {
      // 원문 본문이 비어 있으면(Vercel 이 본문을 먼저 읽었거나 json 이 아닌 요청) 서명이 늘 틀리므로 원인을 로그에 남긴다
      if (!req.rawBody?.length) {
        console.error('토스 웹훅 원문 본문 없음: 서명을 확인할 수 없어 401 로 거절합니다. content-type=' + req.headers['content-type']);
        return res.status(401).json({ message: '웹훅 서명이 맞지 않습니다.' });
      }
      if (!verifyWebhook(req.rawBody, req.headers, env.TOSS_WEBHOOK_SECRET)) return res.status(401).json({ message: '웹훅 서명이 맞지 않습니다.' });
    } else if (!warnedNoSecret) {
      warnedNoSecret = true;
      console.warn('TOSS_WEBHOOK_SECRET 이 없어서 토스 웹훅 서명을 확인하지 않습니다. 결제 재조회로만 확인합니다.');
    }
    await prepare();
    const { eventType, data } = req.body ?? {};
    const cancelEvent = eventType === 'PAYMENT_STATUS_CHANGED' && ['CANCELED', 'PARTIAL_CANCELED'].includes(data?.status) && typeof data.paymentKey === 'string';
    if (mode !== 'toss-test' || !cancelEvent) return res.json({ ignored: true });
    const order = await orders.findByPaymentKey(data.paymentKey);
    if (!order || order.mode !== mode || !['burned', 'refund_stuck'].includes(order.status)) return res.json({ ignored: true });
    const found = await toss.lookup(order);
    // 조회하지 못했으면 200 이 아닌 값을 줘서 토스가 나중에 다시 보내게 한다
    if (found.unknown) return res.status(503).json({ message: '결제를 조회하지 못했습니다.' });
    if (!found.canceled) return res.json({ ignored: true });
    // 상태가 지금 읽은 것일 때만 고친다. 같은 웹훅이 두 번 와도 한 번만 반영되고, 환불 요청과 겹쳐도 한쪽만 고친다.
    const saved = await orders.update(order.order_id, order.status, { status: 'refunded', refunded_at: stamp(), reason: null });
    res.json({ updated: Boolean(saved) });
  });

  app.use(express.json({ limit: '4kb' }));
  app.use('/api', async (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    await prepare();
    next();
  });

  // 로그인. 로그인한 사람은 서명된 쿠키(krws_session)로 기억한다.
  const cookie = { httpOnly: true, sameSite: 'lax', secure: Boolean(env.VERCEL), path: '/' };
  const cookieOf = (req, name) => (req.headers.cookie || '').split('; ').find(pair => pair.startsWith(name + '='))?.slice(name.length + 1);
  // 세션 번호가 낡은 쿠키(req.revoked)는 로그인하지 않은 것으로 본다
  const userOf = req => req.revoked ? null : readSession(cookieOf(req, 'krws_session'), env.SESSION_SECRET);
  const signIn = (res, user) => res.cookie('krws_session', sealSession(user, env.SESSION_SECRET), cookie);
  const signOut = res => res.clearCookie('krws_session', cookie);
  // 쿠키에는 회원의 세션 번호가 같이 들어 있다. 다른 기기에서 "모든 기기에서 로그아웃"을 눌렀거나 비밀번호를 바꿨으면
  // 번호가 올라가서 이 쿠키의 번호가 낡은 것이 된다. 아이디로 가입한 회원(u_)만 확인한다.
  app.use('/api', async (req, res, next) => {
    const me = readSession(cookieOf(req, 'krws_session'), env.SESSION_SECRET);
    if (me?.id.startsWith('u_')) {
      const row = await users.findById(me.id);
      if (!row || !sameSession(me, row.session_no)) {
        req.revoked = true;
        signOut(res);
      }
    }
    next();
  });
  // 접속한 곳. 로그인 잠금과 가입 제한을 세는 데 쓴다.
  // Vercel 은 x-forwarded-for 를 요청한 사람의 IP 로 덮어써서 바깥 값을 넘기지 않고, x-real-ip 도 같은 값이다.
  //   https://vercel.com/docs/headers/request-headers (2026-12-17 확인)
  // 그래서 Vercel 에서만 헤더를 믿는다. 내 컴퓨터에서는 아무나 헤더를 꾸밀 수 있으니 소켓 주소를 쓴다.
  // IP 주소가 그대로 저장되지 않게 서버 비밀값으로 섞어서 앞 24자만 쓴다.
  const ipOf = req => {
    const header = env.VERCEL ? String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
    return createHmac('sha256', env.SESSION_SECRET).update(header || req.socket.remoteAddress || '').digest('hex').slice(0, 24);
  };

  // left 는 탈퇴를 신청한 사람인지다. 그런 사람은 새로 충전할 수 없고 남은 충전을 환불만 할 수 있다.
  // needs_consent 는 지금 약관 버전에 아직 동의하지 않았는지다. 참이면 화면이 동의 칸을 먼저 띄운다.
  app.get('/api/me', async (req, res) => {
    const user = userOf(req);
    res.json({
      user: user && { nickname: user.nickname }, kakao, naver, google, left: Boolean(user && await users.leftOf(user.id)),
      needs_consent: Boolean(user && await users.needsConsent(consentKey(user.id))),
    });
  });
  app.get('/api/auth/login', (_req, res) => {
    if (!kakao) {
      signIn(res, { id: 'mock', nickname: '모의 사용자' });
      return res.redirect('/');
    }
    // state 는 요청마다 새로 만든 값이다. 카카오가 돌려보낼 때 같은 값이 오는지 확인하려고 쿠키에 넣어 둔다.
    const state = randomBytes(16).toString('hex');
    res.cookie('krws_state', state, { ...cookie, maxAge: 10 * 60 * 1000 });
    res.redirect(kakaoLoginUrl(env, state));
  });
  // 카카오 콘솔에 등록하는 리다이렉트 URI 가 이 주소다.
  app.get('/api/auth/kakao', async (req, res) => {
    const { code, state } = req.query;
    if (typeof code !== 'string' || !state || state !== cookieOf(req, 'krws_state')) return res.redirect('/?login=failed');
    const user = await kakaoUser(code, env, fetchImpl);
    if (!user) return res.redirect('/?login=failed');
    res.clearCookie('krws_state', cookie);
    signIn(res, user);
    res.redirect('/');
  });
  // 네이버, 구글 로그인. 시작 주소(/api/auth/naver)가 state 를 쿠키에 넣고 그 회사 로그인 화면으로 보낸다.
  // 그 회사 콘솔에 등록하는 Callback URL(리디렉션 URI)은 https://내주소/api/auth/naver/callback 처럼 끝에 /callback 이 붙는다.
  // 주소는 요청이 들어온 곳에서 만든다. Vercel 은 https, 내 컴퓨터는 http 다.
  const callbackOf = (req, name) => (env.VERCEL ? 'https' : req.protocol) + '://' + req.get('host') + '/api/auth/' + name + '/callback';
  const on = { naver, google };
  for (const name of ['naver', 'google']) {
    app.get('/api/auth/' + name, (req, res) => {
      if (!on[name]) return res.status(404).json({ message: '이 로그인은 켜져 있지 않습니다.' });
      const state = randomBytes(16).toString('hex');
      res.cookie('krws_state', state, { ...cookie, maxAge: 10 * 60 * 1000 });
      const back = callbackOf(req, name);
      res.redirect(name === 'naver' ? naverLoginUrl(env, back, state) : googleLoginUrl(env, back, state));
    });
    // 카카오와 같이 state 가 쿠키와 다르면 토큰을 받으러 가지 않고 로그인 화면으로 돌려보낸다.
    // 로그인 화면에서 취소하면 code 없이 error 만 붙어서 오는데, 이때도 같은 곳으로 돌려보낸다.
    app.get('/api/auth/' + name + '/callback', async (req, res) => {
      if (!on[name]) return res.status(404).json({ message: '이 로그인은 켜져 있지 않습니다.' });
      const { code, state } = req.query;
      if (typeof code !== 'string' || typeof state !== 'string' || state !== cookieOf(req, 'krws_state')) return res.redirect('/?login=failed');
      const user = name === 'naver'
        ? await naverUser(code, state, env, fetchImpl)
        : await googleUser(code, callbackOf(req, name), env, fetchImpl);
      if (!user) return res.redirect('/?login=failed');
      res.clearCookie('krws_state', cookie);
      signIn(res, user);
      res.redirect('/');
    });
  }
  app.post('/api/auth/logout', (_req, res) => {
    signOut(res);
    res.json({});
  });
  // 아이디로 가입하고 로그인하는 주소들 (account.js)
  // DB 가 있는 곳. Neon 주소에는 ep-이름.us-east-1.aws.neon.tech 처럼 지역이 들어 있다. 내 정보 화면에 보여 준다.
  const region = /\.([a-z0-9-]+)\.(aws|azure)\.neon\.tech/.exec(env.DATABASE_URL || '');
  const place = db ? '이 컴퓨터' : region ? `Neon ${region[2]}-${region[1]}` : '확인하지 못함';
  app.use('/api', accountRoutes({ users, orders, signIn, signOut, userOf, ipOf, place, mode }));
  // 여기부터 아래 주소는 로그인한 사람만 쓸 수 있다.
  app.use('/api', (req, res, next) => {
    req.user = userOf(req);
    if (!req.user) return res.status(401).json({ message: '로그인이 필요합니다.' });
    next();
  });

  // 요청에서 주문을 찾는다. 내 주문이 아니거나 다른 결제 방식(mock, toss-test)에서 만든 주문은 건드리지 않는다.
  async function findOrder(req, res) {
    const order = await orders.find(req.body?.orderId);
    if (order?.mode === mode && order.kakao_id === req.user.id) return order;
    res.status(400).json({ message: '주문을 찾지 못했습니다.' });
  }
  // 상태가 from 인 주문을 고친 뒤 응답한다. 다른 요청이 먼저 바꿨으면 지금 저장된 주문을 그대로 돌려준다.
  async function move(res, order, from, fields, http = 200) {
    const saved = await orders.update(order.order_id, from, fields);
    res.status(saved ? http : 200).json({ order: saved ?? await orders.find(order.order_id), message: saved?.reason });
  }
  const addStep = (order, name, ok, text) => JSON.stringify([...order.steps, { name, ok, text }]);
  // 다른 요청이 발행(issue)이나 소각(redeem)을 맡고 있어서 claim 을 못 잡았을 때의 답.
  // 보통은 202 로 조금 뒤 다시 묻게 한다. 맡은 요청이 죽었으면 2분 뒤 claim 이 표시를 이어받아서 다시 보낸다.
  // 예전 방식 표시는 트랜잭션이 이미 나갔는지 알 수 없어서 이어받지 않는다. 계속 기다리게 하지 않고 문의로 안내한다.
  async function busy(res, order, kind) {
    if (!await orders.oldClaim(order.order_id, kind)) return res.status(202).json({ order });
    const what = kind === 'issue' ? '발행' : '소각';
    const message = `${what} 트랜잭션이 이미 나갔는지 서버가 확인할 수 없어서 멈춘 주문입니다. 두 번 ${what}하지 않도록 운영자가 체인을 보고 직접 처리합니다. ` +
      'GitHub 이슈(https://github.com/Andrewpark-hub/krws-charge-station/issues)에 주문번호를 알려 주세요.';
    res.status(409).json({ message, order });
  }

  // 체인에 트랜잭션을 보내는 일은 한 번에 하나씩 한다. 같은 지갑으로 동시에 보내면 nonce 가 겹쳐서 하나가 거절된다.
  // Vercel 은 함수가 여러 개 뜰 수 있어서 서버 메모리가 아니라 DB 에 잠금을 둔다(orders.lock).
  async function oneAtATime(work) {
    const token = await orders.lock();
    if (!token) throw new Error('다른 트랜잭션을 보내는 중입니다.');
    try {
      return await work();
    } finally {
      await orders.unlock(token);
    }
  }
  // 트랜잭션에 서명하고, 해시와 원문을 주문에 적은 다음에 보낸다. 적은 주문을 돌려준다.
  // 다른 요청이 먼저 상태를 바꿨으면 적지도 보내지도 않고 undefined 를 돌려준다.
  // 보낸 트랜잭션은 언제나 주문에 적혀 있으므로, 보내다가 오류가 나도 같은 주문으로 두 번 보내지 않는다.
  const signAndSend = (order, from, sign, fields) => oneAtATime(async () => {
    const tx = await sign();
    const saved = await orders.update(order.order_id, from, fields(tx));
    if (saved) await broadcast(chain, tx.raw);
    return saved;
  });
  // 결제 승인, 발행 확인, 소각 확인이 끝난 시각을 주문에 적을 때 쓴다
  const stamp = () => new Date().toISOString();

  // 바깥을 부른 결과를 잠깐 기억해 두고, 그 안에 온 요청에는 같은 결과를 준다.
  // 기억해 두는 것은 Promise 라서 같은 때 온 요청들은 호출 한 번을 같이 기다린다.
  const memory = new Map();
  function remember(key, ms, load) {
    const saved = memory.get(key);
    if (saved && Date.now() - saved.at <= ms) return saved.value;
    const value = load();
    memory.set(key, { at: Date.now(), value });
    return value;
  }

  // Vercel 은 public/index.html 을 /index.html 주소로만 내보내서 첫 주소를 그쪽으로 보낸다.
  app.get('/', (_req, res) => res.redirect('/index.html'));

  app.get('/api/config', async (_req, res) => res.json({
    mode, clientKey: mode === 'toss-test' ? ck : null, amounts, minAmount: MIN_AMOUNT, maxAmount: MAX_AMOUNT, unit: UNIT, personalLimit: personalLimit(env), dailyLimit: DAILY_LIMIT, normalReserve: RESERVE,
    user: chain.user.address, contract: chain.krws.target, chainId: Number((await prepare())[1].chainId),
    demoLocked: Boolean(env.DEMO_KEY), advisor: Boolean(claude), refundReasons: REFUND_REASONS,
  }));
  // 화면은 10초마다 체인 상태를 다시 묻는다. 그때는 5초 동안 기억해 둔 값을 줘서 RPC 를 덜 부른다.
  // 충전이나 환불 직후처럼 방금 바뀐 값을 봐야 할 때는 화면이 ?fresh=1 을 붙여서 새로 읽는다.
  // reporting 은 서버가 준비금 보고를 다시 보내고 블록을 기다리는 중인지다. 화면이 결제 버튼 위에 알린다.
  app.get('/api/status', async (req, res) => {
    if (req.query.fresh) memory.delete('status'); // 새로 읽은 값이 기억으로 남아야 곧 오는 보통 요청이 옛 값을 주지 않는다
    const now = await remember('status', 5000, () => readStatus(chain));
    res.json({ ...now, reporting: await reportIfOld(now) });
  });
  // 감사인의 준비금 보고는 컨트랙트 규칙상 하루만 유효하다. 아무도 다시 보고하지 않으면 다음 날 충전 버튼이 꺼진다(2026-12-17 배포 주소에서 있었던 일).
  // 그래서 마지막 보고가 20시간 넘게 지났고 준비금이 정상값이면 서버가 감사인 지갑(AUDITOR_PRIVATE_KEY)으로 같은 값을 다시 보고한다.
  // 시연용 스위치로 일부러 "부족하게 보고" 한 상태는 정상값이 아니라서 건드리지 않는다.
  // 여러 요청이 한꺼번에 와도 claimReport 를 잡은 요청 하나만 보낸다. 보내다 실패해도 상태 응답은 그대로 준다.
  async function reportIfOld(now) {
    if (now.time - now.reportedAt <= REPORT_AGAIN || now.reserve !== RESERVE) return false;
    try {
      if (await orders.claimReport()) {
        try {
          await orders.noteReport(await reportAgain(chain, RESERVE));
        } catch (error) {
          await orders.noteReport('failed'); // 10분 뒤에 다시 시도한다
          console.error('준비금 보고를 다시 보내지 못했습니다.', error.shortMessage || error.message);
        }
      }
      return await orders.reportPending();
    } catch (error) {
      console.error('준비금 다시 보고를 확인하지 못했습니다.', error.message);
      return false;
    }
  }
  // 오늘 내가 충전한 합계와 개인 하루 한도
  app.get('/api/today', async (req, res) => res.json({ used: await orders.todayTotal(req.user.id, mode), limit: personalLimit(env) }));
  // 내 내역. ?status=done|refund|fail 로 거르고 ?offset= 으로 다음 쪽을 읽는다. 첫 쪽에는 내 누적 합계도 붙인다.
  app.get('/api/orders', async (req, res) => {
    const options = { group: req.query.status, offset: Math.max(0, parseInt(req.query.offset) || 0) };
    const page = await orders.list(req.user.id, mode, options);
    if (options.offset) return res.json(page);
    res.json({ ...page, mine: { ...await orders.totals(req.user.id, mode), unsettled: await orders.unsettled(req.user.id, mode) } });
  });
  // 내 내역을 CSV 로 내려받는다. 필터는 같고 최근 1000건까지다.
  app.get('/api/orders.csv', async (req, res) => {
    const { orders: rows } = await orders.list(req.user.id, mode, { group: req.query.status, limit: 1000 });
    res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="krws-orders.csv"').send(ordersCsv(rows));
  });

  // 주문 만들기. 금액은 1,000원 단위로 1,000~100,000원이고, 이때 저장한 금액이 나중에 결제 금액과 비교하는 기준이 된다.
  app.post('/api/orders', async (req, res) => {
    // 약관에 동의하기 전에는 충전만 막는다. 환불, 탈퇴, 내역 보기는 동의하지 않아도 된다.
    if (await users.needsConsent(consentKey(req.user.id))) return res.status(403).json({ message: '이용약관과 개인정보 처리에 동의해야 충전할 수 있습니다. 새로고침하면 동의 화면이 나옵니다.' });
    const amount = req.body?.amount;
    // 주문 내용과 환불 조건을 확인하고 동의했다는 표시가 있어야 주문을 만든다. true 만 받는다.
    if (req.body?.agree !== true) return res.status(400).json({ message: '주문 내용과 환불 조건을 확인하고 결제에 동의해 주세요.' });
    if (!Number.isInteger(amount) || amount < MIN_AMOUNT || amount > MAX_AMOUNT || amount % UNIT !== 0) {
      return res.status(400).json({ message: `충전 금액은 ${won(MIN_AMOUNT)}에서 ${won(MAX_AMOUNT)}까지 ${won(UNIT)} 단위로 입력하세요.` });
    }
    const trial = req.body?.trial ?? null;
    if (trial !== null && !trials.includes(trial)) return res.status(400).json({ message: '체험할 예외를 확인하세요.' });
    // 금액 조작 체험은 결제를 1,000원으로 바꿔서 주문 금액과 다르게 만드는 것이다. 주문도 1,000원이면 같아져서 그냥 충전된다.
    if (trial === 'tamper' && amount <= 1000) return res.status(400).json({ message: '금액 조작 체험은 결제를 1,000원으로 바꾸는 것이라 2,000원 이상으로 주문하세요.' });
    // 탈퇴해서 회원 줄이 지워진 사람의 쿠키가 24시간 동안 남아 있을 수 있다. 아이디 회원(u_)은 회원이 아직 있는지 본다.
    if (req.user.id.startsWith('u_') && !await users.findById(req.user.id)) {
      signOut(res);
      return res.status(401).json({ message: '로그인이 필요합니다.' });
    }
    if (await users.leftOf(req.user.id)) return res.status(403).json({ message: '탈퇴를 신청한 계정이라 새로 충전할 수 없습니다. 남은 충전은 환불할 수 있습니다.' });
    const used = await orders.todayTotal(req.user.id, mode);
    if (used + amount > personalLimit(env)) {
      return res.status(400).json({ message: `하루 충전 한도 ${won(personalLimit(env))}를 넘습니다. 오늘 ${won(used)} 충전했습니다.` });
    }
    // 하루가 지나도록 결제하지 않은 주문은 지운다. 그리고 한 사람이 1분에 10건까지만 만들 수 있다.
    await orders.dropStale();
    if (await orders.recentCount(req.user.id) >= 10) return res.status(429).json({ message: '주문을 너무 많이 만들었습니다. 1분 뒤에 다시 시도하세요.' });
    const order = await orders.add('krws_' + randomBytes(12).toString('hex'), amount, mode, req.user.id, trial, POLICY_VERSION);
    res.status(201).json({ orderId: order.order_id, orderName: `KRWS ${amount.toLocaleString('ko-KR')}개 충전`, amount });
  });

  // 충전. 요청 한 번에 한 단계만 진행하고 주문을 돌려준다. 화면은 끝날 때까지 같은 요청을 다시 보낸다.
  // 블록 확인을 한 요청 안에서 오래 기다리지 않으려고 이렇게 나눴다.
  //   created → paid → issuing → issued     정상
  //   created → rejected                     결제 승인이 안 됨
  //   paid, issuing → failed → canceled      결제는 됐는데 발행 실패. 결제를 자동 취소
  app.post('/api/confirm', async (req, res) => {
    const order = await findOrder(req, res);
    if (!order) return;
    const id = order.order_id;

    // 1단계. 결제 승인
    if (order.status === 'created') {
      const { paymentKey, amount } = req.body;
      if (typeof paymentKey !== 'string' || !paymentKey || paymentKey.length > 200 || (mode === 'mock' && paymentKey !== 'mock_' + id)) {
        return res.status(400).json({ message: '결제 키를 확인하세요.', order });
      }
      // 금액 조작 확인 1. 결제창에서 넘어온 금액이 저장해 둔 주문 금액과 다르면 승인 요청을 하지 않는다.
      if (amount !== order.amount) {
        return res.status(400).json({ message: `주문 금액은 ${won(order.amount)}인데 결제 금액은 ${won(amount)}입니다. 승인하지 않았습니다.`, order });
      }
      // 개인 하루 한도 다시 확인. 결제 전 주문을 여러 개 만들어 둔 경우를 막는다. 돈이 나가기 전에 거절한다.
      const used = await orders.todayTotal(req.user.id, mode);
      if (used + order.amount > personalLimit(env)) {
        const reason = `하루 충전 한도 ${won(personalLimit(env))}를 넘어서 결제를 승인하지 않았습니다. 오늘 ${won(used)} 충전했고, 이 주문은 ${won(order.amount)}입니다. 결제는 되지 않았습니다.`;
        return move(res, order, 'created', { status: 'rejected', reason, steps: addStep(order, '하루 한도 확인', false, reason) }, 422);
      }
      const paid = await toss.confirm({ orderId: id, paymentKey, amount: order.amount });
      if (paid.outcome === 'pending') return res.status(503).json({ message: '승인 결과를 아직 확인하지 못했습니다.', order });
      if (paid.outcome === 'declined') {
        const reason = '결제 승인이 거절됐습니다.' + (paid.code ? ` (${paid.code})` : '');
        return move(res, order, 'created', { status: 'rejected', reason, steps: addStep(order, '결제 승인', false, reason) }, 422);
      }
      // 금액 조작 확인 2. 토스가 실제로 승인한 금액이 주문 금액과 다르면 발행하지 않고 결제를 취소한다.
      if (paid.totalAmount !== order.amount) {
        const reason = `토스가 승인한 금액 ${won(paid.totalAmount)}이 주문 금액 ${won(order.amount)}과 다릅니다.`;
        return move(res, order, 'created', { status: 'failed', payment_key: paymentKey, reason, steps: addStep(order, '결제 승인', false, reason) });
      }
      return move(res, order, 'created', { status: 'paid', payment_key: paymentKey, paid_at: stamp(), pay_method: paid.method, steps: addStep(order, '결제 승인', true, `${won(order.amount)} 승인`) });
    }

    // 2단계 준비금 확인, 3단계 발행 트랜잭션 보내기
    if (order.status === 'paid') {
      // 중복 발행 금지. krws_sent 표에 (주문번호, issue) 한 줄을 넣은 요청만 발행 트랜잭션을 보낸다.
      // 기본 키가 겹치면 넣지 못하므로 같은 주문으로 두 번 발행할 수 없다.
      // 다른 요청이 맡고 있으면 202 로 답해서 화면이 3초 뒤 다시 묻게 한다. 맡은 요청이 죽었으면 2분 뒤 이어받는다.
      if (!await orders.claim(id, 'issue')) return busy(res, order, 'issue');
      const fail = (name, reason) => move(res, order, 'paid', { status: 'failed', reason, steps: addStep(order, name, false, reason) });
      // 노드에 묻지 못했으면(시간 초과, 한도 초과 등) 아직 보낸 것이 없다. 결제를 취소하지 않고 표시를 풀어서 화면이 다시 보내게 한다.
      const retry = async () => {
        await orders.release(id, 'issue');
        res.status(202).json({ message: '체인에 요청하지 못했습니다. 잠시 뒤 다시 시도합니다.', order: await orders.find(id) });
      };
      // 체험 주문은 체인 상태를 바꾸지 않고 이 주문만 거절한 것처럼 끝낸다. 결제 취소는 아래 failed 단계에서 똑같이 한다.
      if (order.trial === 'reserve') return fail('준비금 확인', '[체험] ' + explain('NOT_ENOUGH_RESERVE'));
      let now;
      try { now = await readStatus(chain); } catch { return retry(); }
      // 감사인 보고가 하루 안의 것이어야 하고, 발행 뒤 총량이 준비금을 넘으면 안 된다.
      if (!now.reserveFresh) return fail('준비금 확인', explain('RESERVE_REPORT_OLD'));
      if (now.totalSupply + order.amount > now.reserve) return fail('준비금 확인', explain('NOT_ENOUGH_RESERVE'));
      order.steps.push({ name: '준비금 확인', ok: true, text: `준비금 ${short(now.reserve)}, 발행 뒤 총 발행량 ${(now.totalSupply + order.amount).toLocaleString('ko-KR')} KRWS` });
      // KYC 미등록, 한도 초과 체험이면 발행 트랜잭션을 보내지 않고 컨트랙트가 거절할 때와 같은 이유를 남긴다.
      if (order.trial === 'kyc') return fail('KRWS 발행', '[체험] ' + explain('NOT_VERIFIED'));
      if (order.trial === 'limit') return fail('KRWS 발행', '[체험] ' + explain('DAILY_LIMIT'));
      // 컨트랙트가 거절하면(KYC 안 됨, 하루 한도 초과 등) 서명할 때 가스를 계산하다가 오류가 난다. 트랜잭션은 나가지 않았다.
      let saved;
      try {
        saved = await signAndSend(order, 'paid', () => signIssue(chain, order.amount, id),
          tx => ({ status: 'issuing', issue_tx: tx.hash, issue_raw: tx.raw, balance_before: now.balance, steps: JSON.stringify(order.steps) }));
      } catch (error) {
        if (refused(error)) return fail('KRWS 발행', explain(error));
        return retry(); // 노드에 묻지 못했거나 잠금을 못 잡았다
      }
      return res.status(saved ? 202 : 200).json({ order: saved ?? await orders.find(id) });
    }

    // 3단계 블록 확인, 4단계 잔액 반영
    if (order.status === 'issuing') {
      const tx = await checkTx(chain, order.issue_tx);
      if (!tx) {
        // 아직 블록에 안 들어갔다. 보통은 화면이 조금 뒤 다시 묻는다.
        // 다만 이 트랜잭션의 nonce 를 다른 트랜잭션이 이미 썼으면 이 발행은 앞으로도 블록에 못 들어간다(chain.js dropped).
        // 그때는 결제 승인 뒤로 되돌리고 표시를 지워서, 다음 요청이 새로 서명해 보내게 한다.
        if (!await dropped(chain, order.issue_raw)) return res.status(202).json({ order });
        const steps = JSON.stringify(order.steps.slice(0, -1)); // 다시 하는 준비금 확인이 새로 붙는다
        // 되돌린 요청 하나만 표시를 지운다. 그 사이 다른 요청이 새 발행을 적었으면 해시가 달라서 되돌리지 않는다.
        const back = await orders.update(id, 'issuing', { status: 'paid', issue_tx: null, issue_raw: null, steps }, order.issue_tx);
        if (back) await orders.release(id, 'issue');
        console.error('발행 트랜잭션이 블록에 들어가지 못해서 다시 보냅니다.', id, order.issue_tx);
        return res.json({ order: back ?? await orders.find(id) });
      }
      if (!tx.ok) {
        const reason = '발행 트랜잭션이 블록에서 실패했습니다.';
        return move(res, order, 'issuing', { status: 'failed', reason, steps: addStep(order, 'KRWS 발행', false, reason) });
      }
      order.steps.push({ name: 'KRWS 발행', ok: true, text: `${order.amount.toLocaleString('ko-KR')} KRWS 발행, 블록 ${tx.block}` });
      order.steps.push({ name: '잔액 반영', ok: true, text: `${order.balance_before.toLocaleString('ko-KR')} → ${tx.balance.toLocaleString('ko-KR')} KRWS` });
      return move(res, order, 'issuing', { status: 'issued', issue_block: tx.block, issue_raw: null, balance_after: tx.balance, issued_at: stamp(), steps: JSON.stringify(order.steps) });
    }

    // 결제는 됐는데 발행에 실패한 주문. 결제를 취소한다.
    if (order.status === 'failed') {
      if (!(await toss.cancel(order, 'KRWS 발행 실패')).ok) return res.status(502).json({ message: '결제 취소를 아직 확인하지 못했습니다.', order });
      return move(res, order, 'failed', { status: 'canceled' });
    }

    // 여기까지 왔으면 이미 끝난 주문이다. 저장된 결과만 돌려주고 아무것도 다시 하지 않는다.
    res.json({ order, repeated: true });
  });

  // 시연용 "가맹점에서 쓰기". 실제 가맹점은 없다. 가맹점이 받은 KRWS 를 바로 원화로 바꿔 간(상환한) 것으로 치고,
  // 쓴 만큼의 KRWS 를 공용 지갑에서 태운다. 누가 어느 충전에서 얼마를 썼는지는 사용 장부(krws_spends)에 적는다.
  // 화면은 버튼을 누를 때 사용 번호(spendId)를 하나 만들어 보내고, 끝날 때까지 같은 요청을 다시 보낸다.
  // 같은 번호가 또 오면 새로 쓰지 않고 그 건이 블록에 들어갔는지만 본다. 그래서 두 번 눌러도 한 번만 쓴다.
  //   202 소각을 보냈고 블록 확인을 기다림 → 200 확인 끝

  // 보낸 사용 소각이 블록에 들어갔는지 본다. 들어갔으면 장부에 블록 번호를 적고(done), 아직이면 그대로 둔다(waiting).
  // 블록에 못 들어가게 됐거나 체인에서 실패했으면 KRWS 는 지갑에 그대로 있으니 장부에서 지운다(dropped).
  async function checkSpend(spend) {
    const tx = await checkTx(chain, spend.tx);
    if (!tx && !await dropped(chain, spend.raw)) return 'waiting';
    if (tx?.ok) {
      await orders.confirmSpend(spend.id, tx.block);
      return 'done';
    }
    await orders.dropSpend(spend.id);
    return 'dropped';
  }
  // 화면에 돌려주는 사용 한 건. 서명한 원문(raw)과 회원 번호는 빼고 준다.
  const shown = spend => ({ id: spend.id, amount: spend.amount, tx: spend.tx, block: spend.block, at: spend.at });
  // 내 남은 KRWS(환불하지 않은 충전에서 쓰고 남은 합계)와 최근에 쓴 내역
  app.get('/api/spends', async (req, res) => {
    const mine = await orders.spendable(req.user.id, mode);
    res.json({ left: mine.reduce((sum, one) => sum + one.left, 0), unit: UNIT, spends: await orders.spends(req.user.id, mode) });
  });
  app.post('/api/spend', async (req, res) => {
    const { spendId, amount } = req.body ?? {};
    // 사용 번호는 트랜잭션 data 끝에도 붙는다. 정해 둔 모양만 받는다.
    if (typeof spendId !== 'string' || !/^spend_[0-9a-f]{24}$/.test(spendId)) return res.status(400).json({ message: '사용 번호를 확인하세요.' });
    const spend = await orders.findSpend(spendId);
    if (spend && spend.kakao_id !== req.user.id) return res.status(400).json({ message: '사용 번호를 확인하세요.' });

    // 1. 처음 온 번호면 남은 금액을 확인하고 소각 트랜잭션을 보낸다.
    if (!spend) {
      if (!Number.isInteger(amount) || amount < UNIT || amount % UNIT !== 0) return res.status(400).json({ message: `쓸 금액은 ${won(UNIT)} 단위로 입력하세요.` });
      if (await users.leftOf(req.user.id)) return res.status(403).json({ message: '탈퇴를 신청한 계정이라 KRWS 를 쓸 수 없습니다. 남은 충전은 환불할 수 있습니다.' });
      let lacking; // 남은 KRWS 가 모자라면 그때 남아 있던 금액
      try {
        // 남은 금액을 세고 장부에 적는 일은 체인 잠금 안에서 한다. 환불도 같은 잠금 안에서 금액을 정하므로,
        // 쓰기와 환불이 동시에 와도 같은 KRWS 를 두 번 세지 않는다.
        await oneAtATime(async () => {
          if (await orders.findSpend(spendId)) return; // 잠금을 기다리는 사이에 같은 번호의 요청이 먼저 적었다
          const mine = await orders.spendable(req.user.id, mode);
          const left = mine.reduce((sum, one) => sum + one.left, 0);
          if (amount > left) {
            lacking = left;
            return;
          }
          // 소각 트랜잭션에 서명하고, 장부에 먼저 적은 다음에 보낸다(환불의 소각과 같은 순서).
          const tx = await signRedeem(chain, amount, spendId);
          await orders.addSpend(spendId, req.user.id, tx, split(mine, amount));
          await broadcast(chain, tx.raw);
        });
      } catch (error) {
        // 컨트랙트가 거절하면(KYC 해제, 공용 지갑 잔액 부족 등) 서명 전에 오류가 난다. 장부에는 아무것도 적지 않았다.
        if (refused(error)) return res.status(422).json({ message: 'KRWS 를 쓰지 못했습니다. ' + explain(error) });
        return res.status(503).json({ message: '체인에 요청하지 못했습니다. 잠시 뒤 다시 시도하세요.' });
      }
      if (lacking !== undefined) return res.status(400).json({ message: `남은 KRWS 는 ${lacking.toLocaleString('ko-KR')}개라서 ${amount.toLocaleString('ko-KR')}개를 쓸 수 없어요.` });
      return res.status(202).json({ spend: shown(await orders.findSpend(spendId)) });
    }

    // 2. 이미 보낸 번호면 소각이 블록에 들어갔는지 확인한다. 끝난 것은 저장된 결과만 돌려준다.
    const state = spend.block ? 'done' : await checkSpend(spend);
    if (state === 'dropped') return res.status(422).json({ message: 'KRWS 를 쓰지 못했습니다. 남은 KRWS 는 그대로입니다. 다시 시도해 주세요.' });
    res.status(state === 'done' ? 200 : 202).json({ spend: shown(await orders.findSpend(spendId)) });
  });

  // 환불. 소각 → 블록 확인 → 결제 취소 순서로만 간다. 앞 단계가 끝난 주문만 다음 단계로 넘어간다.
  //   issued → redeeming → burned → refunded
  //   burned → refund_stuck      토스가 다시 보내도 안 되는 오류로 취소를 거절함. 사람이 직접 처리한다
  // 환불 금액은 요청에서 받지 않는다. 그 충전에서 쓰고 남은 금액(주문 금액 - 사용 장부에 적힌 금액)을 서버가 세어
  // 환불을 시작할 때 주문의 refund_amount 에 적고, 그만큼만 소각하고 그만큼만 결제를 취소한다. 한 주문에 환불은 한 번이다.
  const ask = `GitHub 이슈(https://github.com/Andrewpark-hub/krws-charge-station/issues)에 제목 "[환불] 주문번호" 로 알려 주세요.`;
  // 환불할 수 없는 주문 상태와 그 이유
  const notRefundable = {
    created: '아직 결제하지 않은 주문이라 환불할 것이 없습니다.',
    paid: '아직 충전이 끝나지 않은 주문입니다. 충전이 끝난 뒤에 환불할 수 있습니다.',
    issuing: '아직 충전이 끝나지 않은 주문입니다. 충전이 끝난 뒤에 환불할 수 있습니다.',
    failed: '발행에 실패한 주문이라 결제를 자동으로 취소하고 있습니다. 따로 환불하지 않아도 됩니다.',
    canceled: '발행에 실패해서 결제를 이미 취소한 주문입니다. 환불할 것이 없습니다.',
    rejected: '결제가 승인되지 않은 주문이라 환불할 것이 없습니다.',
  };
  app.post('/api/refund', async (req, res) => {
    const order = await findOrder(req, res);
    if (!order) return;
    const id = order.order_id;
    // 환불 사유는 고르지 않아도 된다. 정해진 사유가 아닌 값이 오면 사유 없이 환불한다.
    const refundReason = REFUND_REASONS.includes(req.body?.reason) ? req.body.reason : null;

    // 1. 사용자가 KRWS 를 태우는 트랜잭션을 보낸다. 주문 하나에 한 번만 보낸다.
    if (order.status === 'issued') {
      // 이 충전에서 뺀 사용 가운데 소각이 아직 블록 확인 전인 것이 있으면 그것부터 끝낸다.
      // 확인 전에 환불 금액을 정하면, 그 사용이 실패해서 지갑에 남은 KRWS 를 나중에 돌려줄 수 없다(환불은 한 번뿐이다).
      for (const spend of await orders.waitingSpends(id)) {
        if (await checkSpend(spend) === 'waiting') return res.status(202).json({ message: '방금 쓴 KRWS 의 소각이 블록에 들어가기를 기다리고 있습니다.', order });
      }
      // 환불 금액은 이 충전에서 쓰고 남은 만큼이다.
      const amount = order.amount - await orders.spentOf(id);
      if (amount === 0) return res.status(409).json({ message: '이 충전은 모두 사용했어요. 환불할 KRWS 가 남아 있지 않습니다.', order });
      // 소각은 되돌릴 수 없다. 태운 뒤에 결제를 못 돌려주는 일이 없게, 먼저 토스 결제를 조회해서 이 금액을 취소할 수 있는지 본다.
      const check = await toss.check({ ...order, refund_amount: amount });
      if (check.unknown) return res.status(503).json({ message: '토스 결제 상태를 확인하지 못해서 소각하지 않았습니다. 잠시 뒤 다시 시도하세요.', order });
      if (!check.ok) return res.status(422).json({ message: `결제를 취소할 수 없어서 KRWS 를 소각하지 않았습니다. ${check.reason} ${ask}`, order });
      if (!await orders.claim(id, 'redeem')) return busy(res, order, 'redeem');
      let saved;
      try {
        saved = await signAndSend(order, 'issued', async () => {
          // 잠금을 잡은 뒤에 한 번 더 센다. 토스를 확인하는 사이에 이 충전에서 KRWS 를 더 썼으면 금액이 달라진다.
          // 그때는 보내지 않고 오류를 내서, 화면이 다시 보낼 때 새 금액으로 처음부터 하게 한다.
          if (order.amount - await orders.spentOf(id) !== amount) throw new Error('환불 금액이 바뀌었습니다.');
          return signRedeem(chain, amount, id);
        }, tx => ({ status: 'redeeming', redeem_tx: tx.hash, redeem_raw: tx.raw, refund_amount: amount, refund_requested_at: stamp(), refund_reason: refundReason }));
      } catch (error) {
        // 태우지 못했으면 결제도 취소하지 않는다. 나중에 다시 시도할 수 있게 표시를 지운다.
        await orders.release(id, 'redeem');
        if (refused(error)) return res.status(422).json({ message: '소각하지 못해서 결제를 취소하지 않았습니다. ' + explain(error), order });
        // 노드에 묻지 못했거나 환불 금액이 바뀌었으면 보낸 것이 없으니 화면이 다시 보내게 한다
        return res.status(202).json({ message: '체인에 요청하지 못했습니다. 잠시 뒤 다시 시도합니다.', order });
      }
      return res.status(saved ? 202 : 200).json({ order: saved ?? await orders.find(id) });
    }

    // 2. 소각이 블록에 들어갔는지, 영수증에 이 주문 환불 금액만큼의 RedeemRequested 이벤트가 있는지 확인한다.
    // 화면이 묻기를 멈춰서 여기에 남은 주문도 같은 요청을 다시 보내면 이어서 끝난다.
    if (order.status === 'redeeming') {
      const amount = refundAmountOf(order);
      const tx = await checkTx(chain, order.redeem_tx);
      // 아직 블록에 안 들어갔다. 발행과 같이, nonce 를 다른 트랜잭션이 써서 못 들어가게 된 소각만 아래에서 되돌린다.
      // 소각을 보낸 지 10분이 넘었으면 늦어지고 있다고 알린다. 다시 보내는 일은 dropped 가 그대로 한다.
      if (!tx && !await dropped(chain, order.redeem_raw)) {
        const late = Date.now() - new Date(order.refund_requested_at ?? order.created_at).getTime() > LATE_BURN;
        return res.status(202).json({ order, ...(late && { message: `소각이 늦어지고 있습니다. 계속 안 되면 ${ask}` }) });
      }
      if (!tx || !tx.ok || tx.redeemed !== amount) {
        // 되돌린 요청 하나만 표시를 지운다. 그 사이 다른 요청이 새 소각을 적었으면 해시가 달라서 되돌리지 않는다.
        // 환불 금액도 지운다. 다시 환불할 때 그때 남은 금액으로 새로 센다.
        if (await orders.update(id, 'redeeming', { status: 'issued', redeem_tx: null, redeem_raw: null, refund_amount: null }, order.redeem_tx)) await orders.release(id, 'redeem');
        return res.status(422).json({ message: '소각이 확인되지 않아서 결제를 취소하지 않았습니다.', order: await orders.find(id) });
      }
      return move(res, order, 'redeeming', { status: 'burned', redeem_block: tx.block, redeem_raw: null, burned_at: stamp() });
    }

    // 3. 소각이 확인된 주문만 결제를 취소한다.
    if (order.status === 'burned') {
      const result = await toss.cancel(order, cancelReasonOf(order));
      if (result.ok) return move(res, order, 'burned', { status: 'refunded', refunded_at: stamp() });
      // 다시 보내도 안 되는 오류면 멈추고 문의로 안내한다. 화면은 4xx 를 받으면 다시 보내지 않는다.
      if (result.stuck) {
        const reason = `KRWS 는 소각됐지만 토스가 결제 취소를 거절했습니다(${result.code}). 운영자가 직접 환불해 드려야 합니다. ${ask}`;
        return move(res, order, 'burned', { status: 'refund_stuck', reason }, 409);
      }
      // 응답을 못 받았거나 잠깐 난 오류. 화면이 조금 뒤 다시 보낸다.
      return res.status(502).json({ message: '소각은 끝났고 결제 취소를 아직 확인하지 못했습니다.' + (result.code ? ` (${result.code})` : ''), order });
    }

    // 4. 토스가 취소를 거절해서 멈춘 주문. 운영자가 토스 콘솔에서 직접 취소했으면 조회로 확인하고 refunded 로 맞춘다.
    // 취소를 다시 요청하지는 않는다. 아직 취소되지 않았으면 같은 안내를 준다.
    if (order.status === 'refund_stuck') {
      if ((await toss.lookup(order)).canceled) {
        return move(res, order, 'refund_stuck', { status: 'refunded', refunded_at: stamp(), reason: '토스가 거절했던 결제 취소를 운영자가 직접 처리했고, 조회로 확인했습니다.' });
      }
      return res.status(409).json({ message: order.reason, order });
    }

    // 진짜로 끝난 환불만 같은 결과를 돌려준다. 아무것도 다시 하지 않는다.
    if (order.status === 'refunded') return res.json({ order, repeated: true });
    res.status(409).json({ message: notRefundable[order.status] || '환불할 수 없는 주문입니다.', order });
  });

  // KRWS 도우미에게 묻기. 대화는 화면이 들고 있다가 최근 것만 같이 보낸다.
  app.post('/api/advisor', async (req, res) => {
    if (!claude) return res.status(503).json({ message: 'ANTHROPIC_API_KEY 가 없어서 도우미를 쓸 수 없습니다.' });
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-10) : [];
    const valid = history.length > 0 && history.length % 2 === 1 && history.every((turn, i) =>
      turn?.role === (i % 2 === 0 ? 'user' : 'assistant') && typeof turn.text === 'string' && turn.text.trim() && turn.text.length <= 2000);
    if (!valid) return res.status(400).json({ message: '질문을 확인하세요.' });
    if (history.at(-1).text.length > 500) return res.status(400).json({ message: '질문은 500자 안으로 써 주세요.' });
    // 공개 주소라 API 사용료가 너무 나가지 않게 한 사람의 하루 횟수와 모든 사람의 하루 합계를 정해 둔다.
    const { mine, total } = await orders.countQuestions(req.user.id);
    if (mine >= questionLimit) {
      return res.status(429).json({ message: `도우미는 한 사람이 하루 ${questionLimit}번까지 쓸 수 있습니다. 내일 다시 물어봐 주세요.` });
    }
    if (total >= totalQuestionLimit) {
      return res.status(429).json({ message: '오늘은 도우미를 쓰는 사람이 많아 질문을 더 받지 못합니다. 내일 다시 물어봐 주세요.' });
    }
    await orders.addQuestion(req.user.id);
    let status = null;
    try { status = await readStatus(chain); } catch {} // 체인을 못 읽어도 개념 질문에는 답한다
    try {
      res.json({ answer: await askAdvisor(claude, history, status) });
    } catch (error) {
      console.error('도우미 오류', error.status, error.message);
      res.status(502).json({ message: '도우미가 답하지 못했습니다. 잠시 뒤 다시 물어봐 주세요.' });
    }
  });

  // 오늘 남은 질문 수. 질문하지 않고 세기만 한다.
  app.get('/api/advisor/left', async (req, res) => {
    res.json({ left: Math.max(0, questionLimit - await orders.askedToday(req.user.id)), limit: questionLimit });
  });

  // 참고 시세. 빗썸 현재가를 15초 동안 기억한다.
  // 실패한 결과(null)도 15초 동안 기억한다. 거래소가 느릴 때 요청마다 3초씩 기다리지 않게 하려는 것이다.
  // 이 숫자는 화면에 보여 주기만 하고 충전 금액 계산에는 쓰지 않는다.
  app.get('/api/prices', async (_req, res) => {
    const prices = await remember('prices', 15000, () => readPrices(fetchImpl));
    if (!prices) return res.status(502).json({ message: '지금은 시세를 불러올 수 없어요.' });
    res.json({ prices });
  });

  // 차트에 쓰는 캔들. 종목과 봉 단위마다 따로 기억한다. 분봉은 10초, 일봉은 60초.
  app.get('/api/candles', async (req, res) => {
    const { market, unit } = req.query;
    if (!markets.includes(market) || !Object.hasOwn(units, unit)) return res.status(400).json({ message: '종목과 봉 단위를 확인하세요.' });
    const candles = await remember(`candles ${market} ${unit}`, unit === 'day' ? 60000 : 10000, () => readCandles(fetchImpl, market, unit));
    if (!candles) return res.status(502).json({ message: '지금은 차트를 불러올 수 없어요.' });
    res.json({ candles });
  });

  // 최근 충전과 환불, 발행량 차트, 예상 도착 시간, 서버 시계. 화면이 5초마다 묻는다.
  // DB 는 5초에 한 번만 읽는다. 누가 충전했는지는 주지 않고 시각과 금액만 준다.
  // 기록이 쌓여도 응답이 커지지 않게 가장 최근 200건만 준다. total 은 200건을 넘는 옛 기록까지 합친 DB 의 발행량이다.
  const activityLimit = Number(env.ACTIVITY_LIMIT || 200);
  const readActivity = () => remember('activity', 5000, () => orders.activity(mode, activityLimit));
  // 충전, 환불, 사용이 끝난 직후에는 화면이 ?fresh=1 을 붙여서 5초 기억을 건너뛰고 새로 읽는다.
  app.get('/api/activity', async (req, res) => {
    if (req.query.fresh) memory.delete('activity'); // status 와 같은 이유
    const { changes, arrival, issued, burned } = await readActivity();
    // 발행(+)과 소각(-)을 시간 순서로 더해 가며 그때그때의 누적 발행량을 만든다.
    // 잘려 나간 옛 기록의 합에서 시작해야 마지막 값이 DB 전체 합계와 같아진다.
    const total = issued - burned;
    let running = total - changes.reduce((sum, change) => sum + change.amount, 0);
    const supply = changes.map(change => ({ at: change.at, amount: change.amount, kind: change.kind, total: running += change.amount }));
    res.json({ now: Date.now(), supply, arrival, total });
  });

  // 운영 상태 화면(status.html). 체인의 준비금, 발행량, 감사 보고 시각, 두 지갑의 ETH 잔액과 DB 의 누적 발행과 소각을 한꺼번에 준다.
  app.get('/api/ops', async (_req, res) => {
    // 지갑 잔액과 DB 합계를 같은 순간에 읽어 대조하려고 한 묶음으로 캐시한다
    const [{ reconcile, ...ops }, { issued, burned }] = await Promise.all([
      remember('ops', 5000, async () => { const [read, reconcile] = await Promise.all([readOps(chain), orders.reconcile(mode)]); return { ...read, reconcile }; }),
      readActivity()]);
    res.json({ ...ops, db: { issued, burned }, reconcile: { ...reconcile, wallet: ops.balance }, chainId: Number((await prepare())[1].chainId) });
  });

  // 일별 충전과 환불 금액, 하루 발행 한도. 차트의 보기 전환이 쓴다. 금액만 주고 누구 것인지는 주지 않는다.
  // days 는 한국 날짜 기준(막대용), limitDays 는 컨트랙트 한도가 바뀌는 UTC 날짜 기준(한국 시각 오전 9시에 바뀐다)
  app.get('/api/daily', async (_req, res) => {
    const [days, limitDays] = await remember('daily', 5000, () => Promise.all([orders.daily(mode), orders.daily(mode, 'UTC')]));
    res.json({ limit: DAILY_LIMIT, days, limitDays });
  });

  // 시연용 스위치. DEMO_KEY 를 정해 두면 그 값을 아는 사람만 누를 수 있다.
  app.post('/api/demo', async (req, res) => {
    if (env.DEMO_KEY && req.body?.key !== env.DEMO_KEY) return res.status(403).json({ message: '시연용 스위치를 쓸 수 없는 주소입니다.' });
    try {
      // 충전과 같은 발행사 지갑을 쓰므로 같은 잠금 안에서 보낸다
      res.json({ hash: await oneAtATime(() => demoSwitch(chain, req.body?.name)) });
    } catch (error) {
      res.status(400).json({ message: error.code ? explain(error) : error.message });
    }
  });
  // 스위치가 보낸 트랜잭션이 블록에 들어갔는지(done), 들어가서 성공했는지(ok).
  // 영수증이 있어도 status 가 0 이면 체인에서 실패한 트랜잭션이다. 그때는 체인 상태가 바뀌지 않았다.
  app.get('/api/tx/:hash', async (req, res) => {
    if (!/^0x[0-9a-f]{64}$/.test(req.params.hash)) return res.status(400).json({ message: '트랜잭션 해시를 확인하세요.' });
    const receipt = await chain.provider.getTransactionReceipt(req.params.hash);
    res.json({ done: Boolean(receipt), ok: receipt?.status === 1 });
  });

  app.use((err, _req, res, _next) => {
    const bad = err.type === 'entity.parse.failed' || err.type === 'entity.too.large';
    res.status(bad ? 400 : 503).json({ message: bad ? '요청 형식을 확인하세요.' : '서버나 체인에 문제가 있습니다. 잠시 뒤 다시 시도하세요.' });
  });
  return app;
}
