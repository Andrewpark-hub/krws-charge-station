// 아이디와 비밀번호로 가입한 회원을 Postgres 에 저장한다. orders.js 처럼 db 는 query 를 부를 수 있으면 된다.
// 받는 것은 아이디, 비밀번호, 닉네임뿐이다. 이메일, 전화번호, 이름은 받지 않는다.
// 비밀번호와 복구 코드는 auth.js 의 hashSecret 으로 바꾼 값만 저장한다.
const table = `CREATE TABLE IF NOT EXISTS krws_users (
  user_id text PRIMARY KEY,
  login_id text UNIQUE NOT NULL,
  nickname text NOT NULL,
  password_hash text NOT NULL,
  recovery_hash text NOT NULL,
  agreed_at timestamptz NOT NULL DEFAULT now(),
  failed integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
)`;
// user_id 는 주문에 적는 회원 번호다(u_ 로 시작하는 무작위 값). agreed_at 은 약관과 개인정보 수집·이용에 동의한 시각,
// failed 는 비밀번호를 연달아 틀린 횟수, locked_until 은 로그인이 잠긴 시각의 끝이다.

export const LOCK_AFTER = 5; // 연달아 이만큼 틀리면 5분 동안 잠근다

export function openUsers(db) {
  const one = async (sql, values) => (await db.query(sql, values)).rows[0];
  return {
    createTables: () => db.query(table),
    // 새 회원을 넣는다. 이미 있는 아이디면 넣지 않고 undefined 를 돌려준다.
    add: user => one(
      `INSERT INTO krws_users (user_id, login_id, nickname, password_hash, recovery_hash) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (login_id) DO NOTHING RETURNING *`,
      [user.userId, user.loginId, user.nickname, user.passwordHash, user.recoveryHash]),
    // locked 는 지금 잠겨 있는지다
    find: loginId => one('SELECT *, COALESCE(locked_until > now(), false) AS locked FROM krws_users WHERE login_id = $1', [String(loginId)]),
    findById: userId => one('SELECT * FROM krws_users WHERE user_id = $1', [userId]),
    // 비밀번호나 복구 코드가 틀릴 때마다 센다. 다섯 번째에 5분 동안 잠그고 횟수를 0 으로 되돌린다.
    fail: userId => db.query(
      `UPDATE krws_users SET
         failed = CASE WHEN failed + 1 >= ${LOCK_AFTER} THEN 0 ELSE failed + 1 END,
         locked_until = CASE WHEN failed + 1 >= ${LOCK_AFTER} THEN now() + interval '5 minutes' ELSE locked_until END
       WHERE user_id = $1`, [userId]),
    // 로그인에 성공하면 틀린 횟수를 지운다
    clear: userId => db.query('UPDATE krws_users SET failed = 0, locked_until = NULL WHERE user_id = $1', [userId]),
    // 비밀번호를 바꾼다. 복구 코드로 바꿨을 때는 쓴 코드를 버리고 새 코드를 같이 저장한다.
    setPassword: (userId, passwordHash, recoveryHash) => db.query(
      'UPDATE krws_users SET password_hash = $2, recovery_hash = COALESCE($3, recovery_hash), failed = 0, locked_until = NULL WHERE user_id = $1',
      [userId, passwordHash, recoveryHash ?? null]),
    // 탈퇴하면 회원 줄을 지운다
    remove: userId => db.query('DELETE FROM krws_users WHERE user_id = $1', [userId]),
    // 최근 한 시간 동안 가입한 사람 수. 한꺼번에 너무 많이 가입하는 것을 막는 데 쓴다.
    async recentCount() {
      return (await one("SELECT count(*)::int AS n FROM krws_users WHERE created_at > now() - interval '1 hour'")).n;
    },
  };
}
