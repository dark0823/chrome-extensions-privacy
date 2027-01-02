(() => {
  const core = window.QuietPDFCore;
  const aiApi = window.QuietPDFAI;
  const quota = window.QuietPDFQuota;

  const THEME_KEY = "qpdf_theme";
  const AI_KEY = "qpdf_byok_ai";
  const VAULT_KEY = "qpdf_sig_vault";
  const LICENSE_KEY = "qpdf_pro_license";
  const CUSTOM_LANGS_KEY = "qpdf_custom_langs";
  const LAST_LANG_KEY = "qpdf_ai_lang";
  const GUMROAD_PRODUCT_ID = "jhdp7m4OKWzRNOWAqf0ytg==";

  const BUILTIN_AI_LANGS = [
    { value: "English", label: "English" },
    { value: "Chinese Simplified (简体中文)", label: "Chinese Simplified (简体中文)" },
    { value: "Chinese Traditional (繁體中文)", label: "Chinese Traditional (繁體中文)" },
    { value: "Bahasa Melayu", label: "Bahasa Melayu" },
    { value: "Bahasa Indonesia", label: "Bahasa Indonesia" },
    { value: "Japanese (日本語)", label: "Japanese (日本語)" },
    { value: "Korean (한국어)", label: "Korean (한국어)" },
    { value: "Thai (ภาษาไทย)", label: "Thai (ภาษาไทย)" },
    { value: "Vietnamese (Tiếng Việt)", label: "Vietnamese (Tiếng Việt)" },
    { value: "Tamil (தமிழ்)", label: "Tamil (தமிழ்)" },
    { value: "Tagalog / Filipino", label: "Tagalog / Filipino" },
    { value: "Spanish (Español)", label: "Spanish (Español)" },
    { value: "French (Français)", label: "French (Français)" },
    { value: "German (Deutsch)", label: "German (Deutsch)" },
    { value: "Portuguese (Português)", label: "Portuguese (Português)" },
    { value: "Italian (Italiano)", label: "Italian (Italiano)" },
    { value: "Arabic (العربية)", label: "Arabic (العربية)" },
    { value: "Hindi (हिन्दी)", label: "Hindi (हिन्दी)" },
    { value: "Russian (Русский)", label: "Russian (Русский)" },
    { value: "Turkish (Türkçe)", label: "Turkish (Türkçe)" }
  ];

  const state = {
    files: new Map(),         // fileId -> { id, name, bytes, pdfDoc, numPages }
    pageSpecs: [],            // [{ id, fileId, pageIndex, rotation, isBlank?, width?, height? }]
    overlaysByPageId: {},     // spec.id -> [overlay]
    primaryFileId: null,
    activeTab: "edit",
    activeVaultSig: null,
    redactPage: 1,
    redactBoxes: {},          // pageNum -> [{ xPct, yPct, wPct, hPct }]
    readerPage: 1,
    readerMode: "light",
    lastAiCsv: "",
    aiConfig: { provider: "gemini", model: "gemini-3.5-flash-lite", apiKey: "" },
    license: { isPro: false, key: "", email: "", uses: 0, verifiedAt: 0 }
  };

  try {
    const savedAi = JSON.parse(localStorage.getItem(AI_KEY) || "null");
    if (savedAi && typeof savedAi === "object") state.aiConfig = { ...state.aiConfig, ...savedAi };
  } catch (_e) {}
  try {
    const savedLic = JSON.parse(localStorage.getItem(LICENSE_KEY) || "null");
    if (savedLic && savedLic.isPro && savedLic.key) state.license = { ...state.license, ...savedLic };
  } catch (_e) {}

  const $ = (id) => document.getElementById(id);

  function setStatus(id, msg, kind) {
    const el = $(id);
    if (!el) return;
    el.textContent = msg || "";
    el.className = `status-msg${kind ? ` ${kind}` : ""}`;
  }

  function isDark() {
    return document.documentElement.getAttribute("data-theme") === "dark";
  }

  function syncThemeBtn() {
    const d = isDark();
    $("themeToggleLabel").textContent = d ? "Light" : "Dark";
    const svg = $("themeToggleBtn").querySelector("svg");
    if (svg) {
      svg.innerHTML = d
        ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
        : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
    }
  }

  function isPro() {
    return Boolean(state.license && state.license.isPro && state.license.key);
  }

  function maskKey(k) {
    const s = String(k || "");
    if (s.length <= 8) return "••••";
    return `${s.slice(0, 4)}••••${s.slice(-4)}`;
  }

  function syncProUI() {
    const pro = isPro();
    const qs = quota.getStatus(pro);
    const btn = $("proBtn");
    const qp = $("quotaPill");
    if (btn) {
      btn.textContent = pro ? "PRO · Unlimited" : "Pro · $14.90";
      btn.className = pro ? "badge badge-pro" : "badge badge-free";
    }
    if (qp) {
      qp.classList.toggle("hidden", pro);
      qp.textContent = `${qs.remaining} / ${qs.limit} Free`;
      if (qs.remaining <= 0) qp.className = "badge badge-red hide-sm";
      else if (qs.remaining <= 5) qp.className = "badge badge-amber hide-sm";
      else qp.className = "badge badge-green hide-sm";
    }
    const freeBox = $("proFreeBox");
    const activeBox = $("proActiveBox");
    if (freeBox) freeBox.classList.toggle("hidden", pro);
    if (activeBox) activeBox.classList.toggle("hidden", !pro);
    if (pro) {
      if ($("proEmailLabel")) $("proEmailLabel").textContent = state.license.email || "";
      if ($("proKeyMask")) $("proKeyMask").textContent = `Key: ${maskKey(state.license.key)}`;
    }
    document.querySelectorAll(".pro-tag").forEach((el) => el.classList.add("hidden"));
  }

  function requireQuotaOrPro(actionLabel) {
    if (isPro()) return true;
    if (quota.canConsume(false)) return true;
    setStatus(
      "proStatus",
      `You've used all ${quota.FREE_USE_LIMIT} free exports (${actionLabel}). Unlock unlimited lifetime access for $14.90 (one-time).`,
      "err"
    );
    $("proModal").classList.add("show");
    return false;
  }

  async function consumeQuota() {
    if (isPro()) return;
    await quota.consumeOne(false);
    syncProUI();
  }

  async function verifyGumroadLicense(rawKey, incrementUses = true) {
    const key = String(rawKey || "").trim();
    if (!key) return { ok: false, error: "Please enter a Gumroad license key first." };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    try {
      const body = new URLSearchParams({
        product_id: GUMROAD_PRODUCT_ID,
        license_key: key,
        increment_uses_count: incrementUses ? "true" : "false"
      });
      const resp = await fetch("https://api.gumroad.com/v2/licenses/verify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: ctrl.signal
      });
      const json = await resp.json().catch(() => null);
      if (!json || json.success !== true) {
        return { ok: false, error: (json && json.message) || `Invalid license key (${resp.status}).` };
      }
      const purchase = json.purchase || {};
      if (purchase.refunded || purchase.chargebacked || purchase.disputed) {
        return { ok: false, error: "This license key has been refunded, disputed, or revoked." };
      }
      const lic = { isPro: true, key, email: purchase.email || "", uses: json.uses || 1, verifiedAt: Date.now() };
      state.license = lic;
      try { localStorage.setItem(LICENSE_KEY, JSON.stringify(lic)); } catch (_e) {}
      syncProUI();
      return { ok: true, license: lic };
    } catch (err) {
      return {
        ok: false,
        error: err && err.name === "AbortError"
          ? "License verification timed out after 25s. Please try again."
          : `Network error verifying license: ${err && err.message ? err.message : String(err)}`
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function getPrimaryFile() {
    if (!state.primaryFileId) return null;
    return state.files.get(state.primaryFileId) || null;
  }

  function renderFilePills() {
    const wrap = $("filePills");
    wrap.innerHTML = "";
    for (const f of state.files.values()) {
      const pill = document.createElement("span");
      pill.className = "file-pill";
      pill.innerHTML = `<b>${f.name.replace(/</g, "&lt;")}</b> <span>${f.numPages}p · ${core.formatBytes(f.bytes.byteLength)}</span>`;
      const rm = document.createElement("button");
      rm.type = "button"; rm.textContent = "×"; rm.title = "Remove PDF";
      rm.addEventListener("click", () => {
        state.files.delete(f.id);
        state.pageSpecs = state.pageSpecs.filter((s) => s.fileId !== f.id);
        if (state.primaryFileId === f.id) {
          const next = state.files.keys().next();
          state.primaryFileId = next.done ? null : next.value;
          state.redactPage = 1; state.readerPage = 1; state.redactBoxes = {};
        }
        renderAllViews();
      });
      pill.appendChild(rm);
      wrap.appendChild(pill);
    }
  }

  async function addPdfBytes(name, uint8Bytes) {
    const loaded = await core.loadPdfDocument(uint8Bytes);
    const id = `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    state.files.set(id, { id, name, bytes: loaded.bytes, pdfDoc: loaded.pdfDoc, numPages: loaded.numPages });
    for (let i = 0; i < loaded.numPages; i += 1) {
      state.pageSpecs.push({ id: `${id}_${i}_${Math.random().toString(36).slice(2, 5)}`, fileId: id, pageIndex: i, rotation: 0 });
    }
    if (!state.primaryFileId) state.primaryFileId = id;
    renderAllViews();
    return loaded;
  }

  async function handlePdfFiles(fileList) {
    const arr = Array.from(fileList || []).filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (!arr.length) return;
    setStatus("globalStatus", `Loading ${arr.length} PDF(s) locally...`, "");
    try {
      for (const f of arr) {
        await addPdfBytes(f.name, new Uint8Array(await f.arrayBuffer()));
      }
      setStatus("globalStatus", `Loaded ${arr.length} PDF(s) offline — 0 bytes uploaded.`, "ok");
    } catch (err) {
      setStatus("globalStatus", `Failed to load PDF: ${err && err.message ? err.message : String(err)}`, "err");
    }
  }

  // --- ORGANIZE ---
  let dragIdx = -1;
  async function renderOrganize() {
    const grid = $("thumbGrid");
    const empty = $("orgEmpty");
    grid.innerHTML = "";
    if (!state.pageSpecs.length) { empty.classList.remove("hidden"); return; }
    empty.classList.add("hidden");

    for (let idx = 0; idx < state.pageSpecs.length; idx += 1) {
      const spec = state.pageSpecs[idx];
      const file = spec.fileId ? state.files.get(spec.fileId) : null;

      const card = document.createElement("div");
      card.className = "thumb-card"; card.draggable = true; card.dataset.idx = String(idx);
      card.addEventListener("dragstart", () => { dragIdx = idx; card.classList.add("dragging"); });
      card.addEventListener("dragend", () => { dragIdx = -1; card.classList.remove("dragging"); });
      card.addEventListener("dragover", (e) => { e.preventDefault(); card.classList.add("drag-over"); });
      card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
      card.addEventListener("drop", (e) => {
        e.preventDefault(); card.classList.remove("drag-over");
        if (dragIdx < 0 || dragIdx === idx) return;
        const [moved] = state.pageSpecs.splice(dragIdx, 1);
        state.pageSpecs.splice(idx, 0, moved);
        renderOrganize();
      });

      const frame = document.createElement("div"); frame.className = "thumb-frame";
      const cv = document.createElement("canvas"); frame.appendChild(cv); card.appendChild(frame);
      const meta = document.createElement("div"); meta.className = "thumb-meta";
      meta.innerHTML = `<b style="color:var(--strong);">Page ${idx + 1}${spec.isBlank ? " (Blank)" : ""}</b><span>${spec.rotation || 0}°</span>`;
      card.appendChild(meta);

      const acts = document.createElement("div"); acts.className = "thumb-actions";
      const mkBtn = (label, title, fn) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn btn-slate btn-xs"; b.textContent = label; b.title = title;
        b.addEventListener("click", fn); return b;
      };
      acts.appendChild(mkBtn("←", "Move left", () => { if (idx > 0) { const [m] = state.pageSpecs.splice(idx, 1); state.pageSpecs.splice(idx - 1, 0, m); renderOrganize(); } }));
      acts.appendChild(mkBtn("↻", "Rotate 90°", () => { spec.rotation = ((spec.rotation || 0) + 90) % 360; renderOrganize(); }));
      acts.appendChild(mkBtn("→", "Move right", () => { if (idx < state.pageSpecs.length - 1) { const [m] = state.pageSpecs.splice(idx, 1); state.pageSpecs.splice(idx + 1, 0, m); renderOrganize(); } }));
      acts.appendChild(mkBtn("×", "Delete page", () => { state.pageSpecs.splice(idx, 1); renderOrganize(); }));
      card.appendChild(acts); grid.appendChild(card);

      if (spec.isBlank) {
        cv.width = 160; cv.height = 220;
        const c = cv.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, 160, 220);
      } else if (file && file.pdfDoc) {
        core.renderPageToCanvas(file.pdfDoc, spec.pageIndex + 1, cv, 0.36, spec.rotation || 0).catch(() => {});
      }
    }
  }

  // --- REDACT & WATERMARK ---
  async function renderRedactPage() {
    const pf = getPrimaryFile();
    if (!pf) { $("redactEmpty").classList.remove("hidden"); $("redactStage").classList.add("hidden"); return; }
    $("redactEmpty").classList.add("hidden"); $("redactStage").classList.remove("hidden");
    state.redactPage = Math.max(1, Math.min(pf.numPages, state.redactPage));
    $("redactPageLabel").textContent = `Page ${state.redactPage} / ${pf.numPages}`;
    await core.renderPageToCanvas(pf.pdfDoc, state.redactPage, $("redactCanvas"), 1.15);
    renderRedactOverlays();
  }

  function renderRedactOverlays(previewRect) {
    const layer = $("redactOverlayLayer"); layer.innerHTML = "";
    const list = state.redactBoxes[state.redactPage] || [];
    $("redactCount").textContent = String(Object.values(state.redactBoxes).reduce((s, a) => s + a.length, 0));
    for (const b of list) {
      const el = document.createElement("div"); el.className = "redact-rect";
      el.style.left = `${(b.xPct * 100).toFixed(2)}%`; el.style.top = `${(b.yPct * 100).toFixed(2)}%`;
      el.style.width = `${(b.wPct * 100).toFixed(2)}%`; el.style.height = `${(b.hPct * 100).toFixed(2)}%`;
      layer.appendChild(el);
    }
    if (previewRect && previewRect.wPct > 0.005 && previewRect.hPct > 0.005) {
      const pv = document.createElement("div"); pv.className = "redact-preview";
      pv.style.left = `${(previewRect.xPct * 100).toFixed(2)}%`; pv.style.top = `${(previewRect.yPct * 100).toFixed(2)}%`;
      pv.style.width = `${(previewRect.wPct * 100).toFixed(2)}%`; pv.style.height = `${(previewRect.hPct * 100).toFixed(2)}%`;
      layer.appendChild(pv);
    }
  }

  // --- QUIET READER ---
  async function renderReaderPage() {
    const pf = getPrimaryFile();
    if (!pf) { $("readerEmpty").classList.remove("hidden"); $("readerStage").classList.add("hidden"); return; }
    $("readerEmpty").classList.add("hidden"); $("readerStage").classList.remove("hidden");
    state.readerPage = Math.max(1, Math.min(pf.numPages, state.readerPage));
    $("readerPageLabel").textContent = `Page ${state.readerPage} / ${pf.numPages}`;
    await core.renderPageToCanvas(pf.pdfDoc, state.readerPage, $("readerCanvas"), Number($("readerZoomSel").value) || 1.15);
  }

  // --- SEJDA-STYLE ALL-IN-ONE EDITOR ---
  const editor = window.QuietPDFSejdaEditor.createEditor({
    state,
    VAULT_KEY,
    setStatus,
    isPro,
    onPagesChanged: () => renderOrganize(),
    onApplyChanges: async () => {
      if (!state.pageSpecs.length) { setStatus("editStatus", "Load a PDF first.", "err"); return; }
      if (!requireQuotaOrPro("Apply changes & export")) return;
      try {
        setStatus("editStatus", "Applying edits, vector marks, Unicode text & signatures locally...", "");
        const bytes = await core.buildEditedPdf(state.files, state.pageSpecs, state.overlaysByPageId);
        const pf = getPrimaryFile();
        core.downloadBytes(bytes, `edited_${pf ? pf.name : "document.pdf"}`);
        await consumeQuota();
        const qs = quota.getStatus(isPro());
        setStatus(
          "editStatus",
          `Exported edited PDF (${core.formatBytes(bytes.byteLength)}, ${state.pageSpecs.length}p)` + (isPro() ? " · PRO Unlimited." : ` · ${qs.remaining} free use(s) left.`),
          "ok"
        );
      } catch (err) {
        setStatus("editStatus", `Export failed: ${err && err.message ? err.message : String(err)}`, "err");
      }
    }
  });

  function renderAllViews() {
    renderFilePills();
    if (state.activeTab === "edit") editor.renderAll();
    else editor.syncApplyBar();
    if (state.activeTab === "organize") renderOrganize();
    if (state.activeTab === "redact") renderRedactPage();
    if (state.activeTab === "reader") renderReaderPage();
  }

  // --- EVENTS ---
  $("themeToggleBtn").addEventListener("click", () => {
    const next = isDark() ? "light" : "dark";
    if (next === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem(THEME_KEY, next); } catch (_e) {}
    syncThemeBtn();
  });

  document.querySelectorAll(".seg-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      state.activeTab = tab;
      document.querySelectorAll(".seg-tab").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${tab}`));
      renderAllViews();
    });
  });

  $("browsePdfBtn").addEventListener("click", () => $("pdfFileInp").click());
  $("pdfFileInp").addEventListener("change", () => { handlePdfFiles($("pdfFileInp").files); $("pdfFileInp").value = ""; });
  const dz = $("pdfDropzone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("drag"); handlePdfFiles(e.dataTransfer.files); });

  $("samplePdfBtn").addEventListener("click", async () => {
    setStatus("globalStatus", "Generating 3-page sample PDF locally...", "");
    const bytes = await core.generateSamplePdfBytes();
    await addPdfBytes("QuietPDF_Sample_Invoice.pdf", bytes);
    setStatus("globalStatus", "Sample 3-page PDF ready — click any text line to edit inline, sign, highlight, or draw!", "ok");
  });

  $("exportOrgBtn").addEventListener("click", async () => {
    if (!state.pageSpecs.length) { setStatus("orgStatus", "Load a PDF first.", "err"); return; }
    if (!requireQuotaOrPro("Organize & export")) return;
    const indices = core.parsePageRanges($("splitRangeInp").value.trim(), state.pageSpecs.length);
    const chosen = indices.map((n) => state.pageSpecs[n - 1]).filter(Boolean);
    const bytes = await core.buildEditedPdf(state.files, chosen, state.overlaysByPageId);
    core.downloadBytes(bytes, "quietpdf_organized.pdf");
    await consumeQuota();
    setStatus("orgStatus", `Exported ${chosen.length} page(s) (${core.formatBytes(bytes.byteLength)}) locally.`, "ok");
  });

  // Redact drag drawing
  let rdStart = null;
  const rdCanvas = $("redactCanvas");
  rdCanvas.addEventListener("pointerdown", (e) => {
    const r = rdCanvas.getBoundingClientRect();
    rdStart = { xPct: (e.clientX - r.left) / r.width, yPct: (e.clientY - r.top) / r.height };
    rdCanvas.setPointerCapture(e.pointerId);
  });
  rdCanvas.addEventListener("pointermove", (e) => {
    if (!rdStart) return;
    const r = rdCanvas.getBoundingClientRect();
    const cx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const cy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    renderRedactOverlays({ xPct: Math.min(rdStart.xPct, cx), yPct: Math.min(rdStart.yPct, cy), wPct: Math.abs(cx - rdStart.xPct), hPct: Math.abs(cy - rdStart.yPct) });
  });
  rdCanvas.addEventListener("pointerup", (e) => {
    if (!rdStart) return;
    const r = rdCanvas.getBoundingClientRect();
    const cx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const cy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    const box = { xPct: Math.min(rdStart.xPct, cx), yPct: Math.min(rdStart.yPct, cy), wPct: Math.abs(cx - rdStart.xPct), hPct: Math.abs(cy - rdStart.yPct) };
    rdStart = null;
    if (box.wPct > 0.01 && box.hPct > 0.01) {
      if (!state.redactBoxes[state.redactPage]) state.redactBoxes[state.redactPage] = [];
      state.redactBoxes[state.redactPage].push(box);
      setStatus("redactStatus", `Added permanent redaction box on Page ${state.redactPage}.`, "ok");
    }
    renderRedactOverlays();
  });
  $("redactPrevBtn").addEventListener("click", () => { state.redactPage -= 1; renderRedactPage(); });
  $("redactNextBtn").addEventListener("click", () => { state.redactPage += 1; renderRedactPage(); });
  $("redactUndoBtn").addEventListener("click", () => { (state.redactBoxes[state.redactPage] || []).pop(); renderRedactOverlays(); });
  $("redactClearBtn").addEventListener("click", () => { state.redactBoxes[state.redactPage] = []; renderRedactOverlays(); });
  $("exportRedactBtn").addEventListener("click", async () => {
    const pf = getPrimaryFile();
    if (!pf) { setStatus("redactStatus", "Load a PDF first.", "err"); return; }
    if (!requireQuotaOrPro("Redact & watermark export")) return;
    const hasBoxes = Object.values(state.redactBoxes).some((a) => Array.isArray(a) && a.length > 0);
    setStatus("redactStatus", hasBoxes ? "Permanently rasterizing redacted pages locally..." : "Applying watermark locally...", "");
    const wmCfg = { text: $("wmTextInp").value.trim(), opacity: Number($("wmOpacityInp").value) || 0.16, size: Number($("wmSizeInp").value) || 48 };
    const bytes = await core.buildRedactedAndWatermarkedPdf(pf.pdfDoc, pf.bytes, state.redactBoxes, wmCfg);
    core.downloadBytes(bytes, `${hasBoxes ? "redacted" : "watermarked"}_${pf.name}`);
    await consumeQuota();
    setStatus("redactStatus", hasBoxes ? `Exported permanently redacted PDF (${core.formatBytes(bytes.byteLength)}) — text layer destroyed.` : `Exported watermarked PDF (${core.formatBytes(bytes.byteLength)}).`, "ok");
  });

  // Compress & Convert
  $("compressPdfBtn").addEventListener("click", async () => {
    const pf = getPrimaryFile();
    if (!pf) { setStatus("compStatus", "Load a PDF first.", "err"); return; }
    if (!requireQuotaOrPro("Local PDF Compression")) return;
    const [qStr, sStr] = $("compPresetSel").value.split("|");
    setStatus("compStatus", "Compressing pages locally...", "");
    const res = await core.compressPdfLocally(pf.pdfDoc, pf.bytes.byteLength, Number(qStr), Number(sStr), (pct, p, tot) => {
      setStatus("compStatus", `Compressing page ${p}/${tot} (${pct}%)...`, "");
    });
    const box = $("compResult"); box.classList.remove("hidden");
    box.textContent = `${core.formatBytes(res.origSize)} → ${core.formatBytes(res.newSize)} · ${res.savedPct >= 0 ? `Saved ${res.savedPct}%` : `Rasterized (+${Math.abs(res.savedPct)}%)`}`;
    core.downloadBytes(res.bytes, `compressed_${pf.name}`);
    await consumeQuota();
    setStatus("compStatus", "Compression complete — downloaded locally.", "ok");
  });
  $("imgToPdfBtn").addEventListener("click", () => $("imgToPdfInp").click());
  $("imgToPdfInp").addEventListener("change", async () => {
    const files = Array.from($("imgToPdfInp").files || []);
    if (!files.length) return;
    if (!requireQuotaOrPro("Images → PDF")) { $("imgToPdfInp").value = ""; return; }
    const items = [];
    for (const f of files) items.push({ name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
    const bytes = await core.imagesToPdf(items);
    core.downloadBytes(bytes, "images_combined.pdf");
    await consumeQuota();
    setStatus("imgToPdfStatus", `Created PDF from ${items.length} image(s) (${core.formatBytes(bytes.byteLength)}).`, "ok");
    $("imgToPdfInp").value = "";
  });
  $("pdfToImgBtn").addEventListener("click", async () => {
    const pf = getPrimaryFile();
    if (!pf) { setStatus("compStatus", "Load a PDF first.", "err"); return; }
    if (!requireQuotaOrPro("PDF → Images")) return;
    const fmt = $("imgExportFmt").value;
    const nums = core.parsePageRanges($("imgExportRange").value, pf.numPages);
    setStatus("compStatus", `Rendering ${nums.length} page(s) at 2× resolution...`, "");
    const imgs = await core.exportPagesAsImages(pf.pdfDoc, nums, fmt, 0.92, 2.0);
    const grid = $("imgExportGrid"); grid.innerHTML = "";
    for (const it of imgs) {
      const card = document.createElement("div"); card.className = "img-export-card";
      card.innerHTML = `<img src="${it.blobUrl}" alt="Page ${it.pageNum}"><a class="btn btn-slate btn-xs" href="${it.blobUrl}" download="${it.filename}">Page ${it.pageNum}</a>`;
      grid.appendChild(card);
    }
    await consumeQuota();
    setStatus("compStatus", `Rendered ${imgs.length} image(s) — click any card button to download.`, "ok");
  });

  // Quiet Reader
  document.querySelectorAll("#readerModeSeg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.readerMode = b.dataset.mode;
      document.querySelectorAll("#readerModeSeg button").forEach((x) => x.classList.toggle("active", x === b));
      $("readerStage").className = `canvas-stage reader-${state.readerMode}${getPrimaryFile() ? "" : " hidden"}`;
    });
  });
  $("readerPrevBtn").addEventListener("click", () => { state.readerPage -= 1; renderReaderPage(); });
  $("readerNextBtn").addEventListener("click", () => { state.readerPage += 1; renderReaderPage(); });
  $("readerZoomSel").addEventListener("change", () => renderReaderPage());
  window.addEventListener("keydown", (e) => {
    if (state.activeTab !== "reader" || !getPrimaryFile()) return;
    if (e.key === "ArrowLeft") { state.readerPage -= 1; renderReaderPage(); }
    if (e.key === "ArrowRight") { state.readerPage += 1; renderReaderPage(); }
  });

  // --- AI Studio Custom Language Builder (20 built-in + user-defined) ---
  function loadCustomLangs() {
    try {
      const arr = JSON.parse(localStorage.getItem(CUSTOM_LANGS_KEY) || "[]");
      return Array.isArray(arr) ? arr.filter((s) => typeof s === "string" && s.trim()) : [];
    } catch (_e) { return []; }
  }
  function saveCustomLangs(arr) {
    try { localStorage.setItem(CUSTOM_LANGS_KEY, JSON.stringify(arr.slice(0, 30))); } catch (_e) {}
  }
  function renderAiLangSelect(forceSelectedValue = "") {
    const sel = $("aiLangSel");
    const chips = $("customLangChips");
    if (!sel) return;
    const custom = loadCustomLangs();
    let savedSel = forceSelectedValue || sel.value || "";
    if (!savedSel) {
      try { savedSel = localStorage.getItem(LAST_LANG_KEY) || ""; } catch (_e) {}
    }
    if (!savedSel) savedSel = "Chinese Simplified (简体中文)";

    sel.innerHTML = "";
    if (custom.length) {
      const ogC = document.createElement("optgroup");
      ogC.label = "Custom Languages";
      custom.forEach((lang) => {
        const o = document.createElement("option");
        o.value = lang; o.textContent = lang; ogC.appendChild(o);
      });
      sel.appendChild(ogC);
    }
    const ogB = document.createElement("optgroup");
    ogB.label = "Built-in Languages (20)";
    BUILTIN_AI_LANGS.forEach((it) => {
      const o = document.createElement("option");
      o.value = it.value; o.textContent = it.label; ogB.appendChild(o);
    });
    sel.appendChild(ogB);

    const allVals = [...custom, ...BUILTIN_AI_LANGS.map((x) => x.value)];
    sel.value = allVals.includes(savedSel) ? savedSel : "Chinese Simplified (简体中文)";
    try { localStorage.setItem(LAST_LANG_KEY, sel.value); } catch (_e) {}

    if (chips) {
      chips.innerHTML = "";
      custom.forEach((lang) => {
        const pill = document.createElement("span");
        pill.className = "file-pill";
        pill.style.padding = "2px 8px";
        pill.style.fontSize = "11px";
        pill.textContent = lang;
        const del = document.createElement("button");
        del.type = "button"; del.textContent = "×"; del.title = `Remove ${lang}`;
        del.style.marginLeft = "5px";
        del.addEventListener("click", () => {
          const next = loadCustomLangs().filter((x) => x !== lang);
          saveCustomLangs(next);
          renderAiLangSelect(sel.value === lang ? "Chinese Simplified (简体中文)" : sel.value);
        });
        pill.appendChild(del);
        chips.appendChild(pill);
      });
    }
  }
  function addCustomLang() {
    const inp = $("customLangInp");
    const raw = String(inp.value || "").trim().replace(/\s+/g, " ");
    if (!raw) return;
    const custom = loadCustomLangs();
    const existsBuiltin = BUILTIN_AI_LANGS.some((x) => x.value.toLowerCase() === raw.toLowerCase() || x.label.toLowerCase() === raw.toLowerCase());
    const existsCustom = custom.some((x) => x.toLowerCase() === raw.toLowerCase());
    if (!existsBuiltin && !existsCustom) {
      custom.unshift(raw);
      saveCustomLangs(custom);
    }
    inp.value = "";
    renderAiLangSelect(raw);
    setStatus("aiStatus", `Language "${raw}" ready & saved locally.`, "ok");
  }
  $("addCustomLangBtn").addEventListener("click", addCustomLang);
  $("customLangInp").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addCustomLang(); }
  });
  $("aiLangSel").addEventListener("change", () => {
    try { localStorage.setItem(LAST_LANG_KEY, $("aiLangSel").value); } catch (_e) {}
  });

  // AI Studio (Opt-in BYOK — also included in 50 Free Uses!)
  async function execAi(task) {
    const pf = getPrimaryFile();
    if (!pf) { setStatus("aiStatus", "Load a PDF first.", "err"); return; }
    if (!requireQuotaOrPro("BYOK AI Studio")) return;
    if (!state.aiConfig.apiKey) { $("aiModal").classList.add("show"); setStatus("aiStatus", "Add your BYOK AI API Key first.", "err"); return; }
    if (task === "qa" && !$("aiQuestionInp").value.trim()) { setStatus("aiStatus", "Type a question first.", "err"); return; }
    setStatus("aiStatus", "Extracting text locally & calling your chosen AI provider...", "");
    try {
      const pagesText = await core.extractAllPagesText(pf.pdfDoc);
      const res = await aiApi.runPdfAiTask(state.aiConfig, { task, pagesText, question: $("aiQuestionInp").value.trim(), targetLang: $("aiLangSel").value });
      $("aiOutWrap").classList.remove("hidden"); $("aiOutput").textContent = res.text;
      const isCsv = task === "invoice_csv";
      state.lastAiCsv = isCsv ? res.text.replace(/^```(?:csv)?\s*/i, "").replace(/```$/i, "").trim() : "";
      $("aiDownloadCsvBtn").classList.toggle("hidden", !isCsv);
      await consumeQuota();
      setStatus("aiStatus", `Done via ${res.provider}.`, "ok");
    } catch (err) {
      setStatus("aiStatus", err && err.message ? err.message : String(err), "err");
    }
  }
  $("aiSumBtn").addEventListener("click", () => execAi("summarize"));
  $("aiQaBtn").addEventListener("click", () => execAi("qa"));
  $("aiTransBtn").addEventListener("click", () => execAi("translate"));
  $("aiCsvBtn").addEventListener("click", () => execAi("invoice_csv"));
  $("aiCopyBtn").addEventListener("click", () => navigator.clipboard.writeText($("aiOutput").textContent).then(() => { $("aiCopyBtn").textContent = "Copied ✓"; setTimeout(() => { $("aiCopyBtn").textContent = "Copy Output"; }, 1400); }));
  $("aiDownloadCsvBtn").addEventListener("click", () => { if (state.lastAiCsv) core.downloadBytes("\uFEFF" + state.lastAiCsv, "quietpdf_invoice.csv", "text/csv;charset=utf-8;"); });

  // Modals
  const provSel = $("aiProvSel");
  Object.values(aiApi.AI_PROVIDERS).forEach((p) => { const o = document.createElement("option"); o.value = p.id; o.textContent = p.label; provSel.appendChild(o); });
  const syncAiModal = () => {
    const spec = aiApi.AI_PROVIDERS[provSel.value] || aiApi.AI_PROVIDERS.gemini;
    $("aiModelInp").value = state.aiConfig.provider === spec.id && state.aiConfig.model ? state.aiConfig.model : spec.defaultModel;
    $("aiDocsHint").innerHTML = spec.docsUrl ? `Get key: <a href="${spec.docsUrl}" target="_blank" rel="noopener" style="color:var(--accent);">${spec.docsUrl}</a>` : "";
  };
  provSel.addEventListener("change", syncAiModal);
  $("aiKeyBtn").addEventListener("click", () => { provSel.value = state.aiConfig.provider || "gemini"; $("aiKeyInp").value = state.aiConfig.apiKey || ""; syncAiModal(); $("aiModal").classList.add("show"); });
  $("closeAiModal").addEventListener("click", () => $("aiModal").classList.remove("show"));
  $("saveAiBtn").addEventListener("click", () => { state.aiConfig = { provider: provSel.value, model: $("aiModelInp").value.trim(), apiKey: $("aiKeyInp").value.trim() }; localStorage.setItem(AI_KEY, JSON.stringify(state.aiConfig)); $("aiModal").classList.remove("show"); });
  $("clearAiBtn").addEventListener("click", () => { state.aiConfig = { provider: "gemini", model: "gemini-3.5-flash-lite", apiKey: "" }; localStorage.removeItem(AI_KEY); $("aiKeyInp").value = ""; $("aiModal").classList.remove("show"); });

  $("proBtn").addEventListener("click", () => { setStatus("proStatus", "", ""); syncProUI(); $("proModal").classList.add("show"); });
  $("closeProModal").addEventListener("click", () => $("proModal").classList.remove("show"));
  $("unlockProBtn").addEventListener("click", async () => {
    const btn = $("unlockProBtn");
    btn.disabled = true; btn.textContent = "Verifying...";
    setStatus("proStatus", "Checking license key with Gumroad...", "");
    try {
      const res = await verifyGumroadLicense($("proKeyInp").value.trim(), true);
      if (res.ok) { $("proKeyInp").value = ""; setStatus("proStatus", "QuietPDF Studio Pro unlocked permanently! Unlimited uses active.", "ok"); }
      else setStatus("proStatus", res.error || "License verification failed.", "err");
    } finally { btn.disabled = false; btn.textContent = "Unlock Pro"; }
  });
  $("reverifyProBtn").addEventListener("click", async () => {
    const btn = $("reverifyProBtn"); btn.disabled = true;
    setStatus("proStatus", "Re-verifying license key...", "");
    try {
      const res = await verifyGumroadLicense(state.license.key, false);
      setStatus("proStatus", res.ok ? "License key verified and active ✓" : (res.error || "Could not verify."), res.ok ? "ok" : "err");
    } finally { btn.disabled = false; }
  });
  $("resetProBtn").addEventListener("click", () => {
    state.license = { isPro: false, key: "", email: "", uses: 0, verifiedAt: 0 };
    try { localStorage.removeItem(LICENSE_KEY); } catch (_e) {}
    syncProUI();
    setStatus("proStatus", "License cleared on this browser. Switched back to Free quota mode.", "");
  });

  // Init
  syncThemeBtn();
  renderAiLangSelect();
  quota.init().then(() => syncProUI());
})();
