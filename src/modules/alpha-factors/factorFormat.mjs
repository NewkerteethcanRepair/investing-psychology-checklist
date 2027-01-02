export function factorWeightTagType(row) {
  if (row?.observationOnly) return 'info';
  if (row?.rawWeight > 1.05) return 'success';
  if (row?.rawWeight < 0.95) return 'warning';
  return 'primary';
}

export function factorWeightLabel(row) {
  const pct = Number.isFinite(row?.weight) ? Math.round(row.weight * 100) : 0;
  if (row?.observationOnly) return '仅观察 0%';
  if (row?.rawWeight > 1.05) return `提权 ${pct}%`;
  if (row?.rawWeight < 0.95) return `降权 ${pct}%`;
  return `权重 ${pct}%`;
}

export function exchangeBadge(exchanges = []) {
  const hasOkx = exchanges.includes('okx');
  const hasBn = exchanges.includes('binance');
  if (hasOkx && hasBn) return 'OKX+BN';
  if (hasOkx) return 'OKX';
  if (hasBn) return 'BN';
  return '—';
}

export function statusTagType(status) {
  if (status === 'strong') return 'success';
  if (status === 'positive') return 'primary';
  if (status === 'headwind') return 'warning';
  if (status === 'reversed') return 'danger';
  return 'info';
}

export function rankTagType(pct) {
  if (!Number.isFinite(pct)) return 'info';
  if (pct >= 80) return 'success';
  if (pct <= 20) return 'danger';
  return 'info';
}

export function numTone(value) {
  if (!Number.isFinite(value) || value === 0) return '';
  return value > 0 ? 'val-pos' : 'val-neg';
}

export function formatFixed(value, digits = 4, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return sign + value.toFixed(digits);
}

export function formatPValue(p) {
  if (!Number.isFinite(p)) return 'p —';
  if (p < 0.001) return 'p < 0.001';
  return 'p = ' + p.toFixed(3);
}

export function formatPct(value, digits = 2, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const pct = value * 100;
  const sign = signed && pct > 0 ? '+' : '';
  return sign + pct.toFixed(digits) + '%';
}

export function formatVolume(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) return (value / 1e9).toFixed(2) + 'B';
  if (value >= 1e6) return (value / 1e6).toFixed(1) + 'M';
  if (value >= 1e3) return (value / 1e3).toFixed(0) + 'K';
  return value.toFixed(0);
}

export function formatMcap(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e12) return '$' + (value / 1e12).toFixed(2) + 'T';
  if (value >= 1e9) return '$' + (value / 1e9).toFixed(1) + 'B';
  if (value >= 1e6) return '$' + (value / 1e6).toFixed(0) + 'M';
  return '$' + value.toFixed(0);
}
