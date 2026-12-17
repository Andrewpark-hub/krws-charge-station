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
    ADD COLUMN IF NOT EXISTS burned_at timestamptz`,
  // 도우미에게 질문한 기록. 한 사람이 하루에 물을 수 있는 횟수를 세는 데 쓴다.
  `CREATE TABLE IF NOT EXISTS krws_questions (
    kakao_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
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
];

// 정산이 아직 안 끝난 주문 상태. 결제는 됐는데 발행을 기다리거나, KRWS 를 갖고 있거나(환불 안 함),
// 환불이나 결제 취소가 진행 중인 것이다. created(결제 전), rejected, canceled, refunded 는 돈이 남아 있지 않다.
const UNSETTLED = "('paid', 'issuing', 'issued', 'failed', 'redeeming', 'burned')";

export function openOrders(db) {
  const one = async (sql, values) => (await db.query(sql, values)).rows[0];
  return {
    // 표가 없으면 만든다. 서버가 켜질 때 한 번 부른다.
    async createTables() {
      for (const sql of tables) await db.query(sql);
    },
    // kakaoId 는 주문한 사람의 카카오 회원번호다. 모의 로그인이면 mock 이 들어간다.
    add: (orderId, amount, mode, kakaoId) =>
      one('INSERT INTO krws_orders (order_id, amount, mode, kakao_id) VALUES ($1, $2, $3, $4) RETURNING *', [orderId, amount, mode, kakaoId]),
    find: orderId => one('SELECT * FROM krws_orders WHERE order_id = $1', [String(orderId)]),
    // 내 주문 가운데 결제까지 간 것만 최근 순으로 보여 준다.
    async list(kakaoId, mode) {
      return (await db.query(
        "SELECT * FROM krws_orders WHERE kakao_id = $1 AND mode = $2 AND status <> 'created' ORDER BY created_at DESC LIMIT 30",
        [kakaoId, mode])).rows;
    },
    // 상태가 from 인 주문만 고치고, 고친 주문을 돌려준다.
    // 다른 요청이 먼저 상태를 바꿨으면 아무것도 고치지 않고 undefined 를 돌려준다.
    // hash 를 주면 주문에 적힌 발행이나 소각 트랜잭션이 그 해시일 때만 고친다.
    update(orderId, from, fields, hash) {
      const names = Object.keys(fields);
      const sets = names.map((name, i) => `${name} = $${i + 3}`).join(', ');
      const same = hash ? ` AND $${names.length + 3} IN (issue_tx, redeem_tx)` : '';
      return one(`UPDATE krws_orders SET ${sets} WHERE order_id = $1 AND status = $2${same} RETURNING *`,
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
    async activity(mode) {
      // 발행이 확인된 주문은 그 시각에 +금액, 소각이 확인된 주문은 -금액. 시각 칸이 비어 있는 예전 주문은 주문 시각으로 대신한다.
      const changes = (await db.query(
        `SELECT COALESCE(issued_at, created_at) AS at, amount FROM krws_orders WHERE mode = $1 AND issue_block IS NOT NULL
         UNION ALL
         SELECT COALESCE(burned_at, created_at), -amount FROM krws_orders WHERE mode = $1 AND redeem_block IS NOT NULL
         ORDER BY at, amount DESC`, [mode])).rows;
      // 최근 10건에서 결제 승인부터 발행 확인까지 걸린 시간의 평균(초)
      const arrival = await one(
        `SELECT round(avg(seconds))::int AS seconds, count(*)::int AS count FROM (
           SELECT extract(epoch FROM issued_at - paid_at) AS seconds FROM krws_orders
           WHERE mode = $1 AND paid_at IS NOT NULL AND issued_at IS NOT NULL ORDER BY issued_at DESC LIMIT 10) AS last`, [mode]);
      return { changes, arrival };
    },
    // 이 사람의 정산이 안 끝난 주문 수와 금액 합계
    unsettled: (kakaoId, mode) => one(
      `SELECT count(*)::int AS count, COALESCE(sum(amount), 0)::int AS amount FROM krws_orders
       WHERE kakao_id = $1 AND mode = $2 AND status IN ${UNSETTLED}`, [kakaoId, mode]),
    // 탈퇴한 사람의 흔적을 지운다. 주문은 발행량 기록으로 남기되 회원 번호를 left 로 바꿔서 누구 것인지 알 수 없게 하고,
    // 도우미 질문 횟수 기록은 지운다.
    async forget(kakaoId) {
      await db.query("UPDATE krws_orders SET kakao_id = 'left' WHERE kakao_id = $1", [kakaoId]);
      await db.query('DELETE FROM krws_questions WHERE kakao_id = $1', [kakaoId]);
    },
    // 질문 하나를 적고, 최근 24시간 동안 이 사람이 한 질문 수를 돌려준다.
    async countQuestion(kakaoId) {
      // 하루치만 세므로 이틀이 지난 기록은 지운다
      await db.query("DELETE FROM krws_questions WHERE created_at < now() - interval '2 days'");
      await db.query('INSERT INTO krws_questions (kakao_id) VALUES ($1)', [kakaoId]);
      const row = await one("SELECT count(*)::int AS n FROM krws_questions WHERE kakao_id = $1 AND created_at > now() - interval '1 day'", [kakaoId]);
      return row.n;
    },
  };
}
