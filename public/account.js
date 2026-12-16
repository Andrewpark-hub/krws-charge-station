// 내 정보 화면. 서버에 저장된 내 정보를 보여 주고, 비밀번호를 바꾸거나 탈퇴한다.
import { post, say } from './api.js';

const $ = selector => document.querySelector(selector);
const day = text => new Date(text).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });

async function init() {
  // 로그인이 풀렸으면 로그인 입구로 보낸다
  const reply = await fetch('/api/account');
  if (reply.status === 401) return location.replace('/');
  const me = await reply.json();
  const byId = me.via === 'id';
  $('#my-via').textContent = { id: '아이디와 비밀번호', kakao: '카카오 로그인', mock: '모의 로그인' }[me.via];
  $('#my-nickname').textContent = me.nickname;
  $('#my-place').textContent = me.place;
  $('#my-id-row').hidden = $('#my-created-row').hidden = $('#my-agreed-row').hidden = $('#password-section').hidden = $('#recovery-section').hidden = $('#leave-password-row').hidden = !byId;
  // 모의 로그인은 모든 사람이 같은 사용자라서 탈퇴할 수 없다
  $('#leave-section').hidden = me.via === 'mock';
  if (byId) {
    $('#my-id').textContent = me.loginId;
    $('#my-created').textContent = day(me.createdAt);
    $('#my-agreed').textContent = day(me.agreedAt);
    $('#my-text').textContent = '비밀번호와 복구 코드는 되찾을 수 없게 바꾼 값으로만 저장돼 있어서 여기에 보여 줄 수 없습니다.';
    $('#leave-password').required = true;
  } else {
    $('#my-text').textContent = me.via === 'kakao'
      ? '카카오 회원번호는 충전 내역이 누구 것인지 구분하는 데 쓰고, 닉네임은 로그인 쿠키에만 담습니다.'
      : '모의 로그인은 모든 사람이 같은 사용자로 들어갑니다.';
  }

  $('#password-form').onsubmit = async event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target));
    if (body.again !== body.password) return say($('#password-note'), '새 비밀번호 확인이 새 비밀번호와 다릅니다.', true);
    const { status, data } = await post('/api/account/password', body);
    if (status !== 200) return say($('#password-note'), data.message || '다시 시도해 주세요.', true);
    event.target.reset();
    say($('#password-note'), '비밀번호를 바꿨습니다.');
  };

  $('#recovery-form').onsubmit = async event => {
    event.preventDefault();
    const { status, data } = await post('/api/account/recovery', { password: $('#recovery-password').value });
    if (status !== 200) return say($('#recovery-note'), data.message || '다시 시도해 주세요.', true);
    event.target.reset();
    $('#recovery-code').textContent = data.recoveryCode;
    $('#recovery-code').hidden = false;
    say($('#recovery-note'), '지금 한 번만 보여 줍니다. 이 화면을 닫기 전에 적어 두세요.', true);
  };

  $('#leave-form').onsubmit = async event => {
    event.preventDefault();
    const { status, data } = await post('/api/account/leave', { password: $('#leave-password').value });
    if (status !== 200) return say($('#leave-note'), data.message || '다시 시도해 주세요.', true);
    location.assign('/index.html?left=1'); // 로그인 입구가 지웠다고 알려 준다
  };
  $('#logout').onclick = async () => {
    await post('/api/auth/logout', {});
    location.assign('/');
  };
}

init().catch(() => { $('#boot-note').textContent = '서버에 연결하지 못했습니다. 새로고침해 주세요.'; });
