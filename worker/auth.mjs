import { identity } from './access.mjs';

const cookie = '__Host-journal';
const lifetime = 30 * 86400;
const bytes = s => new TextEncoder().encode(s);
const hex = data => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
const digest = async value => hex(await crypto.subtle.digest('SHA-256', bytes(value)));
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const schema = [
  'CREATE TABLE IF NOT EXISTS accounts (email TEXT PRIMARY KEY, owner TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, verifier TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires)',
  'CREATE TABLE IF NOT EXISTS auth_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS auth_expiry ON auth_limits(expires)'
];

// 新库只在第一次访问账号表时初始化，保留原有日志表。
async function batch(db, statements) {
  try { return await db.batch(statements); }
  catch (e) {
    if (!/no such table: (accounts|sessions|auth_limits)\b/.test(e.message)) throw e;
    await db.batch(schema.map(s => db.prepare(s)));
    return db.batch(statements);
  }
}

async function verifier(proof, salt) {
  // 浏览器先做一次慢哈希。服务端再用独立随机盐派生验证值，数据库不保存可直接登录的凭证。
  const key = await crypto.subtle.importKey('raw', bytes(proof), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: 100000
  }, key, 256));
}

const tokenOf = request => request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-journal=([a-f0-9]{64})(?:;|$)/)?.[1];
const now = () => Math.floor(Date.now() / 1000);

export async function sessionUser(request, db) {
  const token = tokenOf(request);
  if (!token) return null;
  const [row] = await batch(db, [db.prepare(
    'SELECT a.owner AS id, a.email FROM sessions s JOIN accounts a ON a.owner=s.owner WHERE s.hash=? AND s.expires>?'
  ).bind(await digest(token), now())]);
  return row.results[0] || null;
}

function reply(body, status = 200, token) {
  const headers = {'Cache-Control': 'private, no-store'};
  if (token !== undefined) headers['Set-Cookie'] =
    `${cookie}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${token ? lifetime : 0}`;
  return Response.json(body, {status, headers});
}
const fail = (error, status) => reply({error}, status);

async function limited(db, request, email, registering) {
  const time = now();
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const count = async key => db.prepare(
    'INSERT INTO auth_limits VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits'
  ).bind(await digest(key + ':' + Math.floor(time / 900)), time + 900);
  const [network, account] = await batch(db, [
    await count((registering ? 'new:' : 'login:') + ip), await count('email:' + email),
    db.prepare('DELETE FROM auth_limits WHERE expires<=?').bind(time),
    db.prepare('DELETE FROM sessions WHERE expires<=?').bind(time)
  ]);
  return network.results[0].hits > (registering ? 10 : 60) || account.results[0].hits > 15;
}

export async function auth(request, env, action) {
  const db = env.DB;
  if (request.method !== 'POST') return fail('请使用站内登录表单。', 405);
  if (request.headers.get('Origin') !== new URL(request.url).origin ||
      request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return fail('仅允许同站请求。', 403);
  const previous = tokenOf(request);
  if (action === 'register' && env.ALLOW_ACCESS_CLAIM === '1') {
    return fail('旧账号绑定期间暂停注册，请选择「绑定旧账号」。', 403);
  }
  if (action === 'logout') {
    if (previous) await batch(db, [db.prepare('DELETE FROM sessions WHERE hash=?').bind(await digest(previous))]);
    return reply({ok: true}, 200, '');
  }
  if (Number(request.headers.get('Content-Length')) > 2048) return fail('请求过大。', 413);
  const body = await request.text();
  if (body.length > 2048) return fail('请求过大。', 413);
  let data;
  try { data = JSON.parse(body); } catch { return fail('请求格式错误。', 400); }
  const email = typeof data?.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof data?.proof !== 'string' || !/^[a-f0-9]{64}$/.test(data.proof)) return fail('请检查邮箱和密码。', 400);
  if (await limited(db, request, email, action !== 'login')) return fail('尝试过多，请 15 分钟后再试。', 429);
  let owner;
  if (action === 'claim') {
    if (env.ALLOW_ACCESS_CLAIM !== '1' || !env.ACCESS_AUD ||
        !/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(env.ACCESS_TEAM_DOMAIN || '')) {
      return fail('旧账号绑定未开启，请联系站点管理员。', 403);
    }
    const legacy = await identity(request, env);
    if (!legacy?.id || legacy.id.startsWith('user:') || legacy.email.toLowerCase() !== email) {
      return fail('请先用原 Access 邮箱验证，并核对绑定配置。', 403);
    }
    owner = legacy.id;
    const [old] = await batch(db, [db.prepare('SELECT owner FROM journal_versions WHERE owner=?').bind(owner)]);
    if (!old.results.length) return fail('这个身份没有旧日志，未执行绑定。', 409);
  }
  let row;
  if (action !== 'register') {
    const [result] = await batch(db, [db.prepare('SELECT * FROM accounts WHERE email=?').bind(email)]);
    row = result.results[0];
  }
  if (action === 'login' || row) {
    const candidate = await verifier(data.proof, row?.salt || random());
    if (!row || await digest(candidate) !== await digest(row.verifier)) return fail('邮箱或密码不正确。', 401);
    if (action === 'login') {
      owner = row.owner;
    } else {
      if (!row.owner.startsWith('user:')) return fail('账号已经绑定，请直接登录。', 409);
      // 在同一事务里检查空账号、切换归属并撤销旧会话。两边日志均不改写。
      const [linked] = await batch(db, [
        db.prepare(`UPDATE OR IGNORE accounts SET owner=?
          WHERE email=? AND owner=? AND verifier=?
          AND NOT EXISTS (SELECT 1 FROM journal_versions WHERE owner=?)
          AND NOT EXISTS (SELECT 1 FROM journal_parts WHERE owner=?)
          RETURNING owner`).bind(owner, email, row.owner, row.verifier, row.owner, row.owner),
        db.prepare('DELETE FROM sessions WHERE owner=? AND NOT EXISTS (SELECT 1 FROM accounts WHERE owner=?)')
          .bind(row.owner, row.owner)
      ]);
      if (!linked.results.length) return fail('新账号已有云端数据或账号绑定冲突，未合并或覆盖记录。', 409);
    }
  } else {
    owner ??= 'user:' + crypto.randomUUID();
    const salt = random();
    const [created] = await batch(db, [db.prepare(
      'INSERT OR IGNORE INTO accounts VALUES (?,?,?,?) RETURNING owner'
    ).bind(email, owner, salt, await verifier(data.proof, salt))]);
    if (!created.results.length) return fail('账号已存在或已经绑定，请登录。', 409);
  }
  const token = random();
  const statements = [db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(await digest(token), owner, now() + lifetime)];
  if (previous) statements.push(db.prepare('DELETE FROM sessions WHERE hash=?').bind(await digest(previous)));
  await batch(db, statements);
  return reply({ok: true}, 200, token);
}
