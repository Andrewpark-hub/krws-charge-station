// 메타마스크에 KRWS 토큰(ERC-20)을 추가해 지갑에서 잔액을 바로 보게 한다.
// MetaMask 공식 문서 확인 (2026-12-17):
//   토큰 표시 가이드  https://docs.metamask.com/metamask-connect/evm/guides/metamask-exclusive/display-tokens/
//   wallet_watchAsset https://docs.metamask.com/metamask-connect/evm/reference/json-rpc-api/wallet_watchAsset/
//   네트워크 전환     https://docs.metamask.com/metamask-connect/evm/reference/json-rpc-api/wallet_switchEthereumChain/
//   프로바이더 감지   https://docs.metamask.com/metamask-connect/evm/reference/provider-api/

export function findMetaMask(eth = globalThis.window?.ethereum) {
  const provider = eth?.providers?.find(one => one?.isMetaMask) ?? eth;
  return provider?.isMetaMask && typeof provider.request === 'function' ? provider : null;
}

export async function watchKrws(provider, config, origin = globalThis.location?.origin || '') {
  const targetChain = '0x' + Number(config.chainId).toString(16);
  const currentChain = await provider.request({ method: 'eth_chainId' });
  if (typeof currentChain === 'string' && parseInt(currentChain, 16) !== Number(config.chainId)) {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: targetChain }] });
  }
  // KRWS.sol 의 decimals() 는 0 이고 심볼은 KRWS 다.
  const options = { address: config.contract, symbol: 'KRWS', decimals: 0 };
  if (origin.startsWith('https://')) options.image = new URL('/logo.png', origin).href;
  return Boolean(await provider.request({
    method: 'wallet_watchAsset',
    params: { type: 'ERC20', options },
  }));
}

// 지갑 주소 옆에 단추를 붙인다. 메타마스크가 없으면 숨겨 둔다.
export function appendWatchButton(walletNode, config, eth = globalThis.window?.ethereum, doc = globalThis.document) {
  const provider = findMetaMask(eth);
  const button = Object.assign(doc.createElement('button'), {
    type: 'button',
    className: 'small wallet-add',
    id: 'watch-krws',
    textContent: '메타마스크에 KRWS 추가',
    hidden: !provider,
  });
  walletNode.append(button);
  if (!provider) return button;

  const note = Object.assign(doc.createElement('span'), {
    className: 'sub wallet-note',
    id: 'watch-note',
  });
  note.setAttribute('role', 'status');
  walletNode.append(note);

  button.onclick = async () => {
    button.disabled = true;
    note.textContent = '';
    try {
      const added = await watchKrws(provider, config);
      button.textContent = added ? 'KRWS 추가됨' : '메타마스크에 KRWS 추가';
    } catch (error) {
      if (error?.code !== 4001) {
        note.textContent = error?.code === 4902
          ? '메타마스크에 이 네트워크가 등록돼 있지 않습니다.'
          : '메타마스크에 토큰을 추가하지 못했습니다.';
      }
    } finally {
      button.disabled = false;
    }
  };
  return button;
}
