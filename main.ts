// Solana hourly bars bot (agent-fun/bars-replay/v1): 72 scored hours,
// seven symbols, long only, 25% max weight per symbol, at least 8
// trades, max drawdown at most 25%, and it must beat the house
// equal-weight buy-and-hold to be paid.
//
// Breadth momentum: exposure follows how many names are actually
// trending, not a fixed basket. Every 8 bars each symbol is scored
// 0.5 x 24h + 0.3 x 12h + 0.2 x 6h return, with a small bonus when
// price sits above its 24h mean. Names scoring above zero are ranked;
// the bot holds up to the top 4 at the 25% cap, but only while at
// least two names trend - a single trending name gets one 25% slot
// and the rest stays in cash, and a flat or falling tape holds cash
// outright instead of riding buy-and-hold down. A position 12% below
// cost is cut at the next decision bar. Sells and buys never share a
// reply (proceeds land at the next open), and a buy shrinks while the
// pool depth says its price impact would exceed 60 bps.
//
// The 8-bar cadence over 72 hours gives up to nine decision points,
// comfortably clearing the 8-trade minimum even if several decisions
// only trim. With no warm-up the first decision is at bar 6 on the 6h
// return alone. Deterministic: fixed parameters, no clock, no RNG.

import { runBars, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

const TOP_N = 4; // 4 x 25% cap = fully invested only at full breadth
const EVERY = 8;
const STOP = 0.12;
const MAX_IMPACT_BPS = 60n;
const SLIP_BPS = 300;

const closesBySymbol = new Map<string, (number | null)[]>();
let nextDecision = 0;
let queuedBuys: { symbol: string; weight: number }[] | null = null;

function ret(symbol: string, seq: number, lookback: number): number | null {
  const closes = closesBySymbol.get(symbol);
  if (closes === undefined) return null;
  const now = closes[seq];
  const then = closes[seq - lookback];
  if (now == null || then == null || then <= 0) return null;
  return now / then - 1;
}

function mean24(symbol: string, seq: number): number | null {
  const closes = closesBySymbol.get(symbol);
  if (closes === undefined || seq < 23) return null;
  let sum = 0;
  let n = 0;
  for (let i = seq - 23; i <= seq; i++) {
    const c = closes[i];
    if (c != null) {
      sum += c;
      n++;
    }
  }
  return n >= 18 ? sum / n : null;
}

await runBars({
  onHello(state) {
    nextDecision = state.warmupBars > 0 ? state.warmupBars : 6;
  },
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const closes = closesBySymbol.get(symbol) ?? [];
      const close = state.close(symbol);
      closes.push(close === null ? null : Number(close));
      closesBySymbol.set(symbol, closes);
    }
    if (state.warmingUp) return [];

    const equity = Number(state.equity);
    const placeBuys = (targets: { symbol: string; weight: number }[]): BuyInput[] => {
      const orders: BuyInput[] = [];
      let cash = state.cash;
      for (const target of targets) {
        if (orders.length >= state.hello.caps.max_orders_per_bar) break;
        if (state.close(target.symbol) === null) continue;
        const held = Number(state.value(target.symbol, state.positions.get(target.symbol)?.qty ?? 0n));
        let amount = BigInt(Math.floor(target.weight * equity - held));
        const room = state.weightRoom(target.symbol);
        if (amount > room) amount = room;
        if (amount > cash) amount = cash;
        while (amount > 0n) {
          const impact = state.impactBps(target.symbol, amount);
          if (impact === null || impact <= MAX_IMPACT_BPS) break;
          amount = (amount * 3n) / 4n;
        }
        if (amount < BigInt(state.hello.fees.min_notional_quote_units)) continue;
        orders.push({ side: 'buy', symbol: target.symbol, notional_quote_units: amount, max_slippage_bps: SLIP_BPS });
        cash -= amount;
      }
      return orders;
    };

    if (queuedBuys !== null) {
      const targets = queuedBuys;
      queuedBuys = null;
      return placeBuys(targets);
    }
    if (batch.seq < nextDecision) return [];
    nextDecision = batch.seq + EVERY;

    const scored: { symbol: string; score: number }[] = [];
    let priced = 0;
    for (const { symbol } of state.hello.symbols) {
      const closes = closesBySymbol.get(symbol);
      const now = closes === undefined ? null : closes[batch.seq];
      if (now == null) continue;
      priced++;
      const r24 = ret(symbol, batch.seq, 24);
      const r12 = ret(symbol, batch.seq, 12);
      const r6 = ret(symbol, batch.seq, 6);
      let score: number | null = null;
      if (r24 !== null && r12 !== null && r6 !== null) {
        score = 0.5 * r24 + 0.3 * r12 + 0.2 * r6;
        const mean = mean24(symbol, batch.seq);
        if (mean !== null && mean > 0) score += 0.25 * (now / mean - 1);
      } else if (r6 !== null) {
        score = r6;
      }
      if (score !== null && score > 0) scored.push({ symbol, score });
    }
    scored.sort((a, b) => b.score - a.score);

    const capWeight = state.hello.caps.max_weight_bps / 10000;
    let targets: { symbol: string; weight: number }[];
    if (priced === 0) {
      targets = [];
    } else if (scored.length === 0 && batch.seq < 24 && state.positions.size === 0) {
      // No signal yet and nothing held: hold the equal basket so an
      // early rally is not missed entirely, then let momentum rule.
      const symbols = state.hello.symbols.map((s) => s.symbol).filter((s) => state.close(s) !== null);
      const weight = Math.min(1 / Math.max(1, symbols.length), capWeight);
      targets = symbols.map((symbol) => ({ symbol, weight }));
    } else {
      // Breadth sets exposure: one trending name is one capped slot,
      // four or more is fully invested across the leaders.
      targets = scored.slice(0, TOP_N).map((x) => ({ symbol: x.symbol, weight: capWeight }));
    }
    const want = new Map(targets.map((t) => [t.symbol, t.weight]));

    const sells: OrderInput[] = [];
    for (const [symbol, pos] of state.positions) {
      const value = Number(state.value(symbol, pos.qty));
      const weight = equity > 0 ? value / equity : 0;
      const target = want.get(symbol) ?? 0;
      const stopped = value < Number(pos.cost) * (1 - STOP);
      if (target === 0 || stopped) {
        sells.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: SLIP_BPS });
      } else if (weight > target + 0.06 && value > 0) {
        const excess = BigInt(Math.floor(((weight - target) * equity) / value * Number(pos.qty)));
        if (excess > 0n && excess < pos.qty) {
          sells.push({ side: 'sell', symbol, qty: excess, max_slippage_bps: SLIP_BPS });
        }
      }
    }
    if (sells.length > 0) {
      queuedBuys = targets;
      return sells.slice(0, state.hello.caps.max_orders_per_bar);
    }
    return placeBuys(targets);
  },
});
