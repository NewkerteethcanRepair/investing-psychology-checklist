// Deterministic offline dual-exchange (OKX + Binance) demo universes:
// 1. Crypto pool (20 major market-cap coins starting with BTC #1, ETH #2, ...)
// 2. Stock / Equity perpetual pool (15 major US equity perps: NVDA, AAPL, MSFT, TSLA, ...)
// Strictly separated so crypto and stock cross-sections are never mixed.

const DAY_MS = 86400000;

// Blue-chip non-meme crypto demo universe (zero SHIB/DOGE/PEPE/WIF).
const CRYPTO_SPECS = [
  { symbol: 'BTC', basePrice: 78000, mcapUsd: 1.54e12, vol24h: 8.5e9, drift: 0.0024, vol: 0.022, regime: 'calm_trend' },
  { symbol: 'ETH', basePrice: 2950, mcapUsd: 3.55e11, vol24h: 5.2e9, drift: 0.0018, vol: 0.027, regime: 'calm_trend' },
  { symbol: 'XRP', basePrice: 0.85, mcapUsd: 1.28e11, vol24h: 1.9e9, drift: 0.0026, vol: 0.038, regime: 'wick_bull' },
  { symbol: 'BNB', basePrice: 590, mcapUsd: 8.6e10, vol24h: 9.2e8, drift: 0.0020, vol: 0.021, regime: 'tail_improve' },
  { symbol: 'SOL', basePrice: 145, mcapUsd: 7.4e10, vol24h: 2.6e9, drift: 0.0042, vol: 0.036, regime: 'breakout' },
  { symbol: 'TRX', basePrice: 0.24, mcapUsd: 2.1e10, vol24h: 7.5e8, drift: 0.0012, vol: 0.024, regime: 'calm_trend' },
  { symbol: 'ADA', basePrice: 0.62, mcapUsd: 2.2e10, vol24h: 6.8e8, drift: 0.0005, vol: 0.032, regime: 'range' },
  { symbol: 'SUI', basePrice: 2.1, mcapUsd: 1.1e10, vol24h: 1.4e9, drift: 0.0048, vol: 0.044, regime: 'breakout' },
  { symbol: 'LINK', basePrice: 16.5, mcapUsd: 1.05e10, vol24h: 5.6e8, drift: 0.0030, vol: 0.033, regime: 'flow' },
  { symbol: 'XLM', basePrice: 0.31, mcapUsd: 9.6e9, vol24h: 4.5e8, drift: 0.0019, vol: 0.036, regime: 'wick_bull' },
  { symbol: 'AVAX', basePrice: 31, mcapUsd: 9.2e9, vol24h: 6.1e8, drift: 0.0015, vol: 0.037, regime: 'tail_improve' },
  { symbol: 'HBAR', basePrice: 0.19, mcapUsd: 7.8e9, vol24h: 4.2e8, drift: 0.0010, vol: 0.035, regime: 'range' },
  { symbol: 'BCH', basePrice: 410, mcapUsd: 8.1e9, vol24h: 4.6e8, drift: 0.0008, vol: 0.029, regime: 'tail_improve' },
  { symbol: 'TON', basePrice: 5.4, mcapUsd: 7.4e9, vol24h: 3.9e8, drift: -0.0002, vol: 0.031, regime: 'range' },
  { symbol: 'LTC', basePrice: 82, mcapUsd: 6.2e9, vol24h: 4.1e8, drift: 0.0004, vol: 0.026, regime: 'tail_improve' },
  { symbol: 'DOT', basePrice: 5.8, mcapUsd: 5.6e9, vol24h: 3.8e8, drift: -0.0006, vol: 0.034, regime: 'weak' },
  { symbol: 'UNI', basePrice: 9.4, mcapUsd: 5.4e9, vol24h: 3.7e8, drift: 0.0010, vol: 0.034, regime: 'range' },
  { symbol: 'AAVE', basePrice: 185, mcapUsd: 4.8e9, vol24h: 4.8e8, drift: 0.0036, vol: 0.035, regime: 'flow' },
  { symbol: 'NEAR', basePrice: 4.8, mcapUsd: 4.5e9, vol24h: 4.4e8, drift: -0.0008, vol: 0.039, regime: 'weak' },
  { symbol: 'APT', basePrice: 8.7, mcapUsd: 4.1e9, vol24h: 3.5e8, drift: -0.0012, vol: 0.040, regime: 'downtrend' },
];

const STOCK_SPECS = [
  { symbol: 'NVDA', basePrice: 138, vol24h: 1.8e8, drift: 0.0028, vol: 0.024, regime: 'breakout' },
  { symbol: 'AAPL', basePrice: 228, vol24h: 1.2e8, drift: 0.0011, vol: 0.013, regime: 'calm_trend' },
  { symbol: 'MSFT', basePrice: 425, vol24h: 1.1e8, drift: 0.0012, vol: 0.014, regime: 'calm_trend' },
  { symbol: 'AMZN', basePrice: 205, vol24h: 9.5e7, drift: 0.0016, vol: 0.017, regime: 'flow' },
  { symbol: 'GOOG', basePrice: 178, vol24h: 8.6e7, drift: 0.0013, vol: 0.016, regime: 'tail_improve' },
  { symbol: 'META', basePrice: 585, vol24h: 9.2e7, drift: 0.0019, vol: 0.020, regime: 'flow' },
  { symbol: 'TSLA', basePrice: 260, vol24h: 2.1e8, drift: 0.0022, vol: 0.034, regime: 'wick_bull' },
  { symbol: 'AVGO', basePrice: 172, vol24h: 6.4e7, drift: 0.0021, vol: 0.022, regime: 'breakout' },
  { symbol: 'TSM', basePrice: 188, vol24h: 5.8e7, drift: 0.0014, vol: 0.019, regime: 'tail_improve' },
  { symbol: 'AMD', basePrice: 146, vol24h: 7.4e7, drift: -0.0005, vol: 0.026, regime: 'range' },
  { symbol: 'PLTR', basePrice: 58, vol24h: 8.2e7, drift: 0.0031, vol: 0.031, regime: 'breakout' },
  { symbol: 'NFLX', basePrice: 820, vol24h: 4.5e7, drift: 0.0015, vol: 0.018, regime: 'calm_trend' },
  { symbol: 'COIN', basePrice: 235, vol24h: 1.4e8, drift: 0.0008, vol: 0.039, regime: 'wick_bull' },
  { symbol: 'MSTR', basePrice: 310, vol24h: 1.9e8, drift: -0.0012, vol: 0.045, regime: 'choppy' },
  { symbol: 'INTC', basePrice: 23, vol24h: 3.9e7, drift: -0.0019, vol: 0.027, regime: 'downtrend' },
];

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function buildDemoUniverse({
  assetClass = 'crypto',
  exchangeMode = 'fused',
  instType = 'SWAP',
  limit = 15,
  bars = 300,
  now = Date.now(),
} = {}) {
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  const allSpecs = cls === 'stock' ? STOCK_SPECS : CRYPTO_SPECS;
  const specs = allSpecs.slice(0, Math.max(5, Math.min(allSpecs.length, Number(limit) || allSpecs.length)));
  const endTs = Math.floor(now / DAY_MS) * DAY_MS - DAY_MS;
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const seedBase = cls === 'stock' ? 20269901 : 20261118;

  const coins = specs.map((spec, idx) => {
    const rand = seededRandom(seedBase + idx * 7919);
    const binRand = seededRandom(seedBase + idx * 7919 + 97);
    let close = spec.basePrice;
    const okxCandles = [];
    const binanceCandles = [];

    for (let i = 0; i < bars; i++) {
      const ts = endTs - (bars - 1 - i) * DAY_MS;
      const z = (rand() + rand() + rand() - 1.5) * 1.15;
      let ret = spec.drift + z * spec.vol * 0.55;

      if (spec.regime === 'tail_improve' && i >= bars - 80 && i < bars - 20 && i % 6 === 0) {
        ret -= spec.vol * 1.9;
      } else if (spec.regime === 'tail_improve' && i >= bars - 20) {
        ret = Math.abs(ret) * 0.45 + 0.002;
      } else if (spec.regime === 'breakout' && i >= bars - 25) {
        ret += 0.0035;
      } else if (spec.regime === 'downtrend' && i >= bars - 30) {
        ret -= 0.003;
      }

      const open = close;
      const nextClose = Math.max(spec.basePrice * 0.08, open * Math.exp(ret));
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

      okxCandles.push({ ts, open, high, low, close: nextClose, volume: baseVol * volBoost, confirmed: true });

      const basis = 1 + (binRand() - 0.5) * 0.0014;
      const bOpen = open * basis;
      const bClose = nextClose * (1 + (binRand() - 0.5) * 0.0014);
      const bTop = Math.max(bOpen, bClose);
      const bBot = Math.min(bOpen, bClose);
      const bHigh = Math.max(bTop, high * (1 + (binRand() - 0.5) * 0.0025));
      const bLow = Math.min(bBot, Math.max(bBot * 0.5, low * (1 + (binRand() - 0.5) * 0.0025)));
      const bVol = baseVol * volBoost * (1.8 + binRand() * 0.6);
      const bQuoteVol = bVol * bClose;
      const buyBias = spec.regime === 'flow' || spec.regime === 'breakout'
        ? 0.535
        : spec.regime === 'calm_trend' || spec.regime === 'tail_improve'
          ? 0.518
          : spec.regime === 'downtrend' || spec.regime === 'weak'
            ? 0.468
            : 0.5;
      const takerBuyFrac = Math.max(0.32, Math.min(0.68, buyBias + (binRand() - 0.5) * 0.08));
      binanceCandles.push({
        ts,
        open: bOpen,
        high: bHigh,
        low: bLow,
        close: bClose,
        volume: bVol,
        ...(cls === 'crypto' && instType === 'SWAP'
          ? { quoteVol: bQuoteVol, takerBuyQuoteVol: bQuoteVol * takerBuyFrac }
          : {}),
        confirmed: true,
      });

      close = nextClose;
    }

    const fundingByExchange = {};
    const derivativesByExchange = {};
    if (cls === 'crypto' && instType === 'SWAP') {
      const fundingStep = 8 * 3600000;
      const fundingCount = 600;
      const lastFundingTs = Math.floor((endTs + DAY_MS) / fundingStep) * fundingStep;
      const baseRate = spec.regime === 'choppy' || spec.regime === 'downtrend'
        ? 0.00024
        : spec.regime === 'breakout'
          ? 0.00014
          : spec.regime === 'tail_improve' || spec.regime === 'flow'
            ? -0.00008
            : 0.00004;
      const okxF = [];
      const bnF = [];
      for (let f = 0; f < fundingCount; f++) {
        const ts = lastFundingTs - (fundingCount - 1 - f) * fundingStep;
        const r1 = baseRate + (rand() - 0.5) * 0.00016;
        const r2 = baseRate + (binRand() - 0.5) * 0.00016;
        okxF.push({ ts, rate: r1 });
        bnF.push({ ts, rate: r2 });
      }
      if (exchangeMode !== 'binance') fundingByExchange.okx = okxF;
      if (exchangeMode !== 'okx') fundingByExchange.binance = bnF;

      const oiSeries = [];
      const topPosSeries = [];
      const allAcctSeries = [];
      const takerVolSeries = [];
      let oiLevel = Math.max(1000, (spec.vol24h / Math.max(spec.basePrice, 1e-6)) * 0.35);
      let topPos = 1.15 + (rand() - 0.5) * 0.25;
      let allAcct = 1.2 + (rand() - 0.5) * 0.35;
      const okxBuyBias = spec.regime === 'flow' || spec.regime === 'breakout'
        ? 0.535
        : spec.regime === 'calm_trend' || spec.regime === 'tail_improve'
          ? 0.518
          : spec.regime === 'downtrend' || spec.regime === 'weak'
            ? 0.468
            : 0.5;
      for (let i = 0; i < okxCandles.length; i++) {
        const bar = okxCandles[i];
        const prev = i > 0 ? okxCandles[i - 1] : bar;
        const dayRet = prev.close > 0 ? Math.log(bar.close / prev.close) : 0;
        const oiDrift = spec.regime === 'flow' || spec.regime === 'breakout'
          ? 0.0018 + dayRet * 0.9
          : spec.regime === 'downtrend'
            ? 0.0012 - dayRet * 0.6
            : (rand() - 0.5) * 0.025 + dayRet * 0.35;
        oiLevel = Math.max(100, oiLevel * Math.exp(Math.max(-0.08, Math.min(0.08, oiDrift + (rand() - 0.5) * 0.03))));
        const smartTilt = spec.regime === 'tail_improve' || spec.regime === 'flow'
          ? 0.012
          : spec.regime === 'downtrend' || spec.regime === 'weak'
            ? -0.012
            : 0;
        topPos = Math.max(0.45, Math.min(3.5, topPos * Math.exp(smartTilt + (rand() - 0.5) * 0.06) * 0.96 + 1.15 * 0.04));
        allAcct = Math.max(0.45, Math.min(3.8, allAcct * Math.exp(-smartTilt * 0.7 + (rand() - 0.5) * 0.07) * 0.96 + 1.25 * 0.04));
        const buyFrac = Math.max(0.32, Math.min(0.68, okxBuyBias + (rand() - 0.5) * 0.08));
        const totalVol = Math.max(10, bar.volume);
        const buyVol = totalVol * buyFrac;
        const sellVol = totalVol * (1 - buyFrac);
        oiSeries.push({ ts: bar.ts, value: Number(oiLevel.toFixed(2)) });
        topPosSeries.push({ ts: bar.ts, value: Number(topPos.toFixed(4)) });
        allAcctSeries.push({ ts: bar.ts, value: Number(allAcct.toFixed(4)) });
        takerVolSeries.push([String(bar.ts), sellVol.toFixed(2), buyVol.toFixed(2)]);
      }
      if (exchangeMode !== 'binance') {
        derivativesByExchange.okx = { oi: oiSeries, topPos: topPosSeries, allAcct: allAcctSeries, takerVol: takerVolSeries };
      }
    }

    const prevClose = okxCandles.length > 1 ? okxCandles[okxCandles.length - 2].close : close;
    const exchanges = exchangeMode === 'okx'
      ? { okx: okxCandles }
      : exchangeMode === 'binance'
        ? { binance: binanceCandles }
        : { okx: okxCandles, binance: binanceCandles };

    return {
      instId: spec.symbol + suffix,
      symbol: spec.symbol,
      mcapRank: idx + 1,
      mcapUsd: spec.mcapUsd ?? null,
      last: close,
      volCcy24h: spec.vol24h,
      volByExchange: {
        ...(exchangeMode !== 'binance' ? { okx: spec.vol24h * 0.7 } : {}),
        ...(exchangeMode !== 'okx' ? { binance: spec.vol24h * 1.3 } : {}),
      },
      change24h: prevClose > 0 ? close / prevClose - 1 : 0,
      exchanges,
      fundingByExchange,
      derivativesByExchange,
    };
  });

  const activeExchanges = exchangeMode === 'okx'
    ? ['okx']
    : exchangeMode === 'binance'
      ? ['binance']
      : ['okx', 'binance'];

  return {
    assetClass: cls,
    exchangeMode,
    activeExchanges,
    mcapSource: cls === 'stock' ? 'stock-equity' : 'demo',
    sources: ['demo'],
    warning: '',
    instType,
    bar: '1Dutc',
    bars,
    fetchedAt: new Date(now).toISOString(),
    fromLocalCache: false,
    coins,
  };
}
