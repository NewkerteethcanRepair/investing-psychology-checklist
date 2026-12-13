// Static Assets workers do not receive ctx.access. Verify the Access assertion
// against the configured team and application, even on workers.dev previews.
// 这里验证 Cloudflare Access 已经签发的登录凭证。收验证码、判断邮箱是否被允许由 Access 负责。
let cached;
// JWT 的各段用 Base64URL 编码。解码只能读出内容，必须通过后面的验签才能信任它。
const decode = s => {
  const base64 = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
};
const json = s => JSON.parse(new TextDecoder().decode(decode(s)));

async function publicKeys(issuer) {
  // 同一运行实例最多复用当前团队的公钥 5 分钟。这是公钥缓存时间，与用户的登录有效期无关。
  if (cached?.issuer === issuer && cached.until > Date.now()) return cached.keys;
  // Our Workers compatibility date does not support redirect: 'error'.
  // Manual mode leaves redirects as non-OK responses and never follows them.
  const response = await fetch(issuer + '/cdn-cgi/access/certs', { redirect: 'manual' });
  if (!response.ok) throw new Error('Access keys unavailable');
  const { keys } = await response.json();
  cached = { issuer, keys, until: Date.now() + 300000 };
  return keys;
}

export async function identity(request, env) {
  // Prefer the assertion. Only use the signed application cookie when the
  // router omits the header. Both must pass identical verification.
  // 优先取请求头里的 JWT，缺少该请求头时再从 Cookie 取。两种来源都要通过下面的验证。
  const assertion = request.headers.get('Cf-Access-Jwt-Assertion') ??
    request.headers.get('Cookie')?.match(/(?:^|;)\s*CF_Authorization=([^;]+)/)?.[1];
  if (!assertion) return {error: '未收到 Access 登录凭证，请重新登录。'};
  if (assertion.length > 16384) return null;
  const issuer = 'https://' + env.ACCESS_TEAM_DOMAIN;
  try {
    // JWT 用点分成三段：头部说明签名算法和密钥编号，载荷包含身份信息，最后一段是签名。
    const [header, payload, signature, ...rest] = assertion.split('.');
    if (rest.length || !signature) return null;
    const { alg, kid } = json(header);
    if (alg !== 'RS256' || !kid) return null;
    const claims = json(payload);
    const now = Date.now() / 1000;
    // iss 表示谁签发了凭证，aud 表示凭证可用于哪些应用。两者都要与当前项目的配置相符。
    if (claims.iss !== issuer || ![claims.aud].flat().includes(env.ACCESS_AUD)) {
      return {error: '登录凭证与当前 Access 应用不匹配，请核对团队域名和 AUD。'};
    }
    // 时间戳按秒比较。exp 是过期时间，nbf 是可选的生效时间，sub 是用户标识。
    if (!Number.isFinite(claims.exp) || claims.exp <= now ||
        (claims.nbf != null && (!Number.isFinite(claims.nbf) || claims.nbf > now)) ||
        typeof claims.sub !== 'string' || !claims.sub) return null;
    // 从配置好的团队获取公钥列表，按 JWT 头里的 kid 选出对应的 RSA 公钥。
    const keys = await publicKeys(issuer).catch(() => null);
    if (!Array.isArray(keys)) return {error: '暂时无法获取 Access 验签公钥，请稍后重试。', status: 503};
    const jwk = keys.find(k => k.kid === kid && k.kty === 'RSA');
    if (!jwk) return {error: 'Access 签名密钥未匹配，请稍后重新登录。'};
    const algorithm = 'RSASSA-PKCS1-v1_5';
    const key = await crypto.subtle.importKey('jwk', jwk, {name: algorithm, hash: 'SHA-256'}, false, ['verify']);
    // 用原始的“头部.载荷”验签，确保身份和有效期等字段没有被篡改。
    const valid = await crypto.subtle.verify(algorithm, key, decode(signature),
      new TextEncoder().encode(header + '.' + payload));
    if (!valid) return null;
    if (typeof claims.email !== 'string' || !claims.email) return {error: 'Access 未提供邮箱，请使用邮箱验证码登录。'};
    // id 会作为数据库里的 owner。邮箱用于界面展示，不能仅凭邮箱判断两次登录是否对应同一份日志。
    return {id: claims.sub, email: claims.email};
  } catch {
    return null;
  }
}
