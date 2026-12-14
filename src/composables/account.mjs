// 浏览器先派生登录凭证。它等同密码，只通过 HTTPS 提交，不写入浏览器存储。
export async function credentials(email, password) {
  if (password.length < 6 || password.length > 128) throw new Error('密码长度应为 6 至 128 位。');
  email = email.trim().toLowerCase();
  const encode = s => new TextEncoder().encode(s);
  const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: encode('journal:v1:' + email), iterations: 600000
  }, key, 256);
  const proof = Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
  return {email, proof};
}

export async function accountRequest(action, data = {}) {
  const response = await fetch('/api/auth/' + action, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(data), redirect: 'error', cache: 'no-store'
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true) throw new Error(result?.error || (process.env.NODE_ENV === 'development' ?
    '未连接本地后端。请在项目根目录运行 npm run worker，然后重启 npm run serve。也可使用示例预览。' :
    '登录服务不可用，请确认已部署网站后端。'));
}

// 只记住使用哪种模式。真正的登录凭证保存在 HttpOnly Cookie 中。
export function cloudMode(value) {
  try {
    if (value === undefined) return localStorage.getItem('journal:cloudMode') === '1';
    if (value) localStorage.setItem('journal:cloudMode', '1');
    else localStorage.removeItem('journal:cloudMode');
  } catch { return false; }
  return value;
}
