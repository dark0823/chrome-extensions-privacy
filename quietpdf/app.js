(() => {
  const core = window.QuietPDFCore;
  const aiApi = window.QuietPDFAI;

  const THEME_KEY = "qpdf_theme";
  const AI_KEY = "qpdf_byok_ai";
  const VAULT_KEY = "qpdf_sig_vault";
  const LICENSE_KEY = "qpdf_pro_license";
  const GUMROAD_PRODUCT_ID = "jhdp7m4OKWzRNOWAqf0ytg==";
  const FREE_MAX_FILES = 3;
  const FREE_MAX_VAULT = 1;

  const state = {
    files: new Map(),      // fileId -> { id, name, bytes, pdfDoc, numPages }
    pageSpecs: [],         // [{ id, fileId, pageIndex (0-based), rotation }]
    primaryFileId: null,   // Active file for Sign / Redact / Compress / Reader / AI
    activeTab: "organize",
    signPage: 1,
    signTool: "text",
    signOverlays: {},      // pageNum -> [{ id, type, xPct, yPct, wPct, hPct, text, fontSize, colorHex, dataUrl }]
    selectedOvId: null,
    activeVaultSig: null,
    sigTypeStyle: "script",
    sigTypeInk: "#0a0a0c",
    redactPage: 1,
    redactBoxes: {},       // pageNum -> [{ xPct, yPct, wPct, hPct }]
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
      rm.type = "button";
      rm.textContent = "×";
      rm.title = "Remove PDF";
      rm.addEventListener("click", () => {
        state.files.delete(f.id);
        state.pageSpecs = state.pageSpecs.filter((s) => s.fileId !== f.id);
        if (state.primaryFileId === f.id) {
          const next = state.files.keys().next();
          state.primaryFileId = next.done ? null : next.value;
          state.signPage = 1; state.redactPage = 1; state.readerPage = 1;
          state.signOverlays = {}; state.redactBoxes = {};
        }
        renderAllViews();
      });
      pill.appendChild(rm);
      wrap.appendChild(pill);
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
    const btn = $("proBtn");
    if (btn) {
      btn.textContent = pro ? "PRO" : "Pro · $14.90";
      btn.className = pro ? "badge badge-pro" : "badge badge-free";
    }
    const freeBox = $("proFreeBox");
    const activeBox = $("proActiveBox");
    if (freeBox) freeBox.classList.toggle("hidden", pro);
    if (activeBox) activeBox.classList.toggle("hidden", !pro);
    if (pro) {
      if ($("proEmailLabel")) $("proEmailLabel").textContent = state.license.email || "";
      if ($("proKeyMask")) $("proKeyMask").textContent = `Key: ${maskKey(state.license.key)}`;
    }
    document.querySelectorAll(".pro-tag").forEach((el) => {
      el.classList.toggle("hidden", pro);
    });
  }

  function requirePro(featureName) {
    if (isPro()) return true;
    setStatus("proStatus", `${featureName} is a Pro feature. Unlock lifetime access for $14.90 (one-time).`, "err");
    $("proModal").classList.add("show");
    return false;
  }

  async function verifyGumroadLicense(rawKey, incrementUses = true) {
    const key = String(rawKey || "").trim();
    if (!key) {
      return { ok: false, error: "Please enter a Gumroad license key first." };
    }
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
      const lic = {
        isPro: true,
        key,
        email: purchase.email || "",
        uses: json.uses || 1,
        verifiedAt: Date.now()
      };
      state.license = lic;
      try { localStorage.setItem(LICENSE_KEY, JSON.stringify(lic)); } catch (_e) {}
      syncProUI();
      return { ok: true, license: lic };
    } catch (err) {
      const msg = err && err.name === "AbortError"
        ? "License verification timed out after 25s. Please check your connection and try again."
        : `Network error verifying license: ${err && err.message ? err.message : String(err)}`;
      return { ok: false, error: msg };
    } finally {
      clearTimeout(timer);
    }
  }

  async function addPdfBytes(name, uint8Bytes) {
    if (!isPro() && state.files.size >= FREE_MAX_FILES) {
      requirePro("Merging more than 3 PDFs at once");
      throw new Error(`Free plan supports up to ${FREE_MAX_FILES} PDFs at once. Upgrade to Pro ($14.90 one-time) for unlimited batch merges.`);
    }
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
        const buf = new Uint8Array(await f.arrayBuffer());
        await addPdfBytes(f.name, buf);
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
    if (!state.pageSpecs.length) {
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");

    for (let idx = 0; idx < state.pageSpecs.length; idx += 1) {
      const spec = state.pageSpecs[idx];
      const file = state.files.get(spec.fileId);
      if (!file) continue;

      const card = document.createElement("div");
      card.className = "thumb-card";
      card.draggable = true;
      card.dataset.idx = String(idx);

      card.addEventListener("dragstart", () => { dragIdx = idx; card.classList.add("dragging"); });
      card.addEventListener("dragend", () => { dragIdx = -1; card.classList.remove("dragging"); });
      card.addEventListener("dragover", (e) => { e.preventDefault(); card.classList.add("drag-over"); });
      card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
      card.addEventListener("drop", (e) => {
        e.preventDefault();
        card.classList.remove("drag-over");
        if (dragIdx < 0 || dragIdx === idx) return;
        const [moved] = state.pageSpecs.splice(dragIdx, 1);
        state.pageSpecs.splice(idx, 0, moved);
        renderOrganize();
      });

      const frame = document.createElement("div");
      frame.className = "thumb-frame";
      const cv = document.createElement("canvas");
      frame.appendChild(cv);
      card.appendChild(frame);

      const meta = document.createElement("div");
      meta.className = "thumb-meta";
      meta.innerHTML = `<b style="color:var(--strong);">Page ${idx + 1}</b><span>${spec.rotation}°</span>`;
      card.appendChild(meta);

      const acts = document.createElement("div");
      acts.className = "thumb-actions";
      const mkBtn = (label, title, fn) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn btn-slate btn-xs"; b.textContent = label; b.title = title;
        b.addEventListener("click", fn);
        return b;
      };
      acts.appendChild(mkBtn("←", "Move left", () => {
        if (idx > 0) { const [m] = state.pageSpecs.splice(idx, 1); state.pageSpecs.splice(idx - 1, 0, m); renderOrganize(); }
      }));
      acts.appendChild(mkBtn("↻", "Rotate 90°", () => {
        spec.rotation = (spec.rotation + 90) % 360;
        renderOrganize();
      }));
      acts.appendChild(mkBtn("→", "Move right", () => {
        if (idx < state.pageSpecs.length - 1) { const [m] = state.pageSpecs.splice(idx, 1); state.pageSpecs.splice(idx + 1, 0, m); renderOrganize(); }
      }));
      acts.appendChild(mkBtn("×", "Delete page", () => {
        state.pageSpecs.splice(idx, 1);
        renderOrganize();
      }));
      card.appendChild(acts);
      grid.appendChild(card);

      core.renderPageToCanvas(file.pdfDoc, spec.pageIndex + 1, cv, 0.36, spec.rotation).catch(() => {});
    }
  }

  // --- FILL & SIGN ---
  function loadVault() {
    try {
      const arr = JSON.parse(localStorage.getItem(VAULT_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (_e) { return []; }
  }
  function saveVault(arr) {
    try { localStorage.setItem(VAULT_KEY, JSON.stringify(arr.slice(0, 8))); } catch (_e) {}
  }
  function renderVault() {
    const strip = $("sigVaultStrip");
    const list = loadVault();
    strip.innerHTML = "";
    if (!list.length) {
      strip.innerHTML = `<span class="hint">Draw or upload a signature and click Save to Vault.</span>`;
      return;
    }
    list.forEach((dataUrl, i) => {
      const item = document.createElement("div");
      item.className = `vault-item${state.activeVaultSig === dataUrl ? " active" : ""}`;
      const img = document.createElement("img");
      img.src = dataUrl;
      item.appendChild(img);
      item.addEventListener("click", () => {
        state.activeVaultSig = dataUrl;
        state.signTool = "sig";
        document.querySelectorAll("#signToolSeg button").forEach((b) => b.classList.toggle("active", b.dataset.tool === "sig"));
        renderVault();
      });
      const del = document.createElement("button");
      del.type = "button"; del.className = "vault-del"; del.textContent = "×";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = loadVault().filter((_, idx) => idx !== i);
        saveVault(next);
        if (state.activeVaultSig === dataUrl) state.activeVaultSig = next[0] || null;
        renderVault();
      });
      item.appendChild(del);
      strip.appendChild(item);
    });
  }

  async function renderSignPage() {
    const pf = getPrimaryFile();
    if (!pf) {
      $("signEmpty").classList.remove("hidden");
      $("signStage").classList.add("hidden");
      return;
    }
    $("signEmpty").classList.add("hidden");
    $("signStage").classList.remove("hidden");
    state.signPage = Math.max(1, Math.min(pf.numPages, state.signPage));
    $("signPageLabel").textContent = `Page ${state.signPage} / ${pf.numPages}`;
    const zoom = Number($("signZoomSel").value) || 1.15;
    $("signCanvas").className = `mode-${state.signTool}`;
    await core.renderPageToCanvas(pf.pdfDoc, state.signPage, $("signCanvas"), zoom);
    renderSignOverlays();
  }

  function makeOvId() {
    return `ov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function getSignPageList() {
    if (!state.signOverlays[state.signPage]) state.signOverlays[state.signPage] = [];
    return state.signOverlays[state.signPage];
  }

  function openInlineTextEditor(xPct, yPct, existingOv = null) {
    const layer = $("signOverlayLayer");
    const oldInp = layer.querySelector(".ov-inline-input");
    if (oldInp) oldInp.remove();

    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "ov-inline-input";
    const size = existingOv ? (Number(existingOv.fontSize) || 14) : (Number($("signFontSize").value) || 14);
    const color = existingOv ? (existingOv.colorHex || "#1d1d1f") : ($("signColorInp").value || "#1d1d1f");
    inp.style.left = `${(xPct * 100).toFixed(2)}%`;
    inp.style.top = `${(yPct * 100).toFixed(2)}%`;
    inp.style.fontSize = `${Math.max(11, Math.round(size * 1.05))}px`;
    inp.style.color = color;
    inp.placeholder = "Type text… (Enter)";
    inp.value = existingOv ? String(existingOv.text || "") : "";
    layer.appendChild(inp);
    inp.focus();
    inp.select();

    let committed = false;
    const commit = (cancel = false) => {
      if (committed) return;
      committed = true;
      const val = inp.value.trim();
      inp.remove();
      if (cancel) { renderSignOverlays(); return; }
      const list = getSignPageList();
      if (existingOv) {
        if (val) existingOv.text = val;
        else state.signOverlays[state.signPage] = list.filter((x) => x.id !== existingOv.id);
        state.selectedOvId = val ? existingOv.id : null;
      } else if (val) {
        const ov = { id: makeOvId(), type: "text", xPct, yPct, text: val, fontSize: size, colorHex: color, bold: true };
        list.push(ov);
        state.selectedOvId = ov.id;
        setStatus("signStatus", `Placed text on Page ${state.signPage}. Drag to adjust or double-click to edit.`, "ok");
      }
      renderSignOverlays();
    };
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); commit(false); }
      if (e.key === "Escape") { e.preventDefault(); commit(true); }
    });
    inp.addEventListener("blur", () => commit(false));
  }

  function renderSignOverlays() {
    const layer = $("signOverlayLayer");
    layer.innerHTML = "";
    const list = state.signOverlays[state.signPage] || [];
    $("signOvCount").textContent = String(list.length);

    for (const ov of list) {
      if (!ov.id) ov.id = makeOvId();
      const isSelected = ov.id === state.selectedOvId;
      const el = document.createElement("div");
      el.className = `ov-item${isSelected ? " selected" : ""}${ov.type === "whiteout" ? " ov-whiteout" : ""}${ov.type === "circle" ? " ov-circle" : ""}`;
      el.style.left = `${(ov.xPct * 100).toFixed(2)}%`;
      el.style.top = `${(ov.yPct * 100).toFixed(2)}%`;
      el.dataset.ovid = ov.id;

      if (ov.type === "sig" && ov.dataUrl) {
        el.style.width = `${((ov.wPct || 0.24) * 100).toFixed(2)}%`;
        el.style.height = `${((ov.hPct || 0.08) * 100).toFixed(2)}%`;
        const img = document.createElement("img");
        img.src = ov.dataUrl;
        el.appendChild(img);
      } else if (ov.type === "whiteout") {
        el.style.width = `${((ov.wPct || 0.18) * 100).toFixed(2)}%`;
        el.style.height = `${((ov.hPct || 0.035) * 100).toFixed(2)}%`;
        el.style.zIndex = isSelected ? "22" : "5";
      } else if (ov.type === "circle") {
        el.style.width = `${((ov.wPct || 0.045) * 100).toFixed(2)}%`;
        el.style.height = `${((ov.hPct || 0.032) * 100).toFixed(2)}%`;
        el.style.color = ov.colorHex || "#0071e3";
        const ring = document.createElement("div");
        ring.className = "circle-ring";
        el.appendChild(ring);
      } else if (ov.type === "check") {
        el.style.fontSize = `${Math.max(12, Math.round((ov.fontSize || 18) * 1.15))}px`;
        el.style.color = ov.colorHex || "#1e9e49";
        el.textContent = "✓";
      } else if (ov.type === "cross") {
        el.style.fontSize = `${Math.max(12, Math.round((ov.fontSize || 18) * 1.05))}px`;
        el.style.color = ov.colorHex || "#d70015";
        el.textContent = "✕";
      } else {
        el.style.fontSize = `${Math.max(9, Math.round((ov.fontSize || 14) * 1.05))}px`;
        el.style.color = ov.colorHex || "#1d1d1f";
        el.textContent = String(ov.text || "");
      }

      // Double-click existing text/date to edit inline
      if (ov.type === "text" || ov.type === "date") {
        el.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          openInlineTextEditor(ov.xPct, ov.yPct, ov);
        });
      }

      // Drag to move (when Text tool clicks on a Whiteout box, let click open inline editor ON TOP!)
      if (ov.type === "whiteout") {
        el.addEventListener("click", (e) => {
          if (state.signTool !== "text") return;
          if (e.target.closest(".ov-bar") || e.target.closest(".ov-resize")) return;
          e.stopPropagation();
          const r = $("signCanvas").getBoundingClientRect();
          const xPct = Math.max(0, Math.min(0.95, (e.clientX - r.left) / r.width));
          const yPct = Math.max(0, Math.min(0.95, (e.clientY - r.top) / r.height));
          openInlineTextEditor(xPct, yPct, null);
        });
      }
      el.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".ov-bar") || e.target.closest(".ov-resize")) return;
        if (ov.type === "whiteout" && state.signTool === "text") return;
        e.stopPropagation();
        if (state.selectedOvId !== ov.id) {
          state.selectedOvId = ov.id;
          renderSignOverlays();
        }
        const liveEl = layer.querySelector(`[data-ovid="${ov.id}"]`) || el;
        const r = $("signCanvas").getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const origXPct = ov.xPct;
        const origYPct = ov.yPct;
        let moved = false;

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
          ov.xPct = Math.max(0, Math.min(0.95, origXPct + dx / r.width));
          ov.yPct = Math.max(0, Math.min(0.96, origYPct + dy / r.height));
          liveEl.style.left = `${(ov.xPct * 100).toFixed(2)}%`;
          liveEl.style.top = `${(ov.yPct * 100).toFixed(2)}%`;
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          if (moved) setStatus("signStatus", `Moved ${ov.type} on Page ${state.signPage}.`, "");
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });

      // Selected item: Floating mini-toolbar + Resize handle
      if (isSelected) {
        const bar = document.createElement("div");
        bar.className = "ov-bar";
        bar.addEventListener("pointerdown", (e) => e.stopPropagation());
        const addBtn = (label, title, cls, fn) => {
          const b = document.createElement("button");
          b.type = "button"; b.textContent = label; b.title = title;
          if (cls) b.className = cls;
          b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
          bar.appendChild(b);
        };
        if (ov.type !== "sig" && ov.type !== "whiteout" && ov.type !== "circle") {
          addBtn("A−", "Smaller", "", () => { ov.fontSize = Math.max(8, (ov.fontSize || 14) - 2); renderSignOverlays(); });
          addBtn("A+", "Larger", "", () => { ov.fontSize = Math.min(56, (ov.fontSize || 14) + 2); renderSignOverlays(); });
          const sep = document.createElement("span"); sep.className = "ov-sep"; bar.appendChild(sep);
        }
        if (ov.type !== "sig" && ov.type !== "whiteout") {
          ["#1d1d1f", "#0051a8", "#d70015", "#1e9e49"].forEach((hex) => {
            const dot = document.createElement("button");
            dot.type = "button"; dot.className = "ov-dot"; dot.style.background = hex; dot.title = hex;
            dot.addEventListener("click", (e) => { e.stopPropagation(); ov.colorHex = hex; renderSignOverlays(); });
            bar.appendChild(dot);
          });
          const sep2 = document.createElement("span"); sep2.className = "ov-sep"; bar.appendChild(sep2);
        }
        addBtn("⧉", "Duplicate", "", () => {
          const clone = { ...ov, id: makeOvId(), xPct: Math.min(0.92, ov.xPct + 0.025), yPct: Math.min(0.94, ov.yPct + 0.025) };
          getSignPageList().push(clone);
          state.selectedOvId = clone.id;
          renderSignOverlays();
        });
        addBtn("×", "Delete", "ov-del", () => {
          state.signOverlays[state.signPage] = getSignPageList().filter((x) => x.id !== ov.id);
          state.selectedOvId = null;
          renderSignOverlays();
        });
        el.appendChild(bar);

        if (ov.type === "sig" || ov.type === "whiteout" || ov.type === "circle") {
          const rh = document.createElement("div");
          rh.className = "ov-resize";
          rh.title = "Drag to resize";
          rh.addEventListener("pointerdown", (e) => {
            e.stopPropagation();
            const r = $("signCanvas").getBoundingClientRect();
            const sx = e.clientX;
            const sy = e.clientY;
            const ow = ov.wPct || (ov.type === "sig" ? 0.24 : ov.type === "whiteout" ? 0.18 : 0.045);
            const oh = ov.hPct || (ov.type === "sig" ? 0.08 : ov.type === "whiteout" ? 0.035 : 0.032);
            const onMove = (ev) => {
              ov.wPct = Math.max(0.025, Math.min(0.85, ow + (ev.clientX - sx) / r.width));
              ov.hPct = Math.max(0.018, Math.min(0.5, oh + (ev.clientY - sy) / r.height));
              el.style.width = `${(ov.wPct * 100).toFixed(2)}%`;
              el.style.height = `${(ov.hPct * 100).toFixed(2)}%`;
            };
            const onUp = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
          });
          el.appendChild(rh);
        }
      }

      layer.appendChild(el);
    }
  }

  // Signature pad drawing
  const sigPad = $("sigPadCanvas");
  const sigCtx = sigPad.getContext("2d");
  sigCtx.strokeStyle = "#0a0a0c";
  sigCtx.lineWidth = 4.2;
  sigCtx.lineCap = "round";
  sigCtx.lineJoin = "round";
  let sigDrawing = false;
  let sigHasInk = false;
  const sigPos = (e) => {
    const r = sigPad.getBoundingClientRect();
    const cx = e.touches ? e.touches[0].clientX : e.clientX;
    const cy = e.touches ? e.touches[0].clientY : e.clientY;
    return { x: ((cx - r.left) / r.width) * sigPad.width, y: ((cy - r.top) / r.height) * sigPad.height };
  };
  const sigStart = (e) => { sigDrawing = true; sigHasInk = true; const p = sigPos(e); sigCtx.beginPath(); sigCtx.moveTo(p.x, p.y); e.preventDefault(); };
  const sigMove = (e) => { if (!sigDrawing) return; const p = sigPos(e); sigCtx.lineTo(p.x, p.y); sigCtx.stroke(); e.preventDefault(); };
  const sigEnd = () => { sigDrawing = false; };
  sigPad.addEventListener("pointerdown", sigStart);
  sigPad.addEventListener("pointermove", sigMove);
  window.addEventListener("pointerup", sigEnd);

  // --- REDACT & WATERMARK ---
  async function renderRedactPage() {
    const pf = getPrimaryFile();
    if (!pf) {
      $("redactEmpty").classList.remove("hidden");
      $("redactStage").classList.add("hidden");
      return;
    }
    $("redactEmpty").classList.add("hidden");
    $("redactStage").classList.remove("hidden");
    state.redactPage = Math.max(1, Math.min(pf.numPages, state.redactPage));
    $("redactPageLabel").textContent = `Page ${state.redactPage} / ${pf.numPages}`;
    await core.renderPageToCanvas(pf.pdfDoc, state.redactPage, $("redactCanvas"), 1.15);
    renderRedactOverlays();
  }

  function renderRedactOverlays(previewRect) {
    const layer = $("redactOverlayLayer");
    layer.innerHTML = "";
    const list = state.redactBoxes[state.redactPage] || [];
    const totalBoxes = Object.values(state.redactBoxes).reduce((s, a) => s + a.length, 0);
    $("redactCount").textContent = String(totalBoxes);
    for (const b of list) {
      const el = document.createElement("div");
      el.className = "redact-rect";
      el.style.left = `${(b.xPct * 100).toFixed(2)}%`;
      el.style.top = `${(b.yPct * 100).toFixed(2)}%`;
      el.style.width = `${(b.wPct * 100).toFixed(2)}%`;
      el.style.height = `${(b.hPct * 100).toFixed(2)}%`;
      layer.appendChild(el);
    }
    if (previewRect && previewRect.wPct > 0.005 && previewRect.hPct > 0.005) {
      const pv = document.createElement("div");
      pv.className = "redact-preview";
      pv.style.left = `${(previewRect.xPct * 100).toFixed(2)}%`;
      pv.style.top = `${(previewRect.yPct * 100).toFixed(2)}%`;
      pv.style.width = `${(previewRect.wPct * 100).toFixed(2)}%`;
      pv.style.height = `${(previewRect.hPct * 100).toFixed(2)}%`;
      layer.appendChild(pv);
    }
  }

  // --- QUIET READER ---
  async function renderReaderPage() {
    const pf = getPrimaryFile();
    if (!pf) {
      $("readerEmpty").classList.remove("hidden");
      $("readerStage").classList.add("hidden");
      return;
    }
    $("readerEmpty").classList.add("hidden");
    $("readerStage").classList.remove("hidden");
    state.readerPage = Math.max(1, Math.min(pf.numPages, state.readerPage));
    $("readerPageLabel").textContent = `Page ${state.readerPage} / ${pf.numPages}`;
    const zoom = Number($("readerZoomSel").value) || 1.15;
    await core.renderPageToCanvas(pf.pdfDoc, state.readerPage, $("readerCanvas"), zoom);
  }

  function renderAllViews() {
    renderFilePills();
    renderOrganize();
    if (state.activeTab === "sign") renderSignPage();
    if (state.activeTab === "redact") renderRedactPage();
    if (state.activeTab === "reader") renderReaderPage();
  }

  // --- EVENT WIRING ---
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
      if (tab === "sign") renderSignPage();
      if (tab === "redact") renderRedactPage();
      if (tab === "reader") renderReaderPage();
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
    setStatus("globalStatus", "Sample 3-page PDF ready — try Organize, Sign, Redact, Compress, or Quiet Reader.", "ok");
  });

  $("exportOrgBtn").addEventListener("click", async () => {
    if (!state.pageSpecs.length) { setStatus("orgStatus", "Load a PDF first.", "err"); return; }
    const rangeStr = $("splitRangeInp").value.trim();
    const indices = core.parsePageRanges(rangeStr, state.pageSpecs.length);
    const chosen = indices.map((n) => state.pageSpecs[n - 1]).filter(Boolean);
    const bytes = await core.buildOrganizedPdf(state.files, chosen);
    core.downloadBytes(bytes, "quietpdf_organized.pdf");
    setStatus("orgStatus", `Exported ${chosen.length} page(s) (${core.formatBytes(bytes.byteLength)}) locally.`, "ok");
  });

  // Fill & Sign v1.1.0 events
  document.querySelectorAll("#signToolSeg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.signTool = b.dataset.tool;
      document.querySelectorAll("#signToolSeg button").forEach((x) => x.classList.toggle("active", x === b));
      $("signCanvas").className = `mode-${state.signTool}`;
    });
  });
  $("signZoomSel").addEventListener("change", () => renderSignPage());
  $("signPrevBtn").addEventListener("click", () => { state.selectedOvId = null; state.signPage -= 1; renderSignPage(); });
  $("signNextBtn").addEventListener("click", () => { state.selectedOvId = null; state.signPage += 1; renderSignPage(); });

  $("signCanvas").addEventListener("click", (e) => {
    const r = $("signCanvas").getBoundingClientRect();
    const xPct = Math.max(0, Math.min(0.95, (e.clientX - r.left) / r.width));
    const yPct = Math.max(0, Math.min(0.95, (e.clientY - r.top) / r.height));
    const list = getSignPageList();
    const defSize = Number($("signFontSize").value) || 14;
    const defColor = $("signColorInp").value || "#1d1d1f";

    if (state.signTool === "text") {
      openInlineTextEditor(xPct, yPct, null);
      return;
    }
    let ov = null;
    if (state.signTool === "sig") {
      const dataUrl = state.activeVaultSig || (sigHasInk ? core.trimTransparentCanvas(sigPad, 6).toDataURL("image/png") : null);
      if (!dataUrl) { setStatus("signStatus", "Draw, type, or upload a signature first.", "err"); return; }
      ov = { id: makeOvId(), type: "sig", xPct, yPct, wPct: 0.24, hPct: 0.08, dataUrl };
    } else if (state.signTool === "date") {
      ov = { id: makeOvId(), type: "date", xPct, yPct, text: new Date().toISOString().slice(0, 10), fontSize: defSize, colorHex: defColor, bold: true };
    } else if (state.signTool === "check") {
      ov = { id: makeOvId(), type: "check", xPct, yPct, fontSize: Math.max(16, defSize + 4), colorHex: "#1e9e49" };
    } else if (state.signTool === "cross") {
      ov = { id: makeOvId(), type: "cross", xPct, yPct, fontSize: Math.max(16, defSize + 4), colorHex: "#d70015" };
    } else if (state.signTool === "circle") {
      ov = { id: makeOvId(), type: "circle", xPct, yPct, wPct: 0.05, hPct: 0.036, colorHex: "#0071e3" };
    } else if (state.signTool === "whiteout") {
      ov = { id: makeOvId(), type: "whiteout", xPct, yPct, wPct: 0.2, hPct: 0.035 };
    }
    if (ov) {
      list.push(ov);
      state.selectedOvId = ov.id;
      renderSignOverlays();
      setStatus("signStatus", `Placed ${state.signTool} on Page ${state.signPage}. Drag to move or use toolbar to adjust.`, "ok");
    }
  });

  // 3-Mode Signature Creator (Draw / Type / Upload)
  document.querySelectorAll("#sigModeSeg button").forEach((b) => {
    b.addEventListener("click", () => {
      const m = b.dataset.mode;
      document.querySelectorAll("#sigModeSeg button").forEach((x) => x.classList.toggle("active", x === b));
      $("sigModeDraw").classList.toggle("hidden", m !== "draw");
      $("sigModeType").classList.toggle("hidden", m !== "type");
      $("sigModeUpload").classList.toggle("hidden", m !== "upload");
    });
  });
  document.querySelectorAll("#sigModeDraw .ink-dot").forEach((dot) => {
    dot.addEventListener("click", () => {
      document.querySelectorAll("#sigModeDraw .ink-dot").forEach((d) => d.classList.toggle("active", d === dot));
      sigCtx.strokeStyle = dot.dataset.ink || "#0a0a0c";
    });
  });
  const syncTypedPreviews = () => {
    const nm = $("sigTypeNameInp").value.trim() || "Your Name";
    document.querySelectorAll(".sig-style-btn span").forEach((sp) => {
      sp.textContent = nm;
      sp.style.color = state.sigTypeInk;
    });
  };
  $("sigTypeNameInp").addEventListener("input", syncTypedPreviews);
  document.querySelectorAll(".sig-style-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.sigTypeStyle = btn.dataset.style || "script";
      document.querySelectorAll(".sig-style-btn").forEach((x) => x.classList.toggle("active", x === btn));
    });
  });
  document.querySelectorAll("#sigModeType .type-ink").forEach((dot) => {
    dot.addEventListener("click", () => {
      document.querySelectorAll("#sigModeType .type-ink").forEach((d) => d.classList.toggle("active", d === dot));
      state.sigTypeInk = dot.dataset.ink || "#0a0a0c";
      syncTypedPreviews();
    });
  });

  function activateAndSaveSig(dataUrl, label) {
    state.activeVaultSig = dataUrl;
    state.signTool = "sig";
    document.querySelectorAll("#signToolSeg button").forEach((b) => b.classList.toggle("active", b.dataset.tool === "sig"));
    $("signCanvas").className = "mode-sig";
    const existing = loadVault();
    if (!isPro() && existing.length >= FREE_MAX_VAULT) {
      setStatus("signStatus", `${label} ready to stamp! (Saving a 2nd slot to Vault requires Pro $14.90.)`, "ok");
      return;
    }
    saveVault([dataUrl, ...existing]);
    renderVault();
    setStatus("signStatus", `${label} saved to local vault & selected — click the PDF to stamp.`, "ok");
  }

  $("saveSigVaultBtn").addEventListener("click", () => {
    if (!sigHasInk) { setStatus("signStatus", "Draw something on the signature pad first.", "err"); return; }
    const url = core.trimTransparentCanvas(sigPad, 8).toDataURL("image/png");
    activateAndSaveSig(url, "Drawn signature");
  });
  $("saveTypedSigBtn").addEventListener("click", () => {
    const nm = $("sigTypeNameInp").value.trim();
    if (!nm) { setStatus("signStatus", "Type your name first.", "err"); return; }
    const url = core.renderTypedSignaturePng(nm, state.sigTypeStyle, state.sigTypeInk);
    activateAndSaveSig(url, `Typed signature "${nm}"`);
  });
  $("clearSigPadBtn").addEventListener("click", () => { sigCtx.clearRect(0, 0, sigPad.width, sigPad.height); sigHasInk = false; });
  $("uploadSigBtn").addEventListener("click", () => $("uploadSigInp").click());
  $("uploadSigInp").addEventListener("change", () => {
    const f = $("uploadSigInp").files && $("uploadSigInp").files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || "");
      activateAndSaveSig(url, "Uploaded signature");
    };
    reader.readAsDataURL(f);
    $("uploadSigInp").value = "";
  });
  $("signUndoBtn").addEventListener("click", () => {
    const arr = getSignPageList();
    const removed = arr.pop();
    if (removed && removed.id === state.selectedOvId) state.selectedOvId = null;
    renderSignOverlays();
  });
  $("signClearBtn").addEventListener("click", () => {
    state.signOverlays[state.signPage] = [];
    state.selectedOvId = null;
    renderSignOverlays();
  });
  $("exportSignBtn").addEventListener("click", async () => {
    const pf = getPrimaryFile();
    if (!pf) { setStatus("signStatus", "Load a PDF first.", "err"); return; }
    try {
      setStatus("signStatus", "Flattening signatures, vector marks & Unicode text locally...", "");
      const bytes = await core.buildSignedPdf(pf.bytes, state.signOverlays);
      core.downloadBytes(bytes, `signed_${pf.name}`);
      setStatus("signStatus", `Exported flattened signed PDF (${core.formatBytes(bytes.byteLength)}) — 0 errors.`, "ok");
    } catch (err) {
      setStatus("signStatus", `Export failed: ${err && err.message ? err.message : String(err)}`, "err");
    }
  });
  window.addEventListener("keydown", (e) => {
    if (state.activeTab !== "sign") return;
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if ((e.key === "Delete" || e.key === "Backspace") && state.selectedOvId) {
      e.preventDefault();
      state.signOverlays[state.signPage] = getSignPageList().filter((x) => x.id !== state.selectedOvId);
      state.selectedOvId = null;
      renderSignOverlays();
    } else if (e.key === "Escape" && state.selectedOvId) {
      state.selectedOvId = null;
      renderSignOverlays();
    }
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
    const curX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const curY = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    renderRedactOverlays({
      xPct: Math.min(rdStart.xPct, curX),
      yPct: Math.min(rdStart.yPct, curY),
      wPct: Math.abs(curX - rdStart.xPct),
      hPct: Math.abs(curY - rdStart.yPct)
    });
  });
  rdCanvas.addEventListener("pointerup", (e) => {
    if (!rdStart) return;
    const r = rdCanvas.getBoundingClientRect();
    const curX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const curY = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    const box = {
      xPct: Math.min(rdStart.xPct, curX),
      yPct: Math.min(rdStart.yPct, curY),
      wPct: Math.abs(curX - rdStart.xPct),
      hPct: Math.abs(curY - rdStart.yPct)
    };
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
  $("redactUndoBtn").addEventListener("click", () => {
    const arr = state.redactBoxes[state.redactPage] || [];
    arr.pop();
    renderRedactOverlays();
  });
  $("redactClearBtn").addEventListener("click", () => { state.redactBoxes[state.redactPage] = []; renderRedactOverlays(); });
  $("exportRedactBtn").addEventListener("click", async () => {
    const pf = getPrimaryFile();
    if (!pf) { setStatus("redactStatus", "Load a PDF first.", "err"); return; }
    const hasRedactionBoxes = Object.values(state.redactBoxes).some((arr) => Array.isArray(arr) && arr.length > 0);
    if (hasRedactionBoxes && !requirePro("True Permanent Redaction Export")) {
      return;
    }
    setStatus("redactStatus", hasRedactionBoxes ? "Permanently rasterizing redacted pages locally..." : "Applying watermark locally...", "");
    const wmCfg = {
      text: $("wmTextInp").value.trim(),
      opacity: Number($("wmOpacityInp").value) || 0.16,
      size: Number($("wmSizeInp").value) || 48
    };
    const bytes = await core.buildRedactedAndWatermarkedPdf(pf.pdfDoc, pf.bytes, state.redactBoxes, wmCfg);
    core.downloadBytes(bytes, `${hasRedactionBoxes ? "redacted" : "watermarked"}_${pf.name}`);
    setStatus(
      "redactStatus",
      hasRedactionBoxes
        ? `Exported permanently redacted PDF (${core.formatBytes(bytes.byteLength)}) — text layer destroyed on redacted pages.`
        : `Exported watermarked PDF (${core.formatBytes(bytes.byteLength)}) locally.`,
      "ok"
    );
  });

  // Compress & Convert
  $("compressPdfBtn").addEventListener("click", async () => {
    if (!requirePro("Local PDF Compression")) return;
    const pf = getPrimaryFile();
    if (!pf) { setStatus("compStatus", "Load a PDF first.", "err"); return; }
    const [qStr, sStr] = $("compPresetSel").value.split("|");
    setStatus("compStatus", "Compressing pages locally...", "");
    const res = await core.compressPdfLocally(pf.pdfDoc, pf.bytes.byteLength, Number(qStr), Number(sStr), (pct, p, tot) => {
      setStatus("compStatus", `Compressing page ${p}/${tot} (${pct}%)...`, "");
    });
    const box = $("compResult");
    box.classList.remove("hidden");
    const delta = res.savedPct >= 0 ? `Saved ${res.savedPct}%` : `Rasterized (+${Math.abs(res.savedPct)}%)`;
    box.textContent = `${core.formatBytes(res.origSize)} → ${core.formatBytes(res.newSize)} · ${delta}`;
    core.downloadBytes(res.bytes, `compressed_${pf.name}`);
    setStatus("compStatus", "Compression complete — downloaded locally.", "ok");
  });

  $("imgToPdfBtn").addEventListener("click", () => $("imgToPdfInp").click());
  $("imgToPdfInp").addEventListener("change", async () => {
    const files = Array.from($("imgToPdfInp").files || []);
    if (!files.length) return;
    const items = [];
    for (const f of files) {
      items.push({ name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
    }
    const bytes = await core.imagesToPdf(items);
    core.downloadBytes(bytes, "images_combined.pdf");
    setStatus("imgToPdfStatus", `Created PDF from ${items.length} image(s) (${core.formatBytes(bytes.byteLength)}).`, "ok");
    $("imgToPdfInp").value = "";
  });

  $("pdfToImgBtn").addEventListener("click", async () => {
    const pf = getPrimaryFile();
    if (!pf) { setStatus("compStatus", "Load a PDF first.", "err"); return; }
    const fmt = $("imgExportFmt").value;
    const nums = core.parsePageRanges($("imgExportRange").value, pf.numPages);
    setStatus("compStatus", `Rendering ${nums.length} page(s) at 2× resolution...`, "");
    const imgs = await core.exportPagesAsImages(pf.pdfDoc, nums, fmt, 0.92, 2.0);
    const grid = $("imgExportGrid");
    grid.innerHTML = "";
    for (const it of imgs) {
      const card = document.createElement("div");
      card.className = "img-export-card";
      card.innerHTML = `<img src="${it.blobUrl}" alt="Page ${it.pageNum}"><a class="btn btn-slate btn-xs" href="${it.blobUrl}" download="${it.filename}">Page ${it.pageNum}</a>`;
      grid.appendChild(card);
    }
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

  // AI Studio (Opt-in BYOK)
  async function execAi(task) {
    if (!requirePro("BYOK AI Studio")) return;
    const pf = getPrimaryFile();
    if (!pf) { setStatus("aiStatus", "Load a PDF first.", "err"); return; }
    if (!state.aiConfig.apiKey) { $("aiModal").classList.add("show"); setStatus("aiStatus", "Add your BYOK AI API Key first.", "err"); return; }
    if (task === "qa" && !$("aiQuestionInp").value.trim()) { setStatus("aiStatus", "Type a question first.", "err"); return; }
    setStatus("aiStatus", "Extracting text locally & calling your chosen AI provider...", "");
    try {
      const pagesText = await core.extractAllPagesText(pf.pdfDoc);
      const res = await aiApi.runPdfAiTask(state.aiConfig, {
        task,
        pagesText,
        question: $("aiQuestionInp").value.trim(),
        targetLang: $("aiLangSel").value
      });
      $("aiOutWrap").classList.remove("hidden");
      $("aiOutput").textContent = res.text;
      const isCsv = task === "invoice_csv";
      state.lastAiCsv = isCsv ? res.text.replace(/^```(?:csv)?\s*/i, "").replace(/```$/i, "").trim() : "";
      $("aiDownloadCsvBtn").classList.toggle("hidden", !isCsv);
      setStatus("aiStatus", `Done via ${res.provider}.`, "ok");
    } catch (err) {
      setStatus("aiStatus", err && err.message ? err.message : String(err), "err");
    }
  }
  $("aiSumBtn").addEventListener("click", () => execAi("summarize"));
  $("aiQaBtn").addEventListener("click", () => execAi("qa"));
  $("aiTransBtn").addEventListener("click", () => execAi("translate"));
  $("aiCsvBtn").addEventListener("click", () => execAi("invoice_csv"));
  $("aiCopyBtn").addEventListener("click", () => {
    navigator.clipboard.writeText($("aiOutput").textContent).then(() => {
      $("aiCopyBtn").textContent = "Copied ✓";
      setTimeout(() => { $("aiCopyBtn").textContent = "Copy Output"; }, 1400);
    });
  });
  $("aiDownloadCsvBtn").addEventListener("click", () => {
    if (state.lastAiCsv) core.downloadBytes("\uFEFF" + state.lastAiCsv, "quietpdf_invoice.csv", "text/csv;charset=utf-8;");
  });

  // Modals
  const provSel = $("aiProvSel");
  Object.values(aiApi.AI_PROVIDERS).forEach((p) => {
    const o = document.createElement("option");
    o.value = p.id; o.textContent = p.label; provSel.appendChild(o);
  });
  const syncAiModal = () => {
    const spec = aiApi.AI_PROVIDERS[provSel.value] || aiApi.AI_PROVIDERS.gemini;
    $("aiModelInp").value = state.aiConfig.provider === spec.id && state.aiConfig.model ? state.aiConfig.model : spec.defaultModel;
    $("aiDocsHint").innerHTML = spec.docsUrl ? `Get key: <a href="${spec.docsUrl}" target="_blank" rel="noopener" style="color:var(--accent);">${spec.docsUrl}</a>` : "";
  };
  provSel.addEventListener("change", syncAiModal);
  $("aiKeyBtn").addEventListener("click", () => {
    provSel.value = state.aiConfig.provider || "gemini";
    $("aiKeyInp").value = state.aiConfig.apiKey || "";
    syncAiModal();
    $("aiModal").classList.add("show");
  });
  $("closeAiModal").addEventListener("click", () => $("aiModal").classList.remove("show"));
  $("saveAiBtn").addEventListener("click", () => {
    state.aiConfig = { provider: provSel.value, model: $("aiModelInp").value.trim(), apiKey: $("aiKeyInp").value.trim() };
    localStorage.setItem(AI_KEY, JSON.stringify(state.aiConfig));
    $("aiModal").classList.remove("show");
  });
  $("clearAiBtn").addEventListener("click", () => {
    state.aiConfig = { provider: "gemini", model: "gemini-3.5-flash-lite", apiKey: "" };
    localStorage.removeItem(AI_KEY);
    $("aiKeyInp").value = "";
    $("aiModal").classList.remove("show");
  });

  $("proBtn").addEventListener("click", () => {
    setStatus("proStatus", "", "");
    syncProUI();
    $("proModal").classList.add("show");
  });
  $("closeProModal").addEventListener("click", () => $("proModal").classList.remove("show"));
  $("unlockProBtn").addEventListener("click", async () => {
    const btn = $("unlockProBtn");
    const rawKey = $("proKeyInp").value.trim();
    btn.disabled = true;
    btn.textContent = "Verifying...";
    setStatus("proStatus", "Checking license key with Gumroad...", "");
    try {
      const res = await verifyGumroadLicense(rawKey, true);
      if (res.ok) {
        $("proKeyInp").value = "";
        setStatus("proStatus", "QuietPDF Studio Pro unlocked permanently! Thank you for your support.", "ok");
      } else {
        setStatus("proStatus", res.error || "License verification failed.", "err");
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Unlock Pro";
    }
  });
  $("reverifyProBtn").addEventListener("click", async () => {
    const btn = $("reverifyProBtn");
    btn.disabled = true;
    setStatus("proStatus", "Re-verifying license key...", "");
    try {
      const res = await verifyGumroadLicense(state.license.key, false);
      if (res.ok) {
        setStatus("proStatus", "License key verified and active ✓", "ok");
      } else {
        setStatus("proStatus", res.error || "License could not be verified.", "err");
      }
    } finally {
      btn.disabled = false;
    }
  });
  $("resetProBtn").addEventListener("click", () => {
    state.license = { isPro: false, key: "", email: "", uses: 0, verifiedAt: 0 };
    try { localStorage.removeItem(LICENSE_KEY); } catch (_e) {}
    syncProUI();
    setStatus("proStatus", "License cleared on this browser. Switched back to Free mode.", "");
  });

  // Init
  syncThemeBtn();
  syncProUI();
  renderVault();
})();
