// Static Assets workers do not receive ctx.access. Verify the Access assertion
// against the configured team and application, even on workers.dev previews.
let cached;
const decode = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const json = s => JSON.parse(new TextDecoder().decode(decode(s)));

async function publicKeys(issuer) {
  if (cached?.issuer === issuer && cached.until > Date.now()) return cached.keys;
  const response = await fetch(issuer + '/cdn-cgi/access/certs', { redirect: 'error' });
  if (!response.ok) throw new Error('Access keys unavailable');
  const { keys } = await response.json();
  cached = { issuer, keys, until: Date.now() + 300000 };
  return keys;
}

export async function identity(request, env) {
  const assertion = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!assertion || assertion.length > 16384) return null;
  const issuer = 'https://' + env.ACCESS_TEAM_DOMAIN;
  try {
    const [header, payload, signature, ...rest] = assertion.split('.');
    if (rest.length || !signature) return null;
    const { alg, kid } = json(header);
    if (alg !== 'RS256' || !kid) return null;
    const claims = json(payload);
    const now = Date.now() / 1000;
    if (claims.iss !== issuer || !Array.isArray(claims.aud) || !claims.aud.includes(env.ACCESS_AUD) ||
        !Number.isFinite(claims.exp) || claims.exp <= now ||
        (claims.nbf != null && (!Number.isFinite(claims.nbf) || claims.nbf > now)) ||
        typeof claims.sub !== 'string' || !claims.sub ||
        typeof claims.email !== 'string' || !claims.email) return null;
    const jwk = (await publicKeys(issuer)).find(k => k.kid === kid && k.kty === 'RSA');
    if (!jwk) return null;
    const algorithm = 'RSASSA-PKCS1-v1_5';
    const key = await crypto.subtle.importKey('jwk', jwk, {name: algorithm, hash: 'SHA-256'}, false, ['verify']);
    const valid = await crypto.subtle.verify(algorithm, key, decode(signature),
      new TextEncoder().encode(header + '.' + payload));
    return valid ? {id: claims.sub, email: claims.email} : null;
  } catch {
    return null;
  }
}
