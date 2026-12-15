import assert from 'node:assert/strict';
import {profitSeries} from '../src/composables/profitSeries.mjs';
import {executionStats} from '../src/composables/executionStats.mjs';

const hour = 3600000;
const start = new Date(2026, 10, 30, 22).getTime();
function closed(pnl, i, currency='USDT') {
  const time = start + i*hour;
  return {
    id:String(i), status:'closed', asset:i%2 ? 'ETH' : 'BTC', direction:i%2 ? '做空' : '做多',
    psychology:{
      result:{netPnl:pnl, currency},
      positionHistory:{updated:new Date(time).toISOString(),openedAt:new Date(time-i*hour).toISOString(),
        fee:i ? -1 : null, funding:i===1 ? 0.5 : null},
    },
  };
}
const records = [10,-6,-4,0,-2,7,5,-1].map((n,i) => closed(n,i));
const groups = profitSeries([...records].reverse().concat(closed(40,1,'BTC'),{...closed(99,0),status:'open'}, closed(null,0)));
const points = groups.get('USDT');
assert.deepEqual(points.map(p=>p.drawdown),[0,-6,-10,-10,-12,-5,0,-1]);
const s = executionStats(points);
assert.equal(s.net,9);
assert.equal(s.count,8);
assert.equal(s.expectancy,9/8);
assert.equal(s.deepest.drawdown,-12);
assert.equal(s.longest,6*hour);
assert.equal(s.maxWins,2);
assert.equal(s.maxLosses,2);
assert.equal(s.factor,22/13);
assert.equal(s.payoff,(22/3)/(13/4));
assert.deepEqual(s.fees,{count:7,total:-7});
assert.deepEqual(s.funding,{count:1,total:0.5});
assert.equal(s.asset[0].name,'BTC');
assert.deepEqual(s.direction.map(g=>g.count),[4,4]);
assert.deepEqual(s.duration.map(g=>g.count),[1,3,4]);
assert.equal(s.months.get('2026-11').net,4);
assert.deepEqual(s.months.get('2026-12').days.get(1),{count:6,net:5});
assert.equal(executionStats(groups.get('BTC')).factor,null);
assert.equal(executionStats([]).expectancy,null);
const early = executionStats(profitSeries([closed(-10,0),closed(2,1)]).get('USDT'));
assert.equal(early.deepest.drawdown,-10);
assert.equal(early.longest,hour);
const order = closed(0,0);
delete order.psychology.positionHistory;
order.psychology.orderExecution = {orders:[{'Order Time':'2026-11-01 12:00:00'}],lastAt:'2026-11-01 13:00:00',fees:-0.5};
const single = executionStats(profitSeries([order]).get('USDT'));
assert.equal(single.duration[0].name,'1 至不足 4 小时');
assert.equal(single.fees.total,-0.5);
assert.equal(single.funding.total,null);
assert.equal(single.payoff,null);
assert.equal(single.longest,0);
console.log('Execution stats: drawdowns, runs, costs, currency isolation, calendar and group totals passed.');
