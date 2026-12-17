// 주문과 충전 내역을 Postgres 에 저장한다.
// db 는 query(sql, 값들) 을 부르면 { rows } 를 돌려주는 것이면 된다.
// Vercel 에서는 Neon(pg), 내 컴퓨터와 테스트에서는 PGlite 가 들어온다. 아래 코드는 둘이 같이 쓴다.
import { randomUUID } from 'node:crypto';

const tables = [
  `CREATE TABLE IF NOT EXISTS krws_orders (
    order_id text PRIMARY KEY,
    kakao_id text NOT NULL,
    amount integer NOT NULL CHECK (amount > 0),
    mode text NOT NULL,
    status text NOT NULL DEFAULT 'created',
    payment_key text UNIQUE,
    steps jsonb NOT NULL DEFAULT '[]',
    reason text,
    issue_tx text,
    issue_block integer,
    balance_before integer,
    balance_after integer,
    redeem_tx text,
    redeem_block integer,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  // 한 번만 보내야 하는 트랜잭션을 "내가 보낸다" 고 적어 두는 표.
  // (order_id, kind) 가 기본 키라서 주문 하나에 발행(issue) 한 줄, 소각(redeem) 한 줄만 들어간다.
  `CREATE TABLE IF NOT EXISTS krws_sent (
    order_id text NOT NULL REFERENCES krws_orders (order_id),
    kind text NOT NULL CHECK (kind IN ('issue', 'redeem')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (order_id, kind)
  )`,
  // 결제 승인, 발행 확인, 소각 확인이 끝난 시각. 발행량 차트와 예상 도착 시간에 쓴다.
  // 표를 먼저 만든 DB 에도 칸이 생기게 따로 더한다. 이 칸이 생기기 전의 주문은 비어 있다.
  `ALTER TABLE krws_orders
    ADD COLUMN IF NOT EXISTS paid_at timestamptz,
    ADD COLUMN IF NOT EXISTS issued_at timestamptz,
    ADD COLUMN IF NOT EXISTS burned_at timestamptz,
    ADD COLUMN IF NOT EXISTS pay_method text`,
  // 도우미에게 질문한 기록. 한 사람이 하루에 물을 수 있는 횟수를 세는 데 쓴다.
  `CREATE TABLE IF NOT EXISTS krws_questions (
    kakao_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  // 방문자용 예외 체험으로 만든 주문이면 고른 조건(tamper, reserve, kyc, limit)을 적는다. 보통 주문은 비어 있다.
  'ALTER TABLE krws_orders ADD COLUMN IF NOT EXISTS trial text',
  // 주문할 때 환불 안내를 확인하고 동의한 시각과, 그때 보여 준 환불정책 버전. 이 칸이 생기기 전의 주문은 비어 있다.
  `ALTER TABLE krws_orders
    ADD COLUMN IF NOT EXISTS order_agreed_at timestamptz,
    ADD COLUMN IF NOT EXISTS policy_version text`,
  // 서명한 발행, 소각 트랜잭션 원문. 보내기 전에 해시와 같이 적어 두고, 블록에 들어간 뒤에 지운다.
  // 노드가 트랜잭션을 잊었으면 이것을 다시 보내고, nonce 를 꺼내 이 트랜잭션이 아직 블록에 들어갈 수 있는지 본다.
  `ALTER TABLE krws_orders
    ADD COLUMN IF NOT EXISTS issue_raw text,
    ADD COLUMN IF NOT EXISTS redeem_raw text`,
  // resumable 은 2분이 지나면 다른 요청이 이어받아도 되는 표시인지다. 해시를 먼저 적고 보내는 지금 방식으로 잡은 표시만 true 다.
  // 예전 방식은 트랜잭션을 보낸 뒤에 해시를 적어서, 예전 표시는 트랜잭션이 이미 나갔을 수도 있어 이어받지 않는다.
  `ALTER TABLE krws_sent ADD COLUMN IF NOT EXISTS resumable boolean NOT NULL DEFAULT false`,
  // 체인에 트랜잭션을 보내는 동안 잡는 잠금. 줄이 하나뿐이고, until 이 지나면 다른 요청이 가져갈 수 있다.
  `CREATE TABLE IF NOT EXISTS krws_lock (
    name text PRIMARY KEY,
    token text NOT NULL,
    until timestamptz NOT NULL
  )`,
  // 환불 금액, 환불을 요청한 시각(소각을 보낼 때), 환불이 끝난 시각(결제 취소를 확인했을 때).
  // 환불 금액은 지금은 언제나 주문 금액이다. 부분 환불을 넣으면 남은 KRWS 만큼만 적는다.
  `ALTER TABLE krws_orders
    ADD COLUMN IF NOT EXISTS refund_amount integer,
    ADD COLUMN IF NOT EXISTS refund_requested_at timestamptz,
    ADD COLUMN IF NOT EXISTS refunded_at timestamptz`,
  // 환불을 요청할 때 고른 사유. 고르지 않아도 환불되므로 비어 있을 수 있다.
  'ALTER TABLE krws_orders ADD COLUMN IF NOT EXISTS refund_reason text',
];

// 정산이 아직 안 끝난 주문 상태. 결제는 됐는데 발행을 기다리거나, KRWS 를 갖고 있거나(환불 안 함),
// 환불이나 결제 취소가 진행 중인 것이다. created(결제 전), rejected, canceled, refunded 는 돈이 남아 있지 않다.
// refund_stuck 은 소각은 됐는데 토스가 결제 취소를 거절해서 사람이 직접 돌려줘야 하는 주문이다.
const UNSETTLED = "('paid', 'issuing', 'issued', 'failed', 'redeeming', 'burned', 'refund_stuck')";

// 소각은 됐는데 돈이 아직 안 나간 상태.
const STUCK_AFTER_BURN = ['burned', 'refund_stuck'];

// 환불할 때 고를 수 있는 사유. 서버는 이 가운데 하나만 받고, 다른 글자가 오면 사유 없이 환불한다.
export const REFUND_REASONS = ['단순 변심', '금액을 잘못 골랐어요', '발행이 늦거나 잘못됐어요', '기타'];

// 내역 탭의 상태 필터. 이름은 화면과 주소(?status=)에서 같이 쓴다.
// 지금 쓰는 환불정책 버전. public/refund.html 의 "버전 v1" 과 같이 올린다.
export const POLICY_VERSION = 'refund-v1';

export const filters = {
  done: ['issued'],
  refund: ['redeeming', 'burned', 'refund_stuck', 'refunded'],
  fail: ['rejected', 'failed', 'canceled'],
};

// 청약철회 기간. 결제 승인 시각(없으면 주문 시각)부터 7일이다.
// 기간이 지나도 환불은 막지 않고, 화면이 표시만 다르게 하도록 마감 시각(refund_until)과 기간 안인지(withdraw_open)를 붙인다.
const WITHDRAW_DAYS = 7;
function withDeadline(order) {
  if (!order) return order;
  const until = new Date(new Date(order.paid_at ?? order.created_at).getTime() + WITHDRAW_DAYS * 24 * 60 * 60 * 1000);
  return { ...order, refund_until: until.toISOString(), withdraw_open: Date.now() < until.getTime() };
}

export function openOrders(db) {
  const one = async (sql, values) => (await db.query(sql, values)).rows[0];
  const oneOrder = async (sql, values) => withDeadline(await one(sql, values));
  return {
    // 표가 없으면 만든다. 서버가 켜질 때 한 번 부른다.
    async createTables() {
      for (const sql of tables) await db.query(sql);
    },
    // kakaoId 는 주문한 사람의 카카오 회원번호다. 모의 로그인이면 mock 이 들어간다. trial 은 체험 주문일 때만 들어온다.
    // policyVersion 을 주면 그 환불정책에 동의한 주문으로 보고 동의 시각을 지금으로 적는다.
    add: (orderId, amount, mode, kakaoId, trial = null, policyVersion = null) =>
      one(`INSERT INTO krws_orders (order_id, amount, mode, kakao_id, trial, order_agreed_at, policy_version)
           VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::text IS NULL THEN NULL ELSE now() END, $6) RETURNING *`,
        [orderId, amount, mode, kakaoId, trial, policyVersion]),
    // 결제하지 않고 하루가 지난 주문(created)을 지운다. 이 상태에서는 발행·소각 표시(krws_sent)가 없다.
    dropStale: () => db.query("DELETE FROM krws_orders WHERE status = 'created' AND created_at < now() - interval '1 day'"),
    // 이 사람이 최근 1분 동안 만든 주문 수
    async recentCount(kakaoId) {
      return (await one("SELECT count(*)::int AS n FROM krws_orders WHERE kakao_id = $1 AND created_at > now() - interval '1 minute'", [kakaoId])).n;
    },
    find: orderId => oneOrder('SELECT * FROM krws_orders WHERE order_id = $1', [String(orderId)]),
    // 토스 웹훅은 paymentKey 만 알려 줘서 그 키로 주문을 찾는다.
    findByPaymentKey: paymentKey => oneOrder('SELECT * FROM krws_orders WHERE payment_key = $1', [String(paymentKey)]),
    // 내 주문 가운데 결제까지 간 것만 최근 순으로 보여 준다. group 은 내역 탭의 필터(filters 의 이름), offset 은 건너뛸 개수다.
    // 한 건 더 읽어서 다음 쪽이 있는지 알려 준다.
    async list(kakaoId, mode, { group, offset = 0, limit = 30 } = {}) {
      const states = filters[group];
      const rows = (await db.query(
        `SELECT * FROM krws_orders WHERE kakao_id = $1 AND mode = $2 AND status <> 'created'${states ? ' AND status = ANY($5)' : ''}
         ORDER BY created_at DESC, order_id LIMIT $3 OFFSET $4`,
        [kakaoId, mode, limit + 1, offset, ...(states ? [states] : [])])).rows;
      return { orders: rows.slice(0, limit).map(withDeadline), more: rows.length > limit };
    },
    // 내 누적 충전(발행까지 간 주문)과 환불한 금액. 환불하지 않은 보유분은 unsettled 로 따로 구한다.
    totals: (kakaoId, mode) => one(
      `SELECT COALESCE(sum(amount) FILTER (WHERE status = ANY($3)), 0)::int AS charged,
              COALESCE(sum(amount) FILTER (WHERE status = 'refunded'), 0)::int AS refunded
       FROM krws_orders WHERE kakao_id = $1 AND mode = $2`, [kakaoId, mode, ['issued', 'redeeming', 'burned', 'refunded']]),
    // 상태가 from 인 주문만 고치고, 고친 주문을 돌려준다.
    // 다른 요청이 먼저 상태를 바꿨으면 아무것도 고치지 않고 undefined 를 돌려준다.
    // hash 를 주면 주문에 적힌 발행이나 소각 트랜잭션이 그 해시일 때만 고친다.
    update(orderId, from, fields, hash) {
      const names = Object.keys(fields);
      const sets = names.map((name, i) => `${name} = $${i + 3}`).join(', ');
      const same = hash ? ` AND $${names.length + 3} IN (issue_tx, redeem_tx)` : '';
      return oneOrder(`UPDATE krws_orders SET ${sets} WHERE order_id = $1 AND status = $2${same} RETURNING *`,
        [orderId, from, ...Object.values(fields), ...(hash ? [hash] : [])]);
    },
    // 이 주문의 발행(issue)이나 소각(redeem) 트랜잭션을 맡는다.
    // 먼저 넣은 요청만 true 를 받고, 기본 키가 겹치는 두 번째 요청은 false 를 받는다.
    // 표시를 넣은 요청이 트랜잭션을 DB 에 적기 전에 죽었을 수 있어서, 2분이 지난 표시는 다음 요청이 이어받는다.
    // 이어받을 때 시각을 새로 고치므로 둘이 동시에 이어받지는 못한다.
    claim: async (orderId, kind) => Boolean(await one(
      `INSERT INTO krws_sent (order_id, kind, resumable) VALUES ($1, $2, true)
       ON CONFLICT (order_id, kind) DO UPDATE SET created_at = now()
       WHERE krws_sent.resumable AND krws_sent.created_at < now() - interval '2 minutes'
       RETURNING order_id`, [orderId, kind])),
    // 예전 방식(resumable false)으로 넣은 표시가 2분 넘게 남아 있는지 본다.
    // 이런 표시는 트랜잭션이 이미 나갔을 수 있어서 claim 이 이어받지 않는다. 사람이 체인을 보고 풀어야 한다.
    oldClaim: async (orderId, kind) => Boolean(await one(
      `SELECT order_id FROM krws_sent WHERE order_id = $1 AND kind = $2 AND NOT resumable
       AND created_at < now() - interval '2 minutes'`, [orderId, kind])),
    // 트랜잭션을 못 보냈을 때 다시 시도할 수 있게 표시를 지운다.
    release: (orderId, kind) => db.query('DELETE FROM krws_sent WHERE order_id = $1 AND kind = $2', [orderId, kind]),
    // 체인에 보내는 잠금을 잡는다. 다른 요청이 잡고 있으면 0.1초마다 다시 해 보고, 10초 안에 못 잡으면 null 을 돌려준다.
    // 잡은 요청이 죽어도 30초가 지나면 풀린다. 잡은 요청만 풀 수 있게 token 을 같이 적는다.
    async lock() {
      const token = randomUUID();
      for (let i = 0; i < 100; i++) {
        const got = await one(
          `INSERT INTO krws_lock (name, token, until) VALUES ('chain', $1, now() + interval '30 seconds')
           ON CONFLICT (name) DO UPDATE SET token = $1, until = EXCLUDED.until WHERE krws_lock.until < now()
           RETURNING token`, [token]);
        if (got) return token;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return null;
    },
    unlock: token => db.query('DELETE FROM krws_lock WHERE token = $1', [token]),
    // 화면의 "최근 충전과 환불" 목록, 발행량 차트, 예상 도착 시간에 쓰는 값.
    // 모든 사람의 주문을 보지만 누구의 주문인지와 주문번호는 꺼내지 않는다.
    // 기록이 쌓여도 응답이 커지지 않게 changes 는 가장 최근 limit 건만 준다. 대신 전체 합계(issued, burned)를 따로 센다.
    async activity(mode, limit = 200) {
      // 발행이 확인된 주문은 그 시각에 +금액, 소각이 확인된 주문은 -금액. 시각 칸이 비어 있는 예전 주문은 주문 시각으로 대신한다.
      // 최근 것부터 limit 건을 가져온 뒤 오래된 것부터 놓는다. 같은 시각이면 발행(+)이 소각(-)보다 앞이다.
      const changes = (await db.query(
        `SELECT at, amount FROM (
           SELECT COALESCE(issued_at, created_at) AS at, amount FROM krws_orders WHERE mode = $1 AND issue_block IS NOT NULL
           UNION ALL
           SELECT COALESCE(burned_at, created_at), -amount FROM krws_orders WHERE mode = $1 AND redeem_block IS NOT NULL
         ) AS all_changes ORDER BY at DESC, amount ASC LIMIT $2`, [mode, limit])).rows.reverse();
      // 전체 기간의 발행과 소각 합계(원 단위, 주문 기준)
      const sums = await one(
        `SELECT COALESCE(sum(amount) FILTER (WHERE issue_block IS NOT NULL), 0)::int AS issued,
                COALESCE(sum(amount) FILTER (WHERE redeem_block IS NOT NULL), 0)::int AS burned
         FROM krws_orders WHERE mode = $1`, [mode]);
      // 최근 10건에서 결제 승인부터 발행 확인까지 걸린 시간의 평균(초)
      const arrival = await one(
        `SELECT round(avg(seconds))::int AS seconds, count(*)::int AS count FROM (
           SELECT extract(epoch FROM issued_at - paid_at) AS seconds FROM krws_orders
           WHERE mode = $1 AND paid_at IS NOT NULL AND issued_at IS NOT NULL ORDER BY issued_at DESC LIMIT 10) AS last`, [mode]);
      return { changes, arrival, issued: sums.issued, burned: sums.burned };
    },
    // 하루(zone 시간대 기준)마다 확인된 충전(발행)과 환불(소각) 금액. 최근 days 일, 오래된 날부터.
    async daily(mode, zone = 'Asia/Seoul', days = 30) {
      return (await db.query(
        `SELECT day, sum(issued)::bigint AS issued, sum(burned)::bigint AS burned FROM (
           SELECT to_char(COALESCE(issued_at, created_at) AT TIME ZONE $3, 'YYYY-MM-DD') AS day, amount AS issued, 0 AS burned
             FROM krws_orders WHERE mode = $1 AND issue_block IS NOT NULL
           UNION ALL
           SELECT to_char(COALESCE(burned_at, created_at) AT TIME ZONE $3, 'YYYY-MM-DD'), 0, amount
             FROM krws_orders WHERE mode = $1 AND redeem_block IS NOT NULL) AS moves
         WHERE day >= to_char(now() AT TIME ZONE $3 - make_interval(days => $2), 'YYYY-MM-DD')
         GROUP BY day ORDER BY day`, [mode, days - 1, zone])).rows.map(row => ({ day: row.day, issued: Number(row.issued), burned: Number(row.burned) }));
    },
    // 이 사람의 정산이 안 끝난 주문 수와 금액 합계
    unsettled: (kakaoId, mode) => one(
      `SELECT count(*)::int AS count, COALESCE(sum(amount), 0)::int AS amount FROM krws_orders
       WHERE kakao_id = $1 AND mode = $2 AND status IN ${UNSETTLED}`, [kakaoId, mode]),
    // 이 사람이 오늘(한국 시간 0시부터) 충전한 금액 합계. 결제까지 간 주문만 세고, 환불한 것도 오늘 충전한 것으로 센다.
    async todayTotal(kakaoId, mode) {
      const row = await one(
        `SELECT COALESCE(sum(amount), 0)::int AS total FROM krws_orders
         WHERE kakao_id = $1 AND mode = $2 AND status IN ${UNSETTLED.replace(')', ", 'refunded')")}
         AND created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul'`, [kakaoId, mode]);
      return row.total;
    },
    // 운영 화면의 대조 값. 시연 지갑 잔액과 맞춰 볼 "환불 안 한 주문(issued) 합계"와 환불 중(redeeming) 합계,
    // 소각은 됐는데 환불이 끝나지 않은 주문(STUCK_AFTER_BURN)의 건수·금액·주문번호 'krws_' 다음 8글자,
    // 10분 넘게 redeeming 인 주문 수. 주문번호는 앞 8글자만 꺼내고 주문한 사람은 꺼내지 않는다.
    async reconcile(mode) {
      // redeeming 은 소각을 보냈지만 확인 전이라 지갑에 KRWS 가 아직 남아 있을 수 있어서 따로 센다.
      const held = await one(
        `SELECT COALESCE(sum(amount) FILTER (WHERE status = 'issued'), 0)::int AS total,
                COALESCE(sum(amount) FILTER (WHERE status = 'redeeming'), 0)::int AS redeeming
         FROM krws_orders WHERE mode = $1`, [mode]);
      const burned = (await db.query(
        'SELECT substr(order_id, 6, 8) AS short, amount FROM krws_orders WHERE mode = $1 AND status = ANY($2) ORDER BY created_at DESC', [mode, STUCK_AFTER_BURN])).rows;
      // 소각을 요청한 시각은 krws_sent 에 있다. 없으면 주문 시각으로 대신한다.
      const slow = await one(
        `SELECT count(*)::int AS n FROM krws_orders o LEFT JOIN krws_sent s ON s.order_id = o.order_id AND s.kind = 'redeem'
         WHERE o.mode = $1 AND o.status = 'redeeming' AND COALESCE(s.created_at, o.created_at) < now() - interval '10 minutes'`, [mode]);
      return {
        held: held.total,
        redeeming: held.redeeming,
        burnedOnly: { count: burned.length, amount: burned.reduce((sum, row) => sum + row.amount, 0), ids: burned.slice(0, 5).map(row => row.short) },
        slowRedeeming: slow.n,
      };
    },
    // 최근 24시간 동안 이 사람이 도우미에게 한 질문 수. 세기만 하고 적지는 않는다.
    async askedToday(kakaoId) {
      return (await one("SELECT count(*)::int AS n FROM krws_questions WHERE kakao_id = $1 AND created_at > now() - interval '1 day'", [kakaoId])).n;
    },
    // 탈퇴한 사람의 흔적을 지운다. 주문은 발행량 기록으로 남기되 회원 번호를 left 로 바꿔서 누구 것인지 알 수 없게 하고,
    // 도우미 질문 횟수 기록은 지운다.
    async forget(kakaoId) {
      await db.query("UPDATE krws_orders SET kakao_id = 'left' WHERE kakao_id = $1", [kakaoId]);
      await db.query('DELETE FROM krws_questions WHERE kakao_id = $1', [kakaoId]);
    },
    // 최근 24시간 동안 이 사람이 한 질문 수(mine)와 모든 사람의 질문 수(total)
    async countQuestions(kakaoId) {
      // 하루치만 세므로 이틀이 지난 기록은 지운다
      await db.query("DELETE FROM krws_questions WHERE created_at < now() - interval '2 days'");
      const row = await one(
        `SELECT count(*)::int AS total, (count(*) FILTER (WHERE kakao_id = $1))::int AS mine
         FROM krws_questions WHERE created_at > now() - interval '1 day'`, [kakaoId]);
      return { mine: row.mine, total: row.total };
    },
    // 질문 하나를 적는다. 한도에 걸린 질문은 적지 않아서 한 사람이 합계 한도를 혼자 다 쓰지 못한다.
    async addQuestion(kakaoId) {
      await db.query('INSERT INTO krws_questions (kakao_id) VALUES ($1)', [kakaoId]);
    },
  };
}
