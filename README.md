[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rushifapratama/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rushifapratama/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger bot

A deterministic trading bot for make.fun's **BTC Ledger: Trade 14 Assets,
Keep the Most BTC** bounty. It starts with 1 BTC of paper money and trades
ETH, SOL and RAY against BTC on 15-minute candles.

The strategy, in short: buy 33% of total holdings in each asset on the first
step and hold through the chop, exit a position only on a 5% trailing stop
below its peak close since entry, and re-enter only after a 3-hour cooldown
once the price has recovered 1% above the exit price. Everything is exact
`BigInt` ledger arithmetic mirroring the replay engine — no floats near money,
no randomness, no network — so two runs on the same feed give byte-identical
decisions. Practice score **1.0544** (final 1.0809 BTC, worst drawdown 2.45%,
3 trades). See [STRATEGY.md](STRATEGY.md) for the full reasoning and the
robustness checks (reversed, shuffled and synthetic downtrend windows).

## Run it

Requires Node 22.18 or later (the entrypoint is TypeScript run as-is, no
dependencies, no build step):

```sh
node main.ts < candles.ndjson
```

It reads one JSON candle line per asset per step on stdin
(`{"asset":"ETH","t":...,"open":"...","high":"...","low":"...","close":"...","volume":"0"}`,
prices in pBTC per whole unit) and writes exactly one JSON decision per line
on stdout — `{"action":"hold"}`, `{"action":"buy","pct":N}` or
`{"action":"sell","pct":N}` — then exits when stdin closes.
