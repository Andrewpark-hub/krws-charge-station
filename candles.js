// 빗썸 원화 마켓의 캔들(봉)을 읽는다. 차트에 쓴다. 키 없이 부를 수 있는 공개 API 다.
// 주소와 응답 모양은 공식 문서를 읽고 실제로 불러서 확인했다 (2026-12-16).
//   분 캔들 조회  https://apidocs.bithumb.com/reference/분minute-캔들-조회
//   일 캔들 조회  https://apidocs.bithumb.com/reference/일day-캔들-조회
import { markets } from './prices.js';

// 화면의 봉 단추 이름과 빗썸 주소의 뒷부분. 분 캔들은 1, 3, 5, 10, 15, 30, 60, 240분 가운데 고를 수 있다.
export const units = { 1: 'minutes/1', 15: 'minutes/15', 60: 'minutes/60', day: 'days' };

// 봉마다 { time, open, high, low, close, volume } 을 오래된 것부터 돌려준다. 한 번에 200개(빗썸의 최대)를 받는다.
// 3초 안에 답이 없거나 응답 모양이 다르면 null 을 돌려준다.
export async function readCandles(fetchImpl, market, unit, timeout = 3000) {
  if (!markets.includes(market) || !units[unit]) return null;
  const url = `https://api.bithumb.com/v1/candles/${units[unit]}?market=${market}&count=200`;
  try {
    const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
    const list = await response.json();
    // 없는 종목을 물으면 HTTP 200 에 { error: ... } 가 온다. 그래서 응답이 배열인지 직접 확인한다.
    if (!Array.isArray(list) || !list.length) return null;
    // 빗썸은 최신 봉부터 준다. 차트는 오래된 것부터 받아야 해서 뒤집는다.
    const candles = list.reverse().map(one => ({
      // 차트 라이브러리는 시각을 UTC 로만 그린다. 한국 시각 글자를 UTC 인 것처럼 읽어서 넘기면 축에 한국 시각이 나온다.
      time: Date.parse(one.candle_date_time_kst + 'Z') / 1000,
      open: one.opening_price, high: one.high_price, low: one.low_price, close: one.trade_price,
      volume: one.candle_acc_trade_volume,
    }));
    return candles.every(one => Object.values(one).every(Number.isFinite)) ? candles : null;
  } catch {
    return null;
  }
}
