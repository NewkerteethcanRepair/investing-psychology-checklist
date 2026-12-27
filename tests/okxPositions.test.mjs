import assert from 'node:assert/strict';
import { parsePositionCsv, mergePositionCsv } from '../src/composables/journalIngestion.mjs';

const meta = 'UID:123,Account Type:Main,Time Zone:{"userDownloadTimeZone":"8","userTimeZone":"8"}';
const header = 'Position Create Time,Position Update Time,Business Line,Instrument Name,Margin Mode,Direction,Margin Currency,Type,Pnl,Fee,Funding Fee,Liquidation Clearance Fee';
const part = '2026-11-12 10:00:00,2026-11-12 11:00:00,SWAP,BTC-USDT-SWAP,isolated,long,USDT,Close position partially,5,-1,0,0';
const full = '2026-11-12 10:00:00,2026-11-13 15:00:00,SWAP,BTC-USDT-SWAP,isolated,long,USDT,Close all,10,-2,1,0';
const parse = (...rows) => parsePositionCsv([meta, header, ...rows].map(x => '\uFEFF' + x).join('\r\n'));
const [partial, closed] = parse(part, full);
assert.equal(partial.id, closed.id);
assert.equal(closed.createdAt, '2026-11-12T02:00:00.000Z');
assert.equal(partial.psychology.result, undefined);
assert.equal(closed.psychology.result.netPnl, 9);
assert.equal(closed.psychology.result.currency, 'USDT');
assert.equal(parse(full.replace('10,-2,1,0','10,,1,0'))[0].psychology.result, undefined);
assert.equal(parse(full.replace('SWAP,BTC', 'FUTURES,BTC').replace('isolated','cross'))[0].psychology.result, undefined);
assert.equal(parse(full.replace('10,-2,1,0','2,-2,0,0'))[0].psychology.result.netPnl, 0);
const note = {id: 'note', psychology: {processReview: {executionId: closed.id}}};
for (const group of [[partial, closed], [closed, partial], [closed, closed]]) {
  assert.deepEqual(mergePositionCsv([note], group), [note, closed]);
}
assert.throws(() => parsePositionCsv(header + '\n' + full), /时区/);
assert.throws(() => parse(full.replace('10,-2,1,0','bad,-2,1,0')), /不是数字/);
assert.notEqual(parsePositionCsv([meta.replace('123','456'),header,full].join('\n'))[0].id, closed.id);
console.log('Position CSV: timestamps, account identity, cumulative snapshots and net P&L passed.');

import {profitSeries} from '../src/composables/profitSeries.mjs';
const loss = parse(full.replace('13 15:00:00','13 16:00:00').replace('10,-2,1,0','-6,-2,1,0'))[0];
const flat = parse(full.replace('13 15:00:00','13 17:00:00').replace('10,-2,1,0','1,-2,1,0'))[0];
const btc = parse(full.replace('long,USDT', 'long,BTC'))[0];
const missing = parse(full.replace('10,-2,1,0','10,,1,0'))[0];
const series = profitSeries([flat, loss, partial, missing, btc, closed]);
assert.deepEqual(series.get('USDT').map(p => [p.pnl,p.total]), [[9,9],[-7,2],[0,2]]);
assert.equal(series.get('USDT')[0].time, Date.parse('2026-11-13T07:00:00Z'));
assert.equal(series.get('BTC')[0].total, 9);
assert.equal(profitSeries([partial, missing]).size, 0);
const filled = {status:'closed', psychology:{orderExecution:{lastAt:'2026-11-13 08:00:00'},result:{netPnl:7,currency:'USD'}}};
assert.equal(profitSeries([filled]).get('USD')[0].time,new Date(2026,10,13,8).getTime());
