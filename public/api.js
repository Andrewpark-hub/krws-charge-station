// 서버와 주고받는 공통 함수

// JSON 을 보내고 { status, data } 를 돌려준다. 연결이 안 되면 status 가 0 이다.
export async function post(path, body) {
  try {
    const response = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  } catch {
    return { status: 0, data: { message: '서버에 연결하지 못했습니다.' } };
  }
}

export async function get(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('서버 응답 ' + response.status);
  return response.json();
}

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const num = value => Number(value).toLocaleString('ko-KR');
export const shortHash = hash => hash.slice(0, 10) + '…' + hash.slice(-6);
// 큰 금액은 억 단위로 줄여 쓴다. 1억으로 나누어떨어지지 않으면 그대로 쓴다.
export const short = value => value >= 1e8 && value % 1e8 === 0 ? num(value / 1e8) + '억' : num(value);

// 탭 줄에서 방향키(왼쪽, 오른쪽, Home, End)를 누르면 그 탭으로 옮겨 가서 바로 연다.
// 선택된 탭만 Tab 키로 들어가도록 tabindex 를 맞춘다. 탭을 누를 때마다 다시 맞춘다.
export function arrowTabs(list) {
  const tabs = () => [...list.querySelectorAll('[role=tab]')];
  const sync = () => {
    for (const tab of tabs()) tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
  };
  sync();
  // 탭을 누르면 click 이 버블링으로 여기까지 올라오므로 키로 눌러도 같이 맞춰진다
  list.addEventListener('click', sync);
  list.addEventListener('keydown', event => {
    const all = tabs();
    const index = all.indexOf(document.activeElement);
    if (index < 0) return;
    const move = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: all.length - 1 }[event.key];
    if (move === undefined) return;
    event.preventDefault();
    const next = all[(move + all.length) % all.length];
    next.focus();
    next.click();
  });
}

// 안내 문구를 적는다. 오류일 때만 빨간색으로 보인다.
export function say(node, text, error = false) {
  // 같은 글자면 다시 쓰지 않는다. 다시 쓰면 화면 낭독기가 같은 안내를 또 읽는다.
  if (node.textContent !== text) node.textContent = text;
  node.classList.toggle('error', error);
}

// 주문이 끝날 때까지 같은 요청을 다시 보낸다. 서버는 요청 한 번에 한 단계만 진행한다.
// working 은 아직 할 일이 남은 주문 상태들이다. 응답이 올 때마다 show 를 부른다.
// stopped() 가 참이 되면(단계 칸을 닫으면) 더 보내지 않고 멈춘다.
export async function follow(path, body, working, show, stopped = () => false) {
  let last;
  for (let round = 0; round < 60 && !stopped(); round++) {
    last = await post(path, body);
    if (stopped()) return last;
    await show(last, true);
    const retry = last.status === 0 || last.status >= 500; // 잠깐의 오류는 다시 물어본다
    if (!retry && (last.status >= 400 || !working.includes(last.data.order?.status))) break;
    // 다음 단계가 바로 있으면 조금 뒤, 블록 확인을 기다리는 중(202)이거나 오류면 3초 뒤에 다시 보낸다.
    await sleep(last.status === 200 ? 800 : 3000);
  }
  if (!stopped()) await show(last, false);
  return last;
}

// Sepolia 면 Etherscan 링크를 붙이고, 로컬 anvil 이면 글자만 보여 준다.
export function txLink(hash, chainId, short) {
  const text = short ? shortHash(hash) : hash;
  if (chainId !== 11155111) return Object.assign(document.createElement('code'), { textContent: text });
  const link = Object.assign(document.createElement('a'), { href: 'https://sepolia.etherscan.io/tx/' + hash, target: '_blank', rel: 'noreferrer' });
  link.append(Object.assign(document.createElement('code'), { textContent: text }));
  return link;
}
