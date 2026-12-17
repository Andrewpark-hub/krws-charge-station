// 로그인 입구. 아이디 로그인, 회원가입, 비밀번호 찾기 탭과 카카오, 네이버, 구글 로그인 버튼.
import { post, arrowTabs } from './api.js';

const $ = selector => document.querySelector(selector);
const forms = ['signin', 'signup', 'reset'];
// 카카오 로그인 버튼에 넣는 말풍선 심볼. 카카오 디자인 가이드가 버튼에 심볼을 넣으라고 한다.
const kakaoSymbol = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path fill="#000" d="M9 1.5C4.6 1.5 1 4.3 1 7.8c0 2.2 1.5 4.2 3.7 5.3l-.9 3.3c-.1.3.2.5.5.3l3.9-2.6c.3 0 .5.1.8.1 4.4 0 8-2.8 8-6.4S13.4 1.5 9 1.5z"/></svg>';

// 탭을 바꾼다. 로그인, 회원가입, 비밀번호 찾기 가운데 하나만 보인다.
function setTab(name) {
  for (const tab of document.querySelectorAll('[data-gate]')) tab.setAttribute('aria-selected', tab.dataset.gate === name);
  for (const form of forms) $(`#${form}-panel`).hidden = form !== name;
  $('#recovery').hidden = true;
}

// 폼을 서버로 보낸다. 성공하면 done 을 부르고, 실패하면 폼 아래에 서버가 알려 준 이유를 적는다.
function wire(name, path, done) {
  const form = $(`#${name}-form`);
  form.onsubmit = async event => {
    event.preventDefault();
    const note = $(`#${name}-note`);
    const body = Object.fromEntries(new FormData(form));
    if ('again' in body) {
      // 비밀번호 확인이 다르면 그 칸에 바로 알린다
      form.elements.again.setCustomValidity(body.again === body.password ? '' : '비밀번호 확인이 비밀번호와 다릅니다.');
      if (!form.reportValidity()) return;
    }
    // 동의 칸은 체크했는지만 모아서 보낸다
    if (name === 'signup') body.agree = Object.fromEntries(['age', 'terms', 'privacy', 'overseas'].map(key => [key, form.elements[key].checked]));
    // 아이디 칸에 붙여 둔 서버 알림은 다시 보낼 때 지운다
    form.elements.loginId.setCustomValidity('');
    const button = form.querySelector('button');
    const label = button.textContent;
    button.disabled = true;
    button.textContent = '확인하는 중입니다';
    note.textContent = '';
    const { status, data } = await post(path, body);
    button.disabled = false;
    button.textContent = label;
    if (status === 409) {
      // 이미 쓰는 아이디면 아이디 칸에 바로 알린다
      form.elements.loginId.setCustomValidity(data.message);
      form.reportValidity();
    } else if (status === 0 || status >= 400) note.textContent = data.message || '다시 시도해 주세요.';
    else done(data);
  };
}

// 가입했거나 비밀번호를 바꾼 직후에 복구 코드를 한 번 보여 준다. 적어 두었다고 체크해야 넘어갈 수 있다.
function showRecovery({ recoveryCode }) {
  for (const form of forms) $(`#${form}-panel`).hidden = true;
  $('.gate-card .tabs').hidden = true; // 이미 로그인된 상태라 탭은 더 쓸 일이 없다
  $('#recovery-code').textContent = recoveryCode;
  $('#recovery').hidden = false;
  $('#recovery-title').focus();
}

// me 는 /api/me 의 답이다. kakao 가 참이면 카카오 로그인 버튼을, 아니면 모의 로그인 버튼을 보여 준다.
// naver, google 이 참이면 그 버튼도 보여 준다.
export function setupGate(me) {
  const button = $('#login-button');
  if (me.kakao) {
    button.classList.add('kakao');
    button.innerHTML = kakaoSymbol + '<span>카카오 로그인</span>';
  } else {
    button.textContent = '모의 로그인';
    $('#login-text').textContent = '카카오 로그인 키가 없어서 모의 사용자로 들어갑니다.';
  }
  // 네이버, 구글 버튼은 서버에 그 키가 있을 때만 보여 준다. 하나라도 보이면 계정이 따로라는 안내도 같이 보여 준다.
  $('#naver-button').hidden = !me.naver;
  $('#google-button').hidden = !me.google;
  $('#social-text').hidden = !me.naver && !me.google;
  // 카카오나 네이버 버튼이 색으로 채워져 있으면 아이디 로그인 버튼은 테두리 버튼으로 둔다. 채운 버튼은 한 화면에 하나만 쓴다.
  if (me.kakao || me.naver) $('#signin-form button').classList.remove('primary');
  if (new URLSearchParams(location.search).has('login')) $('#login-note').textContent = '로그인하지 못했습니다. 다시 시도해 주세요.';

  for (const tab of document.querySelectorAll('[data-gate]')) tab.onclick = () => setTab(tab.dataset.gate);
  arrowTabs($('.gate-card .tabs'));
  // 비밀번호 확인 칸을 고쳐 쓰면 앞에서 띄운 알림을 지운다
  for (const field of document.querySelectorAll('.gate-card [name=again], .gate-card [name=loginId]')) field.oninput = () => field.setCustomValidity('');
  // 탈퇴하고 돌아온 사람에게는 지웠는지, 기록을 남기고 신청만 받았는지 알려 준다
  const left = new URLSearchParams(location.search).get('left');
  if (left) $('#gate-note').textContent = left === 'kept'
    ? '탈퇴를 신청했습니다. 환불하지 않은 충전 기록은 5년 동안 보관합니다. 같은 방법으로 다시 로그인하면 남은 충전을 환불받을 수 있습니다.'
    : '탈퇴했습니다. 회원 정보를 지웠습니다.';
  wire('signin', '/api/auth/signin', () => location.assign('/'));
  wire('signup', '/api/auth/signup', showRecovery);
  wire('reset', '/api/auth/reset', showRecovery);

  // 모두 동의를 누르면 필수 항목 네 개가 같이 바뀌고, 네 개를 다 채우면 모두 동의도 채워진다
  const boxes = [...document.querySelectorAll('.agree input[name]')];
  $('#agree-all').onchange = () => { for (const box of boxes) box.checked = $('#agree-all').checked; };
  for (const box of boxes) box.onchange = () => { $('#agree-all').checked = boxes.every(one => one.checked); };

  $('#recovery-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('#recovery-code').textContent);
      $('#recovery-copy').textContent = '복사했습니다';
    } catch {
      $('#recovery-copy').textContent = '복사하지 못했습니다. 직접 적어 두세요';
    }
  };
  $('#recovery-kept').onchange = () => { $('#recovery-go').disabled = !$('#recovery-kept').checked; };
  $('#recovery-go').onclick = () => location.assign('/');
  $('#loading').hidden = true;
  $('#login').hidden = false;
}

// 카카오, 네이버, 구글로 처음 들어왔거나 약관 버전이 바뀐 사람에게 동의 칸을 보여 준다.
// 동의하면 true, "동의하지 않고 환불과 내역만 보기" 를 누르면 false 로 끝난다. 동의하지 않으면 충전만 꺼진다.
export function askConsent() {
  const form = $('#consent-form');
  const boxes = [...form.querySelectorAll('input[name]')];
  $('#consent-all').onchange = () => { for (const box of boxes) box.checked = $('#consent-all').checked; };
  for (const box of boxes) box.onchange = () => { $('#consent-all').checked = boxes.every(one => one.checked); };
  $('#loading').hidden = true;
  $('#consent').hidden = false;
  return new Promise(resolve => {
    const close = agreed => {
      $('#consent').hidden = true;
      $('#loading').hidden = false;
      resolve(agreed);
    };
    $('#consent-skip').onclick = () => close(false);
    form.onsubmit = async event => {
      event.preventDefault();
      const agree = Object.fromEntries(boxes.map(box => [box.name, box.checked]));
      const { status, data } = await post('/api/consent', { agree });
      if (status === 200) return close(true);
      $('#consent-note').textContent = data.message || '다시 시도해 주세요.';
    };
  });
}

