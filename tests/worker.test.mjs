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
const a = await token(), b = await token({sub: 'b'});
const origin = 'https://journal.example.org';
async function api(auth, data, status = 200, source = origin, bindings = env) {
  const res = await worker.fetch(new Request(origin + '/api/journal', {
    method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
    headers: {Origin: source, 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': auth}
  }), bindings);
  const result = await res.json();
  assert.equal(res.status, status, result.error || 'Unexpected status');
  return result;
}
await api(a, undefined, 503, origin, {DB});
await api(a, undefined, 503);
redirectCerts = false;
const login = async headers => worker.fetch(new Request(origin + '/api/login', {headers}), env);
assert.equal((await login({})).status, 401);
assert.equal((await login({'Cf-Access-Jwt-Assertion': b + 'bad'})).status, 401);
const signedIn = await login({'Cf-Access-Jwt-Assertion': a});
assert.equal(signedIn.status, 303);
assert.equal(signedIn.headers.get('location'), '/?cloud=1');
await api('', {account: 'a', version: '', clear: true}, 401);
async function cookieLogin(cookie, headers = {}) {
  return worker.fetch(new Request(origin + '/api/journal', {
    headers: {Cookie: 'theme=dark; CF_Authorization=' + cookie + '; locale=zh', ...headers}
  }), env);
}
assert.equal((await cookieLogin(a)).status, 200);
assert.equal((await cookieLogin(await token({aud: 'journal'}))).status, 200);
assert.equal((await cookieLogin(a, {'Cf-Access-Jwt-Assertion': 'bad'})).status, 401);
for (const bad of ['bad', await token({aud: 'other'}), await token({exp: 1}),
  await token({email: ''}), a.slice(0, -10) + 'AAAAAAAAAA']) {
  assert.equal((await cookieLogin(bad)).status, 401);
}
for (const invalid of ['', 'bad', a.slice(0,-10) + 'AAAAAAAAAA', await token({exp: 1}),
  await token({aud: ['wrong']}), await token({iss: 'https://other.cloudflareaccess.com'})]) {
  await api(invalid, undefined, 401);
}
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
await api(b, {...start, account:'b'});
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
  const headers = {...init.headers, Origin: origin, 'Cf-Access-Jwt-Assertion': b};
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
sql.close();
console.log('Worker: Access, origin, isolation, conflicts, CRUD, chunked OKX and clear passed.');
