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
  $('#my-via').textContent = { id: '아이디와 비밀번호', kakao: '카카오 로그인', naver: '네이버 로그인', google: '구글 로그인', mock: '모의 로그인' }[me.via];
  $('#my-nickname').textContent = me.nickname;
  $('#my-place').textContent = me.place;
  $('#my-id-row').hidden = $('#my-created-row').hidden = $('#nickname-section').hidden = $('#all-section').hidden = $('#password-section').hidden = $('#recovery-section').hidden = $('#leave-password-row').hidden = !byId;
  // 마지막으로 동의한 약관 버전과 때. 카카오, 네이버, 구글로 들어온 사람도 보인다.
  $('#my-agreed-row').hidden = !me.consent;
  if (me.consent) $('#my-agreed').textContent = `${day(me.consent.at)} (이용약관 ${me.consent.version})`;
  // 모의 로그인은 모든 사람이 같은 사용자라서 탈퇴할 수 없다
  $('#leave-section').hidden = me.via === 'mock';
  if (byId) {
    $('#my-id').textContent = me.loginId;
    $('#my-created').textContent = day(me.createdAt);
    $('#my-text').textContent = '비밀번호와 복구 코드는 되찾을 수 없게 바꾼 값으로만 저장돼 있어서 여기에 보여 줄 수 없습니다.';
    $('#leave-password').required = true;
  } else {
    // 카카오, 네이버, 구글은 회원번호 이름만 다르고 쓰는 방법은 같다
    const number = { kakao: '카카오 회원번호', naver: '네이버 회원 고유번호', google: '구글 계정 고유번호' }[me.via];
    $('#my-text').textContent = number
      ? number + '는 충전 내역이 누구 것인지 구분하는 데 쓰고, 닉네임은 로그인 쿠키에만 담습니다.'
      : '모의 로그인은 모든 사람이 같은 사용자로 들어갑니다.';
  }

  $('#nickname-form').onsubmit = async event => {
    event.preventDefault();
    const { status, data } = await post('/api/account/nickname', Object.fromEntries(new FormData(event.target)));
    if (status !== 200) return say($('#nickname-note'), data.message || '다시 시도해 주세요.', true);
    $('#my-nickname').textContent = data.nickname;
    event.target.reset();
    say($('#nickname-note'), '닉네임을 바꿨습니다.');
  };

  $('#logout-all').onclick = async () => {
    const { status, data } = await post('/api/account/logout-all', {});
    if (status !== 200) return say($('#all-note'), data.message || '다시 시도해 주세요.', true);
    sessionStorage.removeItem('chat');
    location.assign('/');
  };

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

  // 환불하지 않은 충전이 남아 있으면 바로 지우지 않고 탈퇴 신청으로 받는다
  const owed = me.unsettled.count > 0;
  const date = text => new Date(text).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Seoul' });
  if (owed) {
    $('#leave-text').hidden = true; // "바로 지웁니다" 는 이때 맞지 않는다
    $('#owed').hidden = false;
    $('#owed-text').textContent = `환불하지 않은 충전이 ${me.unsettled.count}건(${me.unsettled.amount.toLocaleString('ko-KR')} KRWS) 있습니다.`;
    $('#leave-sure-text').textContent = '남은 충전을 환불할 때까지 기록이 남는다는 것을 확인했습니다';
    $('#leave-button').textContent = '기록을 남기고 탈퇴 신청하기';
  }
  // 이미 탈퇴를 신청한 사람
  if (me.left) {
    $('#leave-text').hidden = false;
    $('#leave-text').textContent = `${date(me.left.leftAt)}에 탈퇴를 신청했습니다. 남은 충전 기록은 ${date(me.left.keepUntil)}까지 보관합니다.`
      + (owed ? ' 남은 충전을 모두 환불하면 탈퇴를 마칠 수 있습니다.' : ' 남은 충전을 모두 정리했습니다. 아래 버튼을 누르면 탈퇴를 마치고 기록을 지웁니다.');
    $('#owed').hidden = true;
    $('#leave-form').hidden = owed;
    $('#leave-button').textContent = '탈퇴 마치고 내 정보 지우기';
  }

  $('#leave-form').onsubmit = async event => {
    event.preventDefault();
    const { status, data } = await post('/api/account/leave', { password: $('#leave-password').value, keep: owed });
    if (status !== 200) return say($('#leave-note'), data.message || '다시 시도해 주세요.', true);
    // 로그인 입구가 지웠는지, 기록을 남기고 신청만 받았는지 알려 준다
    location.assign(data.kept ? '/index.html?left=kept' : '/index.html?left=1');
  };
  $('#logout').onclick = async () => {
    await post('/api/auth/logout', {});
    sessionStorage.removeItem('chat'); // 다음 사람에게 도우미 대화가 남지 않게 한다
    location.assign('/');
  };
}

init().catch(() => { $('#boot-note').textContent = '서버에 연결하지 못했습니다. 새로고침해 주세요.'; });
