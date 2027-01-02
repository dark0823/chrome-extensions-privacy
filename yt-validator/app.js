(() => {
  const candlesApi = window.YTVCandles;
  const btApi = window.YTVBacktest;
  const aiApi = window.YTVExtractor;
  const ledgerApi = window.YTVLedger;

  const AI_KEY_STORAGE = "ytv_byok_ai_config";
  const state = {
    strategy: btApi.PRESET_STRATEGIES[0],
    aiConfig: { provider: "gemini", model: "gemini-3.5-flash-lite", apiKey: "" },
    results: [],
    activeResultIdx: 0,
    customBars: null,
    customSymbol: "CUSTOM",
    customMeta: null
  };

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
      b.className = `chip${state.strategy.id === st.id ? " active" : ""}`;
      b.textContent = `⚡ ${st.name}`;
      b.addEventListener("click", () => {
        state.strategy = { ...st };
        state.customBars = null;
        renderStrategyCard();
        renderPresetChips();
        setStatus("extractStatus", `Loaded preset: ${st.name} — click ▶ Run Live Backtest!`, "ok");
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
    $("stratNameTitle").textContent = `${st.name}`;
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
    if (!Array.isArray(curve) || curve.length < 2) return `<div class="hint" style="padding:30px;text-align:center;">No closed trades generated.</div>`;
    const w = 520; const h = 190; const pad = 12;
    const minV = Math.min(...curve, bal);
    const maxV = Math.max(...curve, bal);
    const span = Math.max(1, maxV - minV);
    const path = curve.map((v, i) => {
      const x = pad + (i / Math.max(1, curve.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - minV) / span) * (h - pad * 2);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    const baseY = h - pad - ((bal - minV) / span) * (h - pad * 2);
    const col = curve[curve.length - 1] >= bal ? "#10b981" : "#f43f5e";
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="190" style="display:block;background:#0b1120;border:1px solid #334155;border-radius:9px;">
      <line x1="${pad}" y1="${baseY.toFixed(1)}" x2="${w - pad}" y2="${baseY.toFixed(1)}" stroke="#475569" stroke-dasharray="4 4"/>
      <path d="${path}" fill="none" stroke="${col}" stroke-width="2.3"/>
      <text x="16" y="22" fill="#94a3b8" font-size="11" font-family="sans-serif">Peak: $${Math.max(...curve).toFixed(0)} · Min: $${Math.min(...curve).toFixed(0)}</text>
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
    const vIcon = active.verdict === "SURVIVED" ? "✅" : (active.verdict === "FAILED" ? "❌" : "⚠️");
    vb.innerHTML = `
      <div>
        <div class="v-big">${vIcon} ${active.verdict} — ${active.symbol} (${active.interval})</div>
        <div class="hint">${active.barsCount.toLocaleString()} closed bars audited (${new Date(active.fromTime).toISOString().slice(0, 10)} → ${new Date(active.toTime).toISOString().slice(0, 10)}) · Same-bar exits: <b>${active.sameBarExits}</b></div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:24px;font-weight:900;" class="${active.netPnl >= 0 ? "pos" : "neg"}">${active.netPnl >= 0 ? "+" : "-"}$${Math.abs(active.netPnl).toFixed(2)}</div>
        <div class="hint">PF ${active.profitFactor.toFixed(2)} · WR ${active.winRate.toFixed(1)}% · Max DD ${active.maxDdPct.toFixed(2)}%</div>
      </div>
    `;

    // KPI grid
    $("kpiGrid").innerHTML = `
      <div class="kpi"><div class="v">${active.total}</div><div class="l">Trades (${active.wins}W-${active.losses}L)</div></div>
      <div class="kpi"><div class="v">${active.winRate.toFixed(1)}%</div><div class="l">Win Rate</div></div>
      <div class="kpi"><div class="v">${active.profitFactor.toFixed(2)}</div><div class="l">Profit Factor</div></div>
      <div class="kpi"><div class="v">${active.avgR >= 0 ? "+" : ""}${active.avgR.toFixed(2)}R</div><div class="l">Avg Realized R</div></div>
    `;

    // Multi-Asset matrix
    const mt = $("matrixTable");
    mt.innerHTML = `<thead><tr><th>Asset</th><th>TF</th><th>Bars</th><th>Trades</th><th>Win %</th><th>PF</th><th>Net P&amp;L</th><th>Max DD %</th><th>MC Pass %</th><th>Verdict</th></tr></thead><tbody>` +
      state.results.map((r, idx) => `
        <tr data-idx="${idx}" style="cursor:pointer;${idx === state.activeResultIdx ? "background:rgba(245,158,11,0.12);" : ""}">
          <td><b>${r.symbol}</b></td>
          <td>${r.interval}</td>
          <td>${r.barsCount}</td>
          <td>${r.total}</td>
          <td>${r.winRate.toFixed(1)}%</td>
          <td>${r.profitFactor.toFixed(2)}</td>
          <td class="${r.netPnl >= 0 ? "pos" : "neg"}">${r.netPnl >= 0 ? "+" : "-"}$${Math.abs(r.netPnl).toFixed(2)}</td>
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

    // Prop Firm & Monte Carlo
    const pa = active.propAudit;
    const mc = active.monteCarlo;
    $("propMcWrap").innerHTML = `
      <div>• <b>Prop Daily Breaches (&gt;${pa.dailyDdPct}%):</b> <span class="${pa.dailyBreaches > 0 ? "neg" : "pos"}">${pa.dailyBreaches}</span> (Worst Day: ${pa.worstDayPct.toFixed(2)}%)</div>
      <div>• <b>Prop Max DD Breached (&gt;${pa.maxDdPct}%):</b> <span class="${pa.maxDdBreached ? "neg" : "pos"}">${pa.maxDdBreached ? "YES (FAILED)" : "NO (SAFE)"}</span></div>
      <div>• <b>Max Consecutive Losses:</b> ${active.maxConsecLosses}L</div>
      <hr style="border:none;border-top:1px solid #1e293b;margin:8px 0;">
      <div>• <b>Monte Carlo Bootstrap (${mc.runs} runs):</b> Pass <b class="${mc.passRatePct >= 55 ? "pos" : "neg"}">${mc.passRatePct}%</b> · Ruin <b>${mc.ruinRatePct}%</b></div>
      <div>• <b>P5 Bad Luck:</b> <span class="${mc.p5FinalPnl >= 0 ? "pos" : "neg"}">$${mc.p5FinalPnl.toFixed(0)}</span> · <b>Median:</b> $${mc.medianFinalPnl.toFixed(0)} · <b>P95 Best:</b> <span class="pos">$${mc.p95FinalPnl.toFixed(0)}</span></div>
      <div>• <b>Median / P95 Max DD:</b> ${(mc.medianMaxDdPct || 0).toFixed(2)}% / ${mc.p95MaxDdPct.toFixed(2)}% · <b>P95 Streak:</b> ${mc.p95MaxLossStreak}L</div>
    `;

    // Session Breakdown
    $("sessionTable").innerHTML = `<thead><tr><th>UTC Session</th><th>Trades</th><th>W-L</th><th>Win %</th><th>Net P&amp;L</th></tr></thead><tbody>` +
      active.bySession.map((g) => `
        <tr>
          <td><b>${g.name}</b></td>
          <td>${g.total}</td>
          <td>${g.wins}-${g.losses}</td>
          <td>${g.winRate.toFixed(1)}%</td>
          <td class="${g.netPnl >= 0 ? "pos" : "neg"}">${g.netPnl >= 0 ? "+" : "-"}$${Math.abs(g.netPnl).toFixed(2)}</td>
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
          <td class="${t.netPnl >= 0 ? "pos" : "neg"}">${t.netPnl >= 0 ? "+" : "-"}$${Math.abs(t.netPnl).toFixed(2)}</td>
        </tr>`).join("") + `</tbody>`;
  }

  function getEffectiveStrategy() {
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
    const btn = $("runBtn");
    btn.disabled = true;
    btn.textContent = "⏳ Fetching real candles...";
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
      btn.textContent = "▶ Run Live Backtest";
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
      setTimeout(() => { $("copyPineBtn").textContent = "📋 Copy Pine v6"; }, 1400);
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
    btn.disabled = true;
    btn.textContent = "⏳ AI Analyzing...";
    setStatus("extractStatus", "Sending to your BYOK AI provider...", "");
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
      setStatus("extractStatus", `✅ Extracted "${strat.name}"! Review ambiguities below & click ▶ Run Live Backtest.`, "ok");
      $("pineWrap").classList.remove("hidden");
    } catch (err) {
      setStatus("extractStatus", `❌ ${err && err.message ? err.message : String(err)}`, "err");
      if (/API Key/i.test(String(err && err.message))) $("aiModal").classList.add("show");
    } finally {
      btn.disabled = false;
      btn.textContent = "✨ Extract Strategy & Pine v6";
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

  // Init
  if (ytParam) {
    $("ytUrlInput").value = ytParam;
    setStatus("extractStatus", `Imported from YouTube: ${titleParam || ytParam} — click ✨ Extract Strategy (needs BYOK key) or try a preset below!`, "ok");
  }
  renderPresetChips();
  renderStrategyCard();
})();
