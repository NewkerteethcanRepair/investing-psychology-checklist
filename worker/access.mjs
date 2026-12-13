// Static Assets workers do not receive ctx.access. Verify the Access assertion
// against the configured team and application, even on workers.dev previews.
let cached;
const decode = s => {
  const base64 = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
};
const json = s => JSON.parse(new TextDecoder().decode(decode(s)));

async function publicKeys(issuer) {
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
  const assertion = request.headers.get('Cf-Access-Jwt-Assertion') ??
    request.headers.get('Cookie')?.match(/(?:^|;)\s*CF_Authorization=([^;]+)/)?.[1];
  if (!assertion) return {error: '未收到 Access 登录凭证，请重新登录。'};
  if (assertion.length > 16384) return null;
  const issuer = 'https://' + env.ACCESS_TEAM_DOMAIN;
  try {
    const [header, payload, signature, ...rest] = assertion.split('.');
    if (rest.length || !signature) return null;
    const { alg, kid } = json(header);
    if (alg !== 'RS256' || !kid) return null;
    const claims = json(payload);
    const now = Date.now() / 1000;
    if (claims.iss !== issuer || ![claims.aud].flat().includes(env.ACCESS_AUD)) {
      return {error: '登录凭证与当前 Access 应用不匹配，请核对团队域名和 AUD。'};
    }
    if (!Number.isFinite(claims.exp) || claims.exp <= now ||
        (claims.nbf != null && (!Number.isFinite(claims.nbf) || claims.nbf > now)) ||
        typeof claims.sub !== 'string' || !claims.sub) return null;
    const keys = await publicKeys(issuer).catch(() => null);
    if (!Array.isArray(keys)) return {error: '暂时无法获取 Access 验签公钥，请稍后重试。', status: 503};
    const jwk = keys.find(k => k.kid === kid && k.kty === 'RSA');
    if (!jwk) return {error: 'Access 签名密钥未匹配，请稍后重新登录。'};
    const algorithm = 'RSASSA-PKCS1-v1_5';
    const key = await crypto.subtle.importKey('jwk', jwk, {name: algorithm, hash: 'SHA-256'}, false, ['verify']);
    const valid = await crypto.subtle.verify(algorithm, key, decode(signature),
      new TextEncoder().encode(header + '.' + payload));
    if (!valid) return null;
    if (typeof claims.email !== 'string' || !claims.email) return {error: 'Access 未提供邮箱，请使用邮箱验证码登录。'};
    return {id: claims.sub, email: claims.email};
  } catch {
    return null;
  }
}
