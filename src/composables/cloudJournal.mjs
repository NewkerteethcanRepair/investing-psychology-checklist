async function request(change) {
  const response = await fetch('/api/journal', {
    method: change ? 'POST' : 'GET',
    headers: change ? {'Content-Type': 'application/json'} : {},
    body: change ? JSON.stringify(change) : undefined,
    redirect: 'error',
    cache: 'no-store'
  }).catch(() => { throw new Error('云端连接中断，请刷新页面并重新登录。'); });
  const data = await response.json().catch(() => {
    throw new Error(process.env.NODE_ENV === 'development' ?
      '未连接本地后端。请运行 npm run worker 并重启 npm run serve，或使用示例预览。' :
      '无法连接 Worker 接口，请检查部署和登录状态。');
  });
  if (!response.ok) throw Object.assign(new Error(data.error || '云端操作失败。'), {status: response.status});
  return data;
}

export function parseJournal({user, version, parts}) {
  const docs = new Map();
  for (const {name, part, payload} of parts) {
    if (!docs.has(name)) docs.set(name, []);
    const chunks = docs.get(name);
    if (chunks.length !== part) throw new Error('云端记录不完整，请重新加载。');
    chunks.push(payload);
  }
  const result = {user, version, trades: [], templates: [], orders: null};
  for (const [name, chunks] of docs) {
    const value = JSON.parse(chunks.join(''));
    if (name === 'templates') result.templates = value;
    else if (name === 'orders') result.orders = value;
    else if (name.startsWith('trade:')) result.trades.push({...value, actions: value.actions || []});
  }
  result.trades.sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
  return result;
}

export function journalClient() {
  let account, version;
  return {
    currentVersion() {
      return version || '';
    },
    async load() {
      const result = parseJournal(await request());
      if (account && result.user.id !== account) throw new Error('账号已切换，请刷新页面。');
      account = result.user.id;
      version = result.version;
      return result;
    },
    async save(change) {
      if (!account) throw new Error('请先登录并读取云端记录。');
      const result = await request({...change, account, version});
      version = result.version;
    }
  };
}
