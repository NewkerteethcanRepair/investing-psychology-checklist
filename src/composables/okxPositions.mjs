import { executionId } from './orderExecutions.mjs';

import { readOkxTable } from './okxCsv.mjs';

function utcTime(value, offset) {
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) throw new Error('日期格式不符');
  const time = Date.parse(value.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(time)) throw new Error('日期无效');
  return new Date(time - offset * 3600000).toISOString();
}

export function parsePositionCsv(raw) {
  return parsePositionTable(readOkxTable(raw));
}

export function parsePositionTable({ meta, headers, rows }) {
  const uid = /(?:^|,)UID:\s*(\d+)/i.exec(meta)?.[1];
  const offset = /"userDownloadTimeZone"\s*:\s*"?([+-]?\d+(?:\.\d+)?)(?=["},])/.exec(meta)?.[1];
  if (!uid || offset == null || Math.abs(Number(offset)) > 14) throw new Error('请选择含 UID 和下载时区的原始 OKX Position History CSV');
  const required = ['Position Create Time', 'Position Update Time', 'Business Line', 'Instrument Name', 'Margin Mode', 'Direction', 'Margin Currency', 'Type', 'Pnl'];
  if (required.some(h => !headers.includes(h))) throw new Error('缺少仓位历史字段，请选 OKX 仓位历史原文件');
  return rows.map((cells, i) => {
    if (cells.length !== headers.length) throw new Error(`第 ${i + 3} 行的列数不符`);
    const row = Object.fromEntries(headers.map((key, index) => [key, cells[index]]));
    const readNumber = key => {
      const value = row[key];
      if (!value || value === '--') return null;
      if (!Number.isFinite(Number(value))) throw new Error(`第 ${i + 3} 行的 ${key} 不是数字`);
      return Number(value);
    };
    const asset = row['Instrument Name'], side = row.Direction, mode = row['Margin Mode'];
    const currency = row['Margin Currency'], market = row['Business Line'], type = row.Type;
    if (!asset || !currency || !side || !type || !mode) throw new Error(`第 ${i + 3} 行缺少仓位标识或币种`);
    const openedAt = utcTime(row['Position Create Time'], Number(offset));
    const updated = utcTime(row['Position Update Time'], Number(offset));
    if (updated < openedAt) throw new Error(`第 ${i + 3} 行的更新时间早于开仓时间`);
    const gross = readNumber('Pnl'), fee = readNumber('Fee'), funding = readNumber('Funding Fee'), liquidation = readNumber('Liquidation Clearance Fee');
    const reported = readNumber('Realized Pnl');
    const components = [gross, fee, funding, liquidation];
    if (market === 'FUTURES' && mode.toLowerCase() === 'cross') components.push(readNumber('Settled Pnl'));
    const net = reported ?? (['SWAP', 'FUTURES'].includes(market) && components.every(n => n != null) ? components.reduce((a,b) => a + b, 0) : null);
    const closed = /^close all$/i.test(type);
    const position = {openedAt, updated, market, type, mode, currency, gross, fee, funding, liquidation, net, closed};
    return {id: executionId(JSON.stringify(['position-csv', uid, asset, market, side, mode, currency, openedAt])),
      asset, direction: ({long: '做多', short: '做空'})[side.toLowerCase()] || side,
      date: row['Position Create Time'].slice(0, 10), createdAt: openedAt, updatedAt: updated,
      status: closed ? 'closed' : 'open', actions: [], maxRisk: null, review: '',
      psychology: {stage: 'after', recordType: 'execution', positionHistory: position,
        ...(closed && net != null ? {result: {source: 'okx-position-csv', netPnl: net, currency, discipline: 'unknown'}} : {})}};
  });
}

export function mergePositionCsv(existing, incoming) {
  const all = new Map(existing.map(t => [t.id, t]));
  for (const trade of incoming) {
    const prior = all.get(trade.id), p = trade.psychology.positionHistory;
    const old = prior?.psychology?.positionHistory;
    if (old && (old.updated > p.updated || (old.updated === p.updated && (old.closed || !p.closed)))) continue;
    all.set(trade.id, trade);
  }
  return [...all.values()];
}
