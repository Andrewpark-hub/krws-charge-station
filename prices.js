// 빗썸 원화 마켓의 현재가를 읽는다. 키 없이 부를 수 있는 공개 API 다.
// 주소와 응답 모양은 공식 문서를 읽고 실제로 불러서 확인했다 (2026-12-16).
//   현재가 조회    https://apidocs.bithumb.com/reference/현재가-조회
//   요청 수 제한   https://apidocs.bithumb.com/docs/api-요청-수-제한-안내
// 화면의 시세 줄(public/index.html 의 data-market)과 같은 종목, 같은 순서다.
export const markets = ['KRW-BTC', 'KRW-ETH', 'KRW-SOL', 'KRW-USDT'];
const url = 'https://api.bithumb.com/v1/ticker?markets=' + markets.join(',');

// 종목마다 { market, price, changeRate } 를 돌려준다. changeRate 는 전일 종가와 비교한 등락률이다(0.01 이 1%).
// 3초 안에 답이 없거나 응답 모양이 다르면 null 을 돌려준다.
export async function readPrices(fetchImpl, timeout = 3000) {
  try {
    const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
    const list = await response.json();
    // 없는 종목을 물으면 HTTP 200 에 { error: ... } 가 온다. 그래서 응답이 배열인지 직접 확인한다.
    if (!Array.isArray(list)) return null;
    const prices = markets.map(market => {
      const item = list.find(one => one.market === market);
      return { market, price: item?.trade_price, changeRate: item?.signed_change_rate };
    });
    return prices.every(one => Number.isFinite(one.price) && Number.isFinite(one.changeRate)) ? prices : null;
  } catch {
    return null;
  }
}
