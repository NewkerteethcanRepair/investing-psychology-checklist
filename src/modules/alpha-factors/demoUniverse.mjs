// Deterministic offline demo universe (20 mainstream OKX USDT-SWAP pairs x 150 daily bars)
// so the AF_1118 5-factor panel and effectiveness leaderboard can be previewed immediately
// without network access or a running Worker.

const DAY_MS = 86400000;

const DEMO_SPECS = [
  { symbol: 'SOL', basePrice: 145, vol24h: 2.6e9, drift: 0.0052, vol: 0.036, regime: 'breakout' },
  { symbol: 'SUI', basePrice: 2.1, vol24h: 1.4e9, drift: 0.0060, vol: 0.044, regime: 'breakout' },
  { symbol: 'BTC', basePrice: 78000, vol24h: 8.5e9, drift: 0.0028, vol: 0.022, regime: 'calm_trend' },
  { symbol: 'ETH', basePrice: 2950, vol24h: 5.2e9, drift: 0.0020, vol: 0.027, regime: 'calm_trend' },
  { symbol: 'AAVE', basePrice: 185, vol24h: 4.8e8, drift: 0.0044, vol: 0.035, regime: 'flow' },
  { symbol: 'LINK', basePrice: 16.5, vol24h: 5.6e8, drift: 0.0036, vol: 0.033, regime: 'flow' },
  { symbol: 'BNB', basePrice: 590, vol24h: 9.2e8, drift: 0.0022, vol: 0.021, regime: 'tail_improve' },
  { symbol: 'XRP', basePrice: 0.85, vol24h: 1.9e9, drift: 0.0031, vol: 0.038, regime: 'wick_bull' },
  { symbol: 'DOGE', basePrice: 0.21, vol24h: 2.1e9, drift: 0.0025, vol: 0.048, regime: 'wick_bull' },
  { symbol: 'AVAX', basePrice: 31, vol24h: 6.1e8, drift: 0.0018, vol: 0.037, regime: 'tail_improve' },
  { symbol: 'UNI', basePrice: 9.4, vol24h: 3.7e8, drift: 0.0012, vol: 0.034, regime: 'range' },
  { symbol: 'ADA', basePrice: 0.62, vol24h: 6.8e8, drift: 0.0006, vol: 0.032, regime: 'range' },
  { symbol: 'LTC', basePrice: 82, vol24h: 4.1e8, drift: 0.0004, vol: 0.026, regime: 'tail_improve' },
  { symbol: 'TON', basePrice: 5.4, vol24h: 3.9e8, drift: -0.0003, vol: 0.031, regime: 'range' },
  { symbol: 'NEAR', basePrice: 4.8, vol24h: 4.4e8, drift: -0.0010, vol: 0.039, regime: 'weak' },
  { symbol: 'APT', basePrice: 8.7, vol24h: 3.5e8, drift: -0.0016, vol: 0.040, regime: 'weak' },
  { symbol: 'ARB', basePrice: 0.78, vol24h: 5.1e8, drift: -0.0024, vol: 0.038, regime: 'downtrend' },
  { symbol: 'OP', basePrice: 1.65, vol24h: 3.8e8, drift: -0.0028, vol: 0.041, regime: 'downtrend' },
  { symbol: 'WIF', basePrice: 2.35, vol24h: 7.4e8, drift: -0.0034, vol: 0.058, regime: 'downtrend' },
  { symbol: 'PEPE', basePrice: 0.000014, vol24h: 1.3e9, drift: -0.0020, vol: 0.054, regime: 'choppy' },
];

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function buildDemoUniverse({ instType = 'SWAP', bar = '1Dutc', bars = 150, now = Date.now() } = {}) {
  const stepMs = bar === '1H' ? 3600000 : bar === '4H' ? 14400000 : DAY_MS;
  const endTs = Math.floor(now / stepMs) * stepMs - stepMs;
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';

  const coins = DEMO_SPECS.map((spec, coinIndex) => {
    const rand = seededRandom(20261118 + coinIndex * 7919);
    let close = spec.basePrice;
    const candles = [];

    for (let i = 0; i < bars; i++) {
      const ts = endTs - (bars - 1 - i) * stepMs;
      const z = (rand() + rand() + rand() - 1.5) * 1.15;
      let ret = spec.drift + z * spec.vol * 0.55;

      // Shape realistic regime dynamics so each of the 5 factors differentiates clearly.
      if (spec.regime === 'tail_improve' && i >= bars - 80 && i < bars - 20 && i % 6 === 0) {
        ret -= spec.vol * 1.9;
      } else if (spec.regime === 'tail_improve' && i >= bars - 20) {
        ret = Math.abs(ret) * 0.45 + 0.002;
      } else if (spec.regime === 'breakout' && i >= bars - 25) {
        ret += 0.0045;
      } else if (spec.regime === 'downtrend' && i >= bars - 30) {
        ret -= 0.004;
      }

      const open = close;
      const nextClose = Math.max(spec.basePrice * 0.1, open * Math.exp(ret));
      const bodyTop = Math.max(open, nextClose);
      const bodyBot = Math.min(open, nextClose);

      let upperWick = bodyTop * (0.004 + rand() * spec.vol * 0.5);
      let lowerWick = bodyBot * (0.004 + rand() * spec.vol * 0.5);

      if (spec.regime === 'wick_bull' && i >= bars - 15) {
        lowerWick = bodyBot * (0.018 + rand() * spec.vol * 0.85);
        upperWick = bodyTop * 0.003;
      } else if (spec.regime === 'flow' && i >= bars - 22) {
        upperWick = bodyTop * 0.002;
        lowerWick = bodyBot * (0.015 + rand() * 0.015);
      }

      const high = bodyTop + upperWick;
      const low = Math.max(bodyBot * 0.5, bodyBot - lowerWick);
      const baseVol = (spec.vol24h / Math.max(nextClose, 1e-9)) * (0.65 + rand() * 0.8);
      const volBoost = (spec.regime === 'flow' && nextClose > open) ? 1.55 : 1.0;

      candles.push({
        ts,
        open,
        high,
        low,
        close: nextClose,
        volume: baseVol * volBoost,
        confirmed: true,
      });
      close = nextClose;
    }

    const fundingHistory = [];
    if (instType === 'SWAP') {
      const fundingStep = 8 * 3600000;
      const fundingCount = 100;
      const lastFundingTs = Math.floor((endTs + stepMs) / fundingStep) * fundingStep;
      const baseRate = spec.regime === 'choppy' || spec.regime === 'downtrend'
        ? 0.00024
        : spec.regime === 'breakout'
          ? 0.00014
          : spec.regime === 'tail_improve' || spec.regime === 'flow'
            ? -0.00008
            : 0.00004;
      for (let f = 0; f < fundingCount; f++) {
        const ts = lastFundingTs - (fundingCount - 1 - f) * fundingStep;
        const noise = (rand() - 0.5) * 0.00018;
        fundingHistory.push({ ts, rate: baseRate + noise });
      }
    }

    const prevClose = candles.length > 1 ? candles[candles.length - 2].close : close;
    return {
      instId: spec.symbol + suffix,
      symbol: spec.symbol,
      last: close,
      volCcy24h: spec.vol24h,
      change24h: prevClose > 0 ? close / prevClose - 1 : 0,
      candles,
      fundingHistory,
    };
  });

  return {
    source: 'demo',
    instType,
    bar,
    bars,
    fetchedAt: new Date(now).toISOString(),
    requestedCount: coins.length,
    fromLocalCache: false,
    coins,
  };
}
