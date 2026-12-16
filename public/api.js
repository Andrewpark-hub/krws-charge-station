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

// 안내 문구를 적는다. 오류일 때만 빨간색으로 보인다.
export function say(node, text, error = false) {
  node.textContent = text;
  node.classList.toggle('error', error);
}

// 주문이 끝날 때까지 같은 요청을 다시 보낸다. 서버는 요청 한 번에 한 단계만 진행한다.
// working 은 아직 할 일이 남은 주문 상태들이다. 응답이 올 때마다 show 를 부른다.
export async function follow(path, body, working, show) {
  let last;
  for (let round = 0; round < 60; round++) {
    last = await post(path, body);
    await show(last, true);
    const retry = last.status === 0 || last.status >= 500; // 잠깐의 오류는 다시 물어본다
    if (!retry && (last.status >= 400 || !working.includes(last.data.order?.status))) break;
    // 다음 단계가 바로 있으면 조금 뒤, 블록 확인을 기다리는 중(202)이거나 오류면 3초 뒤에 다시 보낸다.
    await sleep(last.status === 200 ? 800 : 3000);
  }
  await show(last, false);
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
