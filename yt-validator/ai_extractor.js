(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.YTVExtractor = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  const AI_PROVIDERS = {
    gemini: {
      id: "gemini",
      label: "Google Gemini (Reads YouTube URL!)",
      defaultModel: "gemini-3.5-flash-lite",
      docsUrl: "https://aistudio.google.com/apikey",
      supportsYouTubeUrl: true
    },
    openai: {
      id: "openai",
      label: "OpenAI / ChatGPT (Paste Transcript)",
      defaultModel: "gpt-5.4-mini",
      docsUrl: "https://platform.openai.com/api-keys",
      supportsYouTubeUrl: false
    },
    claude: {
      id: "claude",
      label: "Anthropic Claude (Paste Transcript)",
      defaultModel: "claude-haiku-5-5",
      docsUrl: "https://console.anthropic.com/settings/keys",
      supportsYouTubeUrl: false
    },
    deepseek: {
      id: "deepseek",
      label: "DeepSeek (Paste Transcript)",
      defaultModel: "deepseek-chat",
      docsUrl: "https://platform.deepseek.com/api_keys",
      supportsYouTubeUrl: false
    },
    openrouter: {
      id: "openrouter",
      label: "OpenRouter (Paste Transcript)",
      defaultModel: "google/gemini-3.5-flash-lite",
      docsUrl: "https://openrouter.ai/keys",
      supportsYouTubeUrl: false
    },
    custom: {
      id: "custom",
      label: "Custom OpenAI-Compatible",
      defaultModel: "llama-3.3-70b-versatile",
      docsUrl: "",
      supportsYouTubeUrl: false
    }
  };

  function generatePineScriptFromConfig(st, execOpts = {}) {
    const name = String((st && st.name) || "YT Validated Strategy").replace(/"/g, "'");
    const slMode = (st && st.slMode) || "atr";
    const slMult = Number(st && st.slMult) || 1.5;
    const tpMult = Number(st && st.tpMult) || 2.0;
    const beAtR = Math.max(0, Number(st && st.beAtR) || 0);
    const accountSize = Math.max(100, Number(execOpts.accountSize) || 5000);
    const riskPct = Math.max(0.1, Number(execOpts.riskPct) || 1.0);
    const spreadBps = Math.max(0, Number(execOpts.spreadBps != null ? execOpts.spreadBps : 4));
    const commBps = Math.max(0, Number(execOpts.commBps != null ? execOpts.commBps : 6));
    const commPerSidePct = Number(((commBps / 100) / 2).toFixed(4));
    const halfSpreadRatio = Number(((spreadBps / 10000) / 2).toFixed(6));
    const commRatio = Number((commBps / 10000).toFixed(6));
    const toPineTs = (iso) => {
      const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const d = new Date(String(iso || ""));
      if (!Number.isFinite(d.getTime())) return 'timestamp("01 Jan 2020 00:00 +0000")';
      const pad = (n) => String(n).padStart(2, "0");
      return `timestamp("${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} +0000")`;
    };
    const startTsExpr = toPineTs(execOpts.startIso || "2020-01-01T00:00:00Z");
    const endTsExpr = toPineTs(execOpts.endIso || "2026-12-31T23:59:00Z");
    const useDateFilter = Boolean(execOpts.useDateFilter);

    const condToPine = (c, idx) => {
      if (!c || !c.type) return "false";
      switch (c.type) {
        case "ema_cross_above": return `ta.crossover(ta.ema(close, ${c.fast || 20}), ta.ema(close, ${c.slow || 50}))`;
        case "ema_cross_below": return `ta.crossunder(ta.ema(close, ${c.fast || 20}), ta.ema(close, ${c.slow || 50}))`;
        case "price_above_ema": return `close > ta.ema(close, ${c.period || 50})`;
        case "price_below_ema": return `close < ta.ema(close, ${c.period || 50})`;
        case "rsi_below": return `ta.rsi(close, ${c.period || 14}) < ${c.level || 35}`;
        case "rsi_above": return `ta.rsi(close, ${c.period || 14}) > ${c.level || 65}`;
        case "rsi_cross_above": return `ta.crossover(ta.rsi(close, ${c.period || 14}), ${c.level || 30})`;
        case "rsi_cross_below": return `ta.crossunder(ta.rsi(close, ${c.period || 14}), ${c.level || 70})`;
        case "macd_cross_above": return `ta.crossover(ta.ema(close, ${c.fast || 12}) - ta.ema(close, ${c.slow || 26}), ta.ema(ta.ema(close, ${c.fast || 12}) - ta.ema(close, ${c.slow || 26}), ${c.signal || 9}))`;
        case "macd_cross_below": return `ta.crossunder(ta.ema(close, ${c.fast || 12}) - ta.ema(close, ${c.slow || 26}), ta.ema(ta.ema(close, ${c.fast || 12}) - ta.ema(close, ${c.slow || 26}), ${c.signal || 9}))`;
        case "bb_touch_lower": return `low <= (ta.sma(close, ${c.period || 20}) - ${c.mult || 2} * ta.stdev(close, ${c.period || 20})) and close >= (ta.sma(close, ${c.period || 20}) - ${c.mult || 2} * ta.stdev(close, ${c.period || 20}))`;
        case "bb_touch_upper": return `high >= (ta.sma(close, ${c.period || 20}) + ${c.mult || 2} * ta.stdev(close, ${c.period || 20})) and close <= (ta.sma(close, ${c.period || 20}) + ${c.mult || 2} * ta.stdev(close, ${c.period || 20}))`;
        case "donchian_break_high": return `close > ta.highest(high[1], ${c.period || 20})`;
        case "donchian_break_low": return `close < ta.lowest(low[1], ${c.period || 20})`;
        case "liquidity_sweep_low": return `not na(lastSwLow) and low < lastSwLow and close > lastSwLow`;
        case "liquidity_sweep_high": return `not na(lastSwHigh) and high > lastSwHigh and close < lastSwHigh`;
        case "bullish_fvg": return `low > high[2] and close[1] > open[1]`;
        case "bearish_fvg": return `high < low[2] and close[1] < open[1]`;
        case "candle_bullish": return `close > open`;
        case "candle_bearish": return `close < open`;
        default: return `true /* rule ${idx} */`;
      }
    };

    const lExpr = (st && Array.isArray(st.longConditions) && st.longConditions.length)
      ? st.longConditions.map(condToPine).join(" and ")
      : "false";
    const sExpr = (st && Array.isArray(st.shortConditions) && st.shortConditions.length)
      ? st.shortConditions.map(condToPine).join(" and ")
      : "false";

    const needsSwings = JSON.stringify(st || {}).includes("liquidity_sweep") || slMode === "swing";
    const swingBlock = needsSwings
      ? `// Strict k=2 causal pivot confirmation (zero repaint)\nph = ta.pivothigh(high, 2, 2)\npl = ta.pivotlow(low, 2, 2)\nvar float lastSwHigh = na\nvar float lastSwLow = na\nif not na(ph)\n    lastSwHigh := ph\nif not na(pl)\n    lastSwLow := pl\n`
      : "";

    const slCalc = slMode === "pct"
      ? `slDist = close * ${slMult / 100}`
      : (slMode === "swing"
          ? `slDist = math.max(atrVal * 0.5, isLong ? close - nz(lastSwLow, close - atrVal * 1.5) : nz(lastSwHigh, close + atrVal * 1.5) - close)`
          : `slDist = atrVal * ${slMult}`);

    return [
      `//@version=6`,
      `// Generated by YT Strategy Validator v1.1.0 (Zero-Leakage Parity Script)`,
      `// Commission is per-side (${commPerSidePct}% × 2 ≈ ${commBps} bps round-trip). Spread ref: ${spreadBps} bps.`,
      `strategy("${name} [Zero-Leakage v1.1]", overlay=true, initial_capital=${accountSize}, commission_type=strategy.commission.percent, commission_value=${commPerSidePct}, slippage=2, pyramiding=0, calc_on_every_tick=false, process_orders_on_close=false)`,
      ``,
      `riskPct       = input.float(${riskPct}, "Risk per Trade (%)", minval=0.1, step=0.1)`,
      `beAtR         = input.float(${beAtR}, "BE Lock Trigger (R, 0=off)", minval=0.0, step=0.1)`,
      `useDateFilter = input.bool(${useDateFilter ? "true" : "false"}, "Filter Date Range (UTC)")`,
      `startTime     = input.time(${startTsExpr}, "Start Date (UTC)")`,
      `endTime       = input.time(${endTsExpr}, "End Date (UTC)")`,
      `inDateRange   = not useDateFilter or (time >= startTime and time <= endTime)`,
      ``,
      `atrVal = ta.atr(14)`,
      `feeBuf = ${halfSpreadRatio} + ${commRatio}`,
      swingBlock,
      `longSignal  = barstate.isconfirmed and inDateRange and (${lExpr})`,
      `shortSignal = barstate.isconfirmed and inDateRange and (${sExpr})`,
      ``,
      `var bool  beArmed    = false`,
      `var float entryPx    = na`,
      `var float liveSl     = na`,
      `var float liveTp     = na`,
      `var float liveBeTrig = na`,
      ``,
      `if longSignal and strategy.position_size == 0`,
      `    isLong = true`,
      `    ${slCalc}`,
      `    if slDist > close * 0.0005`,
      `        qty = math.max(0.0001, (strategy.initial_capital * (riskPct / 100.0)) / slDist)`,
      `        entryPx    := close`,
      `        liveSl     := close - slDist`,
      `        liveTp     := close + slDist * ${tpMult}`,
      `        liveBeTrig := close + slDist * beAtR`,
      `        beArmed    := false`,
      `        strategy.entry("Long", strategy.long, qty=qty)`,
      `        strategy.exit("Long Exit", "Long", stop=liveSl, limit=liveTp)`,
      ``,
      `if shortSignal and strategy.position_size == 0`,
      `    isLong = false`,
      `    ${slCalc}`,
      `    if slDist > close * 0.0005`,
      `        qty = math.max(0.0001, (strategy.initial_capital * (riskPct / 100.0)) / slDist)`,
      `        entryPx    := close`,
      `        liveSl     := close + slDist`,
      `        liveTp     := close - slDist * ${tpMult}`,
      `        liveBeTrig := close - slDist * beAtR`,
      `        beArmed    := false`,
      `        strategy.entry("Short", strategy.short, qty=qty)`,
      `        strategy.exit("Short Exit", "Short", stop=liveSl, limit=liveTp)`,
      ``,
      `// Strict causal BE Lock (checked at bar close strictly AFTER entry bar; active on next bar)`,
      `if strategy.position_size > 0`,
      `    if beAtR > 0 and not beArmed and bar_index > strategy.opentrades.entry_bar_index(0) and high >= liveBeTrig`,
      `        beArmed := true`,
      `        liveSl  := entryPx * (1 + feeBuf)`,
      `    strategy.exit("Long Exit", "Long", stop=liveSl, limit=liveTp)`,
      ``,
      `if strategy.position_size < 0`,
      `    if beAtR > 0 and not beArmed and bar_index > strategy.opentrades.entry_bar_index(0) and low <= liveBeTrig`,
      `        beArmed := true`,
      `        liveSl  := entryPx * (1 - feeBuf)`,
      `    strategy.exit("Short Exit", "Short", stop=liveSl, limit=liveTp)`
    ].filter((l) => l !== undefined).join("\n");
  }

  function sanitizeStrategy(raw, fallbackTitle) {
    const allowed = new Set([
      "ema_cross_above", "ema_cross_below", "price_above_ema", "price_below_ema",
      "rsi_below", "rsi_above", "rsi_cross_above", "rsi_cross_below",
      "macd_cross_above", "macd_cross_below", "bb_touch_lower", "bb_touch_upper",
      "donchian_break_high", "donchian_break_low", "liquidity_sweep_low", "liquidity_sweep_high",
      "bullish_fvg", "bearish_fvg", "candle_bullish", "candle_bearish", "session_in"
    ]);
    const cleanConds = (arr) => (Array.isArray(arr) ? arr : [])
      .filter((c) => c && allowed.has(c.type))
      .slice(0, 5);
    const out = {
      id: "yt_" + Date.now(),
      name: String((raw && raw.name) || fallbackTitle || "Extracted YouTube Strategy").slice(0, 80),
      source: "YouTube AI Extraction",
      summary: String((raw && raw.summary) || "Rules extracted from video/transcript.").slice(0, 500),
      ambiguities: Array.isArray(raw && raw.ambiguities) ? raw.ambiguities.map(String).slice(0, 8) : [],
      slMode: ["atr", "pct", "swing"].includes(raw && raw.slMode) ? raw.slMode : "atr",
      slMult: Math.max(0.3, Math.min(10, Number(raw && raw.slMult) || 1.5)),
      tpMode: ["rr", "atr", "pct"].includes(raw && raw.tpMode) ? raw.tpMode : "rr",
      tpMult: Math.max(0.5, Math.min(10, Number(raw && raw.tpMult) || 2.0)),
      beAtR: Math.max(0, Math.min(5, Number(raw && raw.beAtR) || 0)),
      maxHoldBars: Math.max(0, Math.min(300, Math.round(Number(raw && raw.maxHoldBars) || 60))),
      longConditions: cleanConds(raw && raw.longConditions),
      shortConditions: cleanConds(raw && raw.shortConditions)
    };
    if (out.longConditions.length === 0 && out.shortConditions.length === 0) {
      out.ambiguities.push("No directly supported indicator triggers found — fell back to EMA 20/50 trend crossover for safe baseline testing.");
      out.longConditions = [{ type: "ema_cross_above", fast: 20, slow: 50 }];
      out.shortConditions = [{ type: "ema_cross_below", fast: 20, slow: 50 }];
    }
    out.pineScriptV6 = (raw && typeof raw.pineScriptV6 === "string" && raw.pineScriptV6.includes("//@version="))
      ? raw.pineScriptV6.trim()
      : generatePineScriptFromConfig(out);
    return out;
  }

  function extractJsonBlock(text) {
    const raw = String(text || "").trim();
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fence ? fence[1].trim() : raw;
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("AI did not return valid JSON rules.");
    const slice = body.slice(start, end + 1);
    try {
      return JSON.parse(slice);
    } catch (_firstErr) {
      // Fallback repair pass for common LLM JSON quirks:
      // 1) Invalid backslash escapes (e.g. \' or \d)
      // 2) Trailing commas before } or ]
      // 3) Raw control newlines/tabs inside quoted strings
      let repaired = slice
        .replace(/\\([^"\\/bfnrtu])/g, (_m, ch) => (ch === "'" ? "'" : "\\\\" + ch))
        .replace(/,\s*([}\]])/g, "$1");
      repaired = repaired.replace(/"((?:\\.|[^"\\])*)"/g, (full, inner) => {
        const cleaned = inner
          .replace(/\r\n/g, "\\n")
          .replace(/\n/g, "\\n")
          .replace(/\r/g, "\\n")
          .replace(/\t/g, "\\t");
        return `"${cleaned}"`;
      });
      return JSON.parse(repaired);
    }
  }

  const SYSTEM_PROMPT = [
    "You are an institutional quantitative trading strategy auditor.",
    "Task: Extract a trading strategy from the provided YouTube video or transcript into STRICT JSON matching the schema below.",
    "IRON LAWS:",
    "- NEVER invent or claim win rates, profits, or backtest results.",
    "- List every subjective/vague/unquantifiable rule (e.g. 'strong momentum', 'looks clean', 'higher timeframe bias') inside ambiguities[].",
    "- Only use these exact condition type strings: ema_cross_above, ema_cross_below, price_above_ema, price_below_ema, rsi_below, rsi_above, rsi_cross_above, rsi_cross_below, macd_cross_above, macd_cross_below, bb_touch_lower, bb_touch_upper, donchian_break_high, donchian_break_low, liquidity_sweep_low, liquidity_sweep_high, bullish_fvg, bearish_fvg, candle_bullish, candle_bearish.",
    "- Do NOT include Pine Script code in the JSON (the app generates zero-lookahead Pine Script v6 deterministically from your rules).",
    "Output ONLY raw valid JSON (no markdown preamble) with keys:",
    '{"name":"...","summary":"...","ambiguities":["..."],"slMode":"atr|pct|swing","slMult":1.5,"tpMode":"rr","tpMult":2.0,"beAtR":1.0,"maxHoldBars":60,"longConditions":[{"type":"ema_cross_above","fast":20,"slow":50}],"shortConditions":[{"type":"ema_cross_below","fast":20,"slow":50}]}'
  ].join("\n");

  function normalizeYouTubeUrl(rawUrl) {
    const s = String(rawUrl || "").trim();
    if (!s) return "";
    const patterns = [
      /(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/watch\?[^#]*\bv=([A-Za-z0-9_-]{11})/i,
      /(?:https?:\/\/)?youtu\.be\/([A-Za-z0-9_-]{11})/i,
      /(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(?:shorts|live)\/([A-Za-z0-9_-]{11})/i
    ];
    for (const re of patterns) {
      const m = s.match(re);
      if (m && m[1]) return `https://www.youtube.com/watch?v=${m[1]}`;
    }
    return "";
  }

  async function extractStrategy(config, input) {
    const cfg = config || {};
    const provId = AI_PROVIDERS[cfg.provider] ? cfg.provider : "gemini";
    const apiKey = String(cfg.apiKey || "").trim();
    const model = String(cfg.model || AI_PROVIDERS[provId].defaultModel).trim();
    const ytUrl = String((input && input.ytUrl) || "").trim();
    const canonicalYtUrl = normalizeYouTubeUrl(ytUrl);
    const transcript = String((input && input.transcript) || "").trim();
    const titleHint = String((input && input.title) || "").trim();

    if (!apiKey) {
      throw new Error("Please configure your BYOK AI API Key first (top-right AI Key button).");
    }
    if (!ytUrl && !transcript) {
      throw new Error("Paste a YouTube video URL or strategy transcript/notes first.");
    }
    if (provId !== "gemini" && !transcript) {
      throw new Error(`${AI_PROVIDERS[provId].label} requires pasting the video transcript/notes. Switch to Google Gemini to analyze a YouTube URL directly!`);
    }

    const userPrompt = [
      titleHint ? `Video Title: ${titleHint}` : "",
      (canonicalYtUrl || ytUrl) ? `YouTube URL: ${canonicalYtUrl || ytUrl}` : "",
      transcript ? `Transcript / Strategy Notes:\n${transcript.slice(0, 12000)}` : "Analyze this YouTube trading strategy video and extract its concrete entry, stop-loss, take-profit rules, plus any vague/discretionary ambiguities."
    ].filter(Boolean).join("\n\n");

    let url = "";
    let headers = { "Content-Type": "application/json" };
    let body = {};

    if (provId === "gemini") {
      const cleanModel = model.replace(/^(?:models|google)\//i, "").trim();
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const parts = [];
      if (canonicalYtUrl) {
        parts.push({ fileData: { fileUri: canonicalYtUrl } });
      }
      parts.push({ text: userPrompt });
      body = {
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 2048, responseMimeType: "application/json" }
      };
    } else if (provId === "claude") {
      url = "https://api.anthropic.com/v1/messages";
      headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      body = {
        model, max_tokens: 1600, temperature: 0.2, system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userPrompt }]
      };
    } else {
      if (provId === "openai") url = "https://api.openai.com/v1/chat/completions";
      else if (provId === "deepseek") url = "https://api.deepseek.com/chat/completions";
      else if (provId === "openrouter") url = "https://openrouter.ai/api/v1/chat/completions";
      else {
        const clean = String(cfg.baseUrl || "").trim().replace(/\/+$/, "");
        if (!clean) throw new Error("Custom Base URL required.");
        url = clean.endsWith("/chat/completions") ? clean : (/\/v\d+$/.test(clean) ? `${clean}/chat/completions` : `${clean}/v1/chat/completions`);
      }
      headers.Authorization = `Bearer ${apiKey}`;
      body = {
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt }
        ],
        max_tokens: 1600,
        temperature: 0.2
      };
    }

    const timeoutMs = (provId === "gemini" && canonicalYtUrl) ? 150000 : 60000;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
      if (!resp.ok) {
        const errTxt = await resp.text().catch(() => "");
        throw new Error(`AI API error (${resp.status}): ${errTxt.slice(0, 180)}`);
      }
      const data = await resp.json();
      let text = "";
      if (provId === "gemini") {
        const ps = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
        text = Array.isArray(ps) ? ps.map((p) => p.text || "").join("") : "";
      } else if (provId === "claude") {
        text = Array.isArray(data.content) ? data.content.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "";
      } else {
        text = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "";
      }
      const parsed = extractJsonBlock(text);
      return sanitizeStrategy(parsed, titleHint);
    } catch (err) {
      if ((err && err.name === "AbortError") || /aborted/i.test(String(err && err.message))) {
        throw new Error(`AI request timed out after ${Math.round(timeoutMs / 1000)}s — longer YouTube videos can take extra time for Gemini to process. Try again, or click '+ Paste Transcript or Strategy Notes' above for an instant 3-second extraction.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    AI_PROVIDERS,
    normalizeYouTubeUrl,
    generatePineScriptFromConfig,
    sanitizeStrategy,
    extractJsonBlock,
    extractStrategy
  };
});
