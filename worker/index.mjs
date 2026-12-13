import { identity } from './access.mjs';
import { commit, load, validChange } from './journal.mjs';

const reply = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
});
const error = (message, status) => reply({error: message}, status);
const maxBytes = 6000000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/journal') return error('接口不存在', 404);
    if (!env.DB || !/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(env.ACCESS_TEAM_DOMAIN || '') ||
        !env.ACCESS_AUD) return error('请先配置 D1 绑定与 Cloudflare Access。', 503);
    const user = await identity(request, env);
    if (user?.error) return error(user.error, user.status || 401);
    if (!user) return error('Access 登录凭证无效或已过期，请重新登录。', 401);
    try {
      if (request.method === 'GET') return reply({user, ...await load(env.DB, user.id)});
      if (request.method !== 'POST') return error('不支持的请求方式', 405);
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
      if (!validChange(change)) return error('请检查交易记录格式或重复的编号。', 400);
      if (user.id !== change.account) return error('账号已切换，请刷新页面。', 403);
      const version = await commit(env.DB, user.id, change);
      return version ? reply({version}) : error('其他页面已修改数据，本次未保存。请刷新后重试。', 409);
    } catch (cause) {
      if (cause instanceof RangeError) return error('本次数据量过大，请分批导入。', 413);
      console.error('Journal database operation failed', request.method, cause.name);
      return error('数据库操作失败，请刷新核对后再试。', 500);
    }
  }
};
