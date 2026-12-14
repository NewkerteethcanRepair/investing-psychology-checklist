// Drafts belong to this browser and account. Never send them with cloud records.
export function journalDrafts(account, onChange = () => {}, storage) {
  const prefix = () => 'journal-draft:v1:' + encodeURIComponent(account()) + ':';
  function readStored(key) {
    if (!account()) return null;
    try { return JSON.parse((storage ?? localStorage).getItem(prefix() + key)); }
    catch { return null; }
  }
  function read(key) {
    const draft = readStored(key);
    if (draft) delete draft.savedAt;
    return draft;
  }
  function write(key, value) {
    if (!account()) return false;
    try {
      if (value == null) (storage ?? localStorage).removeItem(prefix() + key);
      else (storage ?? localStorage).setItem(prefix() + key, JSON.stringify({...value, savedAt: Date.now()}));
    } catch { return false; }
    onChange();
    return true;
  }
  function clear(id) {
    if (!account()) return;
    try {
      for (const key of Object.keys(storage ?? localStorage)) {
        if (!key.startsWith(prefix())) continue;
        const name = key.slice(prefix().length);
        if (!id || name.endsWith(':' + id) || read(name)?.recordId === id || read(name)?.values?.parentTradeId === id)
          (storage ?? localStorage).removeItem(key);
      }
    } catch { /* Browser storage may be disabled. */ }
  }
  function list() {
    if (!account()) return [];
    try {
      const base = prefix();
      return Object.keys(storage ?? localStorage).filter(key => key.startsWith(base))
        .map(key => key.slice(base.length))
        .map(key => ({key, draft: readStored(key)}))
        .filter(item => item.draft)
        .sort((a, b) => (b.draft.savedAt || 0) - (a.draft.savedAt || 0));
    } catch { return []; }
  }
  return {read, write, clear, list};
}

export const executionChoices = {
  unchanged: ['按原条件进出，未临时改动', 'followed'],
  rule: ['触发了事先写好的调整规则', 'followed'],
  evidence: ['出现新证据，临时改了计划', 'deviated'],
  emotion: ['因怕亏、怕错过或怕回吐而改动', 'deviated'],
  other: ['其他计划外操作', 'deviated'],
  unplanned: ['已执行，没有原计划可比较', 'executed'],
  skipped: ['最终没开仓', 'noTrade'],
};
