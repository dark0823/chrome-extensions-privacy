(function (root) {
  const core = root.QuietPDFCore;

  function makeId(prefix = "ov") {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function rgbToHex(r, g, b) {
    return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  }

  function sampleBgHex(canvas, xPct, yPct, wPct, hPct) {
    try {
      const ctx = canvas.getContext("2d");
      const cw = canvas.width;
      const ch = canvas.height;
      const sx = Math.max(1, Math.min(cw - 2, Math.floor((xPct + wPct) * cw) + 2));
      const sy = Math.max(1, Math.min(ch - 2, Math.floor((yPct + hPct * 0.5) * ch)));
      const px1 = ctx.getImageData(sx, sy, 1, 1).data;
      const lx = Math.max(1, Math.min(cw - 2, Math.floor(xPct * cw) - 3));
      const px2 = ctx.getImageData(lx, sy, 1, 1).data;
      const lum1 = 0.299 * px1[0] + 0.587 * px1[1] + 0.114 * px1[2];
      const lum2 = 0.299 * px2[0] + 0.587 * px2[1] + 0.114 * px2[2];
      const pick = lum1 >= lum2 ? px1 : px2;
      return rgbToHex(pick[0], pick[1], pick[2]);
    } catch (_e) {
      return "#ffffff";
    }
  }

  function createEditor(opts) {
    const {
      state,
      VAULT_KEY,
      setStatus,
      onPagesChanged,
      onApplyChanges,
      isPro
    } = opts;

    const $ = (id) => document.getElementById(id);

    const ed = {
      tool: "text",        // text | sig | check | cross | circle | date | whiteout | highlight | freehand | rect | arrow | line
      zoom: 1.12,
      inkColor: "#1d1d1f",
      highlightColor: "#ffe500",
      penColor: "#0071e3",
      penWidth: 2.6,
      shapeColor: "#d70015",
      sigTypeStyle: "script",
      sigTypeInk: "#0a0a0c",
      selectedSpecId: null,
      selectedOvId: null,
      activeSpecId: null,
      undoStack: [],       // [{ specId, ovId }]
      textBlockCache: new Map(), // `${spec.fileId}_${spec.pageIndex}_${spec.rotation}` -> blocks[]
      activePopover: null
    };

    if (!state.overlaysByPageId) state.overlaysByPageId = {};

    function getList(specId) {
      if (!state.overlaysByPageId[specId]) state.overlaysByPageId[specId] = [];
      return state.overlaysByPageId[specId];
    }

    function totalChangesCount() {
      let c = 0;
      for (const spec of state.pageSpecs) {
        c += (state.overlaysByPageId[spec.id] || []).length;
        if (spec.isBlank || spec.rotation) c += 1;
      }
      return c;
    }

    function syncApplyBar() {
      const bar = $("sejdaApplyBar");
      const btn = $("sejdaApplyBtn");
      if (!bar || !btn) return;
      const hasPages = state.pageSpecs.length > 0 && state.activeTab === "edit";
      bar.classList.toggle("hidden", !hasPages);
      const n = totalChangesCount();
      btn.textContent = n > 0 ? `Apply changes (${n}) →` : "Apply changes →";
    }

    function closePopovers() {
      document.querySelectorAll(".sj-popover").forEach((p) => p.classList.remove("open"));
      ed.activePopover = null;
    }

    function setTool(toolName) {
      ed.tool = toolName;
      document.querySelectorAll("#sejdaToolbar [data-tool-btn]").forEach((b) => {
        const list = (b.dataset.toolBtn || "").split(",");
        b.classList.toggle("active", list.includes(toolName));
      });
      document.querySelectorAll(".sj-page-wrap").forEach((w) => {
        w.dataset.tool = toolName;
      });
      const hint = $("sejdaToolHint");
      if (hint) {
        const map = {
          text: "Click existing PDF text to edit inline, or click blank space to add text.",
          sig: "Click anywhere on a page to stamp your active signature.",
          check: "Click to place a crisp vector checkmark (✓).",
          cross: "Click to place a crisp vector cross (✕).",
          circle: "Drag or click to draw a vector circle (○).",
          date: "Click to stamp today's date.",
          whiteout: "Drag or click to cover printed typos with a white block.",
          highlight: "Drag over text to highlight translucently.",
          freehand: "Drag smoothly to draw freehand ink.",
          rect: "Drag to draw a crisp rectangle outline.",
          arrow: "Drag from start to end to draw an arrow.",
          line: "Drag from start to end to draw a straight line."
        };
        hint.textContent = map[toolName] || "";
      }
    }

    // --- Signature Vault inside Sign Popover ---
    function loadVault() {
      try {
        const arr = JSON.parse(localStorage.getItem(VAULT_KEY) || "[]");
        return Array.isArray(arr) ? arr : [];
      } catch (_e) { return []; }
    }
    function saveVault(arr) {
      try { localStorage.setItem(VAULT_KEY, JSON.stringify(arr.slice(0, 12))); } catch (_e) {}
    }

    function renderVault() {
      const strip = $("sjVaultStrip");
      if (!strip) return;
      const list = loadVault();
      strip.innerHTML = "";
      if (!list.length) {
        strip.innerHTML = `<span class="hint">Draw, type, or upload a signature above.</span>`;
        return;
      }
      list.forEach((dataUrl, idx) => {
        const item = document.createElement("div");
        item.className = `vault-item${state.activeVaultSig === dataUrl ? " active" : ""}`;
        const img = document.createElement("img");
        img.src = dataUrl;
        item.appendChild(img);
        item.addEventListener("click", () => {
          state.activeVaultSig = dataUrl;
          setTool("sig");
          closePopovers();
          renderVault();
          setStatus("editStatus", "Signature selected — click anywhere on a page to stamp.", "ok");
        });
        const del = document.createElement("button");
        del.type = "button";
        del.className = "vault-del";
        del.textContent = "×";
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          const next = loadVault().filter((_, i) => i !== idx);
          saveVault(next);
          if (state.activeVaultSig === dataUrl) state.activeVaultSig = next[0] || null;
          renderVault();
        });
        item.appendChild(del);
        strip.appendChild(item);
      });
    }

    function activateSig(dataUrl, label) {
      state.activeVaultSig = dataUrl;
      const next = [dataUrl, ...loadVault().filter((x) => x !== dataUrl)];
      saveVault(next);
      renderVault();
      setTool("sig");
      closePopovers();
      setStatus("editStatus", `${label} ready — click anywhere on a page to stamp.`, "ok");
    }

    // --- Inline text editor (for both NEW text & EDIT existing PDF text) ---
    function openInlineEditor(specId, wrapEl, xPct, yPct, optsEdit = {}) {
      const old = wrapEl.querySelector(".ov-inline-input");
      if (old) old.remove();

      const canvas = wrapEl.querySelector(".sejda-page-canvas");
      const size = optsEdit.fontSize || 13;
      const color = optsEdit.colorHex || ed.inkColor || "#1d1d1f";
      const isExisting = Boolean(optsEdit.isExistingPdfText);
      const isReEdit = Boolean(optsEdit.existingOv);

      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "ov-inline-input";
      inp.style.left = `${(xPct * 100).toFixed(2)}%`;
      inp.style.top = `${(yPct * 100).toFixed(2)}%`;
      inp.style.fontSize = `${Math.max(10, Math.round(size * ed.zoom))}px`;
      inp.style.color = color;
      if (isExisting) {
        inp.style.minWidth = `${Math.max(120, Math.round((optsEdit.wPct || 0.25) * canvas.clientWidth) + 18)}px`;
        inp.style.background = optsEdit.bgHex || "#ffffff";
      }
      inp.placeholder = "Type text… (Enter)";
      inp.value = isReEdit ? String(optsEdit.existingOv.text || "") : (isExisting ? String(optsEdit.origText || "") : "");
      wrapEl.querySelector(".overlay-layer").appendChild(inp);
      inp.focus();
      inp.select();

      let done = false;
      const commit = (cancel = false) => {
        if (done) return;
        done = true;
        const val = inp.value.trim();
        inp.remove();
        if (cancel) { renderPageOverlays(specId, wrapEl); return; }
        const list = getList(specId);

        if (isReEdit) {
          if (val) optsEdit.existingOv.text = val;
          else state.overlaysByPageId[specId] = list.filter((x) => x.id !== optsEdit.existingOv.id);
          ed.selectedSpecId = specId;
          ed.selectedOvId = val ? optsEdit.existingOv.id : null;
        } else if (isExisting) {
          if (val === String(optsEdit.origText || "").trim()) {
            renderPageOverlays(specId, wrapEl);
            return;
          }
          const ov = {
            id: makeId("ed"),
            type: "edit_text",
            xPct,
            yPct,
            wPct: optsEdit.wPct || 0.22,
            hPct: optsEdit.hPct || 0.025,
            bgHex: optsEdit.bgHex || "#ffffff",
            text: val,
            fontSize: size,
            colorHex: color,
            bold: Boolean(optsEdit.isBold)
          };
          list.push(ov);
          ed.undoStack.push({ specId, ovId: ov.id });
          ed.selectedSpecId = specId;
          ed.selectedOvId = ov.id;
          setStatus("editStatus", val ? "Updated PDF text inline — click Apply changes when done." : "Cleared PDF text block.", "ok");
        } else if (val) {
          const ov = {
            id: makeId("tx"),
            type: "text",
            xPct,
            yPct,
            text: val,
            fontSize: size,
            colorHex: color,
            bold: true
          };
          list.push(ov);
          ed.undoStack.push({ specId, ovId: ov.id });
          ed.selectedSpecId = specId;
          ed.selectedOvId = ov.id;
          setStatus("editStatus", "Added text — drag to adjust, double-click to edit.", "ok");
        }
        renderPageOverlays(specId, wrapEl);
        syncApplyBar();
      };

      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(false); }
        if (e.key === "Escape") { e.preventDefault(); commit(true); }
      });
      inp.addEventListener("blur", () => commit(false));
    }

    // --- SVG rendering for line / arrow / freehand ---
    function renderPageSvg(specId, wrapEl, previewItem = null) {
      const svg = wrapEl.querySelector(".sejda-svg-layer");
      if (!svg) return;
      const list = getList(specId);
      const ns = "http://www.w3.org/2000/svg";
      svg.innerHTML = "";

      const items = previewItem ? [...list, previewItem] : list;
      for (const ov of items) {
        if (ov.type === "line" || ov.type === "arrow") {
          const x1 = ov.x1Pct * 1000;
          const y1 = ov.y1Pct * 1414;
          const x2 = ov.x2Pct * 1000;
          const y2 = ov.y2Pct * 1414;
          const col = ov.colorHex || "#d70015";
          const sw = Math.max(2.5, (ov.strokeWidth || 2.4) * 1.45);
          const ln = document.createElementNS(ns, "line");
          ln.setAttribute("x1", x1); ln.setAttribute("y1", y1);
          ln.setAttribute("x2", x2); ln.setAttribute("y2", y2);
          ln.setAttribute("stroke", col); ln.setAttribute("stroke-width", sw);
          ln.setAttribute("stroke-linecap", "round");
          svg.appendChild(ln);
          if (ov.type === "arrow") {
            const ang = Math.atan2(y2 - y1, x2 - x1);
            const hl = 20;
            const pA = `${x2 - hl * Math.cos(ang - Math.PI / 6)},${y2 - hl * Math.sin(ang - Math.PI / 6)}`;
            const pB = `${x2 - hl * Math.cos(ang + Math.PI / 6)},${y2 - hl * Math.sin(ang + Math.PI / 6)}`;
            const poly = document.createElementNS(ns, "polyline");
            poly.setAttribute("points", `${pA} ${x2},${y2} ${pB}`);
            poly.setAttribute("fill", "none"); poly.setAttribute("stroke", col);
            poly.setAttribute("stroke-width", sw); poly.setAttribute("stroke-linecap", "round");
            poly.setAttribute("stroke-linejoin", "round");
            svg.appendChild(poly);
          }
        } else if (ov.type === "freehand" && Array.isArray(ov.points) && ov.points.length >= 2) {
          const poly = document.createElementNS(ns, "polyline");
          poly.setAttribute("points", ov.points.map((p) => `${p.xPct * 1000},${p.yPct * 1414}`).join(" "));
          poly.setAttribute("fill", "none");
          poly.setAttribute("stroke", ov.colorHex || "#0071e3");
          poly.setAttribute("stroke-width", Math.max(2.2, (ov.strokeWidth || 2.6) * 1.4));
          poly.setAttribute("stroke-linecap", "round");
          poly.setAttribute("stroke-linejoin", "round");
          svg.appendChild(poly);
        }
      }
    }

    // --- DOM overlays rendering ---
    function renderPageOverlays(specId, wrapEl) {
      const layer = wrapEl.querySelector(".overlay-layer");
      if (!layer) return;
      layer.innerHTML = "";
      renderPageSvg(specId, wrapEl);
      const list = getList(specId);

      for (const ov of list) {
        if (ov.type === "line" || ov.type === "arrow" || ov.type === "freehand") continue;
        const isSel = ed.selectedSpecId === specId && ed.selectedOvId === ov.id;

        // If edit_text, draw a background mask matching the sampled bgHex
        if (ov.type === "edit_text") {
          const mask = document.createElement("div");
          mask.className = "ov-edit-mask";
          mask.style.left = `calc(${(ov.xPct * 100).toFixed(2)}% - 2px)`;
          mask.style.top = `calc(${(ov.yPct * 100).toFixed(2)}% - 2px)`;
          mask.style.width = `calc(${((ov.wPct || 0.2) * 100).toFixed(2)}% + 4px)`;
          mask.style.height = `calc(${((ov.hPct || 0.025) * 100).toFixed(2)}% + 4px)`;
          mask.style.background = ov.bgHex || "#ffffff";
          layer.appendChild(mask);
        }

        const el = document.createElement("div");
        el.className = `ov-item${isSel ? " selected" : ""}`
          + (ov.type === "whiteout" ? " ov-whiteout" : "")
          + (ov.type === "highlight" ? " ov-highlight" : "")
          + (ov.type === "rect" ? " ov-rect" : "")
          + (ov.type === "circle" ? " ov-circle" : "")
          + (ov.type === "edit_text" ? " ov-edited-text" : "");
        el.style.left = `${(ov.xPct * 100).toFixed(2)}%`;
        el.style.top = `${(ov.yPct * 100).toFixed(2)}%`;
        el.dataset.ovid = ov.id;

        if ((ov.type === "sig" || ov.type === "image") && ov.dataUrl) {
          el.style.width = `${((ov.wPct || 0.24) * 100).toFixed(2)}%`;
          el.style.height = `${((ov.hPct || 0.08) * 100).toFixed(2)}%`;
          const img = document.createElement("img");
          img.src = ov.dataUrl;
          el.appendChild(img);
        } else if (ov.type === "whiteout") {
          el.style.width = `${((ov.wPct || 0.18) * 100).toFixed(2)}%`;
          el.style.height = `${((ov.hPct || 0.032) * 100).toFixed(2)}%`;
        } else if (ov.type === "highlight") {
          el.style.width = `${((ov.wPct || 0.2) * 100).toFixed(2)}%`;
          el.style.height = `${((ov.hPct || 0.028) * 100).toFixed(2)}%`;
          el.style.background = ov.colorHex || "#ffe500";
        } else if (ov.type === "rect") {
          el.style.width = `${((ov.wPct || 0.16) * 100).toFixed(2)}%`;
          el.style.height = `${((ov.hPct || 0.08) * 100).toFixed(2)}%`;
          el.style.borderColor = ov.colorHex || "#0071e3";
        } else if (ov.type === "circle") {
          el.style.width = `${((ov.wPct || 0.05) * 100).toFixed(2)}%`;
          el.style.height = `${((ov.hPct || 0.036) * 100).toFixed(2)}%`;
          el.style.color = ov.colorHex || "#0071e3";
          const ring = document.createElement("div");
          ring.className = "circle-ring";
          el.appendChild(ring);
        } else if (ov.type === "check") {
          el.style.fontSize = `${Math.max(12, Math.round((ov.fontSize || 18) * ed.zoom * 1.1))}px`;
          el.style.color = ov.colorHex || "#1e9e49";
          el.textContent = "✓";
        } else if (ov.type === "cross") {
          el.style.fontSize = `${Math.max(12, Math.round((ov.fontSize || 18) * ed.zoom))}px`;
          el.style.color = ov.colorHex || "#d70015";
          el.textContent = "✕";
        } else {
          el.style.fontSize = `${Math.max(9, Math.round((ov.fontSize || 13) * ed.zoom))}px`;
          el.style.color = ov.colorHex || "#1d1d1f";
          el.style.fontWeight = ov.bold === false ? "400" : "600";
          el.textContent = String(ov.text || "");
        }

        // Whiteout click-through when Text tool is active
        if (ov.type === "whiteout") {
          el.addEventListener("click", (e) => {
            if (ed.tool !== "text") return;
            if (e.target.closest(".ov-bar") || e.target.closest(".ov-resize")) return;
            e.stopPropagation();
            const r = wrapEl.querySelector(".sejda-page-canvas").getBoundingClientRect();
            openInlineEditor(specId, wrapEl, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, {});
          });
        }

        // Double-click text/date/edit_text to re-edit inline
        if (ov.type === "text" || ov.type === "date" || ov.type === "edit_text") {
          el.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            openInlineEditor(specId, wrapEl, ov.xPct, ov.yPct, { existingOv: ov, fontSize: ov.fontSize, colorHex: ov.colorHex });
          });
        }

        // Drag to move
        el.addEventListener("pointerdown", (e) => {
          if (e.target.closest(".ov-bar") || e.target.closest(".ov-resize")) return;
          if (ov.type === "whiteout" && ed.tool === "text") return;
          if (ed.tool === "freehand" || ed.tool === "arrow" || ed.tool === "line") return;
          e.stopPropagation();
          ed.activeSpecId = specId;
          if (!isSel) {
            ed.selectedSpecId = specId;
            ed.selectedOvId = ov.id;
            renderAllOverlaysOnly();
          }
          const liveEl = wrapEl.querySelector(`[data-ovid="${ov.id}"]`) || el;
          const r = wrapEl.querySelector(".sejda-page-canvas").getBoundingClientRect();
          const sx = e.clientX, sy = e.clientY, ox = ov.xPct, oy = ov.yPct;
          const onMove = (ev) => {
            ov.xPct = Math.max(0, Math.min(0.95, ox + (ev.clientX - sx) / r.width));
            ov.yPct = Math.max(0, Math.min(0.96, oy + (ev.clientY - sy) / r.height));
            liveEl.style.left = `${(ov.xPct * 100).toFixed(2)}%`;
            liveEl.style.top = `${(ov.yPct * 100).toFixed(2)}%`;
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        });

        // Selected item floating mini-bar + resize handle
        if (isSel) {
          const bar = document.createElement("div");
          bar.className = "ov-bar";
          bar.addEventListener("pointerdown", (e) => e.stopPropagation());
          const addBtn = (lbl, title, cls, fn) => {
            const b = document.createElement("button");
            b.type = "button"; b.textContent = lbl; b.title = title;
            if (cls) b.className = cls;
            b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
            bar.appendChild(b);
          };
          if (["text", "date", "edit_text", "check", "cross"].includes(ov.type)) {
            addBtn("A−", "Smaller", "", () => { ov.fontSize = Math.max(8, (ov.fontSize || 13) - 1.5); renderPageOverlays(specId, wrapEl); });
            addBtn("A+", "Larger", "", () => { ov.fontSize = Math.min(56, (ov.fontSize || 13) + 1.5); renderPageOverlays(specId, wrapEl); });
            const sep = document.createElement("span"); sep.className = "ov-sep"; bar.appendChild(sep);
          }
          if (!["sig", "image", "whiteout"].includes(ov.type)) {
            const dots = ov.type === "highlight" ? ["#ffe500", "#7cf59b", "#ff9ec7", "#8fd3ff"] : ["#1d1d1f", "#0051a8", "#d70015", "#1e9e49"];
            dots.forEach((hex) => {
              const dot = document.createElement("button");
              dot.type = "button"; dot.className = "ov-dot"; dot.style.background = hex;
              dot.addEventListener("click", (e) => { e.stopPropagation(); ov.colorHex = hex; renderPageOverlays(specId, wrapEl); });
              bar.appendChild(dot);
            });
            const sep2 = document.createElement("span"); sep2.className = "ov-sep"; bar.appendChild(sep2);
          }
          addBtn("⧉", "Duplicate", "", () => {
            const clone = { ...ov, id: makeId(), xPct: Math.min(0.92, ov.xPct + 0.025), yPct: Math.min(0.94, ov.yPct + 0.025) };
            getList(specId).push(clone);
            ed.undoStack.push({ specId, ovId: clone.id });
            ed.selectedOvId = clone.id;
            renderPageOverlays(specId, wrapEl);
            syncApplyBar();
          });
          addBtn("×", "Delete", "ov-del", () => {
            state.overlaysByPageId[specId] = getList(specId).filter((x) => x.id !== ov.id);
            ed.selectedOvId = null;
            renderPageOverlays(specId, wrapEl);
            syncApplyBar();
          });
          el.appendChild(bar);

          if (["sig", "image", "whiteout", "highlight", "rect", "circle"].includes(ov.type)) {
            const rh = document.createElement("div");
            rh.className = "ov-resize";
            rh.addEventListener("pointerdown", (e) => {
              e.stopPropagation();
              const r = wrapEl.querySelector(".sejda-page-canvas").getBoundingClientRect();
              const sx = e.clientX, sy = e.clientY;
              const ow = ov.wPct || 0.2, oh = ov.hPct || 0.06;
              const onMove = (ev) => {
                ov.wPct = Math.max(0.025, Math.min(0.88, ow + (ev.clientX - sx) / r.width));
                ov.hPct = Math.max(0.014, Math.min(0.65, oh + (ev.clientY - sy) / r.height));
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

    function renderAllOverlaysOnly() {
      document.querySelectorAll(".sj-page-wrap").forEach((w) => {
        renderPageOverlays(w.dataset.specId, w);
      });
    }

    // --- Full continuous vertical scroll render ---
    async function renderAll() {
      const empty = $("editEmpty");
      const stack = $("sejdaPagesStack");
      const tb = $("sejdaToolbar");
      if (!stack) return;
      stack.innerHTML = "";

      if (!state.pageSpecs.length) {
        if (empty) empty.classList.remove("hidden");
        if (tb) tb.classList.add("hidden");
        syncApplyBar();
        return;
      }
      if (empty) empty.classList.add("hidden");
      if (tb) tb.classList.remove("hidden");
      if (!ed.activeSpecId || !state.pageSpecs.find((s) => s.id === ed.activeSpecId)) {
        ed.activeSpecId = state.pageSpecs[0].id;
      }

      for (let idx = 0; idx < state.pageSpecs.length; idx += 1) {
        const spec = state.pageSpecs[idx];
        const card = document.createElement("div");
        card.className = "sj-page-card";

        // Sejda-style compact page action header
        const hdr = document.createElement("div");
        hdr.className = "sj-page-bar";
        hdr.innerHTML = `<span class="sj-page-num">${idx + 1}${spec.isBlank ? " · Blank" : ""}</span>`;
        const grp = document.createElement("div");
        grp.className = "sj-page-actions";
        const mkAct = (label, title, fn) => {
          const b = document.createElement("button");
          b.type = "button"; b.textContent = label; b.title = title;
          b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
          return b;
        };
        grp.appendChild(mkAct("🗑", "Delete page", () => {
          state.pageSpecs.splice(idx, 1);
          delete state.overlaysByPageId[spec.id];
          onPagesChanged();
          renderAll();
        }));
        grp.appendChild(mkAct("−", "Zoom out", () => {
          ed.zoom = Math.max(0.7, Math.round((ed.zoom - 0.15) * 100) / 100);
          $("sjZoomSel").value = String([0.85, 1.0, 1.12, 1.4].reduce((a, b) => Math.abs(b - ed.zoom) < Math.abs(a - ed.zoom) ? b : a));
          renderAll();
        }));
        grp.appendChild(mkAct("+", "Zoom in", () => {
          ed.zoom = Math.min(1.65, Math.round((ed.zoom + 0.15) * 100) / 100);
          $("sjZoomSel").value = String([0.85, 1.0, 1.12, 1.4].reduce((a, b) => Math.abs(b - ed.zoom) < Math.abs(a - ed.zoom) ? b : a));
          renderAll();
        }));
        grp.appendChild(mkAct("↺", "Rotate left 90°", () => {
          spec.rotation = (spec.rotation - 90 + 360) % 360;
          onPagesChanged();
          renderAll();
        }));
        grp.appendChild(mkAct("↻", "Rotate right 90°", () => {
          spec.rotation = (spec.rotation + 90) % 360;
          onPagesChanged();
          renderAll();
        }));
        hdr.appendChild(grp);
        const ins = mkAct("+ Insert page here", "Insert a blank A4 page after this page", () => {
          state.pageSpecs.splice(idx + 1, 0, { id: makeId("blank"), isBlank: true, width: 595.28, height: 841.89, rotation: 0 });
          onPagesChanged();
          renderAll();
          setStatus("editStatus", `Inserted blank page at Page ${idx + 2}.`, "ok");
        });
        ins.className = "sj-insert-btn";
        hdr.appendChild(ins);
        card.appendChild(hdr);

        const wrap = document.createElement("div");
        wrap.className = "sj-page-wrap";
        wrap.dataset.specId = spec.id;
        wrap.dataset.tool = ed.tool;

        const cv = document.createElement("canvas");
        cv.className = "sejda-page-canvas";
        const textLayer = document.createElement("div");
        textLayer.className = "sejda-text-layer";
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("class", "sejda-svg-layer");
        svg.setAttribute("viewBox", "0 0 1000 1414");
        svg.setAttribute("preserveAspectRatio", "none");
        const ovLayer = document.createElement("div");
        ovLayer.className = "overlay-layer";

        wrap.appendChild(cv);
        wrap.appendChild(textLayer);
        wrap.appendChild(svg);
        wrap.appendChild(ovLayer);
        card.appendChild(wrap);
        stack.appendChild(card);

        // Render page pixels
        if (spec.isBlank) {
          const w = Math.floor((spec.width || 595.28) * ed.zoom);
          const h = Math.floor((spec.height || 841.89) * ed.zoom);
          cv.width = w; cv.height = h;
          const ctx = cv.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
        } else {
          const f = state.files.get(spec.fileId);
          if (f && f.pdfDoc) {
            await core.renderPageToCanvas(f.pdfDoc, spec.pageIndex + 1, cv, ed.zoom, spec.rotation || 0);
            // Populate clickable existing text blocks for Sejda inline editing
            const cKey = `${spec.fileId}_${spec.pageIndex}_${spec.rotation || 0}`;
            let blocks = ed.textBlockCache.get(cKey);
            if (!blocks) {
              blocks = await core.extractEditableTextBlocks(f.pdfDoc, spec.pageIndex + 1, spec.rotation || 0);
              ed.textBlockCache.set(cKey, blocks);
            }
            blocks.forEach((blk) => {
              const hit = document.createElement("div");
              hit.className = "sj-text-hit";
              hit.style.left = `${(blk.xPct * 100).toFixed(2)}%`;
              hit.style.top = `${(blk.yPct * 100).toFixed(2)}%`;
              hit.style.width = `${(blk.wPct * 100).toFixed(2)}%`;
              hit.style.height = `${(blk.hPct * 100).toFixed(2)}%`;
              hit.title = "Click to edit this text";
              hit.addEventListener("click", (e) => {
                if (ed.tool !== "text") return;
                e.stopPropagation();
                ed.activeSpecId = spec.id;
                const bgHex = sampleBgHex(cv, blk.xPct, blk.yPct, blk.wPct, blk.hPct);
                openInlineEditor(spec.id, wrap, blk.xPct, blk.yPct, {
                  isExistingPdfText: true,
                  origText: blk.text,
                  wPct: blk.wPct,
                  hPct: blk.hPct,
                  fontSize: blk.fontSize,
                  isBold: blk.isBold,
                  bgHex
                });
              });
              textLayer.appendChild(hit);
            });
          }
        }

        // Attach pointer interactions on each page wrap
        attachPagePointerHandlers(spec.id, wrap, cv);
        renderPageOverlays(spec.id, wrap);
      }
      syncApplyBar();
    }

    function attachPagePointerHandlers(specId, wrapEl, cv) {
      let dragState = null;

      wrapEl.addEventListener("click", (e) => {
        if (e.target.closest(".ov-item") || e.target.closest(".sj-text-hit") || e.target.closest(".ov-inline-input")) return;
        ed.activeSpecId = specId;
        closePopovers();
        const r = cv.getBoundingClientRect();
        const xPct = Math.max(0, Math.min(0.95, (e.clientX - r.left) / r.width));
        const yPct = Math.max(0, Math.min(0.95, (e.clientY - r.top) / r.height));

        if (ed.tool === "text") {
          openInlineEditor(specId, wrapEl, xPct, yPct, {});
        } else if (ed.tool === "sig") {
          const url = state.activeVaultSig || (sigHasInk ? core.trimTransparentCanvas(sigPad, 6).toDataURL("image/png") : null);
          if (!url) { setStatus("editStatus", "Open Sign ▾ to draw, type, or upload a signature first.", "err"); return; }
          const ov = { id: makeId("sg"), type: "sig", xPct, yPct, wPct: 0.24, hPct: 0.08, dataUrl: url };
          getList(specId).push(ov);
          ed.undoStack.push({ specId, ovId: ov.id });
          ed.selectedSpecId = specId; ed.selectedOvId = ov.id;
          renderPageOverlays(specId, wrapEl);
          syncApplyBar();
        } else if (ed.tool === "date") {
          const ov = { id: makeId("dt"), type: "date", xPct, yPct, text: new Date().toISOString().slice(0, 10), fontSize: 13, colorHex: ed.inkColor, bold: true };
          getList(specId).push(ov);
          ed.undoStack.push({ specId, ovId: ov.id });
          ed.selectedSpecId = specId; ed.selectedOvId = ov.id;
          renderPageOverlays(specId, wrapEl);
          syncApplyBar();
        } else if (ed.tool === "check") {
          const ov = { id: makeId("ck"), type: "check", xPct, yPct, fontSize: 18, colorHex: "#1e9e49" };
          getList(specId).push(ov);
          ed.undoStack.push({ specId, ovId: ov.id });
          ed.selectedSpecId = specId; ed.selectedOvId = ov.id;
          renderPageOverlays(specId, wrapEl);
          syncApplyBar();
        } else if (ed.tool === "cross") {
          const ov = { id: makeId("cr"), type: "cross", xPct, yPct, fontSize: 18, colorHex: "#d70015" };
          getList(specId).push(ov);
          ed.undoStack.push({ specId, ovId: ov.id });
          ed.selectedSpecId = specId; ed.selectedOvId = ov.id;
          renderPageOverlays(specId, wrapEl);
          syncApplyBar();
        }
      });

      wrapEl.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".ov-item") || e.target.closest(".ov-inline-input")) return;
        const dragTools = ["whiteout", "highlight", "rect", "circle", "line", "arrow", "freehand"];
        if (!dragTools.includes(ed.tool)) return;
        e.preventDefault();
        ed.activeSpecId = specId;
        closePopovers();
        const r = cv.getBoundingClientRect();
        const x0 = Math.max(0, Math.min(0.99, (e.clientX - r.left) / r.width));
        const y0 = Math.max(0, Math.min(0.99, (e.clientY - r.top) / r.height));
        dragState = { tool: ed.tool, x0, y0, points: [{ xPct: x0, yPct: y0 }], previewEl: null };

        if (["whiteout", "highlight", "rect", "circle"].includes(ed.tool)) {
          const pv = document.createElement("div");
          pv.className = `sj-drag-preview pv-${ed.tool}`;
          pv.style.left = `${(x0 * 100).toFixed(2)}%`;
          pv.style.top = `${(y0 * 100).toFixed(2)}%`;
          wrapEl.querySelector(".overlay-layer").appendChild(pv);
          dragState.previewEl = pv;
        }

        const onMove = (ev) => {
          if (!dragState) return;
          const x = Math.max(0, Math.min(0.99, (ev.clientX - r.left) / r.width));
          const y = Math.max(0, Math.min(0.99, (ev.clientY - r.top) / r.height));
          if (dragState.tool === "freehand") {
            const last = dragState.points[dragState.points.length - 1];
            if (Math.hypot(x - last.xPct, y - last.yPct) > 0.004) {
              dragState.points.push({ xPct: x, yPct: y });
              renderPageSvg(specId, wrapEl, { type: "freehand", points: dragState.points, colorHex: ed.penColor, strokeWidth: ed.penWidth });
            }
          } else if (dragState.tool === "line" || dragState.tool === "arrow") {
            renderPageSvg(specId, wrapEl, { type: dragState.tool, x1Pct: x0, y1Pct: y0, x2Pct: x, y2Pct: y, colorHex: ed.shapeColor, strokeWidth: 2.4 });
          } else if (dragState.previewEl) {
            dragState.previewEl.style.left = `${(Math.min(x0, x) * 100).toFixed(2)}%`;
            dragState.previewEl.style.top = `${(Math.min(y0, y) * 100).toFixed(2)}%`;
            dragState.previewEl.style.width = `${(Math.abs(x - x0) * 100).toFixed(2)}%`;
            dragState.previewEl.style.height = `${(Math.abs(y - y0) * 100).toFixed(2)}%`;
          }
        };

        const onUp = (ev) => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          if (!dragState) return;
          const ds = dragState; dragState = null;
          if (ds.previewEl) ds.previewEl.remove();
          const x = Math.max(0, Math.min(0.99, (ev.clientX - r.left) / r.width));
          const y = Math.max(0, Math.min(0.99, (ev.clientY - r.top) / r.height));
          const w = Math.abs(x - ds.x0);
          const h = Math.abs(y - ds.y0);
          let ov = null;

          if (ds.tool === "freehand") {
            if (ds.points.length >= 2) ov = { id: makeId("fh"), type: "freehand", points: ds.points, colorHex: ed.penColor, strokeWidth: ed.penWidth };
          } else if (ds.tool === "line" || ds.tool === "arrow") {
            if (Math.hypot(w, h) > 0.015) ov = { id: makeId("sh"), type: ds.tool, x1Pct: ds.x0, y1Pct: ds.y0, x2Pct: x, y2Pct: y, colorHex: ed.shapeColor, strokeWidth: 2.4 };
          } else if (ds.tool === "whiteout") {
            ov = { id: makeId("wo"), type: "whiteout", xPct: Math.min(ds.x0, x), yPct: Math.min(ds.y0, y), wPct: w > 0.015 ? w : 0.2, hPct: h > 0.012 ? h : 0.032 };
          } else if (ds.tool === "highlight") {
            ov = { id: makeId("hl"), type: "highlight", xPct: Math.min(ds.x0, x), yPct: Math.min(ds.y0, y), wPct: w > 0.015 ? w : 0.22, hPct: h > 0.012 ? h : 0.026, colorHex: ed.highlightColor };
          } else if (ds.tool === "rect") {
            ov = { id: makeId("rc"), type: "rect", xPct: Math.min(ds.x0, x), yPct: Math.min(ds.y0, y), wPct: w > 0.015 ? w : 0.16, hPct: h > 0.012 ? h : 0.08, colorHex: ed.shapeColor };
          } else if (ds.tool === "circle") {
            ov = { id: makeId("ci"), type: "circle", xPct: Math.min(ds.x0, x), yPct: Math.min(ds.y0, y), wPct: w > 0.015 ? w : 0.055, hPct: h > 0.012 ? h : 0.038, colorHex: ed.shapeColor };
          }
          if (ov) {
            getList(specId).push(ov);
            ed.undoStack.push({ specId, ovId: ov.id });
            ed.selectedSpecId = specId;
            ed.selectedOvId = ov.id;
            renderPageOverlays(specId, wrapEl);
            syncApplyBar();
          } else {
            renderPageSvg(specId, wrapEl);
          }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
    }

    // --- Wire sticky toolbar & popovers ---
    const sigPad = $("sjSigPad");
    const sigCtx = sigPad.getContext("2d");
    sigCtx.strokeStyle = "#0a0a0c"; sigCtx.lineWidth = 4.2; sigCtx.lineCap = "round"; sigCtx.lineJoin = "round";
    let sigDrawing = false, sigHasInk = false;
    const sigPos = (e) => {
      const r = sigPad.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * sigPad.width, y: ((e.clientY - r.top) / r.height) * sigPad.height };
    };
    sigPad.addEventListener("pointerdown", (e) => { sigDrawing = true; sigHasInk = true; const p = sigPos(e); sigCtx.beginPath(); sigCtx.moveTo(p.x, p.y); e.preventDefault(); });
    sigPad.addEventListener("pointermove", (e) => { if (!sigDrawing) return; const p = sigPos(e); sigCtx.lineTo(p.x, p.y); sigCtx.stroke(); e.preventDefault(); });
    window.addEventListener("pointerup", () => { sigDrawing = false; });

    function bindPopover(btnId, popId) {
      $(btnId).addEventListener("click", (e) => {
        e.stopPropagation();
        const pop = $(popId);
        const wasOpen = pop.classList.contains("open");
        closePopovers();
        if (!wasOpen) {
          pop.classList.add("open");
          ed.activePopover = popId;
        }
      });
    }
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".sj-pop-anchor")) closePopovers();
    });

    bindPopover("sjSignPopBtn", "sjSignPop");
    bindPopover("sjFormsPopBtn", "sjFormsPop");
    bindPopover("sjAnnotatePopBtn", "sjAnnotatePop");
    bindPopover("sjShapesPopBtn", "sjShapesPop");

    $("sjTextBtn").addEventListener("click", () => { closePopovers(); setTool("text"); });
    $("sjWhiteoutBtn").addEventListener("click", () => { closePopovers(); setTool("whiteout"); });
    $("sjImageBtn").addEventListener("click", () => { closePopovers(); $("sjImageInp").click(); });
    $("sjImageInp").addEventListener("change", () => {
      const f = $("sjImageInp").files && $("sjImageInp").files[0];
      if (!f || !state.pageSpecs.length) return;
      const specId = ed.activeSpecId || state.pageSpecs[0].id;
      const r = new FileReader();
      r.onload = () => {
        const ov = { id: makeId("img"), type: "image", xPct: 0.14, yPct: 0.2, wPct: 0.26, hPct: 0.18, dataUrl: String(r.result || "") };
        getList(specId).push(ov);
        ed.undoStack.push({ specId, ovId: ov.id });
        ed.selectedSpecId = specId; ed.selectedOvId = ov.id;
        renderAllOverlaysOnly();
        syncApplyBar();
        setStatus("editStatus", "Image placed — drag to move or resize from corner.", "ok");
      };
      r.readAsDataURL(f);
      $("sjImageInp").value = "";
    });

    document.querySelectorAll("[data-pick-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.hlColor) ed.highlightColor = btn.dataset.hlColor;
        if (btn.dataset.penColor) ed.penColor = btn.dataset.penColor;
        if (btn.dataset.shapeColor) ed.shapeColor = btn.dataset.shapeColor;
        setTool(btn.dataset.pickTool);
        closePopovers();
      });
    });

    // Sign popover sub-tabs
    document.querySelectorAll("#sjSigModeSeg button").forEach((b) => {
      b.addEventListener("click", () => {
        const m = b.dataset.mode;
        document.querySelectorAll("#sjSigModeSeg button").forEach((x) => x.classList.toggle("active", x === b));
        $("sjSigDraw").classList.toggle("hidden", m !== "draw");
        $("sjSigType").classList.toggle("hidden", m !== "type");
        $("sjSigUpload").classList.toggle("hidden", m !== "upload");
      });
    });
    document.querySelectorAll("#sjSigDraw .ink-dot").forEach((d) => {
      d.addEventListener("click", () => {
        document.querySelectorAll("#sjSigDraw .ink-dot").forEach((x) => x.classList.toggle("active", x === d));
        sigCtx.strokeStyle = d.dataset.ink || "#0a0a0c";
      });
    });
    $("sjClearSigBtn").addEventListener("click", () => { sigCtx.clearRect(0, 0, sigPad.width, sigPad.height); sigHasInk = false; });
    $("sjSaveDrawSigBtn").addEventListener("click", () => {
      if (!sigHasInk) { setStatus("editStatus", "Draw your signature first.", "err"); return; }
      activateSig(core.trimTransparentCanvas(sigPad, 8).toDataURL("image/png"), "Drawn signature");
    });

    const syncTypePreviews = () => {
      const nm = $("sjSigTypeInp").value.trim() || "Your Name";
      document.querySelectorAll("#sjSigType .sig-style-btn span").forEach((s) => { s.textContent = nm; s.style.color = ed.sigTypeInk; });
    };
    $("sjSigTypeInp").addEventListener("input", syncTypePreviews);
    document.querySelectorAll("#sjSigType .sig-style-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        ed.sigTypeStyle = btn.dataset.style || "script";
        document.querySelectorAll("#sjSigType .sig-style-btn").forEach((x) => x.classList.toggle("active", x === btn));
      });
    });
    document.querySelectorAll("#sjSigType .ink-dot").forEach((d) => {
      d.addEventListener("click", () => {
        document.querySelectorAll("#sjSigType .ink-dot").forEach((x) => x.classList.toggle("active", x === d));
        ed.sigTypeInk = d.dataset.ink || "#0a0a0c";
        syncTypePreviews();
      });
    });
    $("sjSaveTypeSigBtn").addEventListener("click", () => {
      const nm = $("sjSigTypeInp").value.trim();
      if (!nm) return;
      activateSig(core.renderTypedSignaturePng(nm, ed.sigTypeStyle, ed.sigTypeInk), `Typed signature "${nm}"`);
    });
    $("sjUploadSigBtn").addEventListener("click", () => $("sjUploadSigInp").click());
    $("sjUploadSigInp").addEventListener("change", () => {
      const f = $("sjUploadSigInp").files && $("sjUploadSigInp").files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => activateSig(String(r.result || ""), "Uploaded signature");
      r.readAsDataURL(f);
      $("sjUploadSigInp").value = "";
    });

    $("sjUndoBtn").addEventListener("click", () => {
      const last = ed.undoStack.pop();
      if (!last) return;
      state.overlaysByPageId[last.specId] = getList(last.specId).filter((x) => x.id !== last.ovId);
      if (ed.selectedOvId === last.ovId) ed.selectedOvId = null;
      renderAllOverlaysOnly();
      syncApplyBar();
    });
    $("sjZoomSel").addEventListener("change", () => {
      ed.zoom = Number($("sjZoomSel").value) || 1.12;
      renderAll();
    });
    $("sejdaApplyBtn").addEventListener("click", () => onApplyChanges());

    window.addEventListener("keydown", (e) => {
      if (state.activeTab !== "edit") return;
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.key === "Delete" || e.key === "Backspace") && ed.selectedSpecId && ed.selectedOvId) {
        e.preventDefault();
        state.overlaysByPageId[ed.selectedSpecId] = getList(ed.selectedSpecId).filter((x) => x.id !== ed.selectedOvId);
        ed.selectedOvId = null;
        renderAllOverlaysOnly();
        syncApplyBar();
      } else if (e.key === "Escape") {
        closePopovers();
        if (ed.selectedOvId) { ed.selectedOvId = null; renderAllOverlaysOnly(); }
      }
    });

    renderVault();
    setTool("text");

    return {
      renderAll,
      syncApplyBar,
      setTool,
      getActiveSpecId: () => ed.activeSpecId,
      clearCaches: () => ed.textBlockCache.clear()
    };
  }

  root.QuietPDFSejdaEditor = { createEditor };
})(typeof window !== "undefined" ? window : globalThis);
