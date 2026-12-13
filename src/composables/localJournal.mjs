// 与云端共用 load/save 接口，但只读写当前站点的游客数据，不发送网络请求。
const key = 'journal:guest:v1';

export function localJournal(storage = window.localStorage) {
  let snapshot;
  async function load() {
    const raw = storage.getItem(key);
    const data = raw === null ? {trades: [], templates: [], orders: null} : JSON.parse(raw);
    if (!Array.isArray(data?.trades) || !Array.isArray(data.templates)) {
      throw new Error('本机日志格式异常，请保留浏览器数据。');
    }
    snapshot = raw;
    return {...data, user: {id: 'guest'}};
  }

  function write({trades = [], remove = [], clear, templates, orders}) {
    if (snapshot === undefined || storage.getItem(key) !== snapshot) {
      throw new Error('本机日志已在其他页面更新，请刷新后再保存。');
    }
    const data = snapshot === null ? {trades: [], templates: [], orders: null} : JSON.parse(snapshot);
    const records = new Map(clear ? [] : data.trades.map(t => [t.id, t]));
    for (const id of remove) records.delete(id);
    for (const trade of trades) records.set(trade.id, trade);
    data.trades = [...records.values()].sort((a, b) =>
      String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
    if (templates !== undefined) data.templates = templates;
    if (orders !== undefined) data.orders = orders;
    const next = JSON.stringify(data);
    try {
      storage.setItem(key, next);
    } catch {
      throw new Error('本机保存失败，请检查浏览器存储权限和剩余空间。原记录未覆盖。');
    }
    snapshot = next;
  }

  async function save(change) {
    // 支持 Web Locks 的浏览器中，跨标签页串行执行检查与写入。
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request(key, () => write(change)) : write(change);
  }
  return {load, save};
}
