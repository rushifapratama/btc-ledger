// BTC Ledger bot: diversified buy-and-hold with a trailing stop.
//
// The idea, in one paragraph: the three assets are quoted in BTC, so holding
// them is a bet that alts beat BTC over the next 72 hours. The practice window
// shows why a plain diversified hold is the core of the design: prices chopped
// sideways for ~2.5 days (each asset drifting -1% to -3% from its start) and
// then rallied +7% to +10% in the last 12 hours. A fast trend filter
// whipsaws in that chop (the kit's momentum baseline scores 0.62 on practice:
// 440 trades, each paying 0.3%), and an EMA exit fires on every little dip.
// So this bot buys early and stays in — 33% of total holdings in each of ETH,
// SOL and RAY on the first step — and only leaves a position through a wide
// trailing stop: 5% below the highest close since entry. 5% sits on a plateau
// (4.8%–6% all score identically on practice): it never fired in the practice
// window, whose worst per-asset peak-to-trough fall was 4.73%, yet it caps the
// loss near 5% per asset in a sustained downtrend instead of riding a -35%
// grind to the floor. After a stop-out the bot waits 12 steps (3 hours) and
// re-enters only when the close has recovered to 1% above the exit close, so
// it does not buy straight back into a falling market. Every trade costs 0.3%,
// so the bot trades rarely: 3 trades on the practice window.
//
// The bot keeps an exact ledger of its own balances, mirroring the replay
// engine's integer arithmetic (all BigInt, no floats anywhere near money):
// BTC balance, quantity per asset, and one pending order per asset. A buy
// spends a whole percent of total holdings; the spend is sized to the BTC
// actually available after reserving pending buys, so a re-buy can never be
// rejected for insufficient funds. A sell of 100% closes the whole position.
// Orders fill at the next candle's open, so a pending order is settled when
// the asset's next line arrives exactly one step later; if the next line is
// later (a missed candle) the order was rejected and the pending entry is
// cleared. Nothing is random, nothing reads the environment or the network,
// and the answer to a line is a pure function of the lines seen so far, so
// two runs on the same feed give byte-identical decisions.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in per asset per
// 15-minute step, exactly one JSON decision line out per line in:
//   {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
// with N a whole number 20–100. Read lines until stdin ends, then exit.

const STEP_MS = 15 * 60_000;
const PBTC = 1_000_000_000_000n; // pBTC per BTC, and 10^-12 units per whole unit.
const START_PBTC = PBTC;
const FEE_NUM = 9_970n; // 0.3% fee: keep 9970/10000.
const FEE_DEN = 10_000n;
const ENTRY_PCT = 33; // of total holdings, per asset, at the first step.
const ENTRY_WINDOW = 12; // steps in which the first entry may still happen.
const TRAIL_NUM = 95n; // trailing stop: sell when close < 95% of the peak.
const TRAIL_DEN = 100n;
const REENTRY_NUM = 101n; // re-enter when close > 101% of the exit close.
const REENTRY_DEN = 100n;
const COOLDOWN_STEPS = 12; // steps to wait after a stop-out before re-entering.
const LAST_STEP = 287; // the window has 288 steps; orders on the last never fill.
const HOLD = '{"action":"hold"}\n';

/** One asset's pending order: the spend (buy) or the quantity (sell) waiting to fill. */
interface Pending {
  side: 'buy' | 'sell';
  amount: bigint;
  t: number;
}

interface AssetState {
  qty: bigint; // 10^-12 units held.
  latest: bigint; // latest close, pBTC per whole unit.
  pending: Pending | null;
  peak: bigint; // highest close since the current entry (0 when not holding).
  exitClose: bigint; // close at which the last stop-out sold (0 when never stopped out).
  coolUntil: number; // earliest step index at which a re-entry may happen.
}

const value = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;

const states = new Map<string, AssetState>();
let btc = START_PBTC;
let stepIndex = -1; // index of the step the current line belongs to.
let lastT = -1; // close time of the previous line.

function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { qty: 0n, latest: 0n, pending: null, peak: 0n, exitClose: 0n, coolUntil: 0 };
    states.set(asset, s);
  }
  return s;
}

/** Total holdings: the BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const s of states.values()) if (s.qty > 0n) e += value(s.qty, s.latest);
  return e;
}

/**
 * Settle the asset's pending order against this line's open. The order decided
 * on the previous line filled at this candle's open when this line is exactly
 * one step later; otherwise the asset had no candle at the next step and the
 * order was rejected, so the pending entry is dropped with nothing changed.
 */
function settle(s: AssetState, cd: { t: number; open: bigint }): void {
  const p = s.pending;
  s.pending = null;
  if (p === null) return;
  if (cd.t !== p.t + STEP_MS) return; // rejected (no candle at the next step).
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * PBTC) / cd.open;
    if (q === 0n) return; // rejected (zero quantity), takes no BTC.
    btc -= p.amount;
    s.qty += q;
  } else {
    btc += afterFee(value(p.amount, cd.open));
    s.qty -= p.amount;
  }
}

/**
 * Decide a buy of up to `targetPct` percent of total holdings, sized down to
 * the BTC actually available after reserving the spends of buys still waiting
 * to fill. Returns the pct to send, or null when no buy of at least 20% fits.
 */
function buy(s: AssetState, targetPct: number, t: number): number | null {
  const e = equity();
  if (e <= 0n) return null;
  let waiting = 0n;
  for (const o of states.values()) if (o.pending !== null && o.pending.side === 'buy') waiting += o.pending.amount;
  const avail = btc - waiting;
  if (avail <= 0n) return null;
  const wanted = (e * BigInt(targetPct)) / 100n;
  const spend = wanted > avail ? avail : wanted;
  const pct = Number((spend * 100n) / e);
  if (pct < 20) return null;
  const exact = (e * BigInt(pct)) / 100n;
  if (exact > avail) return null;
  s.pending = { side: 'buy', amount: exact, t };
  return pct;
}

/** Decide a sell of the whole position. Returns 100, or null when nothing is left to sell. */
function sellAll(s: AssetState, t: number): number | null {
  const e = equity();
  let selling = 0n;
  if (s.pending !== null && s.pending.side === 'sell') selling = s.pending.amount;
  const left = s.qty - selling;
  if (left <= 0n) return null;
  const q = (e * PBTC) / s.latest;
  if (q === 0n) return null;
  s.pending = { side: 'sell', amount: q >= left ? left : q, t };
  return 100;
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tt = t as number;
  const o = BigInt(open as string);
  const k = BigInt(close as string);
  if (o === 0n || k === 0n) return HOLD;
  if (tt !== lastT) {
    lastT = tt;
    stepIndex += 1;
  }
  const s = stateFor(asset as string);
  settle(s, { t: tt, open: o });
  s.latest = k;

  // The last step's orders never fill, so there is nothing to gain by trading there.
  if (stepIndex >= LAST_STEP) return HOLD;

  const held = s.qty > 0n;
  if (held) {
    if (k > s.peak) s.peak = k;
    // Trailing stop: 5% below the highest close since this entry.
    if (k * TRAIL_DEN < s.peak * TRAIL_NUM) {
      if (sellAll(s, tt) !== null) {
        s.exitClose = k;
        s.coolUntil = stepIndex + COOLDOWN_STEPS;
        s.peak = 0n;
        return '{"action":"sell","pct":100}\n';
      }
    }
    return HOLD;
  }

  // Not holding. The first entry happens in the opening steps: 33% of total
  // holdings in each asset, so the bot is invested before any rally, whenever
  // it comes, and holds at most three positions.
  if (s.exitClose === 0n && stepIndex < ENTRY_WINDOW) {
    const pct = buy(s, ENTRY_PCT, tt);
    if (pct !== null) {
      s.peak = k;
      return `{"action":"buy","pct":${pct}}\n`;
    }
    return HOLD;
  }

  // Re-entry after a stop-out: only once the cooldown has passed and the
  // close has recovered to 1% above the price the stop sold at.
  if (s.exitClose !== 0n && stepIndex >= s.coolUntil && k * REENTRY_DEN > s.exitClose * REENTRY_NUM) {
    const pct = buy(s, ENTRY_PCT, tt);
    if (pct !== null) {
      s.peak = k;
      s.exitClose = 0n;
      return `{"action":"buy","pct":${pct}}\n`;
    }
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
