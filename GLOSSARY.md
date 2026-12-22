# Trading Psychology Journal

Personal trading journal and cross-sectional alpha-factor monitor that links pre-trade psychology, position sizing, post-close discipline reconciliation, and dual-exchange factor evaluation.

## Journal Core

**Journal Session**:
The active working state for one user's log (local guest, cloud account, or demo preview), owning write serialization, record mutations, and reconciliation consistency across persistence adapters.
_Avoid_: app state, store, manager

**Decision Entry**:
A recorded trading judgment (`entry` or `reentry`) capturing timing, direction, sizing plan, mindset, and optional live factor snapshot before or after execution.
_Avoid_: trade record, ticket, log item

**Position Adjustment**:
An `add` or `reduce` record attached to a parent **Decision Entry**, tracking changes to size, leverage, and stop/target levels.
_Avoid_: child trade, scale event

**Close Archive**:
The settled, locked review of a **Decision Entry**, recording execution outcome, bias tags, exit method, and actual net PnL (manual or linked to an **Execution Record**).
_Avoid_: settlement, final review

**Execution Record**:
An exchange-imported position or order history record (such as OKX Position History CSV) used to reconcile actual PnL against a **Decision Entry**.
_Avoid_: exchange fill, CSV trade

## Alpha Factors

**Factor Universe**:
An asset-class-isolated set of assets (`crypto` or `stock`) with dual-exchange daily candles and funding data evaluated for cross-sectional factor rankings and statistical validity.
_Avoid_: coin list, pool

**Symbol Assessment**:
The combined view of a single symbol's 1D factor standing, 1D/4D ATR volatility, optional 4H/1H entry timing, and direction/stop risk hints.
_Avoid_: factor card, timing check

**Market Exchange Adapter**:
The shared exchange retrieval implementation that normalizes symbols, selects asset-class universes, and fetches candles, funding history, and 4H/1H timing across OKX and Binance.
_Avoid_: fetcher, market client
