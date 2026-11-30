# Dossier — cbBTC Scalp Bot (btc-race-4h-20261129-1500)

## Entry

- Title: **cbBTC Scalp Bot — 4h**
- Competition: BTC scalp race on 1-minute bars, $100, top 50 paid.
  Entries close 30 Nov 2026 22:00 WIB.
- Bot: `main.ts` (Node 22, type-stripping erasable syntax, stdlib only +
  vendored kit SDK under `vendor/`).

## Dev-window evidence (24h, 1,440 bars, 29 Nov 15:00 UTC → 30 Nov 15:00 UTC)

Price: $59,283.73 → $59,900.44 (+1.04%), min $58,281.64, max $60,071.49.
1-min returns: std 5.66 bps, 430/1,439 bars flat. Median pool depth ~$637k
(freeze depth $1.38M). Round trip at $1,000 ≈ 26–44 bps; at $200 ≈ 15 bps;
at $100 ≈ 15 bps (fee 4 + slippage 2 dominate). Next-open vs close moves:
max +25.8 / −12.3 bps, so max_slippage_bps 200 never binds.

Forward-return study (from next bar's open, the fill price):
- After a 1-bar return < −15 bps (13 events): +6.5 bps at 5 bars,
  +9.1 at 10, +11.6 at 30 — sharp drops snap back.
- After a 3-bar return < −15 bps: +10.9 bps at 30 bars.
- After a 3-bar return > +15 bps: ~0 — up-moves do not persist.
- A 3-bar dip ≤ −12 bps (63 events): mean return +2 bps at 5 bars,
  +9.4 at 30, +27.6 at 60, +32.8 at 90; mean favourable excursion +45 bps
  and mean adverse excursion −20 bps over the next 60 bars.

## What was tried (all in a float simulator replicating the official
## BarsEngine fill math — validated against the official grader on the
## EMA-cross baseline: sim −$91.26 / 55 trades / DD 0.092 vs official
## −$91.37 / 55 / 0.0925)

| Strategy | Dev PnL | Trades | Verdict |
|---|---|---|---|
| EMA-cross (kit baseline) | −$91.37 | 55 | official grade; whipsaw |
| RSI-Bollinger (kit baseline) | −$41.12 | 20 | official grade |
| ADX-momentum (kit baseline) | −$43.26 | 31 | official grade |
| Buy-and-hold (kit baseline) | +$6.39 | 1 | official grade; just the drift |
| EMA trend + trailing/TP/SL grid | −$3.67 best | 36–40 | whipsaw eats everything |
| Mean reversion (RSI/Bollinger) | −$3.27 best | 22 | costs > edge |
| Regime / Donchian breakout | −$5.55 / −$10.12 best | 21–27 | no edge |
| Dip-buy, tight TP/SL, short holds | −$1 to −$6 | 21–55 | costs eat short cycles |
| Dip-buy, TP 100, SL 25, hold 120 | +$3.01 | 21 | first positive; long holds |
| Dip + scale-in + ladder, no SL | +$7.71 | 25 | averaging down works |
| Dip + scale-in + cyclic ladder | +$12.92–13.96 | 43–50 | **submitted design** |
| + EMA(5/13) entries | −$7.24 | 63 | buys tops; kills it |
| + calm-market fallback entries | +$0.99 | 58 | buys falling knives |
| Micro-scalpers (EMA/RSI/flat) | −$0.39 to −$4.85 | 12–85 | ~−$0.05/order bleed |

Key lessons:
- The edge lives at 60–120-bar horizons after a real dip; anything that
  exits within ~30 bars loses ~$0.10–0.20 per cycle to the ~15 bps
  round-trip cost floor. Max-hold 60 loses −$15.12; 75 loses −$1.60;
  90–95 wins +$12–14.
- A tight stop-loss (−25 bps) is actively harmful: the average adverse
  excursion is −20 bps, so it exits into the dip before the recovery.
- The −12 bps dip threshold is a real cliff: −10 bps goes negative
  (−$1.61), −12/+13 bps both work (+$9.73/+8.84). The $220 tranche
  breaks (−$0.83); $180–200 is the sweet spot.
- Scale-in averaging down + the cyclic rebuy ladder is what converts the
  single V-recovery (block 4: −1.57%, block 5: +2.22%) into profit.
  First half of the dev window is ~breakeven (−$0.27); the second half
  makes +$13.45. The strategy does not bleed in calm markets — it just
  waits (blocks 2–3: zero trades, $0.00).

## Final parameters (main.ts)

- Entry: 3-bar return ≤ −12 bps → buy $200.
- Scale-in: up to 4 tranches ($800 max) when the dip signal fires ≥ 8 bps
  below the last fill, ≥ 3 bars after the last buy. (Tightened from 12 bps
  on 30 Nov 2026: averaging down sooner puts more tranches in before the
  recovery; dev PnL +$13.95 → +$15.43 at the same 50 trades and 0.46%
  drawdown, flat across gaps of 7–10 bps.)
- Ladder vs average cost: sell 20% at +15 bps, 25% at +30, 34% at +45,
  50% at +60, 50% at +80, rest at +110. A partial sell re-arms the
  ladder; a 12 bps pullback below the last sell re-buys a tranche.
- Hard exits: 95 bars after the first fill; −100 bps from average cost
  (disaster stop; never fired on dev).
- max_slippage_bps 200 on every order.

## Local dev grade (kit harness, grade-local --driver process)

- Net PnL: **+$15.43**, trades **50**, max drawdown **0.46%**.
- Before the scale-in change: +$13.95 / 50 / 0.46% (identical trade count
  and drawdown; the gain comes from earlier averaging-down, not more
  trading). Simulator prediction was identical (+$15.43 / 50 / 0.46%).

## What was tried for this revision (30 Nov 2026, faithful simulator
## validated to reproduce the official grade to the cent)

| Change | Dev PnL | Trades | Verdict |
|---|---|---|---|
| Scale-in gap 12 → 8 bps | +$15.43 | 50 | **shipped**; flat $15.43 at 7–10 bps |
| + tranche $200 → $210 | +$16.00 | 50 | rejected: $215 collapses to +$0.26 — a cliff, not an edge |
| + max hold 95 → 110 bars | +$15.48 | 48 | rejected: +$0.05, fewer trades |
| + 7th ladder rung (split 110 → 110/140) | +$15.96 | 50 | rejected: bets the tail keeps rising past +110 |
| Trailing exit (arm 40–80, drop 10–20) | +$0.12–3.55 | 40–47 | exits into pullbacks before the recovery |
| 6-bar dip entry (≤ −18/−20 bps) | +$9.14–12.98 | 50 | buys slower dips that do not snap back |
| Dip threshold 12 → 10 bps | +$5.03 | 62 | more trades, far less money — not worth it |
| Dip threshold 12 → 11 bps | +$12.46 | 56 | worse on both counts |
| Rebuy pullback 12 → 8/10 bps | +$13.30–13.62 | 52–53 | re-buys too early into falling prices |
| Max tranches 4 → 5/6 | +$13.35/+10.78 | 54/59 | deeper averaging-down dilutes the recovery |
| Exit cooldown 2 → 0/1 bars | +$14.22 | 49 | small gain, one fewer trade; not taken |

## Known limitation

The race window needs ≥ 20 trades for the prize bar. This bot makes
~5 orders per 240 bars on calm stretches and ~14 on volatile ones
(per-block counts on dev: 10, 5, 0, 0, 8, 14), so it may fall short of
the bar in a calm race. That trade-off was deliberate: every variant
that trades ~20x per 240 bars lost money on the dev window (about
−$0.05 per order), and a losing dev grade means not racing at all.
