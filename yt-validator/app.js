(() => {
  const candlesApi = window.YTVCandles;
  const btApi = window.YTVBacktest;
  const aiApi = window.YTVExtractor;
  const ledgerApi = window.YTVLedger;

  const AI_KEY_STORAGE = "ytv_byok_ai_config";
  const THEME_STORAGE = "ytv_theme";
  const state = {
    strategy: null,
    aiConfig: { provider: "gemini", model: "gemini-3.5-flash-lite", apiKey: "" },
    results: [],
    activeResultIdx: 0,
    customBars: null,
    customSymbol: "CUSTOM",
    customMeta: null
  };

  function fmtUsd(val, decimals = 0, showPlus = false) {
    const n = Number(val) || 0;
    const neg = n < 0;
    const abs = Math.abs(n).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
    if (neg) return `-$${abs}`;
    return showPlus && n > 0 ? `+$${abs}` : `$${abs}`;
  }

  function isDarkTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark";
  }

  function syncThemeButton() {
    const dark = isDarkTheme();
    const lbl = $("themeToggleLabel");
    const btn = $("themeToggleBtn");
    if (lbl) lbl.textContent = dark ? "Light" : "Dark";
    if (btn) {
      const svg = btn.querySelector("svg");
      if (svg) {
        svg.innerHTML = dark
          ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
          : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
      }
    }
  }

  // Load saved local AI key
  try {
    const saved = JSON.parse(localStorage.getItem(AI_KEY_STORAGE) || "null");
    if (saved && typeof saved === "object") state.aiConfig = { ...state.aiConfig, ...saved };
  } catch (_e) {}

  // Parse ?yt= and ?title= from Companion YouTube Chrome Extension
  const urlParams = new URLSearchParams(window.location.search);
  const ytParam = urlParams.get("yt") || "";
  const titleParam = urlParams.get("title") || "";

  const $ = (id) => document.getElementById(id);

  function setStatus(id, msg, kind) {
    const el = $(id);
    if (!el) return;
    el.textContent = msg || "";
    el.className = `status-msg${kind ? ` ${kind}` : ""}`;
  }

  function renderPresetChips() {
    const wrap = $("presetChips");
    wrap.innerHTML = "";
    btApi.PRESET_STRATEGIES.forEach((st) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `chip${state.strategy && state.strategy.id === st.id ? " active" : ""}`;
      b.textContent = st.name;
      b.addEventListener("click", () => {
        state.strategy = { ...st };
        state.customBars = null;
        renderStrategyCard();
        renderPresetChips();
        setStatus("extractStatus", `Loaded preset: ${st.name} — ready to run live backtest.`, "ok");
      });
      wrap.appendChild(b);
    });
  }

  function getDateRangeFromUi() {
    const mode = $("rangeModeSel").value;
    const now = Date.now();
    if (mode === "last_1000") return { mode, targetBars: 1000, startMs: null, endMs: null };
    if (mode === "1y") return { mode, startMs: now - 365 * 86400000, endMs: now };
    if (mode === "3y") return { mode, startMs: now - 3 * 365 * 86400000, endMs: now };
    if (mode === "2020_2026") return { mode, startMs: Date.UTC(2020, 0, 1), endMs: Math.min(now, Date.UTC(2026, 11, 31, 23, 59, 59)) };
    const sRaw = $("startDateInp").value || "2020-01-01";
    const eRaw = $("endDateInp").value || "2026-12-31";
    const sMs = Date.parse(`${sRaw}T00:00:00Z`);
    const eMs = Date.parse(`${eRaw}T23:59:59Z`);
    return { mode, startMs: Number.isFinite(sMs) ? sMs : Date.UTC(2020, 0, 1), endMs: Number.isFinite(eMs) ? eMs : now };
  }

  function syncPineCode() {
    if (!state.strategy) return;
    const merged = getEffectiveStrategy();
    const active = state.results[state.activeResultIdx];
    const startIso = active ? new Date(active.fromTime).toISOString().slice(0, 19) + "Z" : `${$("startDateInp").value || "2020-01-01"}T00:00:00Z`;
    const endIso = active ? new Date(active.toTime).toISOString().slice(0, 19) + "Z" : `${$("endDateInp").value || "2026-12-31"}T23:59:59Z`;
    const rawSp = $("spreadBpsInp").value;
    const rawCm = $("commBpsInp").value;
    $("pineCode").textContent = aiApi.generatePineScriptFromConfig(merged, {
      accountSize: Number($("balInp").value) || 5000,
      riskPct: Number($("riskPctInp").value) || 1.0,
      spreadBps: rawSp === "" ? 4 : Number(rawSp),
      commBps: rawCm === "" ? 6 : Number(rawCm),
      useDateFilter: Boolean(active),
      startIso,
      endIso
    });
  }

  function escHtml(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function renderStrategyCard() {
    const st = state.strategy;
    const card = $("step2Card");
    if (!st) {
      if (card) card.classList.add("hidden");
      return;
    }
    if (card) card.classList.remove("hidden");
    $("stratNameTitle").textContent = `${st.name}`;
    const srcBadge = $("stratSourceBadge");
    if (srcBadge) {
      const isYt = st.source === "YouTube AI Extraction";
      srcBadge.textContent = isYt ? "YouTube Extraction" : "Sample Preset";
      srcBadge.className = isYt ? "badge badge-free" : "badge ver-pill";
    }
    $("stratSummary").textContent = `${st.source ? `[${st.source}] ` : ""}${st.summary || ""}`;
    $("slModeSel").value = st.slMode || "atr";
    $("slMultInp").value = st.slMult || 1.5;
    $("tpMultInp").value = st.tpMult || 2.0;
    $("beAtRInp").value = st.beAtR == null ? 0 : st.beAtR;

    const rBox = $("rulesReadableBox");
    const lRules = Array.isArray(st.longConditions) ? st.longConditions.map((c) => btApi.describeCondition(c)) : [];
    const sRules = Array.isArray(st.shortConditions) ? st.shortConditions.map((c) => btApi.describeCondition(c)) : [];
    if (lRules.length || sRules.length) {
      rBox.classList.remove("hidden");
      rBox.innerHTML =
        `<div><span class="rules-tag-l">LONG:</span> ${lRules.length ? lRules.map(escHtml).join(" <b>AND</b> ") : "None"}</div>` +
        `<div><span class="rules-tag-s">SHORT:</span> ${sRules.length ? sRules.map(escHtml).join(" <b>AND</b> ") : "None"}</div>` +
        `<div class="hint" style="margin-top:4px;font-size:11px;">Execution: Signal closes on bar <code>t</code> → fill strictly at bar <code>t+1</code> Open · Exits monitored from <code>t+2</code> onward (0 same-bar exits).</div>`;
    } else {
      rBox.classList.add("hidden");
    }

    const amb = $("ambiguitiesBox");
    if (Array.isArray(st.ambiguities) && st.ambiguities.length > 0) {
      amb.classList.remove("hidden");
      amb.innerHTML = `<b>⚠️ Ambiguity &amp; Bias Disclosure (${st.ambiguities.length}):</b><ul>${st.ambiguities.map((a) => `<li>${escHtml(a)}</li>`).join("")}</ul>`;
    } else {
      amb.classList.add("hidden");
    }
    state._editedParams = false;
    syncPineCode();
  }

  function buildEquitySvg(curve, bal) {
    if (!Array.isArray(curve) || curve.length < 2) return `<div class="hint" style="padding:36px;text-align:center;">No closed trades generated.</div>`;
    const dark = isDarkTheme();
    const w = 520; const h = 196; const padX = 12; const padTop = 30; const padBot = 14;
    const minV = Math.min(...curve, bal);
    const maxV = Math.max(...curve, bal);
    const span = Math.max(1, maxV - minV);
    const pts = curve.map((v, i) => {
      const x = padX + (i / Math.max(1, curve.length - 1)) * (w - padX * 2);
      const y = h - padBot - ((v - minV) / span) * (h - padTop - padBot);
      return [x, y];
    });
    const linePath = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${pts[pts.length - 1][0].toFixed(1)},${(h - padBot).toFixed(1)} L${pts[0][0].toFixed(1)},${(h - padBot).toFixed(1)} Z`;
    const baseY = h - padBot - ((bal - minV) / span) * (h - padTop - padBot);
    const up = curve[curve.length - 1] >= bal;
    const col = up ? (dark ? "#30d158" : "#1e9e49") : (dark ? "#ff453a" : "#d70015");
    const bg = dark ? "#111113" : "#ffffff";
    const bd = dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";
    const gridCol = dark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.16)";
    const txtCol = dark ? "#a1a1a6" : "#6e6e73";
    const gradId = `eqGrad_${up ? "up" : "dn"}_${dark ? "d" : "l"}`;
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="196" style="display:block;background:${bg};border:1px solid ${bd};border-radius:12px;">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${col}" stop-opacity="${dark ? "0.32" : "0.22"}"/>
          <stop offset="100%" stop-color="${col}" stop-opacity="0.01"/>
        </linearGradient>
      </defs>
      <line x1="${padX}" y1="${baseY.toFixed(1)}" x2="${w - padX}" y2="${baseY.toFixed(1)}" stroke="${gridCol}" stroke-dasharray="4 4"/>
      <path d="${areaPath}" fill="url(#${gradId})"/>
      <path d="${linePath}" fill="none" stroke="${col}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
      <text x="14" y="20" fill="${txtCol}" font-size="11" font-weight="500" font-family="-apple-system,BlinkMacSystemFont,sans-serif">Peak ${fmtUsd(Math.max(...curve), 0)}  ·  Min ${fmtUsd(Math.min(...curve), 0)}</text>
    </svg>`;
  }

  function renderResults() {
    if (!state.results.length) {
      $("resultsSection").classList.add("hidden");
      return;
    }
    $("resultsSection").classList.remove("hidden");
    const active = state.results[state.activeResultIdx] || state.results[0];
    const bal = Number($("balInp").value) || 5000;

    // Verdict banner
    const vb = $("verdictBanner");
    vb.className = `verdict-banner ${active.verdict}`;
    const vBadgeCls = active.verdict === "SURVIVED" ? "badge-green" : (active.verdict === "FAILED" ? "badge-red" : "badge-pro");
    vb.innerHTML = `
      <div>
        <div class="row" style="gap:10px;margin-bottom:4px;">
          <span class="v-big">${active.verdict} — ${active.symbol}</span>
          <span class="badge ${vBadgeCls}">${active.interval}</span>
        </div>
        <div class="hint">${active.barsCount.toLocaleString()} closed bars audited (${new Date(active.fromTime).toISOString().slice(0, 10)} → ${new Date(active.toTime).toISOString().slice(0, 10)}) · Same-bar exits: <b>${active.sameBarExits}</b></div>
      </div>
      <div style="text-align:right;">
        <div class="v-pnl ${active.netPnl >= 0 ? "pos" : "neg"}">${fmtUsd(active.netPnl, 2, true)}</div>
        <div class="hint" style="margin-top:3px;">PF ${active.profitFactor.toFixed(2)} · WR ${active.winRate.toFixed(1)}% · Max DD ${active.maxDdPct.toFixed(2)}%</div>
      </div>
    `;

    // KPI grid
    $("kpiGrid").innerHTML = `
      <div class="kpi"><div class="v">${active.total}</div><div class="l">Trades (${active.wins}W · ${active.losses}L)</div></div>
      <div class="kpi"><div class="v">${active.winRate.toFixed(1)}%</div><div class="l">Win Rate</div></div>
      <div class="kpi"><div class="v">${active.profitFactor.toFixed(2)}</div><div class="l">Profit Factor</div></div>
      <div class="kpi"><div class="v">${active.avgR >= 0 ? "+" : ""}${active.avgR.toFixed(2)}R</div><div class="l">Avg Realized R</div></div>
    `;

    // Multi-Asset matrix
    const mt = $("matrixTable");
    mt.innerHTML = `<thead><tr><th>Asset</th><th>TF</th><th>Bars</th><th>Trades</th><th>Win %</th><th>PF</th><th>Net P&amp;L</th><th>Max DD %</th><th>MC Pass %</th><th>Verdict</th></tr></thead><tbody>` +
      state.results.map((r, idx) => `
        <tr data-idx="${idx}" class="${idx === state.activeResultIdx ? "row-selected" : ""}" style="cursor:pointer;">
          <td><b>${r.symbol}</b></td>
          <td>${r.interval}</td>
          <td>${r.barsCount.toLocaleString()}</td>
          <td>${r.total}</td>
          <td>${r.winRate.toFixed(1)}%</td>
          <td>${r.profitFactor.toFixed(2)}</td>
          <td class="${r.netPnl >= 0 ? "pos" : "neg"}">${fmtUsd(r.netPnl, 2, true)}</td>
          <td>${r.maxDdPct.toFixed(2)}%</td>
          <td>${r.monteCarlo.passRatePct}%</td>
          <td><span class="badge ${r.verdict === "SURVIVED" ? "badge-green" : (r.verdict === "FAILED" ? "badge-red" : "badge-pro")}">${r.verdict}</span></td>
        </tr>`).join("") + `</tbody>`;
    mt.querySelectorAll("tbody tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        state.activeResultIdx = Number(tr.getAttribute("data-idx")) || 0;
        renderResults();
      });
    });

    // Equity Curve
    $("eqTitle").textContent = `Equity Curve — ${active.symbol} (${active.interval})`;
    $("eqSvgWrap").innerHTML = buildEquitySvg(active.equityCurve, bal);

    // Prop Firm & Bootstrap Monte Carlo (First-Hit: Pass% + Ruin% <= 100%)
    const pa = active.propAudit;
    const mc = active.monteCarlo;
    const openPct = mc.openRatePct != null ? mc.openRatePct : Math.max(0, Number((100 - mc.passRatePct - mc.ruinRatePct).toFixed(1)));
    $("propMcWrap").innerHTML = `
      <div class="mc-stat-row"><span class="mc-label">Prop Daily Breaches (&gt;${pa.dailyDdPct}%)</span><span class="mc-val ${pa.dailyBreaches > 0 ? "neg" : "pos"}">${pa.dailyBreaches} <span class="hint">(Worst ${pa.worstDayPct.toFixed(2)}%)</span></span></div>
      <div class="mc-stat-row"><span class="mc-label">Prop Max DD (&gt;${pa.maxDdPct}%)</span><span class="mc-val ${pa.maxDdBreached ? "neg" : "pos"}">${pa.maxDdBreached ? "BREACHED (FAILED)" : "SAFE"}</span></div>
      <div class="mc-stat-row"><span class="mc-label">Max Consecutive Losses</span><span class="mc-val">${active.maxConsecLosses}L</span></div>
      <hr class="mc-divider">
      <div class="mc-stat-row"><span class="mc-label">Bootstrap First-Hit (${mc.runs} runs)</span><span class="mc-val"><span class="${mc.passRatePct >= 55 ? "pos" : "neg"}">Pass ${mc.passRatePct}%</span> · <span class="neg">Ruin ${mc.ruinRatePct}%</span> · <span class="hint">Open ${openPct}%</span></span></div>
      <div class="mc-stat-row"><span class="mc-label">P5 Bad Luck</span><span class="mc-val ${mc.p5FinalPnl >= 0 ? "pos" : "neg"}">${fmtUsd(mc.p5FinalPnl, 0, true)}</span></div>
      <div class="mc-stat-row"><span class="mc-label">Median · P95 Best</span><span class="mc-val">${fmtUsd(mc.medianFinalPnl, 0, true)} · <span class="pos">${fmtUsd(mc.p95FinalPnl, 0, true)}</span></span></div>
      <div class="mc-stat-row"><span class="mc-label">Median / P95 Max DD</span><span class="mc-val">${(mc.medianMaxDdPct || 0).toFixed(2)}% / ${mc.p95MaxDdPct.toFixed(2)}%</span></div>
      <div class="mc-stat-row"><span class="mc-label">P95 Loss Streak</span><span class="mc-val">${mc.p95MaxLossStreak}L</span></div>
    `;

    // Session Breakdown
    $("sessionTable").innerHTML = `<thead><tr><th>UTC Session</th><th>Trades</th><th>W-L</th><th>Win %</th><th>Net P&amp;L</th></tr></thead><tbody>` +
      active.bySession.map((g) => `
        <tr>
          <td><b>${g.name}</b></td>
          <td>${g.total}</td>
          <td>${g.wins}-${g.losses}</td>
          <td>${g.winRate.toFixed(1)}%</td>
          <td class="${g.netPnl >= 0 ? "pos" : "neg"}">${fmtUsd(g.netPnl, 2, true)}</td>
        </tr>`).join("") + `</tbody>`;

    // Trade-by-Trade Audit Ledger (cap DOM at 60 rows; Excel/CSV export ALL!)
    const fmt = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
    const rows = active.trades.slice(0, 60);
    $("ledgerTable").innerHTML = `<thead><tr><th>#</th><th>Entry (UTC)</th><th>Dir</th><th>Entry</th><th>SL</th><th>TP</th><th>Exit (UTC)</th><th>Exit</th><th>Reason</th><th>Result</th><th>R</th><th>Net $</th></tr></thead><tbody>` +
      rows.map((t) => `
        <tr>
          <td>${t.index}</td>
          <td>${fmt(t.entryTime)}</td>
          <td class="${t.direction === "LONG" ? "pos" : "neg"}">${t.direction}</td>
          <td>${t.entryPrice}</td>
          <td>${t.slPrice}</td>
          <td>${t.tpPrice}</td>
          <td>${fmt(t.exitTime)}</td>
          <td>${t.exitPrice}</td>
          <td>${t.exitReason}</td>
          <td><b>${t.outcome}</b></td>
          <td class="${t.realizedR >= 0 ? "pos" : "neg"}">${t.realizedR >= 0 ? "+" : ""}${t.realizedR.toFixed(2)}R</td>
          <td class="${t.netPnl >= 0 ? "pos" : "neg"}">${fmtUsd(t.netPnl, 2, true)}</td>
        </tr>`).join("") + `</tbody>`;
  }

  function getEffectiveStrategy() {
    if (!state.strategy) return null;
    return {
      ...state.strategy,
      slMode: $("slModeSel").value,
      slMult: Number($("slMultInp").value) || 1.5,
      tpMult: Number($("tpMultInp").value) || 2.0,
      beAtR: Number($("beAtRInp").value) || 0
    };
  }

  function setProgress(pct, text) {
    const wrap = $("btProgressWrap");
    if (pct === null) { wrap.classList.add("hidden"); return; }
    wrap.classList.remove("hidden");
    $("btProgressBar").style.width = `${Math.max(2, Math.min(100, pct))}%`;
    $("btProgressText").textContent = text || "";
  }

  async function runLiveBacktest() {
    if (!state.strategy) {
      setStatus("extractStatus", "Extract a YouTube video or choose a sample preset first.", "err");
      return;
    }
    const btn = $("runBtn");
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = "Fetching real candles...";
    setStatus("btStatus", "Fetching closed candles & running zero-lookahead audit...", "");
    setProgress(5, "Starting data fetch...");

    try {
      const strat = getEffectiveStrategy();
      const interval = $("intervalSel").value;
      const range = getDateRangeFromUi();
      const baseExec = {
        interval,
        accountSize: Number($("balInp").value) || 5000,
        riskPct: Number($("riskPctInp").value) || 1.0,
        spreadBps: $("spreadBpsInp").value === "" ? 4 : Number($("spreadBpsInp").value),
        commBps: $("commBpsInp").value === "" ? 6 : Number($("commBpsInp").value),
        mcRuns: 500
      };

      const out = [];
      let truncatedNote = "";
      if (state.customBars) {
        const fmtTag = state.customMeta && state.customMeta.detectedFormat === "mt5_bars" ? "MT5 Export Bars CSV" : "Uploaded CSV";
        $("dataSourceTag").textContent = `${fmtTag} (${state.customSymbol})`;
        setProgress(65, `Running zero-lookahead audit on ${state.customBars.length.toLocaleString()} CSV candles...`);
        const res = btApi.runBacktest(state.customBars, strat, { ...baseExec, symbol: state.customSymbol, interval: fmtTag === "MT5 Export Bars CSV" ? "MT5" : "CSV" });
        if (!res.ok) throw new Error(res.error);
        out.push(res);
      } else {
        const batch = $("batchModeCb").checked;
        const symbols = batch
          ? ["PAXGUSDT", "BTCUSDT", "ETHUSDT", "SOLUSDT"]
          : [$("singleSymSel").value || "PAXGUSDT"];
        $("dataSourceTag").textContent = range.mode === "last_1000"
          ? "Live Binance Public API (Last 1,000 Closed Bars)"
          : `Live Binance Vision API (${new Date(range.startMs).toISOString().slice(0, 10)} → ${new Date(range.endMs).toISOString().slice(0, 10)})`;

        for (let si = 0; si < symbols.length; si += 1) {
          const sym = symbols[si];
          const basePct = (si / symbols.length) * 100;
          const spanPct = 100 / symbols.length;
          let fetched;
          if (range.mode === "last_1000") {
            setStatus("btStatus", `Fetching ${sym} (${interval}, 1,000 closed bars)...`, "");
            setProgress(basePct + spanPct * 0.4, `[${si + 1}/${symbols.length}] Fetching ${sym} (${interval})...`);
            fetched = await candlesApi.fetchBinanceKlines(sym, interval, range.targetBars);
          } else {
            fetched = await candlesApi.fetchBinanceKlinesRange(sym, interval, range.startMs, range.endMs, (p) => {
              const overall = Math.round(basePct + (p.pct / 100) * spanPct);
              setProgress(overall, `[${si + 1}/${symbols.length}] ${sym} ${interval}: page ${p.page} · ${p.bars.toLocaleString()} closed bars (${p.pct}%)`);
              setStatus("btStatus", `Fetching ${sym} (${interval}) — ${p.bars.toLocaleString()} closed bars (${p.pct}%)...`, "");
            });
            if (fetched.truncated) truncatedNote = " (Note: capped at 65,000 bars — use 1h/4h or shorter custom window for complete history.)";
          }
          if (!fetched.ok) throw new Error(`${sym}: ${fetched.error}`);
          const res = btApi.runBacktest(fetched.bars, strat, { ...baseExec, symbol: sym, interval });
          if (res.ok) out.push(res);
        }
      }
      setProgress(100, `Done — audited ${out.length} asset(s).`);
      state.results = out;
      state.activeResultIdx = 0;
      renderResults();
      syncPineCode();
      setStatus("btStatus", `✅ Completed real-candle audit across ${out.length} asset(s)! Zero same-bar exits verified.${truncatedNote}`, "ok");
    } catch (err) {
      setProgress(null);
      setStatus("btStatus", `❌ ${err && err.message ? err.message : String(err)}`, "err");
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }

  // Events
  $("toggleTransBtn").addEventListener("click", () => $("transWrap").classList.toggle("hidden"));
  $("togglePineBtn").addEventListener("click", () => {
    syncPineCode();
    $("pineWrap").classList.toggle("hidden");
  });
  $("copyPineBtn").addEventListener("click", () => {
    navigator.clipboard.writeText($("pineCode").textContent).then(() => {
      $("copyPineBtn").textContent = "Copied ✓";
      setTimeout(() => { $("copyPineBtn").textContent = "Copy Pine v6"; }, 1400);
    });
  });

  ["slModeSel", "slMultInp", "tpMultInp", "beAtRInp", "balInp", "riskPctInp", "spreadBpsInp", "commBpsInp"].forEach((id) => {
    $(id).addEventListener("change", () => { state._editedParams = true; syncPineCode(); });
  });
  $("rangeModeSel").addEventListener("change", () => {
    const mode = $("rangeModeSel").value;
    $("customDateRow").classList.toggle("hidden", mode !== "custom");
    state.customBars = null;
    state.customMeta = null;
  });
  $("batchModeCb").addEventListener("change", () => {
    $("singleSymSel").classList.toggle("hidden", $("batchModeCb").checked);
  });

  $("extractBtn").addEventListener("click", async () => {
    const btn = $("extractBtn");
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = "Analyzing...";

    // Clear previous strategy/results so users never confuse old presets with the new video
    state.strategy = null;
    state.results = [];
    state.customBars = null;
    renderStrategyCard();
    renderResults();
    renderPresetChips();

    const provSpec = aiApi.AI_PROVIDERS[state.aiConfig.provider] || aiApi.AI_PROVIDERS.gemini;
    const provLabel = (provSpec.label || "AI").split(" (")[0];
    let sec = 0;
    const tickStatus = () => {
      setStatus("extractStatus", `Analyzing with ${provLabel}... (${sec}s — YouTube videos typically take 20–90s)`, "");
    };
    tickStatus();
    const tick = setInterval(() => { sec += 1; tickStatus(); }, 1000);

    try {
      const strat = await aiApi.extractStrategy(state.aiConfig, {
        ytUrl: $("ytUrlInput").value.trim(),
        transcript: $("transcriptInput").value.trim(),
        title: titleParam
      });
      state.strategy = strat;
      state.customBars = null;
      renderStrategyCard();
      renderPresetChips();
      setStatus("extractStatus", `✅ Extracted "${strat.name}" in ${sec}s! Review rules below & click Run Live Backtest.`, "ok");
      $("pineWrap").classList.remove("hidden");
      const s2 = $("step2Card");
      if (s2) s2.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (err) {
      setStatus("extractStatus", `❌ ${err && err.message ? err.message : String(err)}`, "err");
      if (/API Key/i.test(String(err && err.message))) $("aiModal").classList.add("show");
    } finally {
      clearInterval(tick);
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  });

  $("runBtn").addEventListener("click", runLiveBacktest);

  $("uploadCsvBtn").addEventListener("click", () => $("csvFileInp").click());
  $("csvFileInp").addEventListener("change", () => {
    const f = $("csvFileInp").files && $("csvFileInp").files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = candlesApi.parseOhlcvCsv(String(reader.result || ""), f.name.replace(/\.csv$/i, ""));
      if (!parsed.ok) {
        setStatus("btStatus", `❌ ${parsed.error}`, "err");
        return;
      }
      state.customBars = parsed.bars;
      state.customSymbol = parsed.symbol;
      state.customMeta = { detectedFormat: parsed.detectedFormat, hasSpread: parsed.hasSpread, avgSpread: parsed.avgSpread };
      const fmtMsg = parsed.detectedFormat === "mt5_bars"
        ? `MT5 Export Bars format detected${parsed.hasSpread ? ` (avg <SPREAD>: ${parsed.avgSpread} pts)` : ""}`
        : "Standard OHLCV CSV detected";
      setStatus("btStatus", `📂 Loaded ${parsed.bars.length.toLocaleString()} candles from ${f.name} — ${fmtMsg}. Running backtest...`, "ok");
      runLiveBacktest();
    };
    reader.readAsText(f);
  });

  $("exportXlsxBtn").addEventListener("click", () => {
    if (state.results.length) ledgerApi.downloadXlsx(state.strategy.name, state.results);
  });
  $("exportCsvBtn").addEventListener("click", () => {
    if (state.results.length) ledgerApi.downloadCsv(state.results);
  });

  // Modals
  const aiProvSel = $("aiProvSel");
  Object.values(aiApi.AI_PROVIDERS).forEach((p) => {
    const o = document.createElement("option");
    o.value = p.id; o.textContent = p.label; aiProvSel.appendChild(o);
  });
  const syncAiModal = () => {
    const spec = aiApi.AI_PROVIDERS[aiProvSel.value] || aiApi.AI_PROVIDERS.gemini;
    $("aiModelInp").value = state.aiConfig.provider === spec.id && state.aiConfig.model ? state.aiConfig.model : spec.defaultModel;
    $("aiDocsHint").innerHTML = spec.docsUrl ? `Get key: <a href="${spec.docsUrl}" target="_blank" rel="noopener" style="color:#fbbf24;">${spec.docsUrl}</a>` : "";
  };
  aiProvSel.addEventListener("change", syncAiModal);
  $("aiKeyBtn").addEventListener("click", () => {
    aiProvSel.value = state.aiConfig.provider || "gemini";
    $("aiKeyInp").value = state.aiConfig.apiKey || "";
    syncAiModal();
    $("aiModal").classList.add("show");
  });
  $("closeAiModal").addEventListener("click", () => $("aiModal").classList.remove("show"));
  $("saveAiBtn").addEventListener("click", () => {
    state.aiConfig = {
      provider: aiProvSel.value,
      model: $("aiModelInp").value.trim(),
      apiKey: $("aiKeyInp").value.trim()
    };
    localStorage.setItem(AI_KEY_STORAGE, JSON.stringify(state.aiConfig));
    $("aiModal").classList.remove("show");
    setStatus("extractStatus", `Saved ${aiApi.AI_PROVIDERS[state.aiConfig.provider].label} key locally.`, "ok");
  });
  $("clearAiBtn").addEventListener("click", () => {
    state.aiConfig = { provider: "gemini", model: "gemini-3.5-flash-lite", apiKey: "" };
    localStorage.removeItem(AI_KEY_STORAGE);
    $("aiKeyInp").value = "";
    $("aiModal").classList.remove("show");
  });

  $("proBtn").addEventListener("click", () => $("proModal").classList.add("show"));
  $("closeProModal").addEventListener("click", () => $("proModal").classList.remove("show"));
  $("closeProModal2").addEventListener("click", () => $("proModal").classList.remove("show"));

  $("guideBtn").addEventListener("click", () => $("guideModal").classList.add("show"));
  $("closeGuideModal").addEventListener("click", () => $("guideModal").classList.remove("show"));
  $("closeGuideModal2").addEventListener("click", () => $("guideModal").classList.remove("show"));

  $("themeToggleBtn").addEventListener("click", () => {
    const next = isDarkTheme() ? "light" : "dark";
    if (next === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem(THEME_STORAGE, next); } catch (_e) {}
    syncThemeButton();
    if (state.results.length) {
      const active = state.results[state.activeResultIdx] || state.results[0];
      $("eqSvgWrap").innerHTML = buildEquitySvg(active.equityCurve, Number($("balInp").value) || 5000);
    }
  });

  // Init
  syncThemeButton();
  if (ytParam) {
    $("ytUrlInput").value = ytParam;
    setStatus("extractStatus", `Imported from YouTube: ${titleParam || ytParam} — click ✨ Extract Strategy (needs BYOK key) or try a preset below!`, "ok");
  }
  renderPresetChips();
  renderStrategyCard();
})();
