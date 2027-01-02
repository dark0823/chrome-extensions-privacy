(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.YTVCandles = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  const PRESET_SYMBOLS = [
    { symbol: "PAXGUSDT", label: "PAXG / Gold", group: "Metals" },
    { symbol: "BTCUSDT", label: "BTC / Bitcoin", group: "Crypto" },
    { symbol: "ETHUSDT", label: "ETH / Ethereum", group: "Crypto" },
    { symbol: "SOLUSDT", label: "SOL / Solana", group: "Crypto" },
    { symbol: "BNBUSDT", label: "BNB / BNB", group: "Crypto" }
  ];

  const INTERVALS = ["15m", "1h", "4h", "1d"];
  const ENDPOINTS = [
    "https://data-api.binance.vision/api/v3/klines",
    "https://api.binance.com/api/v3/klines"
  ];

  function parseCsvRows(text) {
    const src = String(text || "").replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i += 1; }
          else inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === "," || ch === ";" || ch === "\t") {
        row.push(field.trim());
        field = "";
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && src[i + 1] === "\n") i += 1;
        row.push(field.trim());
        if (row.some((c) => c !== "")) rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
    row.push(field.trim());
    if (row.some((c) => c !== "")) rows.push(row);
    return rows;
  }

  function parseTimeMs(raw) {
    if (raw === null || raw === undefined) return NaN;
    const s = String(raw).trim();
    if (!s) return NaN;
    if (/^\d{10}$/.test(s)) return Number(s) * 1000;
    if (/^\d{13}$/.test(s)) return Number(s);
    const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (iso) {
      return Date.UTC(
        Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]),
        Number(iso[4] || 0), Number(iso[5] || 0), Number(iso[6] || 0)
      );
    }
    const parsed = Date.parse(s);
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  function normalizeBars(rawBars) {
    const map = new Map();
    for (const b of rawBars) {
      if (!b) continue;
      const t = Number(b.time);
      const o = Number(b.open);
      const h = Number(b.high);
      const l = Number(b.low);
      const c = Number(b.close);
      const v = Number(b.volume) || 0;
      if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) {
        continue;
      }
      if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      map.set(t, {
        time: t,
        open: o,
        high: Math.max(o, h, l, c),
        low: Math.min(o, h, l, c),
        close: c,
        volume: Math.max(0, v),
        ...(Number.isFinite(Number(b.spread)) && Number(b.spread) >= 0 ? { spread: Number(b.spread) } : {})
      });
    }
    return Array.from(map.values()).sort((a, b) => a.time - b.time);
  }

  async function fetchChunk(baseUrl, symbol, interval, limit, opts = {}) {
    const params = new URLSearchParams({ symbol, interval, limit: String(limit) });
    if (opts && opts.endTime) params.set("endTime", String(opts.endTime));
    if (opts && opts.startTime) params.set("startTime", String(opts.startTime));
    const url = `${baseUrl}?${params.toString()}`;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 18000) : null;
    try {
      const resp = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} from ${baseUrl}`);
      const data = await resp.json();
      if (!Array.isArray(data)) throw new Error("Unexpected kline payload");
      return data;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function fetchBinanceKlinesRange(symbol, interval, startMs, endMs, onProgress) {
    const sym = String(symbol || "BTCUSDT").trim().toUpperCase();
    const iv = INTERVALS.includes(interval) ? interval : "1h";
    const nowMs = Date.now();
    const sMs = Math.max(Date.UTC(2017, 0, 1), Math.floor(Number(startMs) || Date.UTC(2020, 0, 1)));
    const eMs = Math.min(nowMs, Math.floor(Number(endMs) || nowMs));
    if (!(sMs < eMs)) {
      return { ok: false, symbol: sym, interval: iv, bars: [], error: "Start Date must be earlier than End Date." };
    }
    const maxPages = 65;
    let lastErr = null;
    for (const baseUrl of ENDPOINTS) {
      try {
        const collected = [];
        let cursor = sMs;
        let truncated = false;
        for (let page = 0; page < maxPages && cursor < eMs; page += 1) {
          const rows = await fetchChunk(baseUrl, sym, iv, 1000, { startTime: cursor, endTime: eMs });
          if (rows.length === 0) break;
          let lastOpen = -1;
          for (const r of rows) {
            const openTime = Number(r[0]);
            const closeTime = Number(r[6]);
            if (openTime > lastOpen) lastOpen = openTime;
            // STRICT CAUSALITY: drop any still-forming candle!
            if (Number.isFinite(closeTime) && closeTime > nowMs) continue;
            if (openTime < sMs || openTime > eMs) continue;
            collected.push({
              time: openTime,
              open: Number(r[1]),
              high: Number(r[2]),
              low: Number(r[3]),
              close: Number(r[4]),
              volume: Number(r[5])
            });
          }
          if (typeof onProgress === "function") {
            const pct = Math.min(100, Math.round(((Math.max(cursor, lastOpen) - sMs) / Math.max(1, eMs - sMs)) * 100));
            onProgress({ symbol: sym, interval: iv, page: page + 1, bars: collected.length, pct });
          }
          if (!Number.isFinite(lastOpen) || lastOpen <= cursor || rows.length < 1000 || lastOpen >= eMs) {
            break;
          }
          cursor = lastOpen + 1;
          if (page + 1 >= maxPages) truncated = true;
          await sleep(35);
        }
        const bars = normalizeBars(collected);
        if (bars.length < 50) throw new Error(`Only ${bars.length} closed bars returned for ${sym} ${iv} in selected range`);
        return {
          ok: true,
          symbol: sym,
          interval: iv,
          source: baseUrl.includes("vision") ? "binance-vision" : "binance",
          bars,
          truncated
        };
      } catch (err) {
        lastErr = err;
      }
    }
    return {
      ok: false,
      symbol: sym,
      interval: iv,
      bars: [],
      error: lastErr ? (lastErr.message || String(lastErr)) : "Could not fetch Binance kline range."
    };
  }

  async function fetchBinanceKlines(symbol, interval, targetBars = 1500) {
    const sym = String(symbol || "BTCUSDT").trim().toUpperCase();
    const iv = INTERVALS.includes(interval) ? interval : "1h";
    const want = Math.max(200, Math.min(3000, Math.round(Number(targetBars) || 1500)));
    const nowMs = Date.now();

    let lastErr = null;
    for (const baseUrl of ENDPOINTS) {
      try {
        const collected = [];
        let endTime = null;
        for (let page = 0; page < 4 && collected.length < want + 2; page += 1) {
          const limit = Math.min(1000, Math.max(200, want - collected.length + 5));
          const rows = await fetchChunk(baseUrl, sym, iv, limit, endTime ? { endTime } : {});
          if (rows.length === 0) break;
          for (const r of rows) {
            const openTime = Number(r[0]);
            const closeTime = Number(r[6]);
            // STRICT CAUSALITY: drop any still-forming candle!
            if (Number.isFinite(closeTime) && closeTime > nowMs) continue;
            collected.push({
              time: openTime,
              open: Number(r[1]),
              high: Number(r[2]),
              low: Number(r[3]),
              close: Number(r[4]),
              volume: Number(r[5])
            });
          }
          const oldestOpen = Number(rows[0][0]);
          if (!Number.isFinite(oldestOpen) || rows.length < limit) break;
          endTime = oldestOpen - 1;
        }
        const bars = normalizeBars(collected).slice(-want);
        if (bars.length < 50) throw new Error(`Only ${bars.length} closed bars returned for ${sym} ${iv}`);
        return {
          ok: true,
          symbol: sym,
          interval: iv,
          source: baseUrl.includes("vision") ? "binance-vision" : "binance",
          bars
        };
      } catch (err) {
        lastErr = err;
      }
    }
    return {
      ok: false,
      symbol: sym,
      interval: iv,
      bars: [],
      error: lastErr ? (lastErr.message || String(lastErr)) : "Could not fetch Binance klines."
    };
  }

  function cleanHeaderName(h) {
    return String(h || "").trim().replace(/^<+|>+$/g, "").trim().toLowerCase();
  }

  function parseOhlcvCsv(csvText, fallbackSymbol = "CUSTOM") {
    const rows = parseCsvRows(csvText);
    if (rows.length < 25) {
      return { ok: false, bars: [], error: "OHLCV CSV needs a header row and at least 25 candle rows." };
    }
    const rawHdr = rows[0].map((h) => String(h || "").trim());
    const hasAngleBrackets = rawHdr.some((h) => /^<.*>$/.test(h));
    const hdr = rawHdr.map(cleanHeaderName);
    const findCol = (re) => hdr.findIndex((h) => re.test(h));

    // Support native Tickmill / MT5 Export Bars (<DATE> + <TIME> separate columns)
    const dateIdx = findCol(/^date$/);
    const separateTimeIdx = findCol(/^time$/);
    const isMt5SplitDateTime = dateIdx >= 0 && separateTimeIdx >= 0 && dateIdx !== separateTimeIdx;
    const singleTimeIdx = findCol(/^(timestamp|datetime|date\/time)$/) >= 0
      ? findCol(/^(timestamp|datetime|date\/time)$/)
      : (dateIdx >= 0 ? dateIdx : (separateTimeIdx >= 0 ? separateTimeIdx : findCol(/date|time/)));

    const openIdx = findCol(/^open$|\bopen\b/);
    const highIdx = findCol(/^high$|\bhigh\b/);
    const lowIdx = findCol(/^low$|\blow\b/);
    const closeIdx = findCol(/^close$|\bclose\b/);
    const tickVolIdx = findCol(/^tickvol$/);
    const volIdx = findCol(/^vol$|^volume$|\bvol\b/) >= 0 ? findCol(/^vol$|^volume$|\bvol\b/) : tickVolIdx;
    const spreadIdx = findCol(/^spread$|\bspread\b/);

    if (openIdx < 0 || highIdx < 0 || lowIdx < 0 || closeIdx < 0) {
      return { ok: false, bars: [], error: "CSV must include Open, High, Low, and Close columns (supports standard & Tickmill/MT5 Export Bars CSV)." };
    }

    const raw = [];
    let spreadSum = 0;
    let spreadCnt = 0;
    for (let i = 1; i < rows.length; i += 1) {
      const r = rows[i];
      let t = NaN;
      if (isMt5SplitDateTime) {
        const dtStr = `${String(r[dateIdx] || "").trim()} ${String(r[separateTimeIdx] || "").trim()}`.trim();
        t = parseTimeMs(dtStr);
      } else {
        t = singleTimeIdx >= 0 ? parseTimeMs(r[singleTimeIdx]) : (Date.UTC(2025, 0, 1) + i * 3600000);
      }
      const o = Number(String(r[openIdx] || "").replace(/,/g, ""));
      const h = Number(String(r[highIdx] || "").replace(/,/g, ""));
      const l = Number(String(r[lowIdx] || "").replace(/,/g, ""));
      const c = Number(String(r[closeIdx] || "").replace(/,/g, ""));
      const vRaw = volIdx >= 0 ? Number(String(r[volIdx] || "").replace(/,/g, "")) : 0;
      const tvRaw = tickVolIdx >= 0 ? Number(String(r[tickVolIdx] || "").replace(/,/g, "")) : 0;
      const v = (Number.isFinite(vRaw) && vRaw > 0) ? vRaw : (Number.isFinite(tvRaw) && tvRaw > 0 ? tvRaw : 0);
      const sp = spreadIdx >= 0 ? Number(String(r[spreadIdx] || "").replace(/,/g, "")) : NaN;
      if (Number.isFinite(t) && o > 0 && h > 0 && l > 0 && c > 0) {
        const bar = { time: t, open: o, high: h, low: l, close: c, volume: v };
        if (Number.isFinite(sp) && sp >= 0) {
          bar.spread = sp;
          spreadSum += sp;
          spreadCnt += 1;
        }
        raw.push(bar);
      }
    }
    const bars = normalizeBars(raw);
    if (bars.length < 25) {
      return { ok: false, bars: [], error: `Only ${bars.length} valid OHLCV rows parsed.` };
    }
    const detectedFormat = (isMt5SplitDateTime || hasAngleBrackets) ? "mt5_bars" : "standard_csv";
    return {
      ok: true,
      symbol: fallbackSymbol.toUpperCase(),
      interval: detectedFormat === "mt5_bars" ? "MT5 CSV" : "CSV",
      source: detectedFormat === "mt5_bars" ? "mt5-bars-csv" : "csv-upload",
      detectedFormat,
      hasSpread: spreadCnt > 0,
      avgSpread: spreadCnt > 0 ? Number((spreadSum / spreadCnt).toFixed(2)) : null,
      bars
    };
  }

  return {
    PRESET_SYMBOLS,
    INTERVALS,
    fetchBinanceKlines,
    fetchBinanceKlinesRange,
    parseOhlcvCsv,
    normalizeBars
  };
});
