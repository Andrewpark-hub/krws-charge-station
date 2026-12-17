// 로그인. 카카오 로그인(REST API), 로그인 상태를 담는 서명된 쿠키, 비밀번호를 저장하는 방법.
// 카카오 주소와 요청 형식은 공식 문서를 읽고 확인했다 (2026-12-16).
//   https://developers.kakao.com/docs/ko/kakaologin/rest-api
import { createHmac, timingSafeEqual, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';

const DAY = 24 * 60 * 60 * 1000;
const signature = (body, secret) => createHmac('sha256', secret).update(body).digest('base64url');

// 비밀번호와 복구 코드는 원래 값을 되찾을 수 없게 scrypt 로 바꿔서 저장한다(일방향 암호화).
// 사람마다 다른 소금(salt)을 섞어서, 같은 비밀번호라도 저장되는 값이 다르다. 저장 모양은 "소금.결과" 다.
// 세기는 OWASP 가 scrypt 에 권하는 설정 가운데 하나다 (N=2^15, r=8, p=3, 메모리 32MiB).
//   https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html (2026-12-16 확인)
const scryptAsync = promisify(scrypt);
const STRENGTH = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export async function hashSecret(secret) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(secret, salt, 32, STRENGTH);
  return salt.toString('base64url') + '.' + hash.toString('base64url');
}

// 입력한 값을 같은 소금으로 바꿔 보고, 저장해 둔 값과 같은지 본다
export async function checkSecret(secret, saved) {
  const [salt, hash] = String(saved).split('.').map(part => Buffer.from(part, 'base64url'));
  return timingSafeEqual(await scryptAsync(secret, salt, hash.length, STRENGTH), hash);
}

// 복구 코드를 새로 만든다. 헷갈리는 글자(0, O, 1, I)를 뺀 32가지 글자로 20자다.
// 화면에는 네 글자씩 끊어 보여 주고, 저장하거나 비교할 때는 plainCode 로 줄표와 빈칸을 뺀다.
export function newRecoveryCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...randomBytes(20)].map(byte => letters[byte % 32]).join('').match(/.{4}/g).join('-');
}
export const plainCode = code => String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');

// 로그인한 사람 정보를 쿠키 값으로 만든다. 값은 "내용.서명" 모양이다.
// 서버 메모리에 세션을 두지 않아서 Vercel 함수가 새로 떠도 로그인이 유지된다.
// 서명은 SESSION_SECRET 으로 만들기 때문에 내용을 고치면 서명이 맞지 않는다.
export function sealSession(user, secret) {
  const body = Buffer.from(JSON.stringify({ ...user, until: Date.now() + DAY })).toString('base64url');
  return body + '.' + signature(body, secret);
}

// 쿠키 값의 서명과 기한을 확인하고 로그인한 사람을 돌려준다. 맞지 않으면 null
export function readSession(value, secret) {
  const [body, sign] = String(value || '').split('.');
  const good = signature(body, secret);
  if (!sign || sign.length !== good.length || !timingSafeEqual(Buffer.from(sign), Buffer.from(good))) return null;
  const user = JSON.parse(Buffer.from(body, 'base64url').toString());
  return user.until > Date.now() ? user : null;
}

// 쿠키에 적힌 세션 번호가 DB 에 있는 지금 번호와 같은지 본다. 번호가 없던 예전 쿠키는 0 번으로 친다.
export const sameSession = (user, current) => (user.ver ?? 0) === current;

// 1. 인가 코드 받기. 브라우저를 이 주소로 보내면 카카오가 로그인과 동의를 받은 뒤
//    리다이렉트 URI 로 code 와 state 를 붙여서 돌려보낸다.
export function kakaoLoginUrl(env, state) {
  return 'https://kauth.kakao.com/oauth/authorize?' + new URLSearchParams({
    response_type: 'code', client_id: env.KAKAO_REST_API_KEY, redirect_uri: env.KAKAO_REDIRECT_URI, state
  });
}

// 2. 토큰 받기, 3. 사용자 정보 가져오기. 카카오 회원번호와 닉네임을 돌려준다. 실패하면 null
export async function kakaoUser(code, env, fetchImpl) {
  try {
    const form = { grant_type: 'authorization_code', client_id: env.KAKAO_REST_API_KEY, redirect_uri: env.KAKAO_REDIRECT_URI, code };
    // 콘솔에서 클라이언트 시크릿이 켜져 있으면(새 키는 기본으로 켜져 있다) 같이 보내야 한다.
    if (env.KAKAO_CLIENT_SECRET) form.client_secret = env.KAKAO_CLIENT_SECRET;
    const token = await fetchImpl('https://kauth.kakao.com/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(8000)
    });
    const { access_token } = await token.json();
    if (!token.ok || !access_token) return null;

    const me = await fetchImpl('https://kapi.kakao.com/v2/user/me', {
      headers: { Authorization: 'Bearer ' + access_token }, signal: AbortSignal.timeout(8000)
    });
    const data = await me.json();
    if (!me.ok || !data.id) return null;
    // 닉네임 동의를 안 받았으면 닉네임이 오지 않는다.
    return { id: String(data.id), nickname: data.kakao_account?.profile?.nickname || '카카오 사용자' };
  } catch {
    return null;
  }
}

// 네이버 로그인과 구글 로그인. 카카오와 같은 순서(인가 코드, 토큰, 사용자 정보)로 받는다.
// 회원 번호 앞에 'naver:', 'google:' 을 붙여서 숫자만 쓰는 카카오 회원번호와 겹치지 않게 한다.
// 받는 것은 고유 번호와 닉네임(구글은 이름)뿐이다. 이메일은 받지 않는다.
// redirectUri 는 콘솔에 등록한 Callback URL 과 글자 하나까지 같아야 한다.

// 네이버. 주소와 요청 형식은 공식 문서를 읽고 확인했다 (2026-12-17).
//   https://developers.naver.com/docs/login/api/api.md (인증 요청, 접근 토큰 발급)
//   https://developers.naver.com/docs/login/profile/profile.md (회원 프로필 조회)
export function naverLoginUrl(env, redirectUri, state) {
  return 'https://nid.naver.com/oauth2.0/authorize?' + new URLSearchParams({
    response_type: 'code', client_id: env.NAVER_CLIENT_ID, redirect_uri: redirectUri, state
  });
}

// 접근 토큰을 받고 회원 프로필을 조회한다. 실패하면 null
export async function naverUser(code, state, env, fetchImpl) {
  try {
    // 문서의 예제처럼 요청 변수를 주소 뒤에 붙여 보낸다
    const token = await fetchImpl('https://nid.naver.com/oauth2.0/token?' + new URLSearchParams({
      grant_type: 'authorization_code', client_id: env.NAVER_CLIENT_ID, client_secret: env.NAVER_CLIENT_SECRET, code, state
    }), { signal: AbortSignal.timeout(8000) });
    const { access_token } = await token.json();
    if (!token.ok || !access_token) return null;

    const me = await fetchImpl('https://openapi.naver.com/v1/nid/me', {
      headers: { Authorization: 'Bearer ' + access_token }, signal: AbortSignal.timeout(8000)
    });
    const data = await me.json();
    // id 는 앱마다, 회원마다 다른 고유 번호다. 네이버 아이디는 오지 않는다.
    if (!me.ok || data.resultcode !== '00' || !data.response?.id) return null;
    return { id: 'naver:' + data.response.id, nickname: data.response.nickname || '네이버 사용자' };
  } catch {
    return null;
  }
}

// 구글. OpenID Connect 의 인가 코드 방식이다. 공식 문서를 읽고 확인했다 (2026-12-17).
//   https://developers.google.com/identity/openid-connect/openid-connect
//   https://developers.google.com/identity/protocols/oauth2/web-server
// scope 는 openid 로 시작해야 하고, 이메일을 받지 않으려고 email 대신 profile 만 붙인다.
export function googleLoginUrl(env, redirectUri, state) {
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    response_type: 'code', client_id: env.GOOGLE_CLIENT_ID, scope: 'openid profile', redirect_uri: redirectUri, state
  }).toString().replace(/\+/g, '%20'); // 문서 예시처럼 scope 의 빈칸을 %20 으로 쓴다
}

// 토큰을 받아 id_token 에서 sub(구글 계정마다 바뀌지 않는 번호)와 이름을 꺼낸다. 실패하면 null
export async function googleUser(code, redirectUri, env, fetchImpl) {
  try {
    const token = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: 'authorization_code'
      }).toString(), signal: AbortSignal.timeout(8000)
    });
    const { id_token } = await token.json();
    if (!token.ok || !id_token) return null;
    // 문서: 구글과 중간 없이 HTTPS 로 직접 받고 시크릿으로 우리를 밝혔으니 서명은 따로 확인하지 않아도 된다.
    // 그래도 우리 앱 앞으로 나온 토큰인지(aud), 구글이 만든 것인지(iss)는 본다.
    const claims = JSON.parse(Buffer.from(id_token.split('.')[1], 'base64url').toString());
    if (claims.aud !== env.GOOGLE_CLIENT_ID || !['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) || !claims.sub) return null;
    // 이름은 늘 오는 것이 아니라서 없으면 기본 이름을 쓴다
    return { id: 'google:' + claims.sub, nickname: claims.name || '구글 사용자' };
  } catch {
    return null;
  }
}
