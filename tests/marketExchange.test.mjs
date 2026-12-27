import assert from 'node:assert/strict';
import {
  BINANCE_FUTURES_HOSTS,
  classifyAsset,
  createMarketExchange,
  matchesAssetClass,
  normalizeBinancePair,
  normalizeSymbol,
  parseCustomSymbols,
  selectBinanceTickers,
  selectOkxTickers,
  toOkxInstId,
} from '../src/modules/alpha-factors/marketExchange.mjs';

// 1. Canonical symbol normalization & Binance host parity (3 hosts unified).
assert.equal(BINANCE_FUTURES_HOSTS.length, 3);
assert.equal(normalizeSymbol('btc'), 'BTC');
assert.equal(normalizeSymbol('eth-usdt-swap'), 'ETH');
assert.equal(normalizeSymbol('1000pepeusdt'), 'PEPE');
assert.equal(normalizeSymbol('$nvda'), 'NVDA');
assert.equal(normalizeSymbol('贵州茅台'), '');
assert.equal(classifyAsset('NVDA'), 'stock');
assert.equal(classifyAsset('SOL'), 'crypto');
assert.equal(toOkxInstId('sol', 'SWAP'), 'SOL-USDT-SWAP');
assert.equal(toOkxInstId('sol-usdt-swap', 'SPOT'), 'SOL-USDT');
assert.deepEqual(parseCustomSymbols('btc, eth-usdt-swap, $SOL, BTC'), ['BTC', 'ETH', 'SOL']);
assert.deepEqual(normalizeBinancePair('1000PEPEUSDT'), { base: 'PEPE', scale: 1000 });
assert.equal(normalizeBinancePair('BTCUSDT_260327'), null);
assert.equal(matchesAssetClass('DOGE', 'crypto', true), true);
assert.equal(matchesAssetClass('SHIB', 'crypto', true), false);
assert.equal(matchesAssetClass('PEPE', 'crypto', true), false);

// 2. Unified stock preset ordering (NVDA before TSLA even when TSLA has higher volume).
const okxStocks = selectOkxTickers([
  { instId: 'TSLA-USDT-SWAP', last: '300', open24h: '295', volCcy24h: '900000' },
  { instId: 'NVDA-USDT-SWAP', last: '140', open24h: '138', volCcy24h: '100000' },
  { instId: 'BTC-USDT-SWAP', last: '95000', open24h: '94000', volCcy24h: '500000' },
], 'SWAP', 'stock', 10);
assert.deepEqual(okxStocks.map(c => c.symbol), ['NVDA', 'TSLA']);

const bnStocks = selectBinanceTickers([
  { symbol: 'TSLAUSDT', lastPrice: '300', quoteVolume: '90000000', priceChangePercent: '2' },
  { symbol: 'NVDAUSDT', lastPrice: '140', quoteVolume: '10000000', priceChangePercent: '1' },
], 'stock', 10);
assert.deepEqual(bnStocks.map(c => c.symbol), ['NVDA', 'TSLA']);

// 3. Mock transport adapter: OKX host failover + 429 retry + funding + 4H/1H timing.
const calls = [];
let candle429Count = 0;
const mockOkxFetch = async url => {
  calls.push(url);
  if (url.startsWith('https://www.okx.com/api/v5/market/tickers')) {
    return { ok: false, status: 503, async json() { return {}; } };
  }
  if (url.startsWith('https://aws.okx.com/api/v5/market/tickers')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          code: '0',
          data: [
            { instId: 'BTC-USDT-SWAP', last: '95000', open24h: '94000', volCcy24h: '1000' },
            { instId: 'ETH-USDT-SWAP', last: '3400', open24h: '3350', volCcy24h: '5000' },
          ],
        };
      },
    };
  }
  if (url.includes('/api/v5/market/candles')) {
    if (candle429Count === 0) {
      candle429Count++;
      return { ok: false, status: 429, async json() { return {}; } };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { code: '0', data: [['1700000000000', '100', '105', '99', '104', '500', '5', '520', '1']] };
      },
    };
  }
  if (url.includes('/api/v5/public/funding-rate-history')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return { code: '0', data: [{ fundingTime: '1700000000000', realizedRate: '0.0001' }] };
      },
    };
  }
  if (url.includes('/api/v5/rubik/stat/contracts/open-interest-history')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return { code: '0', data: [['1700000000000', '2125419', '21254.19', '1154000000']] };
      },
    };
  }
  if (url.includes('/api/v5/rubik/stat/contracts/long-short-position-ratio-contract-top-trader')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return { code: '0', data: [['1700000000000', '1.42']] };
      },
    };
  }
  if (url.includes('/api/v5/rubik/stat/contracts/long-short-account-ratio-contract')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return { code: '0', data: [['1700000000000', '1.15']] };
      },
    };
  }
  if (url.includes('/api/v5/rubik/stat/taker-volume-contract')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return { code: '0', data: [['1700000000000', '400', '600']] };
      },
    };
  }
  return { ok: false, status: 404, async json() { return {}; } };
};

const okxEx = createMarketExchange({ fetchImpl: mockOkxFetch, sleep: async () => {}, now: () => 1700000500000 });
const okxUniverse = await okxEx.fetchOkxUniverse({ instType: 'SWAP', assetClass: 'crypto', limit: 5, bars: 90, batchDelayMs: 0 });
assert.equal(okxUniverse.host, 'https://aws.okx.com');
assert.equal(okxUniverse.coins.length, 2);
assert.equal(candle429Count, 1);

const okxFunding = await okxEx.fetchOkxFunding(['BTC-USDT-SWAP'], { batchDelayMs: 0 });
assert.deepEqual(okxFunding['BTC-USDT-SWAP'], [['1700000000000', '0.0001']]);

const okxDerivs = await okxEx.fetchOkxDerivatives(['BTC-USDT-SWAP'], { pages: 1, batchDelayMs: 0 });
assert.deepEqual(okxDerivs['BTC-USDT-SWAP'].oi, [['1700000000000', '21254.19']]);
assert.deepEqual(okxDerivs['BTC-USDT-SWAP'].topPos, [['1700000000000', '1.42']]);
assert.deepEqual(okxDerivs['BTC-USDT-SWAP'].allAcct, [['1700000000000', '1.15']]);
assert.deepEqual(okxDerivs['BTC-USDT-SWAP'].takerVol, [['1700000000000', '400', '600']]);

const timing = await okxEx.fetchOkxTiming('eth', { instType: 'SWAP' });
assert.equal(timing.symbol, 'ETH');
assert.equal(timing.instId, 'ETH-USDT-SWAP');
assert.equal(timing.candles4h.length, 1);
assert.equal(timing.btcCandles4h.length, 1);

// 3b. OKX 4H/1H timing falls back from SWAP to SPOT when SWAP is absent on OKX.
const mockOkxSpotFallback = async url => {
  if (url.includes('instId=SPOTONLY-USDT-SWAP')) {
    return { ok: false, status: 400, async json() { return { code: '51001', msg: 'Instrument ID does not exist' }; } };
  }
  if (url.includes('instId=SPOTONLY-USDT&') || url.includes('instId=BTC-USDT&')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return { code: '0', data: [['1700000000000', '10', '11', '9.5', '10.5', '200', '2', '210', '1']] };
      },
    };
  }
  return { ok: false, status: 404, async json() { return {}; } };
};
const okxSpotEx = createMarketExchange({ fetchImpl: mockOkxSpotFallback, sleep: async () => {}, now: () => 1700000500000 });
const spotTiming = await okxSpotEx.fetchOkxTiming('SPOTONLY', { instType: 'SWAP' });
assert.equal(spotTiming.exchange, 'okx');
assert.equal(spotTiming.instId, 'SPOTONLY-USDT');
assert.equal(spotTiming.candles4h.length, 1);
assert.equal(spotTiming.btcCandles4h.length, 1);

// 4. Mock transport adapter: Binance futures failure -> automatic spot fallback + 1000x price/volume scaling.
const mockBinanceFetch = async url => {
  if (url.includes('/fapi/v1/ticker/24hr')) {
    return { ok: false, status: 451, async json() { return {}; } };
  }
  if (url.includes('/api/v3/ticker/24hr')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return [
          { symbol: '1000SATSUSDT', lastPrice: '0.30', quoteVolume: '50000000', priceChangePercent: '5' },
        ];
      },
    };
  }
  if (url.includes('/api/v3/klines')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return [[1700000000000, '0.20', '0.40', '0.10', '0.30', '100', 1700000400000, '30000', 120, '60', '18000', '0']];
      },
    };
  }
  return { ok: false, status: 404, async json() { return {}; } };
};

const bnEx = createMarketExchange({ fetchImpl: mockBinanceFetch, sleep: async () => {}, now: () => 1700000500000 });
const bnUniverse = await bnEx.fetchBinanceUniverse({
  instType: 'SWAP',
  assetClass: 'crypto',
  limit: 5,
  bars: 90,
  customSymbols: ['SATS'],
  excludeMeme: false,
  batchDelayMs: 0,
});
assert.equal(bnUniverse.fallbackSpot, true);
assert.equal(bnUniverse.instType, 'SPOT');
assert.equal(bnUniverse.coins[0].symbol, 'SATS');
assert.equal(Number(bnUniverse.coins[0].candles[0][4]), 0.0003);
assert.equal(Number(bnUniverse.coins[0].candles[0][5]), 100000);
assert.equal(bnUniverse.coins[0].candles[0][6], '1');
assert.equal(bnUniverse.coins[0].candles[0][7], '30000');
assert.equal(bnUniverse.coins[0].candles[0][8], '18000');

// 5. 4H/1H entry timing: OKX missing (e.g. AVGO-USDT-SWAP) automatically falls back to Binance futures klines.
const mockTimingFallbackFetch = async url => {
  if (url.includes('okx.com')) {
    return { ok: false, status: 400, async json() { return { code: '51001', msg: 'Instrument ID does not exist' }; } };
  }
  if (url.includes('fapi.binance.com') && url.includes('symbol=AVGOUSDT')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return [[1700000000000, '220', '225', '218', '223', '5000', 1700000400000]];
      },
    };
  }
  if (url.includes('fapi.binance.com') && url.includes('symbol=BTCUSDT')) {
    return {
      ok: true,
      status: 200,
      async json() {
        return [[1700000000000, '90000', '91000', '89500', '90500', '100', 1700000400000]];
      },
    };
  }
  return { ok: false, status: 400, async json() { return {}; } };
};
const fallbackEx = createMarketExchange({ fetchImpl: mockTimingFallbackFetch, sleep: async () => {}, now: () => 1700000500000 });
const avgoTiming = await fallbackEx.fetchEntryTiming('AVGO', { instType: 'SWAP' });
assert.equal(avgoTiming.exchange, 'binance');
assert.equal(avgoTiming.symbol, 'AVGO');
assert.equal(avgoTiming.instId, 'AVGOUSDT');
assert.equal(avgoTiming.candles4h.length, 1);
assert.equal(avgoTiming.btcCandles4h.length, 1);

await assert.rejects(
  () => fallbackEx.fetchEntryTiming('UNKNOWNXYZ', { instType: 'SWAP' }),
  err => Boolean(err?.notFound && err.status === 404),
);

console.log('Market exchange adapter (failover, 429 retry, spot fallback, 1000x scaling & stock preset order) tests passed.');
