(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.YTVBacktest = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  const SUPPORTED_CONDITIONS = [
    "ema_cross_above", "ema_cross_below",
    "price_above_ema", "price_below_ema",
    "rsi_below", "rsi_above", "rsi_cross_above", "rsi_cross_below",
    "macd_cross_above", "macd_cross_below",
    "bb_touch_lower", "bb_touch_upper",
    "donchian_break_high", "donchian_break_low",
    "liquidity_sweep_low", "liquidity_sweep_high",
    "bullish_fvg", "bearish_fvg",
    "candle_bullish", "candle_bearish",
    "session_in"
  ];

  const SESSIONS = ["Asia", "London", "London/NY Overlap", "New York"];

  function mulberry32(seed) {
    let a = (Number(seed) || 42) >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function detectSessionUtc(ms) {
    const h = new Date(ms).getUTCHours();
    if (h >= 8 && h < 13) return "London";
    if (h >= 13 && h < 17) return "London/NY Overlap";
    if (h >= 17 && h < 22) return "New York";
    return "Asia";
  }

  function dayKeyUtc(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  }

  // --- Strictly Causal Indicator Computations ---
  function calcEma(values, period) {
    const n = values.length;
    const p = Math.max(1, Math.round(Number(period) || 20));
    const out = new Array(n).fill(NaN);
    if (n < p) return out;
    let sum = 0;
    for (let i = 0; i < p; i += 1) sum += values[i];
    out[p - 1] = sum / p;
    const k = 2 / (p + 1);
    for (let i = p; i < n; i += 1) {
      out[i] = values[i] * k + out[i - 1] * (1 - k);
    }
    return out;
  }

  function calcRsi(closes, period) {
    const n = closes.length;
    const p = Math.max(2, Math.round(Number(period) || 14));
    const out = new Array(n).fill(NaN);
    if (n <= p) return out;
    let avgGain = 0;
    let avgLoss = 0;
    for (let i = 1; i <= p; i += 1) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) avgGain += diff;
      else avgLoss += -diff;
    }
    avgGain /= p;
    avgLoss /= p;
    out[p] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = p + 1; i < n; i += 1) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (p - 1) + gain) / p;
      avgLoss = (avgLoss * (p - 1) + loss) / p;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function calcAtr(bars, period) {
    const n = bars.length;
    const p = Math.max(2, Math.round(Number(period) || 14));
    const tr = new Array(n).fill(0);
    for (let i = 0; i < n; i += 1) {
      if (i === 0) tr[i] = bars[i].high - bars[i].low;
      else {
        tr[i] = Math.max(
          bars[i].high - bars[i].low,
          Math.abs(bars[i].high - bars[i - 1].close),
          Math.abs(bars[i].low - bars[i - 1].close)
        );
      }
    }
    const out = new Array(n).fill(NaN);
    if (n < p) return out;
    let sum = 0;
    for (let i = 0; i < p; i += 1) sum += tr[i];
    out[p - 1] = sum / p;
    for (let i = p; i < n; i += 1) {
      out[i] = (out[i - 1] * (p - 1) + tr[i]) / p;
    }
    return out;
  }

  function calcMacd(closes, fast, slow, signal) {
    const ef = calcEma(closes, fast || 12);
    const es = calcEma(closes, slow || 26);
    const line = closes.map((_, i) => (Number.isFinite(ef[i]) && Number.isFinite(es[i])) ? ef[i] - es[i] : NaN);
    // Compute EMA on valid slice only
    const firstValid = line.findIndex((v) => Number.isFinite(v));
    const sig = new Array(closes.length).fill(NaN);
    if (firstValid >= 0) {
      const sub = calcEma(line.slice(firstValid), signal || 9);
      for (let i = 0; i < sub.length; i += 1) sig[firstValid + i] = sub[i];
    }
    const hist = line.map((v, i) => (Number.isFinite(v) && Number.isFinite(sig[i])) ? v - sig[i] : NaN);
    return { line, signal: sig, hist };
  }

  function calcBollinger(closes, period, mult) {
    const n = closes.length;
    const p = Math.max(2, Math.round(Number(period) || 20));
    const m = Number(mult) > 0 ? Number(mult) : 2;
    const upper = new Array(n).fill(NaN);
    const mid = new Array(n).fill(NaN);
    const lower = new Array(n).fill(NaN);
    for (let i = p - 1; i < n; i += 1) {
      let sum = 0;
      for (let j = i - p + 1; j <= i; j += 1) sum += closes[j];
      const mean = sum / p;
      let vSum = 0;
      for (let j = i - p + 1; j <= i; j += 1) vSum += (closes[j] - mean) ** 2;
      const sd = Math.sqrt(vSum / p);
      mid[i] = mean;
      upper[i] = mean + m * sd;
      lower[i] = mean - m * sd;
    }
    return { upper, mid, lower };
  }

  function calcDonchianPrior(bars, period) {
    // STRICT CAUSALITY: prior bars [i-period .. i-1], NEVER includes bar i!
    const n = bars.length;
    const p = Math.max(2, Math.round(Number(period) || 20));
    const high = new Array(n).fill(NaN);
    const low = new Array(n).fill(NaN);
    for (let i = p; i < n; i += 1) {
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = i - p; j < i; j += 1) {
        if (bars[j].high > hi) hi = bars[j].high;
        if (bars[j].low < lo) lo = bars[j].low;
      }
      high[i] = hi;
      low[i] = lo;
    }
    return { high, low };
  }

  function calcCausalSwings(bars, k = 2) {
    // STRICT k=2 CAUSAL CONFIRMATION:
    // Pivot at bar j is ONLY visible starting at bar i = j + k (after j+k closes)!
    const n = bars.length;
    const kk = Math.max(1, Math.round(k));
    const lastSwingHigh = new Array(n).fill(NaN);
    const lastSwingLow = new Array(n).fill(NaN);
    let curHigh = NaN;
    let curLow = NaN;
    for (let i = 0; i < n; i += 1) {
      const j = i - kk;
      if (j >= kk && j + kk <= i) {
        let isHigh = true;
        let isLow = true;
        for (let m = 1; m <= kk; m += 1) {
          if (bars[j].high <= bars[j - m].high || bars[j].high <= bars[j + m].high) isHigh = false;
          if (bars[j].low >= bars[j - m].low || bars[j].low >= bars[j + m].low) isLow = false;
        }
        if (isHigh) curHigh = bars[j].high;
        if (isLow) curLow = bars[j].low;
      }
      lastSwingHigh[i] = curHigh;
      lastSwingLow[i] = curLow;
    }
    return { lastSwingHigh, lastSwingLow };
  }

  function createIndicatorCache(bars) {
    const closes = bars.map((b) => b.close);
    const emaCache = new Map();
    const rsiCache = new Map();
    const macdCache = new Map();
    const bbCache = new Map();
    const dcCache = new Map();
    const atrCache = new Map();
    const swings = calcCausalSwings(bars, 2);

    return {
      bars,
      closes,
      swings,
      ema(p) {
        const key = Math.max(1, Math.round(Number(p) || 20));
        if (!emaCache.has(key)) emaCache.set(key, calcEma(closes, key));
        return emaCache.get(key);
      },
      rsi(p) {
        const key = Math.max(2, Math.round(Number(p) || 14));
        if (!rsiCache.has(key)) rsiCache.set(key, calcRsi(closes, key));
        return rsiCache.get(key);
      },
      atr(p) {
        const key = Math.max(2, Math.round(Number(p) || 14));
        if (!atrCache.has(key)) atrCache.set(key, calcAtr(bars, key));
        return atrCache.get(key);
      },
      macd(f, s, sg) {
        const key = `${f || 12}_${s || 26}_${sg || 9}`;
        if (!macdCache.has(key)) macdCache.set(key, calcMacd(closes, f, s, sg));
        return macdCache.get(key);
      },
      bb(p, m) {
        const key = `${p || 20}_${m || 2}`;
        if (!bbCache.has(key)) bbCache.set(key, calcBollinger(closes, p, m));
        return bbCache.get(key);
      },
      donchian(p) {
        const key = Math.max(2, Math.round(Number(p) || 20));
        if (!dcCache.has(key)) dcCache.set(key, calcDonchianPrior(bars, key));
        return dcCache.get(key);
      }
    };
  }

  function evalCondition(cond, i, cache) {
    if (!cond || !cond.type || i < 2) return false;
    const bars = cache.bars;
    const b = bars[i];
    const prev = bars[i - 1];
    switch (cond.type) {
      case "ema_cross_above": {
        const f = cache.ema(cond.fast || 9);
        const s = cache.ema(cond.slow || 21);
        return Number.isFinite(f[i - 1]) && Number.isFinite(s[i - 1]) && f[i - 1] <= s[i - 1] && f[i] > s[i];
      }
      case "ema_cross_below": {
        const f = cache.ema(cond.fast || 9);
        const s = cache.ema(cond.slow || 21);
        return Number.isFinite(f[i - 1]) && Number.isFinite(s[i - 1]) && f[i - 1] >= s[i - 1] && f[i] < s[i];
      }
      case "price_above_ema": {
        const e = cache.ema(cond.period || 50);
        return Number.isFinite(e[i]) && b.close > e[i];
      }
      case "price_below_ema": {
        const e = cache.ema(cond.period || 50);
        return Number.isFinite(e[i]) && b.close < e[i];
      }
      case "rsi_below": {
        const r = cache.rsi(cond.period || 14);
        return Number.isFinite(r[i]) && r[i] < (Number(cond.level) || 35);
      }
      case "rsi_above": {
        const r = cache.rsi(cond.period || 14);
        return Number.isFinite(r[i]) && r[i] > (Number(cond.level) || 65);
      }
      case "rsi_cross_above": {
        const r = cache.rsi(cond.period || 14);
        const lv = Number(cond.level) || 30;
        return Number.isFinite(r[i - 1]) && Number.isFinite(r[i]) && r[i - 1] <= lv && r[i] > lv;
      }
      case "rsi_cross_below": {
        const r = cache.rsi(cond.period || 14);
        const lv = Number(cond.level) || 70;
        return Number.isFinite(r[i - 1]) && Number.isFinite(r[i]) && r[i - 1] >= lv && r[i] < lv;
      }
      case "macd_cross_above": {
        const m = cache.macd(cond.fast, cond.slow, cond.signal);
        return Number.isFinite(m.line[i - 1]) && Number.isFinite(m.signal[i - 1]) && m.line[i - 1] <= m.signal[i - 1] && m.line[i] > m.signal[i];
      }
      case "macd_cross_below": {
        const m = cache.macd(cond.fast, cond.slow, cond.signal);
        return Number.isFinite(m.line[i - 1]) && Number.isFinite(m.signal[i - 1]) && m.line[i - 1] >= m.signal[i - 1] && m.line[i] < m.signal[i];
      }
      case "bb_touch_lower": {
        const bb = cache.bb(cond.period || 20, cond.mult || 2);
        return Number.isFinite(bb.lower[i]) && b.low <= bb.lower[i] && b.close >= bb.lower[i];
      }
      case "bb_touch_upper": {
        const bb = cache.bb(cond.period || 20, cond.mult || 2);
        return Number.isFinite(bb.upper[i]) && b.high >= bb.upper[i] && b.close <= bb.upper[i];
      }
      case "donchian_break_high": {
        const dc = cache.donchian(cond.period || 20);
        return Number.isFinite(dc.high[i]) && b.close > dc.high[i];
      }
      case "donchian_break_low": {
        const dc = cache.donchian(cond.period || 20);
        return Number.isFinite(dc.low[i]) && b.close < dc.low[i];
      }
      case "liquidity_sweep_low": {
        const swLow = cache.swings.lastSwingLow[i - 1];
        return Number.isFinite(swLow) && b.low < swLow && b.close > swLow;
      }
      case "liquidity_sweep_high": {
        const swHigh = cache.swings.lastSwingHigh[i - 1];
        return Number.isFinite(swHigh) && b.high > swHigh && b.close < swHigh;
      }
      case "bullish_fvg": {
        return i >= 2 && b.low > bars[i - 2].high && prev.close > prev.open;
      }
      case "bearish_fvg": {
        return i >= 2 && b.high < bars[i - 2].low && prev.close < prev.open;
      }
      case "candle_bullish": {
        return b.close > b.open;
      }
      case "candle_bearish": {
        return b.close < b.open;
      }
      case "session_in": {
        const allowed = Array.isArray(cond.sessions) ? cond.sessions : SESSIONS;
        return allowed.includes(detectSessionUtc(b.time));
      }
      default:
        return false;
    }
  }

  function describeCondition(c) {
    if (!c || !c.type) return "Unknown rule";
    switch (c.type) {
      case "ema_cross_above": return `EMA(${c.fast || 9}) crosses above EMA(${c.slow || 21})`;
      case "ema_cross_below": return `EMA(${c.fast || 9}) crosses below EMA(${c.slow || 21})`;
      case "price_above_ema": return `Close > EMA(${c.period || 50})`;
      case "price_below_ema": return `Close < EMA(${c.period || 50})`;
      case "rsi_below": return `RSI(${c.period || 14}) < ${c.level || 35}`;
      case "rsi_above": return `RSI(${c.period || 14}) > ${c.level || 65}`;
      case "rsi_cross_above": return `RSI(${c.period || 14}) crosses above ${c.level || 30}`;
      case "rsi_cross_below": return `RSI(${c.period || 14}) crosses below ${c.level || 70}`;
      case "macd_cross_above": return `MACD(${c.fast || 12},${c.slow || 26},${c.signal || 9}) crosses above signal`;
      case "macd_cross_below": return `MACD(${c.fast || 12},${c.slow || 26},${c.signal || 9}) crosses below signal`;
      case "bb_touch_lower": return `Touches Lower Bollinger(${c.period || 20}, ${c.mult || 2}) & closes inside`;
      case "bb_touch_upper": return `Touches Upper Bollinger(${c.period || 20}, ${c.mult || 2}) & closes inside`;
      case "donchian_break_high": return `Close breaks above prior ${c.period || 20}-bar high (excl. current bar)`;
      case "donchian_break_low": return `Close breaks below prior ${c.period || 20}-bar low (excl. current bar)`;
      case "liquidity_sweep_low": return "Sweeps prior k=2 confirmed swing low & closes back above";
      case "liquidity_sweep_high": return "Sweeps prior k=2 confirmed swing high & closes back below";
      case "bullish_fvg": return "Bullish 3-candle Fair Value Gap (low > high[2])";
      case "bearish_fvg": return "Bearish 3-candle Fair Value Gap (high < low[2])";
      case "candle_bullish": return "Signal candle closes bullish (Close > Open)";
      case "candle_bearish": return "Signal candle closes bearish (Close < Open)";
      case "session_in": return `UTC Session in [${(Array.isArray(c.sessions) ? c.sessions : SESSIONS).join(", ")}]`;
      default: return String(c.type);
    }
  }

  function runMonteCarlo(trades, cfg, runs = 200, seed = 42) {
    const nRuns = Math.max(50, Math.min(2000, Math.round(Number(runs) || 200)));
    if (!trades.length) {
      return {
        method: "bootstrap", runs: nRuns, passRatePct: 0, ruinRatePct: 0, openRatePct: 0,
        p5FinalPnl: 0, medianFinalPnl: 0, p95FinalPnl: 0,
        medianMaxDdPct: 0, p95MaxDdPct: 0, p95MaxLossStreak: 0
      };
    }
    const bal = cfg.accountSize || 5000;
    const maxDdLim = bal * ((cfg.maxDdPct || 10) / 100);
    const targetDol = bal * ((cfg.targetPct || 8) / 100);
    const buf = trades.map((t) => Number(t.netPnl) || 0);
    const len = buf.length;
    const rng = mulberry32(seed);
    const finals = [];
    const maxDds = [];
    const streaks = [];
    let passCount = 0;
    let ruinCount = 0;

    // BOOTSTRAP resampling WITH replacement & Prop Firm first-hit rule (Pass% + Ruin% <= 100%)
    for (let r = 0; r < nRuns; r += 1) {
      let eq = bal; let peak = bal; let maxDd = 0;
      let curL = 0; let maxL = 0;
      let outcome = "OPEN";
      for (let i = 0; i < len; i += 1) {
        const p = buf[Math.floor(rng() * len)];
        eq += p;
        if (eq > peak) peak = eq;
        const dd = peak - eq;
        if (dd > maxDd) maxDd = dd;
        if (outcome === "OPEN") {
          if (dd >= maxDdLim) outcome = "RUIN";
          else if (eq - bal >= targetDol) outcome = "PASS";
        }
        if (p < 0) { curL += 1; if (curL > maxL) maxL = curL; }
        else if (p > 0) curL = 0;
      }
      if (outcome === "PASS") passCount += 1;
      else if (outcome === "RUIN") ruinCount += 1;
      finals.push(eq - bal);
      maxDds.push((maxDd / bal) * 100);
      streaks.push(maxL);
    }
    finals.sort((a, b) => a - b);
    maxDds.sort((a, b) => a - b);
    streaks.sort((a, b) => a - b);
    const pct = (arr, q) => arr[Math.min(arr.length - 1, Math.floor((q / 100) * arr.length))];
    const passRatePct = Number(((passCount / nRuns) * 100).toFixed(1));
    const ruinRatePct = Number(((ruinCount / nRuns) * 100).toFixed(1));
    const openRatePct = Math.max(0, Number((100 - passRatePct - ruinRatePct).toFixed(1)));
    return {
      method: "bootstrap",
      runs: nRuns,
      passRatePct,
      ruinRatePct,
      openRatePct,
      p5FinalPnl: Number(pct(finals, 5).toFixed(2)),
      medianFinalPnl: Number(pct(finals, 50).toFixed(2)),
      p95FinalPnl: Number(pct(finals, 95).toFixed(2)),
      medianMaxDdPct: Number(pct(maxDds, 50).toFixed(2)),
      p95MaxDdPct: Number(pct(maxDds, 95).toFixed(2)),
      p95MaxLossStreak: Math.round(pct(streaks, 95))
    };
  }

  function runBacktest(bars, strategy, execCfg) {
    if (!Array.isArray(bars) || bars.length < 60) {
      return { ok: false, error: "Need at least 60 closed candles to run backtest." };
    }
    const cfg = {
      symbol: (execCfg && execCfg.symbol) || "BTCUSDT",
      interval: (execCfg && execCfg.interval) || "1h",
      accountSize: Math.max(100, Number(execCfg && execCfg.accountSize) || 5000),
      riskPct: Math.max(0.1, Number(execCfg && execCfg.riskPct) || 1.0),
      spreadBps: Math.max(0, execCfg && execCfg.spreadBps !== undefined && execCfg.spreadBps !== "" ? Number(execCfg.spreadBps) : 4),
      commBps: Math.max(0, execCfg && execCfg.commBps !== undefined && execCfg.commBps !== "" ? Number(execCfg.commBps) : 6),
      dailyDdPct: Math.max(0.5, Number(execCfg && execCfg.dailyDdPct) || 5.0),
      maxDdPct: Math.max(1.0, Number(execCfg && execCfg.maxDdPct) || 10.0),
      targetPct: Math.max(1.0, Number(execCfg && execCfg.targetPct) || 8.0),
      mcRuns: Math.max(50, Number(execCfg && execCfg.mcRuns) || 200),
      seed: Number(execCfg && execCfg.seed) || 42
    };

    const st = strategy || {};
    const longConds = Array.isArray(st.longConditions) ? st.longConditions : [];
    const shortConds = Array.isArray(st.shortConditions) ? st.shortConditions : [];
    const slMode = st.slMode || "atr";
    const slMult = Math.max(0.2, Number(st.slMult) || 1.5);
    const tpMode = st.tpMode || "rr";
    const tpMult = Math.max(0.3, Number(st.tpMult) || 2.0);
    const beAtR = Math.max(0, Number(st.beAtR) || 0);
    const maxHoldBars = Math.max(0, Math.round(Number(st.maxHoldBars) || 0));

    const halfSpread = (cfg.spreadBps / 10000) / 2;
    const commRate = cfg.commBps / 10000;
    const riskDollar = cfg.accountSize * (cfg.riskPct / 100);
    const cache = createIndicatorCache(bars);
    const atrArr = cache.atr(14);
    const warmup = 52;

    const trades = [];
    for (let i = warmup; i < bars.length - 2; i += 1) {
      const longOk = longConds.length > 0 && longConds.every((c) => evalCondition(c, i, cache));
      const shortOk = !longOk && shortConds.length > 0 && shortConds.every((c) => evalCondition(c, i, cache));
      if (!longOk && !shortOk) continue;

      const direction = longOk ? "LONG" : "SHORT";
      // IRON LAW #1: Strictly enter on NEXT bar's Open (t+1)
      const entryBarIdx = i + 1;
      if (entryBarIdx + 1 >= bars.length) break;

      const entryBar = bars[entryBarIdx];
      const entryPrice = direction === "LONG"
        ? entryBar.open * (1 + halfSpread)
        : entryBar.open * (1 - halfSpread);
      const atrVal = Number.isFinite(atrArr[i]) && atrArr[i] > 0 ? atrArr[i] : entryBar.open * 0.01;

      // Compute Stop Loss distance strictly from signal bar i causal data
      let slDist = atrVal * slMult;
      if (slMode === "pct") {
        slDist = entryPrice * (slMult / 100);
      } else if (slMode === "swing") {
        const sw = direction === "LONG" ? cache.swings.lastSwingLow[i - 1] : cache.swings.lastSwingHigh[i - 1];
        if (Number.isFinite(sw)) {
          const d = direction === "LONG" ? entryPrice - (sw - atrVal * 0.2) : (sw + atrVal * 0.2) - entryPrice;
          if (d > entryPrice * 0.001) slDist = d;
        }
      }
      if (!Number.isFinite(slDist) || slDist <= entryPrice * 0.0005) continue;

      const slPrice = direction === "LONG" ? entryPrice - slDist : entryPrice + slDist;
      let tpDist = slDist * tpMult;
      if (tpMode === "atr") tpDist = atrVal * tpMult;
      else if (tpMode === "pct") tpDist = entryPrice * (tpMult / 100);
      const tpPrice = direction === "LONG" ? entryPrice + tpDist : entryPrice - tpDist;

      const qty = riskDollar / slDist;
      const entryNotional = qty * entryPrice;
      const fees = entryNotional * commRate;

      let activeSl = slPrice;
      let beArmed = false;
      let exitBarIdx = -1;
      let exitPrice = 0;
      let exitReason = "TIMEOUT";

      // IRON LAW #2: Monitor exits STRICTLY starting at entryBarIdx + 1 (0 same-bar exits!)
      for (let j = entryBarIdx + 1; j < bars.length; j += 1) {
        const bj = bars[j];
        // Check gap past SL at open first
        if (direction === "LONG" && bj.open <= activeSl) {
          exitBarIdx = j; exitPrice = bj.open * (1 - halfSpread); exitReason = beArmed ? "BE" : "SL_GAP"; break;
        }
        if (direction === "SHORT" && bj.open >= activeSl) {
          exitBarIdx = j; exitPrice = bj.open * (1 + halfSpread); exitReason = beArmed ? "BE" : "SL_GAP"; break;
        }

        // IRON LAW #3: Pessimistic dual-touch matching (SL ALWAYS checked before TP!)
        const hitSl = direction === "LONG" ? bj.low <= activeSl : bj.high >= activeSl;
        const hitTp = direction === "LONG" ? bj.high >= tpPrice : bj.low <= tpPrice;
        if (hitSl) {
          exitBarIdx = j;
          exitPrice = direction === "LONG" ? activeSl * (1 - halfSpread) : activeSl * (1 + halfSpread);
          exitReason = beArmed ? "BE" : "SL";
          break;
        }
        if (hitTp) {
          exitBarIdx = j;
          exitPrice = direction === "LONG" ? tpPrice * (1 - halfSpread) : tpPrice * (1 + halfSpread);
          exitReason = "TP";
          break;
        }
        if (beAtR > 0 && !beArmed) {
          const beTrigger = direction === "LONG" ? entryPrice + slDist * beAtR : entryPrice - slDist * beAtR;
          if ((direction === "LONG" && bj.high >= beTrigger) || (direction === "SHORT" && bj.low <= beTrigger)) {
            beArmed = true;
            activeSl = direction === "LONG"
              ? entryPrice * (1 + halfSpread + commRate)
              : entryPrice * (1 - halfSpread - commRate);
          }
        }
        if (maxHoldBars > 0 && (j - entryBarIdx) >= maxHoldBars) {
          exitBarIdx = j;
          exitPrice = direction === "LONG" ? bj.close * (1 - halfSpread) : bj.close * (1 + halfSpread);
          exitReason = "TIME";
          break;
        }
      }

      if (exitBarIdx < 0) {
        exitBarIdx = bars.length - 1;
        const lastB = bars[exitBarIdx];
        if (exitBarIdx <= entryBarIdx) continue;
        exitPrice = direction === "LONG" ? lastB.close * (1 - halfSpread) : lastB.close * (1 + halfSpread);
        exitReason = "EOD";
      }

      const grossPnl = direction === "LONG" ? (exitPrice - entryPrice) * qty : (entryPrice - exitPrice) * qty;
      const netPnl = grossPnl - fees;
      const realizedR = netPnl / riskDollar;
      const outcome = Math.abs(realizedR) < 0.08 ? "BE" : (netPnl > 0 ? "WIN" : "LOSS");

      trades.push({
        index: trades.length + 1,
        symbol: cfg.symbol,
        interval: cfg.interval,
        entryBarIdx,
        exitBarIdx,
        entryTime: entryBar.time,
        exitTime: bars[exitBarIdx].time,
        direction,
        entryPrice: Number(entryPrice.toFixed(4)),
        slPrice: Number(slPrice.toFixed(4)),
        tpPrice: Number(tpPrice.toFixed(4)),
        exitPrice: Number(exitPrice.toFixed(4)),
        exitReason,
        fees: Number(fees.toFixed(2)),
        netPnl: Number(netPnl.toFixed(2)),
        realizedR: Number(realizedR.toFixed(2)),
        outcome,
        session: detectSessionUtc(entryBar.time),
        dayKey: dayKeyUtc(entryBar.time)
      });

      i = exitBarIdx; // No overlapping trades
    }

    // HARD PHYSICAL ASSERTION: Zero same-bar exits allowed!
    const sameBarExits = trades.filter((t) => t.entryBarIdx >= t.exitBarIdx || t.entryTime === t.exitTime).length;
    if (sameBarExits > 0) {
      throw new Error(`FATAL IRON LAW VIOLATION: ${sameBarExits} same-bar exit(s) detected!`);
    }

    // Metrics & Prop Audit
    let eq = cfg.accountSize;
    let peak = cfg.accountSize;
    let maxDdDollar = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    let wins = 0;
    let losses = 0;
    let be = 0;
    let curL = 0;
    let maxConsecLosses = 0;
    const equityCurve = [cfg.accountSize];
    const dailyMap = new Map();
    const sessMap = new Map(SESSIONS.map((s) => [s, { name: s, total: 0, wins: 0, losses: 0, netPnl: 0 }]));

    for (const t of trades) {
      eq += t.netPnl;
      equityCurve.push(Number(eq.toFixed(2)));
      if (eq > peak) peak = eq;
      const dd = peak - eq;
      if (dd > maxDdDollar) maxDdDollar = dd;
      if (t.outcome === "WIN") { wins += 1; grossProfit += Math.max(0, t.netPnl); curL = 0; }
      else if (t.outcome === "LOSS") { losses += 1; grossLoss += Math.abs(Math.min(0, t.netPnl)); curL += 1; if (curL > maxConsecLosses) maxConsecLosses = curL; }
      else { be += 1; if (t.netPnl > 0) grossProfit += t.netPnl; else grossLoss += Math.abs(t.netPnl); }

      dailyMap.set(t.dayKey, (dailyMap.get(t.dayKey) || 0) + t.netPnl);
      const sg = sessMap.get(t.session);
      if (sg) {
        sg.total += 1;
        sg.netPnl += t.netPnl;
        if (t.outcome === "WIN") sg.wins += 1;
        else if (t.outcome === "LOSS") sg.losses += 1;
      }
    }

    const total = trades.length;
    const netPnl = Number((eq - cfg.accountSize).toFixed(2));
    const netPct = Number(((netPnl / cfg.accountSize) * 100).toFixed(2));
    const winRate = wins + losses > 0 ? Number(((wins / (wins + losses)) * 100).toFixed(1)) : 0;
    const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : (grossProfit > 0 ? 99.9 : 0);
    const avgR = total > 0 ? Number((trades.reduce((s, t) => s + t.realizedR, 0) / total).toFixed(2)) : 0;
    const maxDdPct = Number(((maxDdDollar / cfg.accountSize) * 100).toFixed(2));
    const dailyLimDollar = cfg.accountSize * (cfg.dailyDdPct / 100);
    const maxDdLimDollar = cfg.accountSize * (cfg.maxDdPct / 100);
    const dayVals = Array.from(dailyMap.values());
    const dailyBreaches = dayVals.filter((v) => v <= -dailyLimDollar).length;
    const worstDayPnl = dayVals.length ? Math.min(0, ...dayVals) : 0;
    const maxDdBreached = maxDdDollar >= maxDdLimDollar;

    const bySession = Array.from(sessMap.values()).map((g) => ({
      ...g,
      netPnl: Number(g.netPnl.toFixed(2)),
      winRate: g.wins + g.losses > 0 ? Number(((g.wins / (g.wins + g.losses)) * 100).toFixed(1)) : 0
    }));

    const mc = runMonteCarlo(trades, cfg, cfg.mcRuns, cfg.seed);
    let verdict = "FRAGILE";
    if (total < 5 || netPnl <= 0 || profitFactor < 1.05 || maxDdBreached) verdict = "FAILED";
    else if (total >= 20 && profitFactor >= 1.35 && !maxDdBreached && dailyBreaches === 0 && mc.passRatePct >= 55) verdict = "SURVIVED";

    return {
      ok: true,
      symbol: cfg.symbol,
      interval: cfg.interval,
      barsCount: bars.length,
      fromTime: bars[0].time,
      toTime: bars[bars.length - 1].time,
      sameBarExits,
      total,
      wins,
      losses,
      be,
      winRate,
      profitFactor,
      netPnl,
      netPct,
      avgR,
      maxDdDollar: Number(maxDdDollar.toFixed(2)),
      maxDdPct,
      maxConsecLosses,
      equityCurve,
      bySession,
      propAudit: {
        dailyDdPct: cfg.dailyDdPct,
        maxDdPct: cfg.maxDdPct,
        worstDayPnl: Number(worstDayPnl.toFixed(2)),
        worstDayPct: Number(((Math.abs(worstDayPnl) / cfg.accountSize) * 100).toFixed(2)),
        dailyBreaches,
        maxDdBreached
      },
      monteCarlo: mc,
      verdict,
      trades
    };
  }

  const PRESET_STRATEGIES = [
    {
      id: "ema_pullback",
      name: "EMA 20/50 Trend Pullback",
      source: "Preset · Trend Following",
      summary: "Long when EMA 20 crosses above EMA 50 and price closes above EMA 50; inverse for shorts. 1.5× ATR stop, 2.0R target.",
      ambiguities: [
        "Most YouTube videos skip defining exact spread & commission — applied realistically here.",
        "Added strict next-bar open entry (t+1) to prevent signal-bar close repaint."
      ],
      slMode: "atr",
      slMult: 1.5,
      tpMode: "rr",
      tpMult: 2.0,
      beAtR: 1.0,
      maxHoldBars: 60,
      longConditions: [
        { type: "ema_cross_above", fast: 20, slow: 50 },
        { type: "price_above_ema", period: 50 }
      ],
      shortConditions: [
        { type: "ema_cross_below", fast: 20, slow: 50 },
        { type: "price_below_ema", period: 50 }
      ]
    },
    {
      id: "sweep_fvg",
      name: "SMC Liquidity Sweep (k=2) + Bias",
      source: "Preset · Smart Money Concepts",
      summary: "Causal k=2 confirmed swing low/high liquidity sweep with close back inside range, filtered by EMA 50 trend. Swing stop, 2.0R TP.",
      ambiguities: [
        "Many SMC videos mark swing points with hindsight — enforced strict k=2 confirmation period.",
        "Discretionary HTF bias is approximated with closed EMA 50."
      ],
      slMode: "swing",
      slMult: 1.5,
      tpMode: "rr",
      tpMult: 2.0,
      beAtR: 1.0,
      maxHoldBars: 48,
      longConditions: [
        { type: "liquidity_sweep_low" },
        { type: "candle_bullish" },
        { type: "price_above_ema", period: 50 }
      ],
      shortConditions: [
        { type: "liquidity_sweep_high" },
        { type: "candle_bearish" },
        { type: "price_below_ema", period: 50 }
      ]
    },
    {
      id: "bb_mean_rev",
      name: "Bollinger + RSI Mean Reversion",
      source: "Preset · Mean Reversion",
      summary: "Long on lower Bollinger (20,2) rejection with RSI(14) < 35; short on upper BB rejection with RSI(14) > 65. 1.5× ATR SL, 1.8R TP.",
      ambiguities: [
        "Original mean-reversion claims often break down in strong trending regimes — check multi-asset table."
      ],
      slMode: "atr",
      slMult: 1.5,
      tpMode: "rr",
      tpMult: 1.8,
      beAtR: 0,
      maxHoldBars: 40,
      longConditions: [
        { type: "bb_touch_lower", period: 20, mult: 2 },
        { type: "rsi_below", period: 14, level: 35 }
      ],
      shortConditions: [
        { type: "bb_touch_upper", period: 20, mult: 2 },
        { type: "rsi_above", period: 14, level: 65 }
      ]
    },
    {
      id: "donchian_breakout",
      name: "Donchian 20-Bar Breakout",
      source: "Preset · Turtle Momentum",
      summary: "Close breaks prior 20-bar high (excluding current bar!) for long, or prior 20-bar low for short. 2.0× ATR SL, 2.5R TP.",
      ambiguities: [
        "Prior channel strictly excludes bar i to avoid look-ahead leakage."
      ],
      slMode: "atr",
      slMult: 2.0,
      tpMode: "rr",
      tpMult: 2.5,
      beAtR: 1.0,
      maxHoldBars: 80,
      longConditions: [
        { type: "donchian_break_high", period: 20 }
      ],
      shortConditions: [
        { type: "donchian_break_low", period: 20 }
      ]
    }
  ];

  return {
    SUPPORTED_CONDITIONS,
    PRESET_STRATEGIES,
    SESSIONS,
    createIndicatorCache,
    calcCausalSwings,
    evalCondition,
    describeCondition,
    runBacktest,
    runMonteCarlo
  };
});
