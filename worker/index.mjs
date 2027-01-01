import { auth, sessionUser } from './auth.mjs';
import { commit, load, validChange } from './journal.mjs';
import { handleOkxApi, runScheduledOkxSync } from './okxSync.mjs';
import {
  handleAlphaFactors,
  handleBinanceFactors,
  handleBinanceFunding,
  handleBinanceTiming,
  handleOkxDerivatives,
  handleOkxFunding,
  handleOkxTiming,
} from './alphaFactors.mjs';

// 统一返回 JSON。日志含个人数据，no-store 要求浏览器和中间缓存不要保存响应。
const reply = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
});
const error = (message, status) => reply({error: message}, status);
const maxBytes = 6000000;

// 从这里开始读。wrangler.jsonc 的 main 指向本文件，/api/* 请求会优先交给 Worker。
// 前端 cloudJournal.mjs 调用 fetch 发请求，这里的 fetch 由 Cloudflare 调用来接收请求。
export default {
  async fetch(request, env) {
    // request 是本次 HTTP 请求，env 是运行环境提供的配置和资源，env.DB 就是绑定的 D1 数据库。
    const url = new URL(request.url);
    if (url.pathname === '/api/factors/okx') return await handleAlphaFactors(request);
    if (url.pathname === '/api/factors/okx/funding') return await handleOkxFunding(request);
    if (url.pathname === '/api/factors/okx/derivatives') return await handleOkxDerivatives(request);
    if (url.pathname === '/api/factors/okx/timing') return await handleOkxTiming(request);
    if (url.pathname === '/api/factors/binance') return await handleBinanceFactors(request);
    if (url.pathname === '/api/factors/binance/funding') return await handleBinanceFunding(request);
    if (url.pathname === '/api/factors/binance/timing') return await handleBinanceTiming(request);
    if (url.pathname.startsWith('/api/okx/')) return await handleOkxApi(request, env, url);
    if (!env.DB) return error('D1 未配置。', 503);
    try {
      const route = url.pathname.match(/^\/api\/auth\/(login|register|logout|claim)$/);
      if (route) return await auth(request, env, route[1]);
      if (url.pathname !== '/api/journal') return error('接口不存在', 404);
      // 第一步：只用网站的会话确定当前用户。请求里自填的账号不能决定日志归属。
      const user = await sessionUser(request, env.DB);
      if (!user) return error('请登录后使用云端日志。', 401);
      // 第二步：按请求方法分流。GET 读取当前用户的版本号和数据片段，前端负责拼回完整日志。
      if (request.method === 'GET') return reply({user, ...await load(env.DB, user.id)});
      if (request.method !== 'POST') return error('不支持的请求方式', 405);
      // 以下只处理 POST。要求同源 JSON 请求，先检查声明的长度，再核对实际收到的字节数。
      if (request.headers.get('Origin') !== url.origin ||
          request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') {
        return error('仅允许同站 JSON 请求。', 403);
      }
      if (Number(request.headers.get('Content-Length')) > maxBytes) return error('请分批导入文件。', 413);
      const body = await request.arrayBuffer();
      if (body.byteLength > maxBytes) return error('请分批导入文件。', 413);
      let change;
      try { change = JSON.parse(new TextDecoder().decode(body)); }
      catch { return error('JSON 格式不正确。', 400); }
      // 第三步：检查提交内容。account 用于发现浏览器中途切换了账号，不能用它决定数据归属。
      if (!validChange(change)) return error('请检查交易记录格式或重复的编号。', 400);
      if (user.id !== change.account) return error('账号已切换，请刷新页面。', 403);
      // 第四步：尝试保存。成功时把新版本号交给前端，下次提交要带回来。
      // 如果另一台设备先保存了，commit 返回 null，响应 409 提醒用户刷新，避免覆盖新数据。
      const version = await commit(env.DB, user.id, change);
      return version ? reply({version}) : error('其他页面已修改数据，本次未保存。请刷新后重试。', 409);
    } catch (cause) {
      if (cause instanceof RangeError) return error('本次数据量过大，请分批导入。', 413);
      console.error('Journal database operation failed', request.method, cause.name);
      return error('数据库操作失败，请刷新核对后再试。', 500);
    }
  },
  async scheduled(_event, env, ctx) {
    const task = runScheduledOkxSync(env).catch(err => {
      console.error('Scheduled OKX sync failed', err?.message || err);
    });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
    else await task;
  },
};
