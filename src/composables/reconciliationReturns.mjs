const amountPattern = /^\$?\s*([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*(?:USD|USDT|美元|刀)?$/i;
const directionSign = { win: 1, loss: -1, flat: 0 };

export function readExpectedDollars(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.abs(value) : null;
  const text = String(value ?? '').normalize('NFKC').trim().replace(/^(?:约|≈|~)\s*/, '').replace('−', '-');
  const match = text.match(amountPattern);
  if (!match) return null;
  const magnitude = Math.abs(Number(match[1].replaceAll(',', '')));
  return Number.isFinite(magnitude) ? magnitude : null;
}

export function readExpectedPnl({expectedResult, expectedAmount} = {}) {
  if (!Object.hasOwn(directionSign, expectedResult)) return null;
  const amount = readExpectedDollars(expectedAmount);
  if (amount === null) return null;
  return amount * directionSign[expectedResult] || 0;
}

export function summarizeReconciliationReturns(reviews) {
  let net = 0;
  let included = 0;
  for (const {outcome, expectedResult, expectedAmount} of reviews) {
    if (outcome !== 'followed' && outcome !== 'deviated') continue;
    const amount = readExpectedPnl({expectedResult, expectedAmount});
    if (amount === null) continue;
    net += amount;
    included++;
  }
  return { net, included };
}
