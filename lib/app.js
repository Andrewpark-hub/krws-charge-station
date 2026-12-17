import express from 'express';
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { confirmToss, cancelToss } from '../toss.js';
import { sealSession, readSession, kakaoLoginUrl, kakaoUser } from '../auth.js';
import { openOrders } from '../orders.js';
import { openUsers } from '../users.js';
import { accountRoutes } from '../account.js';
import { makeAdvisor, askAdvisor } from '../advisor.js';
import { readPrices, markets } from '../prices.js';
import { readCandles, units } from '../candles.js';
import { connect, readStatus, signIssue, signRedeem, broadcast, checkTx, dropped, demoSwitch, explain, refused, DAILY_LIMIT, RESERVE } from '../chain.js';

const amounts = [10000, 30000, 50000];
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
  if (!db && !env.DATABASE_URL) throw new Error('DATABASE_URL 이 없습니다. Vercel 프로젝트에 Postgres(Neon)를 붙이세요.');

  const chain = given ?? connect(env); // 테스트는 트랜잭션 보내기를 바꿔 끼우려고 직접 넘긴다
  // KRWS 도우미(Claude). ANTHROPIC_API_KEY 가 없으면 도우미만 꺼진다.
  const claude = advisor ?? makeAdvisor(env.ANTHROPIC_API_KEY);
  const questionLimit = Number(env.ADVISOR_DAILY_LIMIT || 20);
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

  // 모의 결제에서는 토스 서버를 부르지 않는다. 승인과 취소가 바로 성공한 것으로 본다.
  const toss = mode === 'mock'
    ? { confirm: async input => ({ outcome: 'paid', totalAmount: input.amount }), cancel: async () => true }
    : { confirm: input => confirmToss(input, sk, fetchImpl), cancel: (order, why) => cancelToss(order, why, sk, fetchImpl) };

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4kb' }));
  app.use('/api', async (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    await prepare();
    next();
  });

  // 로그인. 로그인한 사람은 서명된 쿠키(krws_session)로 기억한다.
  const cookie = { httpOnly: true, sameSite: 'lax', secure: Boolean(env.VERCEL), path: '/' };
  const cookieOf = (req, name) => (req.headers.cookie || '').split('; ').find(pair => pair.startsWith(name + '='))?.slice(name.length + 1);
  const userOf = req => readSession(cookieOf(req, 'krws_session'), env.SESSION_SECRET);
  const signIn = (res, user) => res.cookie('krws_session', sealSession(user, env.SESSION_SECRET), cookie);
  const signOut = res => res.clearCookie('krws_session', cookie);

  // left 는 탈퇴를 신청한 사람인지다. 그런 사람은 새로 충전할 수 없고 남은 충전을 환불만 할 수 있다.
  app.get('/api/me', async (req, res) => {
    const user = userOf(req);
    res.json({ user: user && { nickname: user.nickname }, kakao, left: Boolean(user && await users.leftOf(user.id)) });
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
  app.post('/api/auth/logout', (_req, res) => {
    signOut(res);
    res.json({});
  });
  // 아이디로 가입하고 로그인하는 주소들 (account.js)
  // DB 가 있는 곳. Neon 주소에는 ep-이름.us-east-1.aws.neon.tech 처럼 지역이 들어 있다. 내 정보 화면에 보여 준다.
  const region = /\.([a-z0-9-]+)\.(aws|azure)\.neon\.tech/.exec(env.DATABASE_URL || '');
  const place = db ? '이 컴퓨터' : region ? `Neon ${region[2]}-${region[1]}` : '확인하지 못함';
  app.use('/api', accountRoutes({ users, orders, signIn, signOut, userOf, place, mode }));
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
    mode, clientKey: mode === 'toss-test' ? ck : null, amounts, dailyLimit: DAILY_LIMIT, normalReserve: RESERVE,
    user: chain.user.address, contract: chain.krws.target, chainId: Number((await prepare())[1].chainId),
    demoLocked: Boolean(env.DEMO_KEY), advisor: Boolean(claude),
  }));
  // 화면은 10초마다 체인 상태를 다시 묻는다. 그때는 5초 동안 기억해 둔 값을 줘서 RPC 를 덜 부른다.
  // 충전이나 환불 직후처럼 방금 바뀐 값을 봐야 할 때는 화면이 ?fresh=1 을 붙여서 새로 읽는다.
  app.get('/api/status', async (req, res) => res.json(req.query.fresh ? await readStatus(chain) : await remember('status', 5000, () => readStatus(chain))));
  app.get('/api/orders', async (req, res) => res.json({ orders: await orders.list(req.user.id, mode) }));

  // 주문 만들기. 금액은 서버가 정한 세 가지뿐이고, 이때 저장한 금액이 나중에 결제 금액과 비교하는 기준이 된다.
  app.post('/api/orders', async (req, res) => {
    const amount = req.body?.amount;
    if (!amounts.includes(amount)) return res.status(400).json({ message: '충전 금액은 1만, 3만, 5만 원 중에서 고르세요.' });
    if (await users.leftOf(req.user.id)) return res.status(403).json({ message: '탈퇴를 신청한 계정이라 새로 충전할 수 없습니다. 남은 충전은 환불할 수 있습니다.' });
    const order = await orders.add('krws_' + randomBytes(12).toString('hex'), amount, mode, req.user.id);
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
      return move(res, order, 'created', { status: 'paid', payment_key: paymentKey, paid_at: stamp(), steps: addStep(order, '결제 승인', true, `${won(order.amount)} 승인`) });
    }

    // 2단계 준비금 확인, 3단계 발행 트랜잭션 보내기
    if (order.status === 'paid') {
      // 중복 발행 금지. krws_sent 표에 (주문번호, issue) 한 줄을 넣은 요청만 발행 트랜잭션을 보낸다.
      // 기본 키가 겹치면 넣지 못하므로 같은 주문으로 두 번 발행할 수 없다.
      // 다른 요청이 맡고 있으면 202 로 답해서 화면이 3초 뒤 다시 묻게 한다. 맡은 요청이 죽었으면 2분 뒤 이어받는다.
      if (!await orders.claim(id, 'issue')) return res.status(202).json({ order });
      const fail = (name, reason) => move(res, order, 'paid', { status: 'failed', reason, steps: addStep(order, name, false, reason) });
      // 노드에 묻지 못했으면(시간 초과, 한도 초과 등) 아직 보낸 것이 없다. 결제를 취소하지 않고 표시를 풀어서 화면이 다시 보내게 한다.
      const retry = async () => {
        await orders.release(id, 'issue');
        res.status(202).json({ message: '체인에 요청하지 못했습니다. 잠시 뒤 다시 시도합니다.', order: await orders.find(id) });
      };
      let now;
      try { now = await readStatus(chain); } catch { return retry(); }
      // 감사인 보고가 하루 안의 것이어야 하고, 발행 뒤 총량이 준비금을 넘으면 안 된다.
      if (!now.reserveFresh) return fail('준비금 확인', explain('RESERVE_REPORT_OLD'));
      if (now.totalSupply + order.amount > now.reserve) return fail('준비금 확인', explain('NOT_ENOUGH_RESERVE'));
      order.steps.push({ name: '준비금 확인', ok: true, text: `준비금 ${short(now.reserve)}, 발행 뒤 총 발행량 ${(now.totalSupply + order.amount).toLocaleString('ko-KR')} KRWS` });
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
      if (!await toss.cancel(order, 'KRWS 발행 실패')) return res.status(502).json({ message: '결제 취소를 아직 확인하지 못했습니다.', order });
      return move(res, order, 'failed', { status: 'canceled' });
    }

    // 여기까지 왔으면 이미 끝난 주문이다. 저장된 결과만 돌려주고 아무것도 다시 하지 않는다.
    res.json({ order, repeated: true });
  });

  // 환불. 소각 → 블록 확인 → 결제 취소 순서로만 간다. 앞 단계가 끝난 주문만 다음 단계로 넘어간다.
  //   issued → redeeming → burned → refunded
  app.post('/api/refund', async (req, res) => {
    const order = await findOrder(req, res);
    if (!order) return;
    const id = order.order_id;

    // 1. 사용자가 KRWS 를 태우는 트랜잭션을 보낸다. 주문 하나에 한 번만 보낸다.
    if (order.status === 'issued') {
      if (!await orders.claim(id, 'redeem')) return res.status(202).json({ order });
      let saved;
      try {
        saved = await signAndSend(order, 'issued', () => signRedeem(chain, order.amount, id),
          tx => ({ status: 'redeeming', redeem_tx: tx.hash, redeem_raw: tx.raw }));
      } catch (error) {
        // 태우지 못했으면 결제도 취소하지 않는다. 나중에 다시 시도할 수 있게 표시를 지운다.
        await orders.release(id, 'redeem');
        if (refused(error)) return res.status(422).json({ message: '소각하지 못해서 결제를 취소하지 않았습니다. ' + explain(error), order });
        // 노드에 묻지 못했으면 보낸 것이 없으니 화면이 다시 보내게 한다
        return res.status(202).json({ message: '체인에 요청하지 못했습니다. 잠시 뒤 다시 시도합니다.', order });
      }
      return res.status(saved ? 202 : 200).json({ order: saved ?? await orders.find(id) });
    }

    // 2. 소각이 블록에 들어갔는지, 영수증에 이 주문 수량의 RedeemRequested 이벤트가 있는지 확인한다.
    // 화면이 묻기를 멈춰서 여기에 남은 주문도 같은 요청을 다시 보내면 이어서 끝난다.
    if (order.status === 'redeeming') {
      const tx = await checkTx(chain, order.redeem_tx);
      // 아직 블록에 안 들어갔다. 발행과 같이, nonce 를 다른 트랜잭션이 써서 못 들어가게 된 소각만 아래에서 되돌린다.
      if (!tx && !await dropped(chain, order.redeem_raw)) return res.status(202).json({ order });
      if (!tx || !tx.ok || tx.redeemed !== order.amount) {
        // 되돌린 요청 하나만 표시를 지운다. 그 사이 다른 요청이 새 소각을 적었으면 해시가 달라서 되돌리지 않는다.
        if (await orders.update(id, 'redeeming', { status: 'issued', redeem_tx: null, redeem_raw: null }, order.redeem_tx)) await orders.release(id, 'redeem');
        return res.status(422).json({ message: '소각이 확인되지 않아서 결제를 취소하지 않았습니다.', order: await orders.find(id) });
      }
      return move(res, order, 'redeeming', { status: 'burned', redeem_block: tx.block, redeem_raw: null, burned_at: stamp() });
    }

    // 3. 소각이 확인된 주문만 결제를 취소한다.
    if (order.status === 'burned') {
      if (!await toss.cancel(order, '고객 환불 요청')) return res.status(502).json({ message: '소각은 끝났고 결제 취소를 아직 확인하지 못했습니다.', order });
      return move(res, order, 'burned', { status: 'refunded' });
    }

    res.json({ order, repeated: true });
  });

  // KRWS 도우미에게 묻기. 대화는 화면이 들고 있다가 최근 것만 같이 보낸다.
  app.post('/api/advisor', async (req, res) => {
    if (!claude) return res.status(503).json({ message: 'ANTHROPIC_API_KEY 가 없어서 도우미를 쓸 수 없습니다.' });
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-10) : [];
    const valid = history.length > 0 && history.length % 2 === 1 && history.every((turn, i) =>
      turn?.role === (i % 2 === 0 ? 'user' : 'assistant') && typeof turn.text === 'string' && turn.text.trim() && turn.text.length <= 2000);
    if (!valid) return res.status(400).json({ message: '질문을 확인하세요.' });
    if (history.at(-1).text.length > 500) return res.status(400).json({ message: '질문은 500자 안으로 써 주세요.' });
    // 공개 주소라 API 사용료가 너무 나가지 않게 한 사람이 하루에 물을 수 있는 횟수를 정해 둔다.
    if (await orders.countQuestion(req.user.id) > questionLimit) {
      return res.status(429).json({ message: `도우미는 하루 ${questionLimit}번까지 쓸 수 있습니다. 내일 다시 물어봐 주세요.` });
    }
    let status = null;
    try { status = await readStatus(chain); } catch {} // 체인을 못 읽어도 개념 질문에는 답한다
    try {
      res.json({ answer: await askAdvisor(claude, history, status) });
    } catch (error) {
      console.error('도우미 오류', error.status, error.message);
      res.status(502).json({ message: '도우미가 답하지 못했습니다. 잠시 뒤 다시 물어봐 주세요.' });
    }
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
  app.get('/api/activity', async (_req, res) => {
    const { changes, arrival } = await remember('activity', 5000, () => orders.activity(mode));
    // 발행(+)과 소각(-)을 시간 순서로 더해 가며 그때그때의 누적 발행량을 만든다
    let total = 0;
    const supply = changes.map(change => ({ at: change.at, amount: change.amount, total: total += change.amount }));
    res.json({ now: Date.now(), supply, arrival });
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
