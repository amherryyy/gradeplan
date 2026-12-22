"use strict";

importScripts("./vendor/xlsx/xlsx.full.min.js");

const MAX_SHEETS = 10;
const MAX_ROWS = 2000;
const MAX_COLUMNS = 80;
const MAX_CELLS = 100_000;

self.onmessage = event => {
  try {
    const { buffer } = event.data || {};
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength > 10 * 1024 * 1024) {
      throw new Error("This workbook is larger than the 10 MB local import limit.");
    }
    const workbook = XLSX.read(new Uint8Array(buffer), {
      type: "array", dense: true, cellFormula: false, cellHTML: false, cellStyles: false, sheetRows: MAX_ROWS,
    });
    if (!Array.isArray(workbook.SheetNames) || workbook.SheetNames.length > MAX_SHEETS) {
      throw new Error("This workbook has more than 10 worksheets.");
    }
    let totalCells = 0;
    const sheets = workbook.SheetNames.map(name => {
      const worksheet = workbook.Sheets[name];
      const fullRange = worksheet?.["!fullref"] || worksheet?.["!ref"];
      if (fullRange) {
        const range = XLSX.utils.decode_range(fullRange);
        const rowCount = range.e.r - range.s.r + 1;
        const columnCount = range.e.c - range.s.c + 1;
        if (rowCount > MAX_ROWS || columnCount > MAX_COLUMNS) throw new Error("This workbook exceeds the worksheet row or column limit.");
        totalCells += rowCount * columnCount;
      }
      const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: "", blankrows: true });
      if (rows.length > MAX_ROWS || rows.some(row => row.length > MAX_COLUMNS)) throw new Error("This workbook exceeds the worksheet row or column limit.");
      return { rows };
    });
    if (totalCells > MAX_CELLS) throw new Error("This workbook has too many cells to import safely.");
    self.postMessage({ sheets });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "This Excel workbook could not be read." });
  }
};
