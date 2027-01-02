(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.QuietPDFCore = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  function configureWorker() {
    if (root && root.pdfjsLib && root.pdfjsLib.GlobalWorkerOptions) {
      root.pdfjsLib.GlobalWorkerOptions.workerSrc = "./vendor/pdf.worker.min.js";
    }
  }
  configureWorker();

  function getPdfLib() {
    if (root && root.PDFLib) return root.PDFLib;
    throw new Error("PDFLib failed to load locally.");
  }

  function getPdfJs() {
    if (root && root.pdfjsLib) {
      configureWorker();
      return root.pdfjsLib;
    }
    throw new Error("pdf.js failed to load locally.");
  }

  function hexToRgb01(hex) {
    const clean = String(hex || "#1d1d1f").replace("#", "");
    const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0").slice(0, 6);
    const n = parseInt(full, 16);
    return {
      r: ((n >> 16) & 255) / 255,
      g: ((n >> 8) & 255) / 255,
      b: (n & 255) / 255
    };
  }

  function dataUrlToUint8(dataUrl) {
    const parts = String(dataUrl || "").split(",");
    const base64 = parts[1] || "";
    const bin = atob(base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function isWinAnsiSafe(str) {
    return /^[ -~\xA0-\xFF]*$/.test(String(str || ""));
  }

  function trimTransparentCanvas(srcCanvas, padPx = 6) {
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    const ctx = srcCanvas.getContext("2d");
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y += 1) {
      const rowOff = y * w * 4;
      for (let x = 0; x < w; x += 1) {
        if (data[rowOff + x * 4 + 3] > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return srcCanvas;
    const cx = Math.max(0, minX - padPx);
    const cy = Math.max(0, minY - padPx);
    const cw = Math.min(w - cx, maxX - minX + 1 + padPx * 2);
    const ch = Math.min(h - cy, maxY - minY + 1 + padPx * 2);
    const out = document.createElement("canvas");
    out.width = Math.max(1, cw);
    out.height = Math.max(1, ch);
    out.getContext("2d").drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
    return out;
  }

  function renderTextToPng(text, fontSizePt, colorHex = "#1d1d1f", bold = false, opacity = 1.0) {
    const scale = 3;
    const px = Math.max(12, fontSizePt * scale);
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    const fontStack = `${bold ? "700 " : "500 "}${px}px -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif`;
    ctx.font = fontStack;
    const metrics = ctx.measureText(text);
    const tw = Math.ceil(metrics.width) + scale * 8;
    const th = Math.ceil(px * 1.45) + scale * 6;
    c.width = Math.max(16, tw);
    c.height = Math.max(16, th);
    ctx.font = fontStack;
    ctx.globalAlpha = opacity;
    ctx.fillStyle = colorHex || "#1d1d1f";
    ctx.textBaseline = "middle";
    ctx.fillText(text, scale * 3, th / 2);
    const trimmed = trimTransparentCanvas(c, 3);
    return {
      dataUrl: trimmed.toDataURL("image/png"),
      ptWidth: trimmed.width / scale,
      ptHeight: trimmed.height / scale
    };
  }

  function renderTypedSignaturePng(name, styleId = "script", colorHex = "#0a0a0c") {
    const txt = String(name || "").trim() || "Signature";
    const c = document.createElement("canvas");
    c.width = 760;
    c.height = 200;
    const ctx = c.getContext("2d");
    let fontSpec = 'italic 78px "Segoe Script", "Lucida Handwriting", "Brush Script MT", "Apple Chancery", cursive';
    let slant = 0;
    if (styleId === "modern") {
      fontSpec = 'italic 700 74px "Segoe Print", "Bradley Hand", "Comic Sans MS", "Snell Roundhand", cursive';
      slant = -0.14;
    } else if (styleId === "formal") {
      fontSpec = 'italic 600 72px "Georgia", "Palatino Linotype", "Times New Roman", serif';
      slant = -0.08;
    }
    ctx.save();
    ctx.font = fontSpec;
    ctx.fillStyle = colorHex || "#0a0a0c";
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    if (slant) {
      ctx.translate(c.width / 2, c.height / 2);
      ctx.transform(1, 0, slant, 1, 0, 0);
      ctx.fillText(txt, 0, 0);
    } else {
      ctx.fillText(txt, c.width / 2, c.height / 2);
    }
    ctx.restore();

    if (styleId === "modern") {
      const m = ctx.measureText(txt);
      const uw = Math.min(c.width - 80, Math.max(140, m.width * 0.92));
      ctx.strokeStyle = colorHex || "#0a0a0c";
      ctx.lineWidth = 4.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(c.width / 2 - uw / 2, 148);
      ctx.quadraticCurveTo(c.width / 2, 134, c.width / 2 + uw / 2, 144);
      ctx.stroke();
    }
    const trimmed = trimTransparentCanvas(c, 10);
    return trimmed.toDataURL("image/png");
  }

  function formatBytes(bytes) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function parsePageRanges(rangeStr, maxPages) {
    const max = Math.max(0, Math.floor(Number(maxPages) || 0));
    const s = String(rangeStr || "").trim();
    if (!s) {
      return Array.from({ length: max }, (_, i) => i + 1);
    }
    const out = [];
    const seen = new Set();
    const parts = s.split(/[,;\s]+/).filter(Boolean);
    for (const part of parts) {
      const m = part.match(/^(\d+)(?:-(\d+))?$/);
      if (!m) continue;
      let a = Number(m[1]);
      let b = m[2] ? Number(m[2]) : a;
      if (a > b) { const tmp = a; a = b; b = tmp; }
      for (let p = Math.max(1, a); p <= Math.min(max, b); p += 1) {
        if (!seen.has(p)) {
          seen.add(p);
          out.push(p);
        }
      }
    }
    return out.length ? out : Array.from({ length: max }, (_, i) => i + 1);
  }

  async function generateSamplePdfBytes() {
    const { PDFDocument, StandardFonts, rgb } = getPdfLib();
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);

    // Page 1: Invoice with confidential ID line for redaction demo
    const p1 = doc.addPage([595.28, 841.89]);
    p1.drawRectangle({ x: 0, y: 760, width: 595.28, height: 82, color: rgb(0.96, 0.96, 0.97) });
    p1.drawText("QuietPDF Studio", { x: 48, y: 800, size: 22, font: bold, color: rgb(0.08, 0.08, 0.1) });
    p1.drawText("Sample Invoice #INV-2027-001", { x: 48, y: 778, size: 11, font, color: rgb(0.42, 0.42, 0.45) });
    p1.drawText("OFFLINE DEMO · ZERO UPLOAD", { x: 378, y: 794, size: 10, font: bold, color: rgb(0.12, 0.62, 0.29) });

    p1.drawText("Billed To: Apex Advisory Sdn Bhd", { x: 48, y: 716, size: 12, font: bold, color: rgb(0.1, 0.1, 0.12) });
    p1.drawText("Date: 2027-01-02   |   Due: 2027-01-16", { x: 48, y: 696, size: 10.5, font, color: rgb(0.35, 0.35, 0.38) });

    // Secret ID highlight box (ideal target for Redact tab test)
    p1.drawRectangle({ x: 44, y: 642, width: 507, height: 34, color: rgb(1.0, 0.95, 0.9), borderColor: rgb(0.92, 0.55, 0.2), borderWidth: 0.8 });
    p1.drawText("Secret ID: CONFIDENTIAL-IC-901231-14-5588", { x: 54, y: 655, size: 12, font: bold, color: rgb(0.75, 0.1, 0.1) });

    // Line items table
    p1.drawText("Item", { x: 48, y: 598, size: 10.5, font: bold, color: rgb(0.3, 0.3, 0.35) });
    p1.drawText("Qty", { x: 320, y: 598, size: 10.5, font: bold, color: rgb(0.3, 0.3, 0.35) });
    p1.drawText("Unit Price", { x: 382, y: 598, size: 10.5, font: bold, color: rgb(0.3, 0.3, 0.35) });
    p1.drawText("Total", { x: 486, y: 598, size: 10.5, font: bold, color: rgb(0.3, 0.3, 0.35) });
    p1.drawLine({ start: { x: 48, y: 590 }, end: { x: 546, y: 590 }, thickness: 0.8, color: rgb(0.8, 0.8, 0.83) });

    const items = [
      ["Brand Design System & UI Kit", "1", "$1,200.00", "$1,200.00"],
      ["Local PDF Automation Workflow", "2", "$450.00", "$900.00"],
      ["Security Audit & QA Testing", "1", "$380.00", "$380.00"],
      ["Lifetime Studio License (Pro)", "1", "$14.90", "$14.90"]
    ];
    items.forEach((row, idx) => {
      const y = 564 - idx * 30;
      p1.drawText(row[0], { x: 48, y, size: 10.5, font, color: rgb(0.12, 0.12, 0.14) });
      p1.drawText(row[1], { x: 324, y, size: 10.5, font, color: rgb(0.12, 0.12, 0.14) });
      p1.drawText(row[2], { x: 382, y, size: 10.5, font, color: rgb(0.12, 0.12, 0.14) });
      p1.drawText(row[3], { x: 486, y, size: 10.5, font: bold, color: rgb(0.12, 0.12, 0.14) });
      p1.drawLine({ start: { x: 48, y: y - 10 }, end: { x: 546, y: y - 10 }, thickness: 0.4, color: rgb(0.88, 0.88, 0.9) });
    });

    p1.drawText("TOTAL DUE: $2,494.90", { x: 392, y: 422, size: 13, font: bold, color: rgb(0, 0.44, 0.89) });
    p1.drawText("Bank Details: Maybank Berhad · Account 5140-8823-9901 (Demo Only)", { x: 48, y: 360, size: 10, font, color: rgb(0.35, 0.35, 0.38) });
    p1.drawText("Try: Organize pages · Fill & Sign · Draw black box over Secret ID in Redact tab · Compress locally.", { x: 48, y: 82, size: 9.5, font, color: rgb(0.48, 0.48, 0.52) });
    p1.drawText("Page 1 of 3", { x: 272, y: 36, size: 9.5, font, color: rgb(0.5, 0.5, 0.54) });

    // Page 2: Service Agreement & Signature Block
    const p2 = doc.addPage([595.28, 841.89]);
    p2.drawText("Service Agreement & Acceptance", { x: 48, y: 780, size: 20, font: bold, color: rgb(0.08, 0.08, 0.1) });
    p2.drawText("1. Confidentiality & Local Processing", { x: 48, y: 730, size: 12.5, font: bold, color: rgb(0.12, 0.12, 0.14) });
    p2.drawText("All documents processed inside QuietPDF Studio remain exclusively on the user's local device.", { x: 48, y: 708, size: 10.5, font, color: rgb(0.28, 0.28, 0.32) });
    p2.drawText("No file bytes are uploaded to any third-party cloud server during merge, split, sign, or redaction.", { x: 48, y: 690, size: 10.5, font, color: rgb(0.28, 0.28, 0.32) });
    p2.drawText("2. Payment Terms", { x: 48, y: 648, size: 12.5, font: bold, color: rgb(0.12, 0.12, 0.14) });
    p2.drawText("Payment is due within 14 calendar days from the invoice date. Lifetime software licenses incur zero", { x: 48, y: 626, size: 10.5, font, color: rgb(0.28, 0.28, 0.32) });
    p2.drawText("recurring subscription fees and never trigger surprise 7-day trial renewals.", { x: 48, y: 608, size: 10.5, font, color: rgb(0.28, 0.28, 0.32) });
    p2.drawText("3. Authorized Signature", { x: 48, y: 520, size: 12.5, font: bold, color: rgb(0.12, 0.12, 0.14) });
    p2.drawRectangle({ x: 48, y: 392, width: 250, height: 100, borderColor: rgb(0.75, 0.75, 0.78), borderWidth: 1, color: rgb(0.98, 0.98, 0.99) });
    p2.drawText("Sign inside this box (Fill & Sign tab)", { x: 64, y: 404, size: 9, font, color: rgb(0.55, 0.55, 0.58) });
    p2.drawRectangle({ x: 332, y: 392, width: 210, height: 100, borderColor: rgb(0.75, 0.75, 0.78), borderWidth: 1, color: rgb(0.98, 0.98, 0.99) });
    p2.drawText("Date / Company Stamp", { x: 348, y: 404, size: 9, font, color: rgb(0.55, 0.55, 0.58) });
    p2.drawText("Page 2 of 3", { x: 272, y: 36, size: 9.5, font, color: rgb(0.5, 0.5, 0.54) });

    // Page 3: Appendix & Eye-care reading test
    const p3 = doc.addPage([595.28, 841.89]);
    p3.drawText("Appendix A — Quiet Reader & Export Notes", { x: 48, y: 780, size: 20, font: bold, color: rgb(0.08, 0.08, 0.1) });
    const paras = [
      "Welcome to Quiet Reader. Switch between Porcelain Light, Space Black Dark, and warm Sepia",
      "reading modes without straining your eyes during late-night contract reviews.",
      "",
      "Security Note on True Redaction:",
      "Unlike free editors that merely place a black rectangle over text (which anyone can copy or",
      "delete), QuietPDF Studio rasterizes every redacted page at 2x resolution and permanently burns",
      "solid black pixels over the sensitive region. The underlying text layer is destroyed forever.",
      "",
      "Privacy Promise:",
      "Your browser handles 100% of PDF parsing, thumbnail rendering, signing, compression, and export."
    ];
    paras.forEach((line, idx) => {
      p3.drawText(line, { x: 48, y: 726 - idx * 24, size: 11.5, font: line.endsWith(":") ? bold : font, color: rgb(0.18, 0.18, 0.22) });
    });
    p3.drawText("Page 3 of 3", { x: 272, y: 36, size: 9.5, font, color: rgb(0.5, 0.5, 0.54) });

    return doc.save();
  }

  async function loadPdfDocument(uint8Array) {
    const pdfjs = getPdfJs();
    const raw = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array);
    const bytes = raw.slice();
    const pdfDoc = await pdfjs.getDocument({ data: raw.slice() }).promise;
    return { pdfDoc, numPages: pdfDoc.numPages, bytes };
  }

  async function renderPageToCanvas(pdfDoc, pageNum, canvas, scale = 1.0, rotationDelta = 0) {
    const page = await pdfDoc.getPage(pageNum);
    const baseRot = page.rotate || 0;
    const viewport = page.getViewport({ scale, rotation: (baseRot + rotationDelta + 360) % 360 });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return { width: viewport.width, height: viewport.height, viewport };
  }

  async function buildOrganizedPdf(filesMap, pageSpecs) {
    const { PDFDocument, degrees } = getPdfLib();
    const outDoc = await PDFDocument.create();
    const loadedCache = new Map();

    for (const spec of pageSpecs) {
      if (!loadedCache.has(spec.fileId)) {
        const entry = filesMap.get(spec.fileId);
        if (!entry) continue;
        loadedCache.set(spec.fileId, await PDFDocument.load(entry.bytes, { ignoreEncryption: true }));
      }
      const srcDoc = loadedCache.get(spec.fileId);
      if (spec.pageIndex < 0 || spec.pageIndex >= srcDoc.getPageCount()) continue;
      const [copied] = await outDoc.copyPages(srcDoc, [spec.pageIndex]);
      const baseRot = copied.getRotation().angle || 0;
      const totalRot = (baseRot + (Number(spec.rotation) || 0) + 360) % 360;
      copied.setRotation(degrees(totalRot));
      outDoc.addPage(copied);
    }
    return outDoc.save();
  }

  async function extractEditableTextBlocks(pdfDoc, pageNum, rotationDelta = 0) {
    const pdfjs = getPdfJs();
    const page = await pdfDoc.getPage(pageNum);
    const baseRot = page.rotate || 0;
    const viewport = page.getViewport({ scale: 1.0, rotation: (baseRot + rotationDelta + 360) % 360 });
    const tc = await page.getTextContent();
    const styles = tc.styles || {};
    const rawRuns = [];

    for (const item of tc.items || []) {
      const s = String(item.str || "");
      if (!s.trim()) continue;
      const tx = pdfjs.Util.transform(viewport.transform, item.transform);
      const x = tx[4];
      const baselineY = tx[5];
      const fontH = Math.max(6, Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 11);
      const w = Math.max(4, Math.abs(item.width || 0));
      const topY = baselineY - fontH * 0.88;
      const sty = styles[item.fontName] || {};
      const family = String(sty.fontFamily || item.fontName || "").toLowerCase();
      const isBold = /bold|black|heavy|medi|semi/i.test(String(item.fontName || "") + " " + family);

      rawRuns.push({
        text: s,
        x,
        y: topY,
        baselineY,
        w,
        h: fontH * 1.18,
        fontSize: fontH,
        isBold
      });
    }

    // Group adjacent text runs on the same baseline into editable lines/phrases
    rawRuns.sort((a, b) => (Math.abs(a.baselineY - b.baselineY) < 4.5 ? a.x - b.x : a.baselineY - b.baselineY));
    const lines = [];
    for (const r of rawRuns) {
      const prev = lines[lines.length - 1];
      if (
        prev &&
        Math.abs(prev.baselineY - r.baselineY) < Math.max(4.5, prev.fontSize * 0.35) &&
        (r.x - (prev.x + prev.w)) < Math.max(16, prev.fontSize * 1.8) &&
        (r.x - (prev.x + prev.w)) > -8
      ) {
        const gap = r.x - (prev.x + prev.w);
        const needSpace = gap > prev.fontSize * 0.18 && !prev.text.endsWith(" ") && !r.text.startsWith(" ");
        prev.text += (needSpace ? " " : "") + r.text;
        const right = Math.max(prev.x + prev.w, r.x + r.w);
        prev.y = Math.min(prev.y, r.y);
        prev.w = right - prev.x;
        prev.h = Math.max(prev.h, r.h);
        prev.fontSize = Math.max(prev.fontSize, r.fontSize);
        prev.isBold = prev.isBold && r.isBold;
      } else {
        lines.push({ ...r });
      }
    }

    const vw = viewport.width || 595.28;
    const vh = viewport.height || 841.89;
    return lines.map((ln, idx) => ({
      id: `tb_${pageNum}_${idx}`,
      text: ln.text,
      xPct: Math.max(0, Math.min(0.98, ln.x / vw)),
      yPct: Math.max(0, Math.min(0.98, ln.y / vh)),
      wPct: Math.max(0.015, Math.min(0.98, ln.w / vw)),
      hPct: Math.max(0.014, Math.min(0.25, ln.h / vh)),
      fontSize: Math.round(ln.fontSize * 10) / 10,
      isBold: ln.isBold
    }));
  }

  async function renderOverlaysOntoPage(doc, page, list, fontReg, fontBold, embedDataUrl) {
    const { rgb } = getPdfLib();
    const { width, height } = page.getSize();
    if (!Array.isArray(list) || !list.length) return;

    // Pass 1: Background masks (whiteout & edit_text cover rects sampled from canvas bgHex)
    for (const ov of list) {
      if (ov.type !== "whiteout" && ov.type !== "edit_text") continue;
      const x = (Number(ov.xPct) || 0) * width;
      const yTop = (Number(ov.yPct) || 0) * height;
      const pad = ov.type === "edit_text" ? 2 : 0;
      const w = Math.max(8, (Number(ov.wPct) || 0.18) * width) + pad * 2;
      const h = Math.max(8, (Number(ov.hPct) || 0.032) * height) + pad * 2;
      const bg = ov.type === "edit_text" ? hexToRgb01(ov.bgHex || "#ffffff") : { r: 1, g: 1, b: 1 };
      page.drawRectangle({
        x: Math.max(0, x - pad),
        y: Math.max(0, height - yTop - h + pad),
        width: w,
        height: h,
        color: rgb(bg.r, bg.g, bg.b)
      });
    }

    // Pass 2: Translucent highlighter strokes
    for (const ov of list) {
      if (ov.type !== "highlight") continue;
      const x = (Number(ov.xPct) || 0) * width;
      const yTop = (Number(ov.yPct) || 0) * height;
      const w = Math.max(8, (Number(ov.wPct) || 0.16) * width);
      const h = Math.max(6, (Number(ov.hPct) || 0.025) * height);
      const c = hexToRgb01(ov.colorHex || "#ffe500");
      page.drawRectangle({
        x,
        y: Math.max(0, height - yTop - h),
        width: w,
        height: h,
        color: rgb(c.r, c.g, c.b),
        opacity: 0.34
      });
    }

    // Pass 3: Foreground content (images, signatures, shapes, vectors, freehand, text)
    for (const ov of list) {
      if (ov.type === "whiteout" || ov.type === "highlight") continue;
      const x = (Number(ov.xPct) || 0) * width;
      const yTop = (Number(ov.yPct) || 0) * height;

      if ((ov.type === "sig" || ov.type === "image") && ov.dataUrl) {
        const img = await embedDataUrl(ov.dataUrl);
        const w = Math.max(20, (Number(ov.wPct) || 0.24) * width);
        const h = Math.max(14, (Number(ov.hPct) || 0.08) * height);
        page.drawImage(img, { x, y: Math.max(0, height - yTop - h), width: w, height: h });
      } else if (ov.type === "rect") {
        const w = Math.max(10, (Number(ov.wPct) || 0.16) * width);
        const h = Math.max(10, (Number(ov.hPct) || 0.08) * height);
        const c = hexToRgb01(ov.colorHex || "#0071e3");
        page.drawRectangle({
          x,
          y: Math.max(0, height - yTop - h),
          width: w,
          height: h,
          borderColor: rgb(c.r, c.g, c.b),
          borderWidth: Math.max(1.5, Number(ov.strokeWidth) || 2.2)
        });
      } else if (ov.type === "circle") {
        const w = Math.max(14, (Number(ov.wPct) || 0.045) * width);
        const h = Math.max(14, (Number(ov.hPct) || 0.032) * height);
        const c = hexToRgb01(ov.colorHex || "#0071e3");
        page.drawEllipse({
          x: x + w / 2,
          y: Math.max(h / 2, height - yTop - h / 2),
          xScale: w / 2,
          yScale: h / 2,
          borderColor: rgb(c.r, c.g, c.b),
          borderWidth: Math.max(1.6, Math.min(3.8, Number(ov.strokeWidth) || Math.min(w, h) * 0.09))
        });
      } else if (ov.type === "line" || ov.type === "arrow") {
        const x1 = (Number(ov.x1Pct) || 0) * width;
        const y1 = height - (Number(ov.y1Pct) || 0) * height;
        const x2 = (Number(ov.x2Pct) || 0) * width;
        const y2 = height - (Number(ov.y2Pct) || 0) * height;
        const c = hexToRgb01(ov.colorHex || "#d70015");
        const col = rgb(c.r, c.g, c.b);
        const thick = Math.max(1.6, Number(ov.strokeWidth) || 2.4);
        page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: thick, color: col });
        if (ov.type === "arrow") {
          const ang = Math.atan2(y2 - y1, x2 - x1);
          const head = Math.max(9, thick * 4.5);
          page.drawLine({
            start: { x: x2, y: y2 },
            end: { x: x2 - head * Math.cos(ang - Math.PI / 6), y: y2 - head * Math.sin(ang - Math.PI / 6) },
            thickness: thick, color: col
          });
          page.drawLine({
            start: { x: x2, y: y2 },
            end: { x: x2 - head * Math.cos(ang + Math.PI / 6), y: y2 - head * Math.sin(ang + Math.PI / 6) },
            thickness: thick, color: col
          });
        }
      } else if (ov.type === "freehand" && Array.isArray(ov.points) && ov.points.length >= 2) {
        const c = hexToRgb01(ov.colorHex || "#0071e3");
        const col = rgb(c.r, c.g, c.b);
        const thick = Math.max(1.4, Number(ov.strokeWidth) || 2.2);
        for (let i = 1; i < ov.points.length; i += 1) {
          const p0 = ov.points[i - 1];
          const p1 = ov.points[i];
          page.drawLine({
            start: { x: p0.xPct * width, y: height - p0.yPct * height },
            end: { x: p1.xPct * width, y: height - p1.yPct * height },
            thickness: thick,
            color: col
          });
        }
      } else if (ov.type === "check") {
        const s = Math.max(12, Math.min(72, (Number(ov.fontSize) || 18) * 1.15));
        const c = hexToRgb01(ov.colorHex || "#1e9e49");
        const col = rgb(c.r, c.g, c.b);
        const yBot = Math.max(0, height - yTop - s);
        const thick = Math.max(1.8, s * 0.14);
        page.drawLine({ start: { x: x + s * 0.12, y: yBot + s * 0.48 }, end: { x: x + s * 0.38, y: yBot + s * 0.16 }, thickness: thick, color: col });
        page.drawLine({ start: { x: x + s * 0.36, y: yBot + s * 0.16 }, end: { x: x + s * 0.9, y: yBot + s * 0.86 }, thickness: thick, color: col });
      } else if (ov.type === "cross") {
        const s = Math.max(12, Math.min(72, (Number(ov.fontSize) || 18) * 1.05));
        const c = hexToRgb01(ov.colorHex || "#d70015");
        const col = rgb(c.r, c.g, c.b);
        const yBot = Math.max(0, height - yTop - s);
        const thick = Math.max(1.8, s * 0.13);
        page.drawLine({ start: { x: x + s * 0.18, y: yBot + s * 0.18 }, end: { x: x + s * 0.82, y: yBot + s * 0.82 }, thickness: thick, color: col });
        page.drawLine({ start: { x: x + s * 0.18, y: yBot + s * 0.82 }, end: { x: x + s * 0.82, y: yBot + s * 0.18 }, thickness: thick, color: col });
      } else {
        const txt = String(ov.text || "");
        if (!txt) continue;
        const size = Math.max(7, Math.min(60, Number(ov.fontSize) || 14));
        const colorHex = ov.colorHex || "#1d1d1f";
        const c = hexToRgb01(colorHex);
        const isBold = ov.bold !== false;
        if (isWinAnsiSafe(txt)) {
          page.drawText(txt, {
            x,
            y: Math.max(0, height - yTop - size * 0.92),
            size,
            font: isBold ? fontBold : fontReg,
            color: rgb(c.r, c.g, c.b)
          });
        } else {
          const r = renderTextToPng(txt, size, colorHex, isBold, 1.0);
          const img = await embedDataUrl(r.dataUrl);
          page.drawImage(img, {
            x,
            y: Math.max(0, height - yTop - r.ptHeight * 0.92),
            width: r.ptWidth,
            height: r.ptHeight
          });
        }
      }
    }
  }

  async function buildEditedPdf(filesMap, pageSpecs, overlaysByPageId) {
    const { PDFDocument, StandardFonts, degrees } = getPdfLib();
    const outDoc = await PDFDocument.create();
    const fontReg = await outDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await outDoc.embedFont(StandardFonts.HelveticaBold);
    const loadedCache = new Map();
    const pngCache = new Map();

    async function embedDataUrl(url) {
      let img = pngCache.get(url);
      if (!img) {
        const imgBytes = dataUrlToUint8(url);
        img = url.startsWith("data:image/jpeg")
          ? await outDoc.embedJpg(imgBytes)
          : await outDoc.embedPng(imgBytes);
        pngCache.set(url, img);
      }
      return img;
    }

    for (const spec of pageSpecs || []) {
      let page;
      if (spec.isBlank) {
        page = outDoc.addPage([spec.width || 595.28, spec.height || 841.89]);
      } else {
        if (!loadedCache.has(spec.fileId)) {
          const entry = filesMap.get(spec.fileId);
          if (!entry) continue;
          loadedCache.set(spec.fileId, await PDFDocument.load(entry.bytes, { ignoreEncryption: true }));
        }
        const srcDoc = loadedCache.get(spec.fileId);
        if (spec.pageIndex < 0 || spec.pageIndex >= srcDoc.getPageCount()) continue;
        const [copied] = await outDoc.copyPages(srcDoc, [spec.pageIndex]);
        const baseRot = copied.getRotation().angle || 0;
        copied.setRotation(degrees((baseRot + (Number(spec.rotation) || 0) + 360) % 360));
        page = outDoc.addPage(copied);
      }
      const ovs = overlaysByPageId && overlaysByPageId[spec.id];
      if (ovs && ovs.length) {
        await renderOverlaysOntoPage(outDoc, page, ovs, fontReg, fontBold, embedDataUrl);
      }
    }
    return outDoc.save();
  }

  async function buildSignedPdf(sourceBytes, overlaysByPage) {
    const { PDFDocument, StandardFonts } = getPdfLib();
    const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    const fontReg = await doc.embedFont(StandardFonts.Helvetica);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const pages = doc.getPages();
    const pngCache = new Map();
    async function embedDataUrl(url) {
      let img = pngCache.get(url);
      if (!img) {
        const imgBytes = dataUrlToUint8(url);
        img = url.startsWith("data:image/jpeg")
          ? await doc.embedJpg(imgBytes)
          : await doc.embedPng(imgBytes);
        pngCache.set(url, img);
      }
      return img;
    }
    for (const [pageNumKey, list] of Object.entries(overlaysByPage || {})) {
      const pIdx = Number(pageNumKey) - 1;
      if (pIdx < 0 || pIdx >= pages.length || !Array.isArray(list) || !list.length) continue;
      await renderOverlaysOntoPage(doc, pages[pIdx], list, fontReg, fontBold, embedDataUrl);
    }
    return doc.save();
  }

  async function buildRedactedAndWatermarkedPdf(pdfDoc, sourceBytes, redactionsByPage, watermarkCfg) {
    const { PDFDocument, StandardFonts, rgb, degrees } = getPdfLib();
    const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    const outDoc = await PDFDocument.create();
    const srcPages = srcDoc.getPages();
    const wmText = watermarkCfg && String(watermarkCfg.text || "").trim();
    const wmOpacity = Math.max(0.05, Math.min(0.6, Number(watermarkCfg && watermarkCfg.opacity) || 0.16));
    const wmSize = Math.max(20, Math.min(120, Number(watermarkCfg && watermarkCfg.size) || 48));
    const wmFont = wmText && isWinAnsiSafe(wmText) ? await outDoc.embedFont(StandardFonts.HelveticaBold) : null;
    const wmPng = wmText && !isWinAnsiSafe(wmText) ? await outDoc.embedPng(dataUrlToUint8(renderTextToPng(wmText, wmSize, "#73737a", true, wmOpacity).dataUrl)) : null;

    for (let pNum = 1; pNum <= srcPages.length; pNum += 1) {
      const boxes = (redactionsByPage && Array.isArray(redactionsByPage[pNum])) ? redactionsByPage[pNum] : [];
      const { width: ptW, height: ptH } = srcPages[pNum - 1].getSize();
      let page;

      if (boxes.length > 0) {
        // TRUE PERMANENT REDACTION: render to 2x raster canvas, burn solid #000000 rectangles, embed PNG
        // This 100% DESTROYS the underlying selectable text layer on redacted pages!
        const off = document.createElement("canvas");
        await renderPageToCanvas(pdfDoc, pNum, off, 2.0);
        const ctx = off.getContext("2d");
        ctx.fillStyle = "#000000";
        for (const b of boxes) {
          ctx.fillRect(
            b.xPct * off.width,
            b.yPct * off.height,
            b.wPct * off.width,
            b.hPct * off.height
          );
        }
        const pngData = off.toDataURL("image/png");
        const pngImg = await outDoc.embedPng(dataUrlToUint8(pngData));
        page = outDoc.addPage([ptW, ptH]);
        page.drawImage(pngImg, { x: 0, y: 0, width: ptW, height: ptH });
      } else {
        const [copied] = await outDoc.copyPages(srcDoc, [pNum - 1]);
        page = outDoc.addPage(copied);
      }

      if (wmText && wmFont) {
        const textW = wmFont.widthOfTextAtSize(wmText, wmSize);
        page.drawText(wmText, {
          x: Math.max(20, (ptW - textW * 0.78) / 2),
          y: ptH * 0.42,
          size: wmSize,
          font: wmFont,
          color: rgb(0.45, 0.45, 0.48),
          opacity: wmOpacity,
          rotate: degrees(38)
        });
      } else if (wmText && wmPng) {
        const rw = Math.min(ptW * 0.82, wmPng.width / 3);
        const rh = wmPng.height * (rw / wmPng.width);
        page.drawImage(wmPng, {
          x: Math.max(24, (ptW - rw * 0.78) / 2),
          y: ptH * 0.42,
          width: rw,
          height: rh,
          rotate: degrees(38)
        });
      }
    }
    return outDoc.save();
  }

  async function compressPdfLocally(pdfDoc, origSize, quality = 0.65, scale = 1.25, onProgress) {
    const { PDFDocument } = getPdfLib();
    const outDoc = await PDFDocument.create();
    const total = pdfDoc.numPages;

    for (let pNum = 1; pNum <= total; pNum += 1) {
      const pdfPage = await pdfDoc.getPage(pNum);
      const baseVp = pdfPage.getViewport({ scale: 1.0 });
      const off = document.createElement("canvas");
      await renderPageToCanvas(pdfDoc, pNum, off, scale);
      const jpgUrl = off.toDataURL("image/jpeg", Math.max(0.25, Math.min(0.95, quality)));
      const jpgImg = await outDoc.embedJpg(dataUrlToUint8(jpgUrl));
      const newPage = outDoc.addPage([baseVp.width, baseVp.height]);
      newPage.drawImage(jpgImg, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
      if (typeof onProgress === "function") {
        onProgress(Math.round((pNum / total) * 100), pNum, total);
      }
    }
    const bytes = await outDoc.save();
    const newSize = bytes.byteLength;
    const savedPct = origSize > 0 ? Number((((origSize - newSize) / origSize) * 100).toFixed(1)) : 0;
    return { bytes, origSize, newSize, savedPct };
  }

  async function imagesToPdf(imageItems) {
    const { PDFDocument } = getPdfLib();
    const doc = await PDFDocument.create();
    for (const item of imageItems) {
      const isPng = /png/i.test(item.mime || item.name);
      const img = isPng ? await doc.embedPng(item.bytes) : await doc.embedJpg(item.bytes);
      const { width, height } = img.scale(1);
      const page = doc.addPage([width, height]);
      page.drawImage(img, { x: 0, y: 0, width, height });
    }
    return doc.save();
  }

  async function exportPagesAsImages(pdfDoc, pageNums, format = "image/png", quality = 0.92, scale = 2.0) {
    const ext = format === "image/jpeg" ? "jpg" : "png";
    const results = [];
    for (const pNum of pageNums) {
      const off = document.createElement("canvas");
      await renderPageToCanvas(pdfDoc, pNum, off, scale);
      const dataUrl = off.toDataURL(format, quality);
      const blob = new Blob([dataUrlToUint8(dataUrl)], { type: format });
      results.push({
        pageNum: pNum,
        blobUrl: URL.createObjectURL(blob),
        filename: `quietpdf_page_${pNum}.${ext}`
      });
    }
    return results;
  }

  async function extractAllPagesText(pdfDoc) {
    const pages = [];
    for (let pNum = 1; pNum <= pdfDoc.numPages; pNum += 1) {
      const page = await pdfDoc.getPage(pNum);
      const tc = await page.getTextContent();
      const text = tc.items.map((it) => it.str || "").join(" ").replace(/\s+/g, " ").trim();
      pages.push({ page: pNum, text });
    }
    return pages;
  }

  function downloadBytes(bytes, filename, mime = "application/pdf") {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  return {
    formatBytes,
    parsePageRanges,
    isWinAnsiSafe,
    trimTransparentCanvas,
    renderTypedSignaturePng,
    generateSamplePdfBytes,
    loadPdfDocument,
    renderPageToCanvas,
    extractEditableTextBlocks,
    buildOrganizedPdf,
    buildEditedPdf,
    buildSignedPdf,
    buildRedactedAndWatermarkedPdf,
    compressPdfLocally,
    imagesToPdf,
    exportPagesAsImages,
    extractAllPagesText,
    downloadBytes
  };
});
