// cbBTC Scalp Bot — 4h: dip-buying ladder bot for btc-race-4h-20261129-1500.
//
// Strategy (found by grid-searching a faithful replay simulator of the
// published 24h dev window; local dev grade: net PnL +$15.43, 50 trades,
// max drawdown 0.46% — see dossier/notes.md for the evidence):
//
//   - One asset, CBBTC, long only. The dev window's 1-minute bars are mostly
//     noise (std ~5.7 bps/bar, 430 of 1439 bars flat), and a full-size round
//     trip costs ~26 bps, so fast trend/mean-reversion signals all lose
//     money after costs (the EMA-cross baseline loses -$91 on the dev
//     window). The one durable edge in the data is the snap-back after a
//     sharp 3-bar dip: after a 3-bar fall of 12+ bps, the mean forward return
//     is +9 bps at 30 bars and +28 bps at 60 bars, with a mean favourable
//     excursion of +45 bps over the next 60 bars.
//   - Entry: buy a $200 tranche when the 3-bar return is <= -12 bps.
//     Scale in (up to 4 tranches, $800 max) when the dip signal fires again
//     at least 8 bps below the last tranche's fill price, at least 3 bars
//     after the last buy. Averaging down into the dip is what makes the
//     recovery pay: the position's average cost tracks the falling price.
//     The 8 bps scale-in gap (tightened from 12) buys the next tranche
//     earlier in a falling dip, so more tranches are in before the
//     recovery: on the dev window it lifts net PnL from +$13.95 to
//     +$15.43 at the same 50 trades and 0.46% drawdown, and the gain is
//     flat across gaps of 7-10 bps, so it is not a knife-edge tuning.
//   - Exits: a ladder of partial take-profits against the position's
//     average cost (fees included): sell 20% at +15 bps, 25% of the rest at
//     +30, 34% at +45, half at +60, half at +80, the rest at +110. Each
//     partial sell re-arms the ladder, and a pullback of 12 bps below the
//     last sell re-buys a tranche, so one dip can cycle several times.
//     Hard exits: 95 bars after the first tranche filled, or -100 bps from
//     average cost (a disaster stop; it never fired on the dev window).
//     No tight stop-loss: the average adverse excursion after a dip entry is
//     -20 bps, so a -25 bps stop just chops the position up before the
//     recovery (tested: it turns a +$13 strategy into a losing one).
//   - Sizing is deliberately small ($200 tranches): at the dev window's
//     ~$637k median pool depth a $200 trade pays ~3 bps of price impact per
//     side, vs ~16 bps for a full $1,000 trade, so the round trip costs
//     ~15 bps instead of ~26-44 bps.
//
// Determinism: every decision is a pure function of the bars and fills seen
// so far (closes, fill prices, tranche count, ladder step). No wall clock,
// no randomness, no network, no files. A partial sell below the $100
// minimum notional is skipped (its ladder step is still consumed), exactly
// as the local simulator models it.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** 3-bar dip that opens a position, in bps. */
const DIP_BPS = 12;
/** One tranche, in micro-USDC ($200). */
const TRANCHE = 200_000_000n;
/** At most this many tranches open at once ($800 max position). */
const MAX_TRANCHES = 4;
/** A scale-in needs the close this far below the last fill, in bps (8, not
 *  12: averaging down sooner puts more tranches in before the recovery). */
const SCALE_GAP_BPS = 8;
/** A re-buy needs the close this far below the last sell, in bps. */
const REBUY_PULLBACK_BPS = 12;
/** Bars between two buys. */
const MIN_BUY_GAP_BARS = 3;
/** Bars after a full exit before a new entry. */
const EXIT_COOLDOWN_BARS = 2;
/** Disaster stop, from average cost, in bps (never fired on dev). */
const STOP_BPS = 100;
/** Bars from the first fill before the position is closed outright. */
const MAX_HOLD_BARS = 95;
/** Slippage cap on every order, in bps (next-open moves peaked at 26 bps). */
const MAX_SLIPPAGE_BPS = 200;

/** (gain in bps from average cost, fraction of the position to sell). */
const LADDER: ReadonlyArray<readonly [number, bigint, bigint]> = [
  [15, 1n, 5n], // sell 20%
  [30, 1n, 4n], // sell 25% of what is left
  [45, 17n, 50n], // sell 34% of what is left
  [60, 1n, 2n], // sell half of what is left
  [80, 1n, 2n], // sell half of what is left
  [110, 1n, 1n], // sell the rest
];

/** Closes by batch seq (raw price units, as Number), for the dip signal. */
const closes: (number | undefined)[] = [];
/** Buy fills since the position was last flat. */
let tranches = 0;
/** Fill price of the most recent buy tranche (raw price units). */
let lastEntryFillPx = 0;
/** Batch seq of the batch where the first tranche of this position filled. */
let openedSeq = -1;
/** Close at which the last partial sell fired (raw price units), 0 = none. */
let lastSellPx = 0;
/** Index into LADDER of the next partial sell to fire. */
let stepIdx = 0;
/** Batch seq of the last buy decision (any tranche). */
let lastBuySeq = -1_000_000;
/** Batch seq of the last full exit. */
let lastExitSeq = -1_000_000;

/** True when the close fell at least DIP_BPS over the last 3 bars. */
function dipSignal(seq: number): boolean {
  const now = closes[seq];
  const before = closes[seq - 3];
  if (now === undefined || before === undefined || before === 0) return false;
  return ((now / before - 1) * 10_000) <= -DIP_BPS;
}

/** Gain of the position over its average cost, in bps (float). */
function gainBps(state: BarsState): number {
  const held = state.positions.get(SYMBOL);
  if (held === undefined) return 0;
  const value = state.value(SYMBOL, held.qty);
  if (held.cost === 0n || value === 0n) return 0;
  return (Number(value) / Number(held.cost) - 1) * 10_000;
}

function buyOrder(state: BarsState): BuyInput | null {
  if (state.cash < TRANCHE) return null;
  if (state.weightRoom(SYMBOL) < TRANCHE) return null;
  return { side: 'buy', symbol: SYMBOL, notional_quote_units: TRANCHE, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

await runBars({
  onBatch(state, batch: Batch) {
    // Record the close first: every decision below reads closes[seq].
    for (const bar of batch.bars) {
      if (bar.symbol === SYMBOL) closes[batch.seq] = Number(bar.c);
    }
    // Fold this batch's fills into the tranche bookkeeping. Fills arrive
    // one batch after the decision, so the account already reflects them.
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      if (fill.side === 'buy') {
        if (tranches === 0) openedSeq = batch.seq;
        tranches++;
        lastEntryFillPx = Number(fill.price);
      } else {
        // A sell that empties the position resets the tranche count; the
        // position is flat again from the next batch on.
        const held = state.positions.get(SYMBOL);
        if (held === undefined || held.qty === 0n) tranches = 0;
      }
    }
    if (state.warmingUp) return [];

    const held = state.positions.get(SYMBOL);
    const close = closes[batch.seq];
    if (held !== undefined && held.qty > 0n && close !== undefined) {
      const gain = gainBps(state);
      const holdBars = openedSeq < 0 ? 0 : batch.seq - openedSeq + 1;
      // Hard exits: disaster stop, then the hold limit.
      if (gain <= -STOP_BPS || holdBars >= MAX_HOLD_BARS) {
        lastExitSeq = batch.seq;
        stepIdx = 0;
        return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      // Ladder: the next step whose gain has been reached.
      if (stepIdx < LADDER.length && gain >= LADDER[stepIdx]![0]) {
        const [_bps, num, den] = LADDER[stepIdx]!;
        stepIdx++;
        if (num === den) {
          lastExitSeq = batch.seq;
          stepIdx = 0;
          return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
        }
        lastSellPx = close;
        const sellQty = (held.qty * num) / den;
        if (sellQty === 0n) return [];
        // Below the $100 minimum notional a partial sell is refused by the
        // replay, so it is not sent; the ladder step is already consumed,
        // exactly as the local simulator models it.
        if (state.value(SYMBOL, sellQty) < BigInt(state.hello.fees.min_notional_quote_units)) return [];
        return [{ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      // Re-buy on a pullback below the last partial sell.
      if (
        tranches < MAX_TRANCHES &&
        batch.seq - lastBuySeq >= MIN_BUY_GAP_BARS &&
        lastSellPx > 0 &&
        close <= lastSellPx * (1 - REBUY_PULLBACK_BPS / 10_000)
      ) {
        lastBuySeq = batch.seq;
        stepIdx = 0;
        const order = buyOrder(state);
        if (order === null) return [];
        return [order];
      }
      // Scale in on a fresh dip at least 12 bps below the last fill.
      if (
        tranches < MAX_TRANCHES &&
        dipSignal(batch.seq) &&
        batch.seq - lastBuySeq >= MIN_BUY_GAP_BARS &&
        lastEntryFillPx > 0 &&
        close <= lastEntryFillPx * (1 - SCALE_GAP_BPS / 10_000)
      ) {
        lastBuySeq = batch.seq;
        stepIdx = 0;
        const order = buyOrder(state);
        if (order === null) return [];
        return [order];
      }
      return [];
    }

    // Flat: reset the ladder, then enter on a dip (after the cooldown).
    stepIdx = 0;
    lastSellPx = 0;
    if (batch.seq - lastExitSeq < EXIT_COOLDOWN_BARS) return [];
    if (!dipSignal(batch.seq)) return [];
    lastBuySeq = batch.seq;
    const order = buyOrder(state);
    if (order === null) return [];
    return [order];
  },
});
