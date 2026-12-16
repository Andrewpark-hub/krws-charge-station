// 로그인. 카카오 로그인(REST API)과 로그인 상태를 담는 서명된 쿠키.
// 카카오 주소와 요청 형식은 공식 문서를 읽고 확인했다 (2026-12-16).
//   https://developers.kakao.com/docs/ko/kakaologin/rest-api
import { createHmac, timingSafeEqual } from 'node:crypto';

const DAY = 24 * 60 * 60 * 1000;
const signature = (body, secret) => createHmac('sha256', secret).update(body).digest('base64url');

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
