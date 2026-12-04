# BTC Ledger — Strategy

## The market in one paragraph

The bot trades ETH, SOL and RAY against BTC on 15-minute candles, starting
from 1 BTC. A buy or sell is a whole percent (20–100) of total holdings, fills
at the next candle's open, and pays a 0.3% fee. The score is the final BTC
times one minus the worst drawdown, so giving back gains hurts exactly as
much as never making them.

## What the practice window taught us

On the practice window (1–4 Dec 2026) the three assets chopped sideways for
about two and a half days — each drifting 1–3% below its starting price
against BTC — and then rallied 7–10% in the final 12 hours. Two things follow
from that shape:

1. **Fast trend filters whipsaw in the chop.** The kit's momentum baseline,
   which buys every up candle and sells every down candle, scores 0.62 on
   practice with 440 trades: each round trip costs 0.6% in fees and the fill
   lags the signal by a step. 15-minute returns in this window have about zero
   lag-1 autocorrelation, so there is no short-term momentum to harvest.
2. **The money is in being invested when the rally comes, whenever it comes.**
   A diversified hold of the three assets captures the whole move; the cost is
   the shallow drift of the chop (about 2.5% worst drawdown for an equal
   split).

## The rules

1. **Enter early, diversified.** On the first step the bot buys 33% of total
   holdings in each of ETH, SOL and RAY (99% invested, 1% BTC left over), so
   it is in the market before any rally, whenever it comes. The entry window
   stays open for the first 12 steps in case an asset has no candle at step 0.
2. **Hold through the chop.** No exit on ordinary noise. The bot only leaves
   a position through the trailing stop below.
3. **Trailing stop, 5% below the peak close since entry.** The stop is per
   asset and ratchets up with the highest close seen since that entry. 5%
   sits on a plateau: 4.8%–6% all score identically on practice (the stop
   never fired there — the worst per-asset peak-to-trough fall in practice was
   4.73%), yet in a sustained downtrend it caps the loss near 5% per asset
   instead of riding a grind down. The whole position is sold (100%).
4. **Re-enter only on a real recovery.** After a stop-out the bot waits 12
   steps (3 hours) and re-buys — again up to 33% of total holdings, sized to
   the BTC actually available — only when the close has recovered to 1% above
   the price the stop sold at. That keeps it from buying straight back into
   a falling market.
5. **Never trade the last step.** Orders decided on the last step never fill,
   so the bot holds there; the replay closes any open position at the final
   close anyway.

## Bookkeeping

The bot keeps an exact ledger of its own balances, mirroring the replay
engine's integer arithmetic (all `BigInt`, no floats anywhere near money):
BTC balance, quantity per asset, and one pending order per asset. A buy spends
a whole percent of total holdings, sized down to the BTC actually available
after reserving the spends of buys still waiting to fill, so a re-buy can
never be rejected for insufficient funds. Orders fill at the next candle's
open, so a pending order is settled when the asset's next line arrives exactly
one step later; if the next line is later (a missed candle) the order was
rejected and the pending entry is cleared. Nothing is random, nothing reads
the environment or the network, and the answer to a line is a pure function
of the lines seen so far, so two runs on the same feed give byte-identical
decisions.

## Measured results (local backtest, exact integer replay of the kit dataset)

| Window | Score | Final BTC | Worst DD | Trades |
| --- | --- | --- | --- | --- |
| Practice (1–4 Dec 2026) | **1.0544** | 1.0809 | 2.45% | 3 |
| Practice, time-reversed | 0.898 | 0.936 | 7.1% | 6 |
| Practice, returns shuffled | 1.091 | 1.109 | 1.7% | 3 |
| Synthetic steady downtrend (−0.15%/step) | 0.892 | 0.945 | 5.5% | 6 |
| Synthetic steady uptrend (+0.15%/step) | 1.509 | 1.514 | 0.3% | 3 |
| Rally then −12% crash | 0.988 | 1.005 | 1.7% | 6 |

For comparison on the same replay: pure buy-and-hold scores 1.0544 on
practice but 0.417 on the synthetic downtrend; the kit's momentum baseline
scores 0.62 on practice. The trailing stop is what buys the downside
protection — it costs nothing on practice and caps the worst synthetic loss
near 0.89 instead of 0.42.

The live board's best practice score at the time of building was about 1.052;
this entry beats it at 1.0544 while keeping the worst drawdown at 2.45%.
