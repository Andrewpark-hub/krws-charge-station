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
  created_at timestamptz NOT NULL DEFAULT now()
)`;
// user_id 는 주문에 적는 회원 번호다(u_ 로 시작하는 무작위 값). agreed_at 은 약관과 개인정보 수집·이용에 동의한 시각이다.
// 예전에는 이 표에 틀린 횟수(failed)와 잠금(locked_until) 칸이 있었다. 이미 만든 DB 에는 칸이 남아 있지만 이제 쓰지 않는다.

// 비밀번호나 복구 코드를 틀린 횟수. 아이디와 접속한 곳(ip) 조합마다 센다.
// 아이디만으로 잠그면 남이 일부러 틀려서 그 사람을 잠글 수 있어서, 틀린 사람의 접속지만 잠그게 했다.
// ip 에는 IP 주소 그대로가 아니라 서버 비밀값으로 섞어 바꾼 값이 들어온다. 없는 아이디도 똑같이 센다(잠금 여부로 가입한 아이디를 알아내지 못하게).
const triesTable = `CREATE TABLE IF NOT EXISTS krws_tries (
  login_id text NOT NULL,
  ip text NOT NULL,
  failed integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (login_id, ip)
)`;
// 가입한 때와 접속한 곳. 한 곳에서 시간당 가입 수를 세는 데만 쓰고 하루가 지나면 지운다.
const signupsTable = `CREATE TABLE IF NOT EXISTS krws_signups (
  ip text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
)`;

// 환불하지 않은 충전이 남은 채로 탈퇴를 신청한 사람. 탈퇴를 신청한 때와 기록을 보관하는 기한(5년 뒤)을 적는다.
// 아이디로 가입한 사람은 krws_users 줄도 지우지 않고 남겨서, 같은 아이디와 비밀번호로 들어와 남은 충전을 환불받을 수 있게 한다.
// 카카오, 네이버, 구글로 들어온 사람은 주문에 그 회원번호가 그대로 남아 있어서 같은 방법으로 다시 로그인하면 된다.
const leftTable = `CREATE TABLE IF NOT EXISTS krws_left (
  user_id text PRIMARY KEY,
  left_at timestamptz NOT NULL DEFAULT now(),
  keep_until timestamptz NOT NULL DEFAULT now() + interval '5 years'
)`;

// 동의 기록. 누가 어느 약관 버전의 어떤 항목에 언제 동의했는지 한 줄씩 쌓는다. 회원으로 있는 동안에는 고치거나 지우지 않는다.
// user_key 는 아이디 가입자면 회원 번호(u_...), 카카오로 들어온 사람이면 'kakao:' + 카카오 회원번호,
// 네이버나 구글로 들어온 사람이면 회원 번호 그대로('naver:...', 'google:...')다.
// 탈퇴를 마치면 개인정보 처리방침의 보관 기간에 맞춰 회원 정보와 같이 지운다(forgetConsents).
const consentsTable = `CREATE TABLE IF NOT EXISTS krws_consents (
  id serial PRIMARY KEY,
  user_key text NOT NULL,
  item text NOT NULL,
  version text NOT NULL,
  agreed boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
)`;

// 지금 이용약관 버전. public/terms.html 의 버전과 같아야 한다. 약관을 고치면 이 값을 올린다.
// 저장된 버전이 이 값과 다르면 로그인한 뒤 동의를 다시 받고, 그 전까지는 충전만 막는다.
export const TERMS_VERSION = 'v2';
// 필수 동의 항목 네 가지: 만 14세 이상, 이용약관, 개인정보 수집과 이용, 나라 밖 보관. 선택 항목은 없다.
export const CONSENT_ITEMS = ['age', 'terms', 'privacy', 'overseas'];
// 로그인한 방법. 회원 번호 모양으로 가린다. 카카오 회원번호는 예전부터 숫자만 저장해 왔고(주문, 동의 기록), 그대로 둔다.
// 네이버와 구글로 들어온 사람은 처음부터 'naver:', 'google:' 을 붙여서 저장한다.
export const loginKind = id => id === 'mock' ? 'mock' : id.startsWith('u_') ? 'id' : id.startsWith('naver:') ? 'naver' : id.startsWith('google:') ? 'google' : 'kakao';
// 동의 기록에 쓰는 사람 이름표. 모의 로그인은 모든 사람이 같은 사용자라서 기록하지 않는다(null).
// 카카오만 앞에 'kakao:' 를 붙이고, 나머지는 회원 번호를 그대로 쓴다(네이버, 구글은 이미 앞에 붙어 있다).
export const consentKey = id => id === 'mock' ? null : loginKind(id) === 'kakao' ? 'kakao:' + id : id;

// 로그인 쿠키에 같이 넣는 세션 번호. 이 번호를 올리면 이전 번호가 적힌 쿠키는 모두 쓸 수 없게 된다.
// 이미 만들어진 표에는 CREATE TABLE 이 다시 돌아도 칸이 늘지 않아서 따로 더한다.
const sessionColumn = 'ALTER TABLE krws_users ADD COLUMN IF NOT EXISTS session_no integer NOT NULL DEFAULT 0';

export const LOCK_AFTER = 5; // 연달아 이만큼 틀리면 5분 동안 잠근다
export const SIGNUP_PER_IP = 5; // 한 곳에서 한 시간에 이만큼까지 가입할 수 있다

export function openUsers(db) {
  const one = async (sql, values) => (await db.query(sql, values)).rows[0];
  return {
    async createTables() {
      await db.query(table);
      await db.query(sessionColumn);
      await db.query(leftTable);
      await db.query(triesTable);
      await db.query(signupsTable);
      await db.query(consentsTable);
    },
    // 새 회원을 넣는다. 이미 있는 아이디면 넣지 않고 undefined 를 돌려준다.
    add: user => one(
      `INSERT INTO krws_users (user_id, login_id, nickname, password_hash, recovery_hash) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (login_id) DO NOTHING RETURNING *`,
      [user.userId, user.loginId, user.nickname, user.passwordHash, user.recoveryHash]),
    find: loginId => one('SELECT * FROM krws_users WHERE login_id = $1', [String(loginId)]),
    findById: userId => one('SELECT * FROM krws_users WHERE user_id = $1', [userId]),
    // 이 아이디가 이 접속지에서 지금 잠겨 있는지
    async locked(loginId, ip) {
      return Boolean((await one('SELECT locked_until > now() AS locked FROM krws_tries WHERE login_id = $1 AND ip = $2', [loginId, ip]))?.locked);
    },
    // 비밀번호나 복구 코드가 틀릴 때마다 센다. 다섯 번째에 5분 동안 잠그고 횟수를 0 으로 되돌린다.
    async fail(loginId, ip) {
      // 하루 넘게 건드리지 않은 줄은 지운다(없는 아이디로 줄이 쌓이는 것도 막는다)
      await db.query("DELETE FROM krws_tries WHERE updated_at < now() - interval '1 day'");
      await db.query(
        `INSERT INTO krws_tries (login_id, ip, failed) VALUES ($1, $2, 1)
         ON CONFLICT (login_id, ip) DO UPDATE SET
           failed = CASE WHEN krws_tries.failed + 1 >= ${LOCK_AFTER} THEN 0 ELSE krws_tries.failed + 1 END,
           locked_until = CASE WHEN krws_tries.failed + 1 >= ${LOCK_AFTER} THEN now() + interval '5 minutes' ELSE krws_tries.locked_until END,
           updated_at = now()`, [loginId, ip]);
    },
    // 로그인에 성공하면 이 접속지에서 틀린 횟수를 지운다
    clear: (loginId, ip) => db.query('DELETE FROM krws_tries WHERE login_id = $1 AND ip = $2', [loginId, ip]),
    // 비밀번호를 바꾼다. 복구 코드로 바꿨을 때는 쓴 코드를 버리고 새 코드를 같이 저장한다. 그 아이디의 틀린 기록은 모두 지운다.
    async setPassword(userId, passwordHash, recoveryHash) {
      const user = await one(
        'UPDATE krws_users SET password_hash = $2, recovery_hash = COALESCE($3, recovery_hash) WHERE user_id = $1 RETURNING login_id',
        [userId, passwordHash, recoveryHash ?? null]);
      if (user) await db.query('DELETE FROM krws_tries WHERE login_id = $1', [user.login_id]);
    },
    // 세션 번호를 하나 올리고 새 번호를 돌려준다. 다른 기기의 로그인 쿠키는 이 순간부터 쓸 수 없다.
    async newSession(userId) {
      return (await one('UPDATE krws_users SET session_no = session_no + 1 WHERE user_id = $1 RETURNING session_no', [userId]))?.session_no;
    },
    // 닉네임만 바꾼다
    setNickname: (userId, nickname) => db.query('UPDATE krws_users SET nickname = $2 WHERE user_id = $1', [userId, nickname]),
    // 탈퇴하면 회원 줄을 지운다
    remove: userId => db.query('DELETE FROM krws_users WHERE user_id = $1', [userId]),
    // 탈퇴 신청을 적는다. 이미 신청한 사람이면 처음 신청한 줄을 그대로 돌려준다.
    async markLeft(userId) {
      await db.query('INSERT INTO krws_left (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
      return one('SELECT * FROM krws_left WHERE user_id = $1', [userId]);
    },
    // 탈퇴를 신청한 사람이면 그 줄을, 아니면 undefined 를 돌려준다
    leftOf: userId => one('SELECT * FROM krws_left WHERE user_id = $1', [userId]),
    // 탈퇴를 마치면 신청 줄도 지운다
    unmarkLeft: userId => db.query('DELETE FROM krws_left WHERE user_id = $1', [userId]),
    // 필수 네 항목에 지금 버전으로 동의했다고 적는다
    agree: userKey => db.query(
      'INSERT INTO krws_consents (user_key, item, version, agreed) SELECT $1, item, $3, true FROM unnest($2::text[]) AS item',
      [userKey, CONSENT_ITEMS, TERMS_VERSION]),
    // 지금 버전의 필수 항목 가운데 하나라도 동의 기록이 없으면 참
    async needsConsent(userKey) {
      if (!userKey) return false;
      const row = await one('SELECT count(DISTINCT item)::int AS n FROM krws_consents WHERE user_key = $1 AND version = $2 AND agreed AND item = ANY($3)',
        [userKey, TERMS_VERSION, CONSENT_ITEMS]);
      return row.n < CONSENT_ITEMS.length;
    },
    // 마지막으로 동의한 줄(약관 버전과 때). 내 정보 화면에 보여 준다.
    lastConsent: userKey => one('SELECT version, at FROM krws_consents WHERE user_key = $1 AND agreed ORDER BY id DESC LIMIT 1', [userKey]),
    // 탈퇴를 마치면 동의 기록도 지운다
    forgetConsents: userKey => db.query('DELETE FROM krws_consents WHERE user_key = $1', [userKey]),
    // 최근 한 시간 동안 가입한 사람 수. 한꺼번에 너무 많이 가입하는 것을 막는 데 쓴다.
    async recentCount() {
      return (await one("SELECT count(*)::int AS n FROM krws_users WHERE created_at > now() - interval '1 hour'")).n;
    },
    // 이 접속지에서 최근 한 시간 동안 가입한 사람 수
    async recentCountFrom(ip) {
      return (await one("SELECT count(*)::int AS n FROM krws_signups WHERE ip = $1 AND created_at > now() - interval '1 hour'", [ip])).n;
    },
    // 가입이 되면 접속지를 적는다. 하루가 지난 기록은 같이 지운다.
    async noteSignup(ip) {
      await db.query("DELETE FROM krws_signups WHERE created_at < now() - interval '1 day'");
      await db.query('INSERT INTO krws_signups (ip) VALUES ($1)', [ip]);
    },
  };
}
