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
        volume: Math.max(0, v)
      });
    }
    return Array.from(map.values()).sort((a, b) => a.time - b.time);
  }

  async function fetchChunk(baseUrl, symbol, interval, limit, endTime) {
    const params = new URLSearchParams({ symbol, interval, limit: String(limit) });
    if (endTime) params.set("endTime", String(endTime));
    const url = `${baseUrl}?${params.toString()}`;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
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
          const rows = await fetchChunk(baseUrl, sym, iv, limit, endTime);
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

  function parseOhlcvCsv(csvText, fallbackSymbol = "CUSTOM") {
    const rows = parseCsvRows(csvText);
    if (rows.length < 25) {
      return { ok: false, bars: [], error: "OHLCV CSV needs a header row and at least 25 candle rows." };
    }
    const hdr = rows[0].map((h) => String(h || "").trim().toLowerCase());
    const findCol = (re) => hdr.findIndex((h) => re.test(h));
    const timeIdx = findCol(/^(date|time|timestamp|datetime|date\/time)$/) >= 0
      ? findCol(/^(date|time|timestamp|datetime|date\/time)$/)
      : findCol(/date|time/);
    const openIdx = findCol(/^open$|\bopen\b/);
    const highIdx = findCol(/^high$|\bhigh\b/);
    const lowIdx = findCol(/^low$|\blow\b/);
    const closeIdx = findCol(/^close$|\bclose\b/);
    const volIdx = findCol(/vol/);

    if (openIdx < 0 || highIdx < 0 || lowIdx < 0 || closeIdx < 0) {
      return { ok: false, bars: [], error: "CSV must include Open, High, Low, and Close columns." };
    }

    const raw = [];
    for (let i = 1; i < rows.length; i += 1) {
      const r = rows[i];
      const t = timeIdx >= 0 ? parseTimeMs(r[timeIdx]) : (Date.UTC(2025, 0, 1) + i * 3600000);
      const o = Number(String(r[openIdx] || "").replace(/,/g, ""));
      const h = Number(String(r[highIdx] || "").replace(/,/g, ""));
      const l = Number(String(r[lowIdx] || "").replace(/,/g, ""));
      const c = Number(String(r[closeIdx] || "").replace(/,/g, ""));
      const v = volIdx >= 0 ? (Number(String(r[volIdx] || "").replace(/,/g, "")) || 0) : 0;
      if (Number.isFinite(t) && o > 0 && h > 0 && l > 0 && c > 0) {
        raw.push({ time: t, open: o, high: h, low: l, close: c, volume: v });
      }
    }
    const bars = normalizeBars(raw);
    if (bars.length < 25) {
      return { ok: false, bars: [], error: `Only ${bars.length} valid OHLCV rows parsed.` };
    }
    return { ok: true, symbol: fallbackSymbol.toUpperCase(), interval: "CSV", source: "csv-upload", bars };
  }

  return {
    PRESET_SYMBOLS,
    INTERVALS,
    fetchBinanceKlines,
    parseOhlcvCsv,
    normalizeBars
  };
});
