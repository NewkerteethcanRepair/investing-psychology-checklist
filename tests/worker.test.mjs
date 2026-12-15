// Node 22.13+; run the Worker's actual SQL in a disposable SQLite database.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.mjs';
import {journalClient, parseJournal} from '../src/composables/cloudJournal.mjs';

const sql = new DatabaseSync(':memory:');
const DB = {
  prepare(query) {
    return {
      query, args: [],
      bind(...args) { return {...this, args}; }
    };
  },
  async batch(statements) {
    sql.exec('BEGIN');
    try {
      const result = statements.map(({query, args}) => ({
        results: sql.prepare(query).all(...args)
      }));
      sql.exec('COMMIT');
      return result;
    } catch (e) {
      sql.exec('ROLLBACK');
      throw e;
    }
  }
};
const env = {DB, ACCESS_TEAM_DOMAIN: 'example.cloudflareaccess.com', ACCESS_AUD: 'journal'};
const alg = {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'};
const keys = await crypto.subtle.generateKey({...alg, modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1])}, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
let redirectCerts = true;
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://example.cloudflareaccess.com/cdn-cgi/access/certs');
  assert.equal(options.redirect, 'manual');
  if (redirectCerts) return Response.redirect('https://other.example.org', 302);
  return Response.json({keys: [{...jwk, kid: 'local'}]});
};
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function token(extra = {}) {
  const claims = {iss: 'https://' + env.ACCESS_TEAM_DOMAIN, sub: 'a', aud: ['journal'],
    exp: Date.now() / 1000 + 3600, email: 'test@example.org', ...extra};
  const message = b64({alg: 'RS256', kid: 'local'}) + '.' + b64(claims);
  const sig = await crypto.subtle.sign(alg, keys.privateKey, Buffer.from(message));
  return message + '.' + Buffer.from(sig).toString('base64url');
}
const legacy = await token();
const origin = 'https://journal.example.org';
async function api(auth, data, status = 200, source = origin, bindings = env) {
  const res = await worker.fetch(new Request(origin + '/api/journal', {
    method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
    headers: {Origin: source, 'Content-Type': 'application/json', Cookie: auth}
  }), bindings);
  const result = await res.json();
  assert.equal(res.status, status, result.error || 'Unexpected status');
  return result;
}
import { prepareCloudBaseImport, backupSchema } from '../src/composables/cloudBaseBackup.mjs';
import { credentials } from '../src/composables/account.mjs';
import { identity } from '../worker/access.mjs';
import { commit, load } from '../worker/journal.mjs';
const original = await credentials('Test@Example.org', 'long example pass');
async function sign(action, data, status, headers = {}, bindings = {DB}) {
  const res = await worker.fetch(new Request(origin + '/api/auth/' + action, {
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json', ...headers},
    body: JSON.stringify(data)
  }), bindings);
  assert.equal(res.status, status, JSON.stringify(await res.json()));
  const cookie = res.headers.get('Set-Cookie');
  if (status === 200 && action !== 'logout') {
    assert.match(cookie, /Secure; HttpOnly; SameSite=Lax; Max-Age=2592000/);
  }
  return cookie?.split(';')[0];
}
await api('', undefined, 401);
await api('CF_Authorization=' + legacy, undefined, 401);
await sign('register', original, 403, {Origin: 'https://other.example.org'});
const claimEnv = {...env, ALLOW_ACCESS_CLAIM: '1'};
const access = {'Cf-Access-Jwt-Assertion': legacy};
await sign('register', original, 403, {}, claimEnv);
await sign('claim', original, 403, access, env);
await sign('claim', original, 403, {}, claimEnv);
const verify = cookie => identity(new Request(origin, {headers:{Cookie:'CF_Authorization=' + cookie}}), env);
assert.equal((await verify(legacy)).status, 503);
redirectCerts = false;
assert.equal((await verify(legacy)).id, 'a');
for (const invalid of ['bad', legacy.slice(0,-10) + 'AAAAAAAAAA', await token({exp: 1}),
  await token({aud: ['wrong']}), await token({email: ''}), await token({iss: 'https://other.cloudflareaccess.com'})]) {
  assert.ok(!(await verify(invalid))?.id);
}
await load(DB, 'a');
sql.exec(`INSERT INTO journal_versions VALUES ('a','old'); INSERT INTO journal_parts VALUES ('a','trade:prior',0,'{"id":"prior"}')`);
await sign('claim', {...original,email:'other@example.org'}, 403, access, claimEnv);
const bound = await sign('claim', original, 200, access, claimEnv);
assert.equal(parseJournal(await api(bound)).trades[0].id, 'prior');
await sign('claim', original, 409, access, claimEnv);
await sign('logout', {}, 200, {Cookie:bound});
await api(bound, undefined, 401);
await sign('login', {...original, proof: 'a'.repeat(64)}, 401);
const a = await sign('login', original, 200);
assert.equal((await api(a)).user.id,'a');
assert.equal((await api(a)).version,'old');
// 已注册同邮箱时，原 Access 凭证与站内密码缺一不可。
for (const sub of ['empty', 'occupied']) {
  sql.exec('DELETE FROM auth_limits'); // 每个独立场景使用新的限流窗口。
  const email = sub + '@example.org';
  const account = await credentials(email, '123456');
  const headers = {'Cf-Access-Jwt-Assertion': await token({email, sub})};
  const before = await sign('register', account, 200);
  const id = (await api(before)).user.id;
  await sign('claim', account, 409, headers, claimEnv);
  sql.prepare("INSERT INTO journal_versions VALUES (?, 'prior')").run(sub);
  sql.prepare("INSERT INTO journal_parts VALUES (?, 'trade:prior', 0, ?)").run(sub, '{"id":"prior"}');
  await sign('claim', account, 403, {}, claimEnv);
  await sign('claim', {...account, proof:'b'.repeat(64)}, 401, headers, claimEnv);
  assert.equal((await api(before)).user.id, id);
  if (sub === 'occupied') {
    await api(before, {account:id, version:'', trades:[{id:'new',asset:'BTC',date:'2026-01-01'}]});
    await sign('claim', account, 409, headers, claimEnv);
    assert.equal(parseJournal(await api(before)).trades[0].id, 'new');
    assert.equal((await load(DB, sub)).parts[0].name, 'trade:prior');
  } else {
    const after = await sign('claim', account, 200, headers, claimEnv);
    await api(before, undefined, 401);
    assert.equal(await commit(DB, id, {version:'', templates:[]}), null);
    assert.equal(parseJournal(await api(after)).trades[0].id, 'prior');
    assert.equal((await api(await sign('login', account, 200))).user.id, sub);
  }
}
sql.exec("DELETE FROM journal_parts; DELETE FROM journal_versions");
await assert.rejects(credentials('another@example.org', '12345'), /6 至 128/);
const second = await credentials('another@example.org', '012345');
const b = await sign('register', {...second,owner:'a'}, 200);
const other = (await api(b)).user.id;
const numericLogin = await sign('login', await credentials('another@example.org', '012345'), 200);
assert.equal((await api(numericLogin)).user.id, other);
assert.match(other,/^user:/);
await sign('register', second, 409);
assert.equal((await api(a)).version, '');
const trade = {id: 'x', asset: 'BTC', date: '2026-01-05', actions: [{id: 't', note: '记录'}]};
const start = {account: 'a', version: '', trades: [trade]};
await api(b, start, 403);
await api(a, start, 403, 'https://other.example.org');
await api(a, {...start, trades: [trade,trade]}, 400);
const v1 = (await api(a, start)).version;
await api(a, {...start, trades: [], clear: true}, 409);
assert.deepEqual(parseJournal(await api(a)).trades, [trade]);
assert.deepEqual(parseJournal(await api(b)).trades, []);
await api(b, {...start, account:other});
const orders = {schema: 'okx-order-history-v1', orders: [], unmatchedFills: [],
  period: '导入📈'.repeat(330000)};
const templates = [{id: 'rule'}];
const edit = {...trade, actions: [], review: '已复盘'};
const v2 = (await api(a, {...start, version: v1, trades: [edit], orders, templates})).version;
const read = parseJournal(await api(a));
assert.deepEqual(read.trades, [edit]);
assert.ok(read.orders.period === orders.period);
const v3 = (await api(a, {version:v2, account:'a', remove:['x']})).version;
assert.equal(parseJournal(await api(a)).trades.length, 0);
const v4 = (await api(a, {...start, version:v3})).version;
await api(a, {account:'a',version:v4,clear:true});
const cleared = parseJournal(await api(a));
assert.deepEqual(cleared.templates, templates);
assert.equal(cleared.trades.length, 0);
assert.ok(cleared.orders.period === orders.period);
assert.deepEqual(parseJournal(await api(b)).trades, [trade]);
// Exercise the actual browser client against the Worker, including two tabs.
const certificates = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (url !== '/api/journal') return certificates(url);
  const headers = {...init.headers, Origin: origin, Cookie: b};
  return worker.fetch(new Request(origin + url, {...init, headers}), env);
};
const desktop = journalClient(), phone = journalClient();
await desktop.load();
await phone.load();
await desktop.save({trades:[edit]});
await assert.rejects(phone.save({clear:true}), /刷新/);
assert.deepEqual((await phone.load()).trades, [edit]);
await phone.save({remove:['x']});
assert.deepEqual((await desktop.load()).trades, []);
const empty = await desktop.load();
const backup = {
  schema: backupSchema, templates: [{id: 'sample'}],
  orders: {schema:'okx-order-history-v1', orders: [], unmatchedFills: []},
  trades: Array.from({length: 63}, (_, i) => ({...trade, id: 'legacy-' + i, psychology: {decisionCheck:{action:'entry'}}})),
};
assert.throws(() => prepareCloudBaseImport({...backup, trades:[trade, trade]}, empty));
await desktop.save(prepareCloudBaseImport(backup, empty));
const restored = await phone.load();
assert.equal(restored.trades.length, 63);
assert.deepEqual(restored.templates, backup.templates);
assert.deepEqual(restored.orders, backup.orders);
assert.deepEqual(restored.trades[0].actions, trade.actions);
assert.throws(() => prepareCloudBaseImport(backup, restored), /未导入/);
import {journalBackup, prepareJournalRestore} from '../src/composables/journalBackup.mjs';
const draft = {key:'entry',draft:{values:{asset:'BTC'}}};
const snapshot = JSON.parse(JSON.stringify(journalBackup({...restored,drafts:[draft]})));
assert.equal(snapshot.user,undefined);
assert.equal(snapshot.version,undefined);
await phone.save({clear:true});
const target = {...await desktop.load(),drafts:[]};
const restore = prepareJournalRestore(snapshot,target);
assert.deepEqual(restore.local,[draft]);
assert.deepEqual(Object.keys(restore.change),['trades']);
await desktop.save(restore.change);
const roundTrip = {...await phone.load(),drafts:[draft]};
assert.deepEqual(roundTrip.trades,restored.trades);
assert.deepEqual(roundTrip.templates,restored.templates);
assert.deepEqual(roundTrip.orders,restored.orders);
assert.deepEqual(prepareJournalRestore(snapshot,roundTrip).change,{});
assert.equal(prepareJournalRestore(snapshot,roundTrip).local.length,0);
assert.throws(()=>prepareJournalRestore({...snapshot,trades:[edit,edit]},target));
assert.throws(()=>prepareJournalRestore({...snapshot,orders:{...snapshot.orders,period:'other'}},target),/不同/);
sql.exec('UPDATE sessions SET expires=0');
await api(b, undefined, 401);
// 该邮箱前面有两次注册请求和一次数字密码登录。
for(let i=0;i<12;i++) await sign('login', second, 200);
await sign('login', second, 429);
sql.close();
console.log('Worker: accounts, sessions, Access migration, origin, isolation, conflicts, CRUD, chunked OKX and clear passed.');
