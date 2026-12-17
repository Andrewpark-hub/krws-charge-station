// 회원가입, 아이디 로그인, 비밀번호 다시 정하기, 내 정보, 탈퇴.
// 개인정보 보호법에서 확인해서 반영한 내용은 README 의 "회원가입과 개인정보" 에 적었다.
import express from 'express';
import { randomBytes } from 'node:crypto';
import { hashSecret, checkSecret, newRecoveryCode, plainCode } from './auth.js';
import { LOCK_AFTER, SIGNUP_PER_IP, CONSENT_ITEMS, consentKey, loginKind } from './users.js';

const idRule = /^[a-z0-9_]{4,20}$/;
// 비밀번호는 10자에서 72자까지이고 영문과 숫자가 모두 들어 있어야 한다. 아이디와 같으면 안 된다.
const goodPassword = (password, loginId) => typeof password === 'string' && password.length >= 10 && password.length <= 72
  && /[A-Za-z]/.test(password) && /[0-9]/.test(password) && password.toLowerCase() !== loginId;
const cleanId = body => String(body?.loginId ?? '').trim().toLowerCase();
const messages = {
  agree: '필수 동의 항목에 모두 동의해야 가입할 수 있습니다.',
  id: '아이디는 영문 소문자, 숫자, 밑줄(_)로 4자에서 20자까지 쓸 수 있습니다.',
  password: '비밀번호는 영문과 숫자를 섞어 10자 이상으로 정하세요. 아이디와 같으면 안 됩니다.',
  nickname: '닉네임은 1자에서 12자까지 쓸 수 있습니다.',
  taken: '이미 쓰고 있는 아이디입니다.',
  // 아이디가 없는 것인지 비밀번호가 틀린 것인지는 알려 주지 않는다
  wrong: '아이디 또는 비밀번호가 맞지 않습니다.',
  wrongCode: '아이디 또는 복구 코드가 맞지 않습니다.',
  locked: `${LOCK_AFTER}번 연달아 틀려서 5분 동안 잠겼습니다. 조금 뒤 다시 시도하세요.`,
  busy: '지금은 가입이 많습니다. 한 시간쯤 뒤에 다시 시도하세요.',
  login: '로그인이 필요합니다.',
};

// users 와 orders 는 DB 함수 묶음이다. signIn(res, user) 은 로그인 쿠키를 굽고, signOut(res) 은 지우고,
// userOf(req) 는 쿠키에서 로그인한 사람을 읽는다. 셋 다 lib/app.js 에 있다.
// place 는 회원 정보가 저장되는 곳을 화면에 알려 주는 글자다(예: Neon us-east-1).
// mode 는 결제 방식(mock, toss-test)이다. 정산이 안 끝난 주문을 셀 때 쓴다.
// ipOf(req) 는 접속한 곳을 나타내는 값이다(lib/app.js). 로그인 잠금과 가입 제한을 접속지마다 따로 세는 데 쓴다.
export function accountRoutes({ users, orders, signIn, signOut, userOf, ipOf, place, mode }) {
  const router = express.Router();
  const stop = (res, status, message) => res.status(status).json({ message });
  // 세션 번호를 올려서 다른 기기의 로그인을 끊고, 지금 쓰는 기기만 새 번호로 다시 로그인시킨다.
  const onlyHere = async (res, user) => signIn(res, { id: user.user_id, nickname: user.nickname, ver: await users.newSession(user.user_id) });

  // 회원가입. 필수 동의 네 가지(만 14세 이상, 이용약관, 개인정보 수집·이용, 국외 이전)를 모두 해야 가입된다.
  router.post('/auth/signup', async (req, res) => {
    const { password, agree } = req.body ?? {};
    const loginId = cleanId(req.body);
    const nickname = String(req.body?.nickname ?? '').trim();
    if (!CONSENT_ITEMS.every(name => agree?.[name] === true)) return stop(res, 400, messages.agree);
    if (!idRule.test(loginId)) return stop(res, 400, messages.id);
    if (!goodPassword(password, loginId)) return stop(res, 400, messages.password);
    if (nickname.length < 1 || nickname.length > 12) return stop(res, 400, messages.nickname);
    // 비밀번호를 바꾸는 계산은 무겁다. 이미 있는 아이디면 그 계산을 하기 전에 거절한다.
    if (await users.find(loginId)) return stop(res, 409, messages.taken);
    // 공개 주소라서 한 시간에 30명까지만 가입을 받는다. 한 곳에서는 5명까지만 받아서, 한 사람이 30명 자리를 다 쓰지 못하게 한다.
    const ip = ipOf(req);
    if (await users.recentCountFrom(ip) >= SIGNUP_PER_IP || await users.recentCount() >= 30) return stop(res, 429, messages.busy);
    const recoveryCode = newRecoveryCode();
    const user = await users.add({
      userId: 'u_' + randomBytes(12).toString('hex'), loginId, nickname,
      passwordHash: await hashSecret(password), recoveryHash: await hashSecret(plainCode(recoveryCode)),
    });
    // 두 사람이 같은 아이디로 동시에 가입하면 나중 사람은 여기서 걸린다
    if (!user) return stop(res, 409, messages.taken);
    await users.noteSignup(ip);
    await users.agree(user.user_id); // 동의 기록 표에도 약관 버전과 같이 적는다
    signIn(res, { id: user.user_id, nickname, ver: user.session_no });
    // 복구 코드는 이때 한 번만 알려 준다. 서버에는 되찾을 수 없는 값으로만 남는다.
    res.status(201).json({ nickname, recoveryCode });
  });

  // 아이디 로그인
  router.post('/auth/signin', async (req, res) => {
    const loginId = cleanId(req.body);
    const password = req.body?.password;
    if (!idRule.test(loginId) || typeof password !== 'string' || password.length > 72) return stop(res, 401, messages.wrong);
    // 잠금은 아이디와 접속지 조합마다 센다. 남이 내 아이디로 일부러 틀려도 그 사람의 접속지만 잠긴다.
    const ip = ipOf(req);
    if (await users.locked(loginId, ip)) return stop(res, 429, messages.locked);
    const user = await users.find(loginId);
    if (!user || !await checkSecret(password, user.password_hash)) {
      await users.fail(loginId, ip);
      return stop(res, 401, messages.wrong);
    }
    await users.clear(loginId, ip);
    signIn(res, { id: user.user_id, nickname: user.nickname, ver: user.session_no });
    res.json({ nickname: user.nickname });
  });

  // 비밀번호 다시 정하기. 이메일을 받지 않아서 메일로 찾을 수 없다. 가입할 때 준 복구 코드로 본인인지 확인한다.
  router.post('/auth/reset', async (req, res) => {
    const loginId = cleanId(req.body);
    const { recoveryCode, password } = req.body ?? {};
    if (!goodPassword(password, loginId)) return stop(res, 400, messages.password);
    if (!idRule.test(loginId)) return stop(res, 401, messages.wrongCode);
    const ip = ipOf(req);
    if (await users.locked(loginId, ip)) return stop(res, 429, messages.locked);
    const user = await users.find(loginId);
    if (!user || !await checkSecret(plainCode(recoveryCode), user.recovery_hash)) {
      await users.fail(loginId, ip);
      return stop(res, 401, messages.wrongCode);
    }
    // 한 번 쓴 복구 코드는 버리고 새 코드를 준다
    const next = newRecoveryCode();
    await users.setPassword(user.user_id, await hashSecret(password), await hashSecret(plainCode(next)));
    // 비밀번호를 잊어서 다시 정한 것이니 다른 기기의 로그인은 끊는다
    await onlyHere(res, user);
    res.json({ nickname: user.nickname, recoveryCode: next });
  });

  // 여기부터는 로그인한 사람만 쓴다.
  // 내 정보 보기. 서버가 나에 대해 저장하고 있는 것을 그대로 보여 준다.
  // unsettled 는 정산이 안 끝난 충전의 건수와 금액, left 는 탈퇴를 신청했으면 신청한 때와 보관 기한이다.
  router.get('/account', async (req, res) => {
    const me = userOf(req);
    if (!me) return stop(res, 401, messages.login);
    const user = await users.findById(me.id);
    // 탈퇴한 뒤에 다른 기기에 남아 있던 쿠키라면 로그인을 푼다
    if (!user && me.id.startsWith('u_')) {
      signOut(res);
      return stop(res, 401, messages.login);
    }
    const unsettled = await orders.unsettled(me.id, mode);
    const leftRow = await users.leftOf(me.id);
    const left = leftRow ? { leftAt: leftRow.left_at, keepUntil: leftRow.keep_until } : null;
    // 마지막으로 동의한 약관 버전과 때. 아직 동의하지 않았으면 null
    const last = consentKey(me.id) && await users.lastConsent(consentKey(me.id));
    const consent = last ? { version: last.version, at: last.at } : null;
    if (user) return res.json({ via: 'id', loginId: user.login_id, nickname: user.nickname, createdAt: user.created_at, agreedAt: user.agreed_at, place, unsettled, left, consent });
    res.json({ via: loginKind(me.id), nickname: me.nickname, place, unsettled, left, consent });
  });

  // 약관 동의. 카카오로 처음 들어왔거나 약관 버전이 바뀐 사람이 로그인한 뒤 동의 칸에서 보낸다.
  // 가입 때와 같은 필수 네 가지를 모두 체크해야 하고, 동의하면 지금 약관 버전으로 네 줄을 적는다.
  router.post('/consent', async (req, res) => {
    const me = userOf(req);
    if (!me) return stop(res, 401, messages.login);
    if (!consentKey(me.id)) return stop(res, 400, '모의 로그인은 동의를 기록하지 않습니다.');
    if (!CONSENT_ITEMS.every(name => req.body?.agree?.[name] === true)) return stop(res, 400, '필수 동의 항목에 모두 동의해야 충전할 수 있습니다.');
    await users.agree(consentKey(me.id));
    res.json({});
  });

  // 비밀번호 바꾸기. 지금 비밀번호를 한 번 더 확인한다.
  router.post('/account/password', async (req, res) => {
    const me = userOf(req);
    if (!me) return stop(res, 401, messages.login);
    const user = await users.findById(me.id);
    if (!user) return stop(res, 400, '아이디로 가입한 회원만 비밀번호를 바꿀 수 있습니다.');
    const { current, password } = req.body ?? {};
    if (typeof current !== 'string' || !await checkSecret(current, user.password_hash)) return stop(res, 401, '지금 비밀번호가 맞지 않습니다.');
    if (!goodPassword(password, user.login_id)) return stop(res, 400, messages.password);
    await users.setPassword(user.user_id, await hashSecret(password));
    await onlyHere(res, user);
    res.json({});
  });

  // 복구 코드 새로 받기. 가입할 때 적어 두지 못했거나 잃어버렸을 때 쓴다. 예전 코드는 못 쓰게 된다.
  router.post('/account/recovery', async (req, res) => {
    const me = userOf(req);
    if (!me) return stop(res, 401, messages.login);
    const user = await users.findById(me.id);
    if (!user) return stop(res, 400, '아이디로 가입한 회원만 복구 코드를 받을 수 있습니다.');
    if (typeof req.body?.password !== 'string' || !await checkSecret(req.body.password, user.password_hash)) return stop(res, 401, '비밀번호가 맞지 않습니다.');
    const recoveryCode = newRecoveryCode();
    await users.setPassword(user.user_id, user.password_hash, await hashSecret(plainCode(recoveryCode)));
    await onlyHere(res, user);
    res.json({ recoveryCode });
  });

  // 닉네임 바꾸기. 아이디로 가입한 회원만 바꾼다. 카카오 닉네임은 로그인할 때마다 카카오에서 새로 받는다.
  router.post('/account/nickname', async (req, res) => {
    const me = userOf(req);
    if (!me) return stop(res, 401, messages.login);
    const user = await users.findById(me.id);
    if (!user) return stop(res, 400, '아이디로 가입한 회원만 닉네임을 바꿀 수 있습니다.');
    const nickname = String(req.body?.nickname ?? '').trim();
    if (nickname.length < 1 || nickname.length > 12) return stop(res, 400, messages.nickname);
    await users.setNickname(user.user_id, nickname);
    // 닉네임은 쿠키에도 들어 있어서 지금 기기의 쿠키를 새로 굽는다
    signIn(res, { id: user.user_id, nickname, ver: user.session_no });
    res.json({ nickname });
  });

  // 모든 기기에서 로그아웃. 세션 번호를 올려서 이 기기를 포함한 모든 기기의 쿠키를 쓸 수 없게 한다.
  router.post('/account/logout-all', async (req, res) => {
    const me = userOf(req);
    if (!me) return stop(res, 401, messages.login);
    if (!await users.newSession(me.id)) return stop(res, 400, '아이디로 가입한 회원만 모든 기기에서 로그아웃할 수 있습니다.');
    signOut(res);
    res.json({});
  });

  // 탈퇴. 정산이 다 끝났으면 회원 줄을 지우고, 주문에 적힌 회원 번호를 지워서 누구의 주문이었는지 알 수 없게 한다.
  // 카카오, 네이버, 구글로 들어온 사람은 회원 줄이 없으므로 주문에 적힌 그 회원번호만 지운다.
  // 정산이 안 끝난 충전이 있으면 바로 지우지 않는다. 지우면 그 사람이 남은 돈을 돌려받을 길이 없어지기 때문이다.
  // 이때는 건수를 알려 주고, 본인이 keep 을 보내 한 번 더 확인하면 탈퇴 신청으로 적어 두고 기록은 5년 동안 남긴다.
  router.post('/account/leave', async (req, res) => {
    const me = userOf(req);
    if (!me) return stop(res, 401, messages.login);
    // 모의 로그인은 모든 사람이 같은 사용자라서 한 사람이 지우면 모두의 내역이 지워진다. 그래서 막는다.
    if (me.id === 'mock') return stop(res, 400, '모의 로그인은 탈퇴할 수 없습니다.');
    const user = await users.findById(me.id);
    if (user && !(typeof req.body?.password === 'string' && await checkSecret(req.body.password, user.password_hash))) return stop(res, 401, '비밀번호가 맞지 않습니다.');
    const owed = await orders.unsettled(me.id, mode);
    if (owed.count > 0) {
      if (req.body?.keep !== true) {
        return res.status(409).json({ message: `환불하지 않은 충전이 ${owed.count}건(${owed.amount.toLocaleString('ko-KR')} KRWS) 있습니다. 먼저 환불하거나, 기록을 남기고 탈퇴를 신청하세요.`, unsettled: owed });
      }
      const left = await users.markLeft(me.id);
      if (user) await users.newSession(user.user_id); // 회원 줄이 남으니 다른 기기의 로그인도 끊는다
      signOut(res);
      return res.json({ kept: true, keepUntil: left.keep_until });
    }
    await orders.forget(me.id);
    await users.forgetConsents(consentKey(me.id));
    if (user) await users.remove(user.user_id);
    await users.unmarkLeft(me.id);
    signOut(res);
    res.json({});
  });

  return router;
}
