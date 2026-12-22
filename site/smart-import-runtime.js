import { analyzeAcademicText, analyzeDelimitedText, analyzeOcrWords, analyzeSpreadsheetSheets, dedupeCandidates, findOcrColumnRanges, parseAcademicSectionHeading, pdfItemsToLines } from "./smart-import.js";

const MAX_FILES = 10;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_PDF_PAGES = 30;
const MAX_XLSX_BYTES = 10 * 1024 * 1024;
const ACCEPTED_IMAGES = new Set(["image/jpeg", "image/png", "image/webp", "image/bmp"]);

function extensionOf(file) { return String(file.name || "").split(".").at(-1)?.toLowerCase() || ""; }
function report(onProgress, message) { if (typeof onProgress === "function") onProgress(message); }
function throwIfAborted(signal) { if (signal?.aborted) throw new DOMException("Reading was cancelled.", "AbortError"); }
function abortable(promise, signal) {
  if (!signal) return promise;
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Reading was cancelled.", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

async function readXlsxLocally(file, onProgress, signal) {
  if (file.size > MAX_XLSX_BYTES) throw new Error(`${file.name} is larger than 10 MB.`);
  throwIfAborted(signal);
  report(onProgress, "Opening this Excel workbook locally in a temporary worker…");
  const buffer = await abortable(file.arrayBuffer(), signal);
  const worker = new Worker(new URL("./xlsx-worker.js", import.meta.url), { type: "classic" });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error("The workbook took too long to read. Try a smaller .xlsx file or export it as CSV.")), 15_000);
    const cancel = () => finish(new DOMException("Reading was cancelled.", "AbortError"));
    const finish = result => {
      clearTimeout(timeout); signal?.removeEventListener("abort", cancel); worker.terminate();
      if (result instanceof Error) reject(result); else resolve(result);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = event => event.data?.error ? finish(new Error(event.data.error)) : finish(event.data?.sheets || []);
    worker.onerror = () => finish(new Error("The workbook could not be read. Try saving it as .xlsx or exporting a CSV."));
    worker.postMessage({ buffer }, [buffer]);
  });
}

function colorBands(pixels, width, height, kind) {
  const bands = [], step = Math.max(2, Math.round(width / 300));
  const left = Math.round(width * 0.012), right = Math.round(width * 0.9);
  const samples = Math.ceil((right - left) / step);
  for (let y = 0; y < height; y++) {
    let matching = 0;
    for (let x = left; x < right; x += step) {
      const i = (y * width + x) * 4, red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
      const colored = kind === "blue"
        ? blue > 150 && green > 105 && green < 210 && red < 125 && blue > red * 1.3
        : red > 160 && green < 100 && blue < 115 && red > green * 1.6;
      if (colored) matching++;
    }
    if (matching >= samples * 0.24) bands.push(y);
  }
  const runs = [];
  for (const y of bands) {
    const last = runs.at(-1);
    if (!last || y > last.y1 + 2) runs.push({ y0: y, y1: y });
    else last.y1 = y;
  }
  return runs.filter(band => band.y1 - band.y0 >= 5 && band.y1 - band.y0 <= height * 0.06);
}

function splitColorRows(bands, rowPitch) {
  const rows = [];
  for (const band of bands) {
    const length = band.y1 - band.y0 + 1;
    const count = Math.max(1, Math.round(length / rowPitch));
    for (let index = 0; index < count; index++) {
      rows.push({ y0: band.y0 + Math.round(length * index / count), y1: band.y0 + Math.round(length * (index + 1) / count) - 1 });
    }
  }
  return rows;
}

function prepareOcrCanvas(canvas, pixels, context, defaultRowPitch) {
  const sectionBands = colorBands(pixels.data, canvas.width, canvas.height, "blue");
  const redRuns = colorBands(pixels.data, canvas.width, canvas.height, "red");
  const rowPitch = sectionBands.length
    ? sectionBands.map(band => band.y1 - band.y0 + 1).sort((a, b) => a - b)[Math.floor(sectionBands.length / 2)]
    : defaultRowPitch;
  canvas.__gradePlanOcrBands = { section: sectionBands, redRows: splitColorRows(redRuns, rowPitch) };
  if (sectionBands.length >= 2) return;

  const redBands = new Uint8Array(canvas.height);
  for (let y = 0; y < canvas.height; y += 1) {
    let redPixels = 0, samples = 0;
    for (let x = 0; x < canvas.width; x += 8) {
      const index = (y * canvas.width + x) * 4, red = pixels.data[index], green = pixels.data[index + 1], blue = pixels.data[index + 2];
      if (red > 150 && green < 135 && blue < 145 && red > green * 1.45 && red > blue * 1.25) redPixels++;
      samples++;
    }
    if (redPixels / samples > 0.18) redBands[y] = 1;
  }
  for (let index = 0; index < pixels.data.length; index += 4) {
    const red = pixels.data[index], green = pixels.data[index + 1], blue = pixels.data[index + 2];
    const high = Math.max(red, green, blue), low = Math.min(red, green, blue);
    const row = (index / 4 / canvas.width) | 0;
    const redBand = redBands[row] || redBands[Math.max(0, row - 1)] || redBands[Math.min(canvas.height - 1, row + 1)];
    if (redBand) continue;
    if (high - low > 48 && high > 118) { pixels.data[index] = pixels.data[index + 1] = pixels.data[index + 2] = 255; continue; }
    const gray = red * 0.299 + green * 0.587 + blue * 0.114;
    const contrast = Math.max(0, Math.min(255, (gray - 140) * 1.18 + 140));
    pixels.data[index] = pixels.data[index + 1] = pixels.data[index + 2] = contrast;
  }
  context.putImageData(pixels, 0, 0);
}

async function createLocalOcr(onProgress) {
  report(onProgress, "Loading the local English OCR engine. Your records stay on this device.");
  const tesseract = await import("./vendor/tesseract/tesseract.esm.min.js");
  const createWorker = tesseract.createWorker || tesseract.default?.createWorker;
  if (typeof createWorker !== "function") throw new Error("The local OCR engine could not start.");
  const worker = await createWorker("eng", 1, {
    workerPath: new URL("./vendor/tesseract/worker.min.js", import.meta.url).href,
    corePath: new URL("./vendor/tesseract/core/tesseract-core-lstm.wasm.js", import.meta.url).href,
    langPath: new URL("./vendor/tesseract/lang/", import.meta.url).href,
    gzip: false,
    logger: update => {
      if (update.status === "loading tesseract core") report(onProgress, "Preparing OCR engine…");
      else if (update.status === "loading language traineddata") report(onProgress, "Loading the English OCR model (first use may take a moment)…");
      else if (update.status === "recognizing text") report(onProgress, `Reading text… ${Math.round((update.progress || 0) * 100)}%`);
    },
  });
  await worker.setParameters({ tessedit_pageseg_mode: "11", preserve_interword_spaces: "1" });
  return worker;
}

async function recognizeCanvas(canvas, getWorker, onProgress, pageMode = "11", signal) {
  const worker = await abortable(getWorker(), signal);
  await abortable(worker.setParameters({ tessedit_pageseg_mode: pageMode, preserve_interword_spaces: "1", tessedit_char_whitelist: "" }), signal);
  report(onProgress, "Reading a photo locally…");
  const result = await abortable(worker.recognize(canvas, {}, { text: true, blocks: true }), signal);
  const words = Array.isArray(result.data.words) && result.data.words.length ? result.data.words
    : (result.data.blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => (paragraph.lines || []).flatMap(line => line.words || [])));
  return { text: result.data.text || "", words, confidence: Number.isFinite(result.data.confidence) ? result.data.confidence : 55, pageMode };
}

async function imageToCanvas(file) {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const maxEdge = 2800;
  const factor = Math.min(1.6, maxEdge / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * factor));
  canvas.height = Math.max(1, Math.round(image.height * factor));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) { image.close(); throw new Error("This browser could not prepare the image for local text reading."); }
  context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  prepareOcrCanvas(canvas, pixels, context, 22 * factor);
  return canvas;
}

async function pdfPageCanvas(page, signal) {
  const initial = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 2200 / Math.max(initial.width, initial.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser could not prepare a PDF page for local text reading.");
  context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
  await abortable(page.render({ canvas, canvasContext: context, viewport }).promise, signal);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  prepareOcrCanvas(canvas, pixels, context, 22);
  return canvas;
}

function normalizeRetryValue(field, value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (field === "units") return /^\d{1,2}(?:\.\d{1,3})?$/.test(text) && Number(text) >= 0.25 && Number(text) <= 30 ? text : "";
  return text.length <= 32 && /^[A-Z0-9][A-Z0-9 _/.-]*$/i.test(text) ? text : "";
}

async function retryUncertainFields(canvas, worker, candidates, onProgress, signal) {
  const retries = [];
  let attempted = 0;
  for (const candidate of candidates) {
    if (candidate.method !== "ocr" || !candidate.ocrGeometry) continue;
    const fields = ["units", "code"];
    for (const field of fields) {
      throwIfAborted(signal);
      if (attempted >= 6) break;
      const currentValue = String(candidate[field] ?? "").trim();
      if (field === "units" && currentValue && Number.isInteger(Number(currentValue))) continue;
      const suspiciousCode = field === "code" && (!/^[A-Z][A-Z0-9_/-]*(?: [A-Z0-9_/-]+){0,3}$/i.test(currentValue) || currentValue.length > 15);
      if ((candidate.fieldConfidence?.[field] ?? 100) >= 88 && !suspiciousCode) continue;
      const region = candidate.ocrGeometry[field];
      if (!region || !Number.isFinite(region.x0) || !Number.isFinite(region.x1) || !Number.isFinite(region.y0) || !Number.isFinite(region.y1)) continue;
      const x = Math.max(0, Math.floor(region.x0 - 3)), y = Math.max(0, Math.floor(region.y0 - 3));
      const right = Math.min(canvas.width, Math.ceil(region.x1 + 3)), bottom = Math.min(canvas.height, Math.ceil(region.y1 + 3));
      if (right <= x || bottom <= y) continue;
      const scale = Math.min(4, 900 / (right - x), 120 / (bottom - y));
      const crop = document.createElement("canvas"); crop.width = Math.max(1, Math.round((right - x) * scale)); crop.height = Math.max(1, Math.round((bottom - y) * scale));
      const context = crop.getContext("2d", { alpha: false });
      if (!context) continue;
      context.fillStyle = "#fff"; context.fillRect(0, 0, crop.width, crop.height);
      context.imageSmoothingEnabled = false; context.drawImage(canvas, x, y, right - x, bottom - y, 0, 0, crop.width, crop.height);
      let result;
      try {
        attempted += 1;
        await abortable(worker.setParameters({ tessedit_pageseg_mode: "7", preserve_interword_spaces: "1", tessedit_char_whitelist: field === "units" ? "0123456789." : "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_/- " }), signal);
        report(onProgress, "Checking an uncertain " + (field === "units" ? "units" : "subject code") + " reading locally…");
        result = await abortable(worker.recognize(crop, {}, { text: true, blocks: true }), signal);
      } catch {
        crop.width = crop.height = 1;
        throwIfAborted(signal);
        continue;
      }
      const value = normalizeRetryValue(field, result.data.text);
      crop.width = crop.height = 1;
      if (!value) continue;
      const current = String(candidate[field] ?? "").trim();
      if (field === "code" && current.toUpperCase() === value.toUpperCase()) {
        candidate.fieldConfidence[field] = Math.max(candidate.fieldConfidence[field] || 0, Math.min(92, Number(result.data.confidence) || 0));
        continue;
      }
      if (field === "units" && current && Number(current) === Number(value)) {
        candidate.fieldConfidence[field] = Math.max(candidate.fieldConfidence[field] || 0, Math.min(92, Number(result.data.confidence) || 0));
        continue;
      }
      candidate.fieldAlternatives ||= {};
      candidate.fieldAlternatives[field] = [{ value, confidence: Math.round(Number(result.data.confidence) || 0), source: "Enlarged column retry" }];
      retries.push({ field, base: current, value });
    }
  }
  await abortable(worker.setParameters({ tessedit_pageseg_mode: "11", preserve_interword_spaces: "1", tessedit_char_whitelist: "" }), signal);
  return retries;
}

async function recognizeSectionAnchors(canvas, worker, onProgress, signal) {
  const bands = canvas.__gradePlanOcrBands?.section || [];
  const anchors = [];
  if (!bands.length) return anchors;
  const x0 = Math.round(canvas.width * 0.19), x1 = Math.round(canvas.width * 0.55);
  for (let index = 0; index < bands.length; index++) {
    throwIfAborted(signal);
    const band = bands[index], y0 = Math.max(0, band.y0 - 2), y1 = Math.min(canvas.height, band.y1 + 3);
    const scale = Math.min(4, 140 / Math.max(1, y1 - y0));
    const crop = document.createElement("canvas");
    crop.width = Math.max(1, Math.round((x1 - x0) * scale)); crop.height = Math.max(1, Math.round((y1 - y0) * scale));
    const context = crop.getContext("2d", { alpha: false });
    if (!context) continue;
    context.fillStyle = "#fff"; context.fillRect(0, 0, crop.width, crop.height);
    context.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, 0, 0, crop.width, crop.height);
    let text = "";
    for (const mode of ["7", "13", "4", "6"]) {
      await abortable(worker.setParameters({ tessedit_pageseg_mode: mode, preserve_interword_spaces: "1", tessedit_char_whitelist: "" }), signal);
      const result = await abortable(worker.recognize(crop, {}, { text: true }), signal);
      text = String(result.data.text || "").replace(/\s+/g, " ").trim();
      if (parseAcademicSectionHeading(text)) break;
    }
    crop.width = crop.height = 1;
    anchors.push({ y: band.y1 + 2, y0: band.y0 - 2, y1: band.y1 + 3, text });
    report(onProgress, `Checking semester headings locally (${index + 1} of ${bands.length})…`);
  }
  return anchors;
}

async function recoverRedRows(canvas, worker, rawWords, anchors, candidates, onProgress, signal) {
  const bands = canvas.__gradePlanOcrBands?.redRows || [];
  if (!bands.length) return candidates;
  const columns = findOcrColumnRanges(rawWords);
  if (!columns) return candidates;
  const retries = [];
  for (const band of bands) {
    throwIfAborted(signal);
    const matches = candidates.filter(candidate => candidate.ocrGeometry?.row
      && candidate.ocrGeometry.row.y0 <= band.y1 + 3 && candidate.ocrGeometry.row.y1 >= band.y0 - 3);
    // Re-read every highlighted row by column: valid-looking OCR can still omit units there.
    const fields = [];
    for (const field of ["code", "name", "units", "remark"]) {
      const range = columns[field];
      if (!range) continue;
      const left = Number.isFinite(range.left) ? Math.max(0, Math.ceil(range.left)) : Math.min(canvas.width - 1, Math.round(canvas.width * 0.014));
      const right = Number.isFinite(range.right) ? Math.min(canvas.width, Math.floor(range.right)) : canvas.width;
      const top = Math.max(0, band.y0 - 3), bottom = Math.min(canvas.height, band.y1 + 4);
      if (right <= left || bottom <= top) continue;
      const scale = Math.min(5, 180 / (bottom - top));
      const crop = document.createElement("canvas");
      crop.width = Math.max(1, Math.round((right - left) * scale)); crop.height = Math.max(1, Math.round((bottom - top) * scale));
      const context = crop.getContext("2d", { alpha: false });
      if (!context) continue;
      context.fillStyle = "#fff"; context.fillRect(0, 0, crop.width, crop.height);
      context.drawImage(canvas, left, top, right - left, bottom - top, 0, 0, crop.width, crop.height);
      const pixels = context.getImageData(0, 0, crop.width, crop.height);
      for (let pixel = 0; pixel < pixels.data.length; pixel += 4) {
        const foreground = Math.max(pixels.data[pixel + 1], pixels.data[pixel + 2]) > 140 ? 0 : 255;
        pixels.data[pixel] = pixels.data[pixel + 1] = pixels.data[pixel + 2] = foreground;
      }
      context.putImageData(pixels, 0, 0);
      const whitelist = field === "units" ? "0123456789." : field === "code" ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-/" : "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ,()/.-";
      await abortable(worker.setParameters({ tessedit_pageseg_mode: "7", preserve_interword_spaces: "1", tessedit_char_whitelist: whitelist }), signal);
      const result = await abortable(worker.recognize(crop, {}, { text: true }), signal);
      let text = String(result.data.text || "").replace(/\s+/g, " ").trim();
      if (field === "code") text = text.replace(/^[^A-Z0-9]+/i, "");
      if (text) fields.push({ field, value: text, confidence: Number(result.data.confidence) || 0 });
      crop.width = crop.height = 1;
    }
    if (fields.length) retries.push({ band, fields, matches });
    report(onProgress, `Checking a red-highlighted subject row locally (${retries.length} found)…`);
  }
  const missingRowWords = [];
  for (const retry of retries) {
    const candidate = retry.matches[0];
    if (!candidate) {
      for (const reading of retry.fields) {
        const range = columns[reading.field];
        if (!range) continue;
        const x0 = Number.isFinite(range.left) ? Math.max(0, Math.ceil(range.left)) : Math.round(canvas.width * 0.014);
        const x1 = Number.isFinite(range.right) ? Math.min(canvas.width, Math.floor(range.right)) : canvas.width;
        if (x1 > x0 && reading.value) missingRowWords.push({ text: reading.value, confidence: reading.confidence, bbox: { x0, y0: retry.band.y0, x1, y1: retry.band.y1 } });
      }
      continue;
    }
    candidate.fieldAlternatives ||= {};
    for (const reading of retry.fields) {
      if (!["code", "units"].includes(reading.field)) continue;
      const value = normalizeRetryValue(reading.field, reading.value);
      if (!value) continue;
      const current = String(candidate[reading.field] ?? "").trim();
      const same = reading.field === "units" ? current && Number(current) === Number(value) : current.toUpperCase().replace(/\s+/g, "") === value.toUpperCase().replace(/\s+/g, "");
      if (!same) candidate.fieldAlternatives[reading.field] = [{ value, confidence: Math.round(reading.confidence), source: "Highlighted-row retry" }];
    }
  }
  if (!missingRowWords.length) return candidates;
  const recovered = analyzeOcrWords([...rawWords, ...missingRowWords], {
    source: candidates[0]?.source || "Photo", confidence: candidates[0]?.confidence || 55, sectionAnchors: anchors,
  });
  return dedupeCandidates([...candidates, ...recovered]).sort((a, b) => {
    const left = Number(a.ocrGeometry?.row?.y0), right = Number(b.ocrGeometry?.row?.y0);
    return Number.isFinite(left) && Number.isFinite(right) ? left - right : 0;
  });
}

async function parseOcrResult(recognized, options, canvas, worker, onProgress, signal) {
  let positioned = analyzeOcrWords(recognized.words, options);
  const hasTableContext = positioned.filter(row => row.level && row.term).length;
  const codeCoverage = positioned.length ? positioned.filter(row => String(row.code || "").trim()).length / positioned.length : 0;
  const unitsCoverage = positioned.length ? positioned.filter(row => String(row.units || "").trim()).length / positioned.length : 0;
  // A recognized semester heading alone is not enough to accept a scan pass.
  // Use one table-layout retry when key fields are sparse, then reserve row-level
  // OCR retries for the remaining uncertain code and units cells.
  if (recognized.pageMode !== "6" && positioned.length >= 10
    && hasTableContext >= Math.min(8, positioned.length * 0.6)
    && codeCoverage >= 0.75 && unitsCoverage >= 0.75) {
    await retryUncertainFields(canvas, worker, positioned, onProgress, signal);
    return positioned;
  }
  let tableText = recognized.text;
  let tableConfidence = recognized.confidence;
  let words = recognized.words;
  if (recognized.pageMode !== "6") {
    report(onProgress, "Trying a table-reading pass and checking semester headings locally…");
    await abortable(worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1", tessedit_char_whitelist: "" }), signal);
    const tableResult = await abortable(worker.recognize(canvas, {}, { text: true, blocks: true }), signal);
    tableText = tableResult.data.text || "";
    tableConfidence = Number.isFinite(tableResult.data.confidence) ? tableResult.data.confidence : 55;
    words = Array.isArray(tableResult.data.words) && tableResult.data.words.length ? tableResult.data.words
      : (tableResult.data.blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => (paragraph.lines || []).flatMap(line => line.words || [])));
  }
  if (!words.length) return positioned.length ? positioned : analyzeAcademicText(recognized.text, options);
  const anchors = await recognizeSectionAnchors(canvas, worker, onProgress, signal);
  positioned = analyzeOcrWords(words, { ...options, confidence: tableConfidence, sectionAnchors: anchors });
  positioned = await recoverRedRows(canvas, worker, words, anchors, positioned, onProgress, signal);
  if (!positioned.length) return analyzeAcademicText(tableText || recognized.text, options);
  await retryUncertainFields(canvas, worker, positioned, onProgress, signal);
  return positioned;
}

export async function extractAcademicFiles(files, onProgress = () => {}, { signal } = {}) {
  const list = [...files];
  if (!list.length) return [];
  if (list.length > MAX_FILES) throw new Error(`Choose up to ${MAX_FILES} files at a time.`);
  let pdfjsPromise = null, ocrWorkerPromise = null;
  const getOcr = () => (ocrWorkerPromise ||= createLocalOcr(onProgress));
  const candidates = [];
  const cancelWorker = () => { if (ocrWorkerPromise) void ocrWorkerPromise.then(worker => worker.terminate()).catch(() => {}); };
  signal?.addEventListener("abort", cancelWorker, { once: true });
  try {
    for (let index = 0; index < list.length; index++) {
      throwIfAborted(signal);
      const file = list[index];
      const name = file.name || `file ${index + 1}`;
      const extension = extensionOf(file);
      report(onProgress, `Reading ${name} (${index + 1} of ${list.length})…`);
      if (extension === "csv" || file.type === "text/csv") {
        if (file.size > 2 * 1024 * 1024) throw new Error(`${name} is larger than 2 MB.`);
        candidates.push(...analyzeDelimitedText(await abortable(file.text(), signal), { source: name, confidence: 98, method: "csv" }));
        continue;
      }
      if (extension === "txt" || file.type === "text/plain") {
        if (file.size > 2 * 1024 * 1024) throw new Error(`${name} is larger than 2 MB.`);
        candidates.push(...analyzeAcademicText(await abortable(file.text(), signal), { source: name, confidence: 92, method: "text" }));
        continue;
      }
      if (extension === "xlsx" || file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
        const sheets = await readXlsxLocally(file, onProgress, signal);
        candidates.push(...analyzeSpreadsheetSheets(sheets, { source: name }));
        continue;
      }
      if (extension === "pdf" || file.type === "application/pdf") {
        if (file.size > MAX_PDF_BYTES) throw new Error(`${name} is larger than 20 MB.`);
        pdfjsPromise ||= import("./vendor/pdfjs/pdf.min.mjs");
        const pdfjs = await pdfjsPromise;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
        const loadingTask = pdfjs.getDocument({
          data: new Uint8Array(await abortable(file.arrayBuffer(), signal)), isEvalSupported: false, useSystemFonts: true,
          cMapUrl: new URL("./vendor/pdfjs/cmaps/", import.meta.url).href, cMapPacked: true,
          standardFontDataUrl: new URL("./vendor/pdfjs/standard_fonts/", import.meta.url).href,
          wasmUrl: new URL("./vendor/pdfjs/wasm/", import.meta.url).href,
        });
        let pdf;
        try {
          pdf = await abortable(loadingTask.promise, signal);
          if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`${name} has ${pdf.numPages} pages; choose a PDF with ${MAX_PDF_PAGES} pages or fewer.`);
          for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
            throwIfAborted(signal);
            report(onProgress, `Reading page ${pageNumber} of ${pdf.numPages} in ${name}…`);
            const page = await pdf.getPage(pageNumber);
            const textContent = await abortable(page.getTextContent(), signal);
            const text = pdfItemsToLines(textContent.items);
            let rows = analyzeAcademicText(text, { source: `${name}, page ${pageNumber}`, confidence: 98, method: "pdf" });
            if (rows.length === 0) {
              const canvas = await pdfPageCanvas(page, signal);
              const mode = (canvas.__gradePlanOcrBands?.section.length || 0) >= 2 ? "6" : "11";
              const recognized = await recognizeCanvas(canvas, getOcr, onProgress, mode, signal);
              rows = await parseOcrResult(recognized, { source: `${name}, page ${pageNumber} photo`, confidence: recognized.confidence, method: "ocr" }, canvas, await getOcr(), onProgress, signal);
              canvas.width = canvas.height = 1;
            }
            candidates.push(...rows);
            page.cleanup();
          }
        } finally {
          await loadingTask.destroy();
        }
        continue;
      }
      if (ACCEPTED_IMAGES.has(file.type) || ["jpg", "jpeg", "png", "webp", "bmp"].includes(extension)) {
        if (file.size > MAX_IMAGE_BYTES) throw new Error(`${name} is larger than 16 MB.`);
        const canvas = await imageToCanvas(file);
        throwIfAborted(signal);
        const mode = (canvas.__gradePlanOcrBands?.section.length || 0) >= 2 ? "6" : "11";
        const recognized = await recognizeCanvas(canvas, getOcr, onProgress, mode, signal);
        candidates.push(...await parseOcrResult(recognized, { source: name, confidence: recognized.confidence, method: "ocr" }, canvas, await getOcr(), onProgress, signal));
        canvas.width = canvas.height = 1;
        continue;
      }
      throw new Error(`${name} is not a supported PDF, photo, Excel workbook, CSV, or text file.`);
    }
  } finally {
    signal?.removeEventListener("abort", cancelWorker);
    if (ocrWorkerPromise) {
      try { const worker = await ocrWorkerPromise; await worker.terminate(); } catch { /* surface extraction errors from the caller */ }
    }
  }
  return candidates;
}

