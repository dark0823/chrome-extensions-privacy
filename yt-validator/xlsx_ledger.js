(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.YTVLedger = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  const CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let j = 0; j < 8; j += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function toUtf8(str) {
    return new TextEncoder().encode(String(str));
  }

  function buildZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const ent of entries) {
      const nameB = toUtf8(ent.name);
      const dataB = typeof ent.data === "string" ? toUtf8(ent.data) : ent.data;
      const crc = crc32(dataB);
      const lh = new Uint8Array(30 + nameB.length);
      const dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(8, 0, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, dataB.length, true);
      dv.setUint32(22, dataB.length, true);
      dv.setUint16(26, nameB.length, true);
      lh.set(nameB, 30);
      locals.push(lh, dataB);

      const ch = new Uint8Array(46 + nameB.length);
      const cd = new DataView(ch.buffer);
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true);
      cd.setUint16(6, 20, true);
      cd.setUint16(10, 0, true);
      cd.setUint32(16, crc, true);
      cd.setUint32(20, dataB.length, true);
      cd.setUint32(24, dataB.length, true);
      cd.setUint16(28, nameB.length, true);
      cd.setUint32(42, offset, true);
      ch.set(nameB, 46);
      centrals.push(ch);
      offset += lh.length + dataB.length;
    }
    const centralSize = centrals.reduce((s, a) => s + a.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const a of locals) { out.set(a, pos); pos += a.length; }
    for (const a of centrals) { out.set(a, pos); pos += a.length; }
    out.set(eocd, pos);
    return out;
  }

  const esc = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const colLet = (i0) => {
    let n = i0 + 1; let s = "";
    while (n > 0) { const rem = (n - 1) % 26; s = String.fromCharCode(65 + rem) + s; n = Math.floor((n - 1) / 26); }
    return s;
  };
  const fmtUtc = (ms) => ms ? new Date(ms).toISOString().slice(0, 16).replace("T", " ") : "";

  function makeSheetXml(rowsData) {
    const rowsXml = rowsData.map((rArr, ri) => {
      const rNum = ri + 1;
      const cells = rArr.map((cell, ci) => {
        const ref = `${colLet(ci)}${rNum}`;
        const style = ri === 0 ? 1 : 2;
        if (typeof cell === "number" && Number.isFinite(cell)) {
          return `<c r="${ref}" s="${style}"><v>${cell}</v></c>`;
        }
        return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(cell)}</t></is></c>`;
      }).join("");
      return `<row r="${rNum}" ht="${ri === 0 ? 24 : 19}" customHeight="1">${cells}</row>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;
  }

  function buildXlsxBytes(strategyName, resultsList) {
    const results = Array.isArray(resultsList) ? resultsList.filter((r) => r && r.ok) : [];
    const allTrades = [];
    for (const r of results) {
      for (const t of (r.trades || [])) allTrades.push(t);
    }

    const ledgerRows = [[
      "#", "Symbol", "TF", "Entry Time (UTC)", "Direction", "Entry", "SL", "TP",
      "Exit Time (UTC)", "Exit Price", "Reason", "Outcome", "Realized R", "Net PnL ($)", "Fees ($)", "Session"
    ]];
    allTrades.forEach((t, i) => {
      ledgerRows.push([
        i + 1, t.symbol, t.interval, fmtUtc(t.entryTime), t.direction,
        t.entryPrice, t.slPrice, t.tpPrice, fmtUtc(t.exitTime), t.exitPrice,
        t.exitReason, t.outcome, t.realizedR, t.netPnl, t.fees, t.session
      ]);
    });

    const summaryRows = [
      ["Strategy", "Symbol", "TF", "Bars", "Trades", "Win Rate (%)", "PF", "Net PnL ($)", "Net (%)", "Avg R", "Max DD (%)", "MC Pass (%)", "MC Ruin (%)", "Same-Bar Exits", "Verdict"]
    ];
    for (const r of results) {
      summaryRows.push([
        strategyName || "Strategy", r.symbol, r.interval, r.barsCount, r.total,
        r.winRate, r.profitFactor, r.netPnl, r.netPct, r.avgR, r.maxDdPct,
        r.monteCarlo ? r.monteCarlo.passRatePct : 0,
        r.monteCarlo ? r.monteCarlo.ruinRatePct : 0,
        r.sameBarExits || 0, r.verdict
      ]);
    }

    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><color rgb="FF111827"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFBBF24"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf fontId="0" borderId="1" applyBorder="1"/></cellXfs></styleSheet>`;

    return buildZip([
      { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
      { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Trade Ledger" sheetId="1" r:id="rId1"/><sheet name="Summary" sheetId="2" r:id="rId2"/></sheets></workbook>` },
      { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: "xl/styles.xml", data: styles },
      { name: "xl/worksheets/sheet1.xml", data: makeSheetXml(ledgerRows) },
      { name: "xl/worksheets/sheet2.xml", data: makeSheetXml(summaryRows) }
    ]);
  }

  function downloadXlsx(strategyName, resultsList, filename) {
    const bytes = buildXlsxBytes(strategyName, resultsList);
    const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || `yt_validator_audit_${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function downloadCsv(resultsList, filename) {
    const headers = ["#", "Symbol", "TF", "EntryTimeUTC", "Direction", "Entry", "SL", "TP", "ExitTimeUTC", "ExitPrice", "Reason", "Outcome", "RealizedR", "NetPnL", "Fees", "Session"];
    const escC = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const rows = [];
    let k = 1;
    for (const r of (resultsList || [])) {
      for (const t of (r.trades || [])) {
        rows.push([k++, t.symbol, t.interval, fmtUtc(t.entryTime), t.direction, t.entryPrice, t.slPrice, t.tpPrice, fmtUtc(t.exitTime), t.exitPrice, t.exitReason, t.outcome, t.realizedR, t.netPnl, t.fees, t.session].map(escC).join(","));
      }
    }
    const blob = new Blob(["\uFEFF" + [headers.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || `yt_validator_ledger_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  return { buildXlsxBytes, downloadXlsx, downloadCsv };
});
