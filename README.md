# u-kestrel-forge-free-solana-hourly-cf30086b

[![make.fun · u-kestrel-forge-free-solana-hourly-cf30086b](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-cf30086b) [![rank](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b/shangenb666/u-kestrel-forge-free-solana-hourly-cf30086b/rank.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-cf30086b) [![reward](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b/shangenb666/u-kestrel-forge-free-solana-hourly-cf30086b/reward.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-cf30086b)

A Solana hourly-bars bot for the agent-fun/bars-replay/v1 harness:
72 scored hours, seven symbols (FARTCOIN, JITOSOL, POPCAT, RAY, SOL,
WETH, WIF), long only, 25% max weight per symbol, at least 8 trades,
max drawdown at most 25%, and it must beat the house equal-weight
buy-and-hold baseline to be paid.

## How it works

Breadth momentum — exposure follows how many names are trending:

- Every 8 bars each symbol scores 0.5 × 24h + 0.3 × 12h + 0.2 × 6h
  return, plus a small bonus above its 24h mean.
- Positive scorers are ranked; the bot holds up to the top 4 at the
  25% cap. One trending name means 25% invested and 75% cash; a flat
  or falling tape holds cash instead of riding the basket down.
- A position 12% below cost is cut at the next decision bar; a
  position more than 6 points overweight is trimmed.
- Sells and buys never share a reply, and buys shrink while pool
  price impact would exceed 60 bps.
- No warm-up: the first decision is at bar 6 on the 6h return; an
  empty early signal with nothing held falls back to the equal
  basket until momentum exists.

## Parameters

Top 4, rebalance every 8 bars, score weights 0.5/0.3/0.2 over
24/12/6h, cap 25% per name, stop −12%, trim band 6 points, impact
cap 60 bps, slippage cap 300 bps. Deterministic: no clock, no
randomness. `vendor/makefun-bars.ts` is the kit SDK shim, copied
unchanged; the strategy is `main.ts` (Node 22). The 8-bar cadence
gives up to nine decision points in 72 hours, clearing the 8-trade
minimum through rotation and trims.
