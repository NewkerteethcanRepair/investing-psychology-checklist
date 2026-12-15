// Points are chronological and already filtered by source, currency and completion.
function summarize(points) {
  let gain = 0, loss = 0, wins = 0, losses = 0;
  for (const {pnl} of points) {
    if (pnl > 0) { gain += pnl; wins++; }
    if (pnl < 0) { loss -= pnl; losses++; }
  }
  const count = points.length;
  const net = gain - loss;
  const avgWin = wins ? gain / wins : null;
  const avgLoss = losses ? loss / losses : null;
  return {
    count, net, wins, losses, avgWin, avgLoss,
    winRate: count ? wins / count : null, expectancy: count ? net / count : null,
    factor: loss ? gain / loss : null, payoff: avgWin && avgLoss ? avgWin / avgLoss : null,
  };
}

function group(points, label) {
  const buckets = new Map();
  for (const point of points) {
    const key = label(point);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(point);
  }
  return [...buckets].map(([name, rows]) => ({name, ...summarize(rows)}));
}

const durations = ['不足 1 小时', '1 至不足 4 小时', '4 至不足 24 小时', '1 至不足 7 天', '7 天及以上', '时长未知'];
function durationLabel({duration}) {
  if (!Number.isFinite(duration)) return durations[5];
  const hours = duration / 3600000;
  return durations[[1,4,24,168].filter(limit => hours >= limit).length];
}

function charges(points, field) {
  const known = points.filter(p => Number.isFinite(p[field]));
  return {count: known.length, total: known.length ? known.reduce((sum,p) => sum + p[field], 0) : null};
}

export function executionStats(points) {
  let winRun = 0, lossRun = 0, maxWins = 0, maxLosses = 0, deepest = null;
  let peakTime = points[0]?.time, longest = 0, inDrawdown = false;
  const months = new Map();
  for (const point of points) {
    const {pnl, time, drawdown} = point;
    winRun = pnl > 0 ? winRun + 1 : 0;
    lossRun = pnl < 0 ? lossRun + 1 : 0;
    maxWins = Math.max(winRun, maxWins);
    maxLosses = Math.max(lossRun, maxLosses);
    if (drawdown < (deepest?.drawdown ?? 0)) deepest = point;
    if (drawdown < 0 || inDrawdown) longest = Math.max(longest, time - peakTime);
    if (drawdown === 0) peakTime = time;
    inDrawdown = drawdown < 0;
    const date = new Date(time);
    const month = date.getFullYear() + '-' + String(date.getMonth()+1).padStart(2,'0');
    if (!months.has(month)) months.set(month, {days: new Map(), net: 0, count: 0});
    const bucket = months.get(month);
    const day = date.getDate();
    const row = bucket.days.get(day) || {count:0, net:0};
    row.count++;
    row.net += pnl;
    bucket.days.set(day, row);
    bucket.net += pnl;
    bucket.count++;
  }
  return {
    ...summarize(points), maxWins, maxLosses, deepest, longest, months,
    fees: charges(points,'fees'), funding: charges(points,'funding'),
    direction: group(points, p => p.direction || '未知方向'),
    asset: group(points, p => p.asset || '未知品种').sort((a,b) => b.net - a.net),
    duration: group(points, durationLabel).sort((a,b) => durations.indexOf(a.name) - durations.indexOf(b.name)),
  };
}
