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

  async function buildSignedPdf(sourceBytes, overlaysByPage) {
    const { PDFDocument, StandardFonts, rgb } = getPdfLib();
    const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const pages = doc.getPages();
    const pngCache = new Map();

    for (const [pageNumKey, list] of Object.entries(overlaysByPage || {})) {
      const pIdx = Number(pageNumKey) - 1;
      if (pIdx < 0 || pIdx >= pages.length || !Array.isArray(list) || !list.length) continue;
      const page = pages[pIdx];
      const { width, height } = page.getSize();

      for (const ov of list) {
        const x = (Number(ov.xPct) || 0) * width;
        const yTop = (Number(ov.yPct) || 0) * height;
        if (ov.type === "sig" && ov.dataUrl) {
          let img = pngCache.get(ov.dataUrl);
          if (!img) {
            const imgBytes = dataUrlToUint8(ov.dataUrl);
            img = ov.dataUrl.startsWith("data:image/jpeg")
              ? await doc.embedJpg(imgBytes)
              : await doc.embedPng(imgBytes);
            pngCache.set(ov.dataUrl, img);
          }
          const w = Math.max(24, (Number(ov.wPct) || 0.24) * width);
          const h = Math.max(16, (Number(ov.hPct) || 0.08) * height);
          page.drawImage(img, { x, y: Math.max(0, height - yTop - h), width: w, height: h });
        } else {
          const size = Math.max(8, Math.min(48, Number(ov.fontSize) || 14));
          const txt = ov.type === "check" ? "✓" : String(ov.text || "");
          const c = hexToRgb01(ov.colorHex || (ov.type === "check" ? "#1e9e49" : "#1d1d1f"));
          page.drawText(txt, {
            x,
            y: Math.max(0, height - yTop - size),
            size,
            font,
            color: rgb(c.r, c.g, c.b)
          });
        }
      }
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
    const wmFont = wmText ? await outDoc.embedFont(StandardFonts.HelveticaBold) : null;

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
    generateSamplePdfBytes,
    loadPdfDocument,
    renderPageToCanvas,
    buildOrganizedPdf,
    buildSignedPdf,
    buildRedactedAndWatermarkedPdf,
    compressPdfLocally,
    imagesToPdf,
    exportPagesAsImages,
    extractAllPagesText,
    downloadBytes
  };
});
