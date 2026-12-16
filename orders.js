// 주문과 충전 내역을 Postgres 에 저장한다.
// db 는 query(sql, 값들) 을 부르면 { rows } 를 돌려주는 것이면 된다.
// Vercel 에서는 Neon(pg), 내 컴퓨터와 테스트에서는 PGlite 가 들어온다. 아래 코드는 둘이 같이 쓴다.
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
  // 도우미에게 질문한 기록. 한 사람이 하루에 물을 수 있는 횟수를 세는 데 쓴다.
  `CREATE TABLE IF NOT EXISTS krws_questions (
    kakao_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
];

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
    update(orderId, from, fields) {
      const names = Object.keys(fields);
      const sets = names.map((name, i) => `${name} = $${i + 3}`).join(', ');
      return one(`UPDATE krws_orders SET ${sets} WHERE order_id = $1 AND status = $2 RETURNING *`, [orderId, from, ...Object.values(fields)]);
    },
    // 이 주문의 발행(issue)이나 소각(redeem) 트랜잭션을 맡는다.
    // 먼저 넣은 요청만 true 를 받고, 기본 키가 겹치는 두 번째 요청은 false 를 받는다.
    claim: async (orderId, kind) =>
      Boolean(await one('INSERT INTO krws_sent (order_id, kind) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING order_id', [orderId, kind])),
    // 트랜잭션을 못 보냈을 때 다시 시도할 수 있게 표시를 지운다.
    release: (orderId, kind) => db.query('DELETE FROM krws_sent WHERE order_id = $1 AND kind = $2', [orderId, kind]),
    // 질문 하나를 적고, 최근 24시간 동안 이 사람이 한 질문 수를 돌려준다.
    async countQuestion(kakaoId) {
      await db.query('INSERT INTO krws_questions (kakao_id) VALUES ($1)', [kakaoId]);
      const row = await one("SELECT count(*)::int AS n FROM krws_questions WHERE kakao_id = $1 AND created_at > now() - interval '1 day'", [kakaoId]);
      return row.n;
    },
  };
}
