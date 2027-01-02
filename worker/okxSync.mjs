// OKX v5 Read-Only API integration for Cloudflare Workers + D1:
// - AES-GCM encrypted per-user credentials (or Worker Secret env fallback)
// - HMAC-SHA256 request signing via Web Crypto
// - Live positions + account balance + closed positions-history sync into journal_parts
// - Scheduled Cron runner for automatic background sync

import { sessionUser } from './auth.mjs';
import { commit, load } from './journal.mjs';
import {
  attachAlgoOrdersToLivePositions,
  friendlyOkxError,
  mapOkxBalance,
  mapOkxLivePositions,
  mapOkxPositionHistoryToTrade,
  maskApiKey,
  mergeSyncedPositions,
} from '../src/composables/okxSync.mjs';

const OKX_DEFAULT_BASE = 'https://www.okx.com';

const schema = [
  `CREATE TABLE IF NOT EXISTS okx_credentials (
    owner TEXT PRIMARY KEY,
    api_key_mask TEXT NOT NULL,
    cipher TEXT NOT NULL,
    simulated INTEGER NOT NULL DEFAULT 0,
    auto_sync INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS okx_sync_state (
    owner TEXT PRIMARY KEY,
    last_sync_at TEXT,
    last_status TEXT,
    last_error TEXT,
    last_added INTEGER NOT NULL DEFAULT 0,
    last_updated INTEGER NOT NULL DEFAULT 0,
    live_positions TEXT NOT NULL DEFAULT '[]',
    account_equity TEXT,
    updated_at TEXT NOT NULL
  )`,
];

const reply = (body, status = 200) => Response.json(body, {
  status,
  headers: {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  },
});

const fail = (message, status = 400) => reply({ error: message }, status);

function toBase64(bytes) {
  let binary = '';
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < view.length; i++) binary += String.fromCharCode(view[i]);
  return btoa(binary);
}

function fromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function dbBatch(db, statements) {
  try {
    return await db.batch(statements);
  } catch (err) {
    if (!/no such table: okx_(credentials|sync_state)\b/.test(err?.message || '')) throw err;
    await db.batch(schema.map(sql => db.prepare(sql)));
    return db.batch(statements);
  }
}

async function deriveAesKey(secret) {
  const raw = new TextEncoder().encode(String(secret));
  const hash = await crypto.subtle.digest('SHA-256', raw);
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptCredentials(secret, creds) {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify({
    apiKey: creds.apiKey,
    secretKey: creds.secretKey,
    passphrase: creds.passphrase,
  }));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return `v1:${toBase64(iv)}:${toBase64(new Uint8Array(cipher))}`;
}

export async function decryptCredentials(secret, encoded) {
  const parts = String(encoded || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('OKX 凭证格式无效，请重新绑定。');
  const key = await deriveAesKey(secret);
  const iv = fromBase64(parts[1]);
  const cipher = fromBase64(parts[2]);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  const parsed = JSON.parse(new TextDecoder().decode(plaintext));
  if (!parsed?.apiKey || !parsed?.secretKey || !parsed?.passphrase) {
    throw new Error('OKX 凭证已损坏，请重新绑定。');
  }
  return parsed;
}

export async function signOkxRequest(secretKey, timestamp, method, requestPath, body = '') {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secretKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const payload = `${timestamp}${method.toUpperCase()}${requestPath}${body}`;
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return toBase64(new Uint8Array(sig));
}

async function okxPrivateGet(creds, requestPath, env = {}) {
  const baseUrl = String(env.OKX_API_BASE || OKX_DEFAULT_BASE).replace(/\/+$/, '');
  const timestamp = new Date().toISOString();
  const sign = await signOkxRequest(creds.secretKey, timestamp, 'GET', requestPath, '');
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'investing-psychology-checklist/1.0',
    'OK-ACCESS-KEY': creds.apiKey,
    'OK-ACCESS-SIGN': sign,
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': creds.passphrase,
  };
  if (creds.simulated) headers['x-simulated-trading'] = '1';

  let response;
  try {
    response = await fetch(`${baseUrl}${requestPath}`, { method: 'GET', headers });
  } catch (err) {
    throw Object.assign(new Error(`无法连接 OKX 接口：${err?.message || '网络异常'}`), { status: 502 });
  }

  let json;
  try {
    json = await response.json();
  } catch {
    if (response.status === 403 || response.status === 451) {
      throw Object.assign(
        new Error(`OKX 拒绝了当前节点请求（HTTP ${response.status}，可能为地区限制或风控拦截）。`),
        { status: 502 },
      );
    }
    throw Object.assign(new Error(`OKX 返回了非 JSON 响应（HTTP ${response.status}）。`), { status: 502 });
  }

  if (String(json?.code) !== '0') {
    const code = String(json?.code || response.status);
    const httpStatus = ['50101', '50104', '50105', '50110', '50111', '50113', '50119', '50120'].includes(code) ? 400 : 502;
    throw Object.assign(new Error(friendlyOkxError(code, json?.msg)), { status: httpStatus, okxCode: code });
  }
  return Array.isArray(json.data) ? json.data : [];
}

function hasEnvOkxSecrets(env) {
  return Boolean(env?.OKX_API_KEY && env?.OKX_API_SECRET && env?.OKX_API_PASSPHRASE);
}

async function envSecretsAllowedForUser(env, user) {
  if (!hasEnvOkxSecrets(env) || !user) return false;
  const configuredEmail = String(env.OKX_OWNER_EMAIL || '').trim().toLowerCase();
  if (configuredEmail) return String(user.email || '').trim().toLowerCase() === configuredEmail;
  try {
    const [countRes] = await env.DB.batch([env.DB.prepare('SELECT COUNT(*) AS n FROM accounts')]);
    return Number(countRes.results[0]?.n || 0) <= 1;
  } catch {
    return false;
  }
}

async function resolveOwnerCredentials(env, user) {
  const [credRes] = await dbBatch(env.DB, [
    env.DB.prepare(
      'SELECT owner, api_key_mask, cipher, simulated, auto_sync, updated_at FROM okx_credentials WHERE owner = ?',
    ).bind(user.id),
  ]);
  const row = credRes.results[0];
  if (row) {
    if (!env.OKX_CRED_SECRET) {
      throw Object.assign(new Error('服务端缺少加密密钥 OKX_CRED_SECRET，无法解密已保存的 OKX 凭证。'), { status: 503 });
    }
    const creds = await decryptCredentials(env.OKX_CRED_SECRET, row.cipher);
    return {
      source: 'db',
      apiKeyMask: row.api_key_mask,
      simulated: Boolean(row.simulated),
      autoSync: Boolean(row.auto_sync),
      creds: { ...creds, simulated: Boolean(row.simulated) },
    };
  }
  if (await envSecretsAllowedForUser(env, user)) {
    return {
      source: 'env',
      apiKeyMask: maskApiKey(env.OKX_API_KEY),
      simulated: env.OKX_SIMULATED === '1',
      autoSync: true,
      creds: {
        apiKey: String(env.OKX_API_KEY).trim(),
        secretKey: String(env.OKX_API_SECRET).trim(),
        passphrase: String(env.OKX_API_PASSPHRASE).trim(),
        simulated: env.OKX_SIMULATED === '1',
      },
    };
  }
  return null;
}

function reconstructTradesFromParts(parts) {
  const docs = new Map();
  for (const { name, part, payload } of parts) {
    if (!name.startsWith('trade:')) continue;
    if (!docs.has(name)) docs.set(name, []);
    const chunks = docs.get(name);
    if (chunks.length !== part) throw new Error('云端日志片段不完整，请刷新后重试。');
    chunks.push(payload);
  }
  const trades = [];
  for (const chunks of docs.values()) {
    const value = JSON.parse(chunks.join(''));
    trades.push({ ...value, actions: value.actions || [] });
  }
  return trades;
}

function parseJsonSafe(raw, fallback) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

async function readSyncState(db, owner) {
  const [res] = await dbBatch(db, [
    db.prepare(
      `SELECT last_sync_at, last_status, last_error, last_added, last_updated, live_positions, account_equity, updated_at
       FROM okx_sync_state WHERE owner = ?`,
    ).bind(owner),
  ]);
  const row = res.results[0];
  if (!row) {
    return {
      lastSyncAt: '',
      lastStatus: '',
      lastError: '',
      lastAdded: 0,
      lastUpdated: 0,
      livePositions: [],
      accountEquity: null,
    };
  }
  return {
    lastSyncAt: row.last_sync_at || '',
    lastStatus: row.last_status || '',
    lastError: row.last_error || '',
    lastAdded: Number(row.last_added || 0),
    lastUpdated: Number(row.last_updated || 0),
    livePositions: parseJsonSafe(row.live_positions, []),
    accountEquity: parseJsonSafe(row.account_equity, null),
  };
}

async function writeSyncState(db, owner, state) {
  const now = new Date().toISOString();
  await dbBatch(db, [
    db.prepare(
      `INSERT INTO okx_sync_state
         (owner, last_sync_at, last_status, last_error, last_added, last_updated, live_positions, account_equity, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner) DO UPDATE SET
         last_sync_at = excluded.last_sync_at,
         last_status = excluded.last_status,
         last_error = excluded.last_error,
         last_added = excluded.last_added,
         last_updated = excluded.last_updated,
         live_positions = excluded.live_positions,
         account_equity = excluded.account_equity,
         updated_at = excluded.updated_at`,
    ).bind(
      owner,
      state.lastSyncAt || now,
      state.lastStatus || 'ok',
      state.lastError || '',
      Number(state.lastAdded || 0),
      Number(state.lastUpdated || 0),
      JSON.stringify(state.livePositions || []),
      state.accountEquity ? JSON.stringify(state.accountEquity) : null,
      now,
    ),
  ]);
}

async function fetchOkxPositionHistoryPages(creds, env, maxPages = 2) {
  const all = [];
  let cursor = '';
  for (let page = 0; page < maxPages; page++) {
    const query = cursor ? `?limit=100&after=${encodeURIComponent(cursor)}` : '?limit=100';
    const rows = await okxPrivateGet(creds, `/api/v5/account/positions-history${query}`, env);
    if (!rows.length) break;
    all.push(...rows);
    if (rows.length < 100) break;
    const nextCursor = String(rows[rows.length - 1]?.uTime || '').trim();
    if (!nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }
  return all;
}

async function readJournalVersion(db, owner) {
  try {
    const [res] = await db.batch([
      db.prepare('SELECT version FROM journal_versions WHERE owner = ?').bind(owner),
    ]);
    return res.results[0]?.version || '';
  } catch {
    return '';
  }
}

async function okxOptionalGet(creds, requestPath, env) {
  try {
    return { ok: true, rows: await okxPrivateGet(creds, requestPath, env) };
  } catch (err) {
    return { ok: false, rows: [], error: err?.message || 'request failed' };
  }
}

function preservePreviousStops(livePositions, previousPositions) {
  const prevByPosId = new Map();
  const prevByKey = new Map();
  for (const prev of Array.isArray(previousPositions) ? previousPositions : []) {
    if (!prev) continue;
    if (prev.posId) prevByPosId.set(prev.posId, prev);
    const key = `${String(prev.instId || '').toUpperCase()}:${prev.direction || ''}`;
    if (!prevByKey.has(key)) prevByKey.set(key, prev);
  }
  return livePositions.map(pos => {
    const key = `${String(pos.instId || '').toUpperCase()}:${pos.direction || ''}`;
    const prev = (pos.posId && prevByPosId.get(pos.posId)) || prevByKey.get(key);
    if (!prev) return { ...pos, algoDegraded: true };
    return {
      ...pos,
      slTriggerPx: pos.slTriggerPx ?? prev.slTriggerPx ?? null,
      tpTriggerPx: pos.tpTriggerPx ?? prev.tpTriggerPx ?? null,
      slPrices: pos.slPrices?.length ? pos.slPrices : (prev.slPrices || []),
      tpPrices: pos.tpPrices?.length ? pos.tpPrices : (prev.tpPrices || []),
      slOrders: pos.slOrders?.length ? pos.slOrders : (prev.slOrders || []),
      algoDegraded: true,
    };
  });
}

export async function syncOkxForOwner(env, owner, creds, { pages = 2, liveOnly = false } = {}) {
  const previousState = await readSyncState(env.DB, owner);
  const syncedAt = new Date().toISOString();

  try {
    // OKX v5 requires a single ordType per orders-algo-pending call (comma-separated is rejected).
    // Query OCO, conditional, trailing stop, and limit reduce-only pending orders in parallel,
    // distinguishing "OKX confirmed 0 orders" from "order query failed".
    const [balanceRows, positionRows, ocoRes, condRes, moveRes, pendingRes] = await Promise.all([
      okxPrivateGet(creds, '/api/v5/account/balance', env),
      okxPrivateGet(creds, '/api/v5/account/positions', env),
      okxOptionalGet(creds, '/api/v5/trade/orders-algo-pending?ordType=oco', env),
      okxOptionalGet(creds, '/api/v5/trade/orders-algo-pending?ordType=conditional', env),
      okxOptionalGet(creds, '/api/v5/trade/orders-algo-pending?ordType=move_order_stop', env),
      okxOptionalGet(creds, '/api/v5/trade/orders-pending', env),
    ]);
    const accountEquity = mapOkxBalance(balanceRows, syncedAt);
    const algoDegraded = !ocoRes.ok || !condRes.ok;
    const algoRows = [...ocoRes.rows, ...condRes.rows, ...moveRes.rows];
    let livePositions = attachAlgoOrdersToLivePositions(
      mapOkxLivePositions(positionRows),
      algoRows,
      pendingRes.rows,
    );
    if (algoDegraded) {
      livePositions = preservePreviousStops(livePositions, previousState.livePositions);
    }

    if (liveOnly) {
      await writeSyncState(env.DB, owner, {
        ...previousState,
        lastSyncAt: syncedAt,
        lastStatus: 'ok',
        lastError: algoDegraded ? 'OKX 止盈止损挂单拉取临时受限，已保留上次缓存值。' : '',
        livePositions,
        accountEquity,
      });
      const journalVersion = await readJournalVersion(env.DB, owner);
      return {
        ok: true,
        syncedAt,
        algoDegraded,
        journalVersion,
        livePositions,
        accountEquity,
        added: 0,
        updated: 0,
        journalChanged: false,
      };
    }

    const historyRows = await fetchOkxPositionHistoryPages(creds, env, pages);
    const incomingTrades = historyRows
      .map(row => mapOkxPositionHistoryToTrade(row, owner))
      .filter(Boolean);

    let added = 0;
    let updated = 0;
    let journalChanged = false;
    let journalVersion = '';

    if (incomingTrades.length) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const snapshot = await load(env.DB, owner);
        journalVersion = snapshot.version;
        const existingTrades = reconstructTradesFromParts(snapshot.parts);
        const merged = mergeSyncedPositions(existingTrades, incomingTrades);
        if (!merged.changed.length) {
          added = 0;
          updated = 0;
          journalChanged = false;
          break;
        }
        const nextVersion = await commit(env.DB, owner, {
          version: snapshot.version,
          trades: merged.changed,
        });
        if (nextVersion) {
          journalVersion = nextVersion;
          added = merged.added;
          updated = merged.updated;
          journalChanged = true;
          break;
        }
        if (attempt === 1) {
          throw Object.assign(new Error('云端日志正在被另一台设备修改，请稍后重试同步。'), { status: 409 });
        }
      }
    } else {
      journalVersion = await readJournalVersion(env.DB, owner);
    }

    await writeSyncState(env.DB, owner, {
      lastSyncAt: syncedAt,
      lastStatus: 'ok',
      lastError: algoDegraded ? 'OKX 止盈止损挂单拉取临时受限，已保留上次缓存值。' : '',
      lastAdded: added,
      lastUpdated: updated,
      livePositions,
      accountEquity,
    });

    return {
      ok: true,
      syncedAt,
      algoDegraded,
      journalVersion,
      fetchedHistory: historyRows.length,
      added,
      updated,
      journalChanged,
      livePositions,
      accountEquity,
    };
  } catch (err) {
    await writeSyncState(env.DB, owner, {
      ...previousState,
      lastSyncAt: syncedAt,
      lastStatus: 'error',
      lastError: err?.message || '同步失败',
    });
    throw err;
  }
}

export async function runScheduledOkxSync(env) {
  if (!env?.DB) return { synced: 0, errors: [] };
  const targets = new Map();

  if (env.OKX_CRED_SECRET) {
    try {
      const [res] = await dbBatch(env.DB, [
        env.DB.prepare('SELECT owner, cipher, simulated FROM okx_credentials WHERE auto_sync = 1'),
      ]);
      for (const row of res.results || []) {
        try {
          const creds = await decryptCredentials(env.OKX_CRED_SECRET, row.cipher);
          targets.set(row.owner, { ...creds, simulated: Boolean(row.simulated) });
        } catch (err) {
          console.error('Failed to decrypt OKX credentials for cron', row.owner, err?.message);
        }
      }
    } catch (err) {
      console.error('Failed to load okx_credentials for cron', err?.message);
    }
  }

  if (hasEnvOkxSecrets(env)) {
    try {
      const configuredEmail = String(env.OKX_OWNER_EMAIL || '').trim().toLowerCase();
      let owner = '';
      if (configuredEmail) {
        const [res] = await env.DB.batch([
          env.DB.prepare('SELECT owner FROM accounts WHERE email = ?').bind(configuredEmail),
        ]);
        owner = res.results[0]?.owner || '';
      } else {
        const [res] = await env.DB.batch([
          env.DB.prepare('SELECT owner FROM accounts LIMIT 2'),
        ]);
        if (res.results.length === 1) owner = res.results[0].owner;
      }
      if (owner && !targets.has(owner)) {
        targets.set(owner, {
          apiKey: String(env.OKX_API_KEY).trim(),
          secretKey: String(env.OKX_API_SECRET).trim(),
          passphrase: String(env.OKX_API_PASSPHRASE).trim(),
          simulated: env.OKX_SIMULATED === '1',
        });
      }
    } catch { /* ignore if accounts table does not exist yet */ }
  }

  let synced = 0;
  const errors = [];
  for (const [owner, creds] of targets) {
    try {
      await syncOkxForOwner(env, owner, creds, { pages: 1 });
      synced++;
    } catch (err) {
      errors.push({ owner, error: err?.message || 'sync failed' });
    }
  }
  return { synced, errors };
}

function checkSameOriginJson(request, url) {
  if (request.headers.get('Origin') !== url.origin) {
    return '仅允许同站请求。';
  }
  if (request.method !== 'DELETE') {
    const contentType = request.headers.get('Content-Type')?.split(';')[0];
    if (contentType && contentType !== 'application/json') return '仅允许 JSON 请求。';
  }
  return '';
}

async function readJsonBody(request, maxBytes = 8192) {
  if (Number(request.headers.get('Content-Length')) > maxBytes) {
    throw Object.assign(new Error('请求体过大。'), { status: 413 });
  }
  const text = await request.text();
  if (text.length > maxBytes) throw Object.assign(new Error('请求体过大。'), { status: 413 });
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('JSON 格式不正确。'), { status: 400 });
  }
}

export async function handleOkxApi(request, env, url) {
  if (!env.DB) return fail('D1 未配置。', 503);
  const user = await sessionUser(request, env.DB);
  if (!user) return fail('请登录后使用 OKX 实时接入功能。', 401);

  const subPath = url.pathname.replace(/^\/api\/okx/, '');

  try {
    if (subPath === '/status' && request.method === 'GET') {
      const [credRes] = await dbBatch(env.DB, [
        env.DB.prepare(
          'SELECT api_key_mask, simulated, auto_sync, updated_at FROM okx_credentials WHERE owner = ?',
        ).bind(user.id),
      ]);
      const dbCred = credRes.results[0];
      const [syncState, journalVersion] = await Promise.all([
        readSyncState(env.DB, user.id),
        readJournalVersion(env.DB, user.id),
      ]);
      if (dbCred) {
        return reply({
          configured: true,
          source: 'db',
          canStoreInDb: Boolean(env.OKX_CRED_SECRET),
          apiKeyMask: dbCred.api_key_mask,
          simulated: Boolean(dbCred.simulated),
          autoSync: Boolean(dbCred.auto_sync),
          credentialsUpdatedAt: dbCred.updated_at,
          journalVersion,
          syncState,
        });
      }
      const envAllowed = await envSecretsAllowedForUser(env, user);
      return reply({
        configured: envAllowed,
        source: envAllowed ? 'env' : 'none',
        canStoreInDb: Boolean(env.OKX_CRED_SECRET),
        apiKeyMask: envAllowed ? maskApiKey(env.OKX_API_KEY) : '',
        simulated: envAllowed ? env.OKX_SIMULATED === '1' : false,
        autoSync: envAllowed,
        journalVersion,
        syncState,
      });
    }

    if (subPath === '/credentials' && request.method === 'POST') {
      const csrfError = checkSameOriginJson(request, url);
      if (csrfError) return fail(csrfError, 403);
      if (!env.OKX_CRED_SECRET) {
        return fail('服务端尚未配置 OKX_CRED_SECRET 加密密钥。请在 Cloudflare Worker 环境变量中设置随机字符串后再保存，或直接配置 OKX_API_KEY / OKX_API_SECRET / OKX_API_PASSPHRASE。', 503);
      }
      const body = await readJsonBody(request);
      const apiKey = String(body.apiKey || '').trim();
      const secretKey = String(body.secretKey || '').trim();
      const passphrase = String(body.passphrase || '').trim();
      const simulated = Boolean(body.simulated);
      const autoSync = body.autoSync !== false;

      if (!apiKey || !secretKey || !passphrase) {
        return fail('请完整填写 OKX API Key、Secret Key 和 Passphrase。', 400);
      }
      if (apiKey.length > 128 || secretKey.length > 256 || passphrase.length > 128) {
        return fail('API 凭证长度超出合理范围，请检查是否粘贴了多余内容。', 400);
      }

      // Live connectivity & read-permission verification before persisting.
      const creds = { apiKey, secretKey, passphrase, simulated };
      await okxPrivateGet(creds, '/api/v5/account/balance', env);

      const cipher = await encryptCredentials(env.OKX_CRED_SECRET, creds);
      const mask = maskApiKey(apiKey);
      const now = new Date().toISOString();
      await dbBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO okx_credentials (owner, api_key_mask, cipher, simulated, auto_sync, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(owner) DO UPDATE SET
             api_key_mask = excluded.api_key_mask,
             cipher = excluded.cipher,
             simulated = excluded.simulated,
             auto_sync = excluded.auto_sync,
             updated_at = excluded.updated_at`,
        ).bind(user.id, mask, cipher, simulated ? 1 : 0, autoSync ? 1 : 0, now, now),
      ]);

      // Immediately perform an initial sync so the user sees live positions & closed history right away.
      const syncResult = await syncOkxForOwner(env, user.id, creds, { pages: 2 });
      return reply({
        ok: true,
        configured: true,
        source: 'db',
        apiKeyMask: mask,
        simulated,
        autoSync,
        sync: syncResult,
      });
    }

    if (subPath === '/settings' && request.method === 'POST') {
      const csrfError = checkSameOriginJson(request, url);
      if (csrfError) return fail(csrfError, 403);
      const body = await readJsonBody(request);
      const autoSync = body.autoSync !== false;
      const now = new Date().toISOString();
      const [res] = await dbBatch(env.DB, [
        env.DB.prepare('UPDATE okx_credentials SET auto_sync = ?, updated_at = ? WHERE owner = ? RETURNING owner')
          .bind(autoSync ? 1 : 0, now, user.id),
      ]);
      if (!res.results.length) return fail('当前账号尚未通过网页绑定 OKX API。', 404);
      return reply({ ok: true, autoSync });
    }

    if (subPath === '/credentials' && request.method === 'DELETE') {
      const csrfError = checkSameOriginJson(request, url);
      if (csrfError) return fail(csrfError, 403);
      await dbBatch(env.DB, [
        env.DB.prepare('DELETE FROM okx_credentials WHERE owner = ?').bind(user.id),
        env.DB.prepare('DELETE FROM okx_sync_state WHERE owner = ?').bind(user.id),
      ]);
      return reply({ ok: true, configured: false });
    }

    if (subPath === '/live' && request.method === 'GET') {
      const resolved = await resolveOwnerCredentials(env, user);
      if (!resolved) return fail('尚未绑定 OKX 只读 API，请先在「OKX 自动同步配置」中完成绑定。', 400);
      const result = await syncOkxForOwner(env, user.id, resolved.creds, { liveOnly: true });
      return reply(result);
    }

    if (subPath === '/sync' && request.method === 'POST') {
      const csrfError = checkSameOriginJson(request, url);
      if (csrfError) return fail(csrfError, 403);
      const resolved = await resolveOwnerCredentials(env, user);
      if (!resolved) return fail('尚未绑定 OKX 只读 API，请先在「OKX 自动同步配置」中完成绑定。', 400);
      const body = await readJsonBody(request);
      const pages = Math.max(1, Math.min(3, Math.round(Number(body.pages) || 2)));
      const result = await syncOkxForOwner(env, user.id, resolved.creds, { pages });
      return reply(result);
    }

    return fail('接口不存在', 404);
  } catch (err) {
    return fail(err?.message || 'OKX 同步操作失败，请稍后重试。', err?.status || 500);
  }
}
