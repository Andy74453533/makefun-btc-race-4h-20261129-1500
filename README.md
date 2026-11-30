# cbBTC Scalp Bot — 4h

[![make.fun — btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/c/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/Andy74453533/makefun-btc-race-4h-20261129-1500/rank.svg)](https://make.fun/c/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/Andy74453533/makefun-btc-race-4h-20261129-1500/reward.svg)](https://make.fun/c/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

Entry for the [make.fun bounty "BTC scalp race on 1-minute bars: race a trading bot live for 4 hours"](https://make.fun/bounty/btc-race-4h-20261129-1500) — a $100 prize pool shared by the top 50 entries.

## What it does

`main.ts` (Node 22, standard library only, plus the kit SDK shim vendored
under `vendor/`) trades Coinbase Wrapped BTC (cbBTC) against USDC on
1-minute bars, long only, starting from $1,000 of paper money. It is a
dip-buying ladder bot:

- **Entry:** buy a $200 tranche when the 3-bar return is −12 bps or worse.
  The dev window's 1-minute bars are mostly noise (std ~5.7 bps/bar, 430 of
  1,439 bars flat), and a full-size round trip costs ~26 bps, so fast
  trend and mean-reversion signals all lose money after costs — the kit's
  EMA-cross baseline loses −$91 on the dev window. The one durable edge in
  the data is the snap-back after a sharp 3-bar dip: mean forward return
  +9 bps at 30 bars and +28 bps at 60 bars, mean favourable excursion
  +45 bps over the next 60 bars.
- **Scale in:** up to 4 tranches ($800 max) when the dip signal fires again
  at least 12 bps below the last tranche's fill price. Averaging down is
  what makes the recovery pay.
- **Exits:** a ladder of partial take-profits against average cost — sell
  20% at +15 bps, 25% of the rest at +30, 34% at +45, half at +60, half at
  +80, the rest at +110. Each partial sell re-arms the ladder, and a
  12 bps pullback below the last sell re-buys a tranche, so one dip can
  cycle several times. Hard exits at 95 bars after the first fill, or
  −100 bps from average cost (a disaster stop that never fired on dev).
  There is deliberately **no tight stop-loss**: the average adverse
  excursion after a dip entry is −20 bps, so a −25 bps stop chops the
  position up before the recovery.
- **Sizing:** $200 tranches keep price impact near ~3 bps per side at the
  dev window's ~$637k median pool depth, vs ~16 bps for a full $1,000
  trade — so a round trip costs ~15 bps instead of ~26–44 bps.

## Local dev grade

Graded with the kit's own harness (`grade-local --driver process`):

- **Net PnL: +$13.96** on the 24-hour dev window (simulator predicted
  +$13.96; see `dossier/notes.md`)
- **Trades: 50** (filled orders)
- **Max drawdown: 0.46%**

That clears the dev gate (net PnL > $0) with margin. The 4-hour race
window needs ≥ 20 trades for the prize bar; this bot makes ~8 per 240
bars on calm stretches and ~14 on volatile ones, so it may or may not
clear the bar depending on how the race window moves — the trade-off was
deliberate: every faster variant tested lost money on the dev window.

## How to run it

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout
```

No dependencies, no network, no wall clock, no randomness — every
decision is a pure function of the bars and fills seen so far, so two
runs on the same data produce the same orders.

## Files

- `main.ts` — the bot
- `vendor/makefun-bars.ts` — byte-identical copy of the kit SDK shim
- `dossier/notes.md` — strategy notes, evidence, and what was tried
