import { analyzeAcademicText, analyzeDelimitedText, analyzeOcrWords, pdfItemsToLines } from "./smart-import.js";

const MAX_FILES = 10;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_PDF_PAGES = 30;
const ACCEPTED_IMAGES = new Set(["image/jpeg", "image/png", "image/webp", "image/bmp"]);

function extensionOf(file) { return String(file.name || "").split(".").at(-1)?.toLowerCase() || ""; }
function report(onProgress, message) { if (typeof onProgress === "function") onProgress(message); }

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

async function recognizeCanvas(canvas, getWorker, onProgress) {
  const worker = await getWorker();
  report(onProgress, "Reading a photo locally…");
  const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
  const words = Array.isArray(result.data.words) && result.data.words.length ? result.data.words
    : (result.data.blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => (paragraph.lines || []).flatMap(line => line.words || [])));
  return { text: result.data.text || "", words, confidence: Number.isFinite(result.data.confidence) ? result.data.confidence : 55 };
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
  return canvas;
}

async function pdfPageCanvas(page) {
  const initial = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 2200 / Math.max(initial.width, initial.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser could not prepare a PDF page for local text reading.");
  context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  return canvas;
}

function normalizeRetryValue(field, value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (field === "units") return /^\d{1,2}(?:\.\d{1,3})?$/.test(text) && Number(text) >= 0.25 && Number(text) <= 30 ? text : "";
  return text.length <= 32 && /^[A-Z0-9][A-Z0-9 _/.-]*$/i.test(text) ? text : "";
}

async function retryUncertainFields(canvas, worker, candidates, onProgress) {
  const retries = [];
  for (const candidate of candidates) {
    if (candidate.method !== "ocr" || !candidate.ocrGeometry) continue;
    for (const field of ["code", "units"]) {
      if ((candidate.fieldConfidence?.[field] ?? 100) >= 75) continue;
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
        await worker.setParameters({ tessedit_pageseg_mode: "7", preserve_interword_spaces: "1", tessedit_char_whitelist: field === "units" ? "0123456789." : "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_/- " });
        report(onProgress, "Checking an uncertain " + (field === "units" ? "units" : "subject code") + " reading locally…");
        result = await worker.recognize(crop, {}, { text: true, blocks: true });
      } catch {
        crop.width = crop.height = 1;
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
  await worker.setParameters({ tessedit_pageseg_mode: "11", preserve_interword_spaces: "1", tessedit_char_whitelist: "" });
  return retries;
}

async function parseOcrResult(recognized, options, canvas, worker, onProgress) {
  const positioned = analyzeOcrWords(recognized.words, options);
  if (!positioned.length) return analyzeAcademicText(recognized.text, options);
  await retryUncertainFields(canvas, worker, positioned, onProgress);
  return positioned;
}

export async function extractAcademicFiles(files, onProgress = () => {}) {
  const list = [...files];
  if (!list.length) return [];
  if (list.length > MAX_FILES) throw new Error(`Choose up to ${MAX_FILES} files at a time.`);
  let pdfjsPromise = null, ocrWorkerPromise = null;
  const getOcr = () => (ocrWorkerPromise ||= createLocalOcr(onProgress));
  const candidates = [];
  try {
    for (let index = 0; index < list.length; index++) {
      const file = list[index];
      const name = file.name || `file ${index + 1}`;
      const extension = extensionOf(file);
      report(onProgress, `Reading ${name} (${index + 1} of ${list.length})…`);
      if (extension === "csv" || file.type === "text/csv") {
        if (file.size > 2 * 1024 * 1024) throw new Error(`${name} is larger than 2 MB.`);
        candidates.push(...analyzeDelimitedText(await file.text(), { source: name, confidence: 98, method: "csv" }));
        continue;
      }
      if (extension === "txt" || file.type === "text/plain") {
        if (file.size > 2 * 1024 * 1024) throw new Error(`${name} is larger than 2 MB.`);
        candidates.push(...analyzeAcademicText(await file.text(), { source: name, confidence: 92, method: "text" }));
        continue;
      }
      if (extension === "pdf" || file.type === "application/pdf") {
        if (file.size > MAX_PDF_BYTES) throw new Error(`${name} is larger than 20 MB.`);
        pdfjsPromise ||= import("./vendor/pdfjs/pdf.min.mjs");
        const pdfjs = await pdfjsPromise;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
        const loadingTask = pdfjs.getDocument({
          data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useSystemFonts: true,
          cMapUrl: new URL("./vendor/pdfjs/cmaps/", import.meta.url).href, cMapPacked: true,
          standardFontDataUrl: new URL("./vendor/pdfjs/standard_fonts/", import.meta.url).href,
          wasmUrl: new URL("./vendor/pdfjs/wasm/", import.meta.url).href,
        });
        let pdf;
        try {
          pdf = await loadingTask.promise;
          if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`${name} has ${pdf.numPages} pages; choose a PDF with ${MAX_PDF_PAGES} pages or fewer.`);
          for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
            report(onProgress, `Reading page ${pageNumber} of ${pdf.numPages} in ${name}…`);
            const page = await pdf.getPage(pageNumber);
            const textContent = await page.getTextContent();
            const text = pdfItemsToLines(textContent.items);
            let rows = analyzeAcademicText(text, { source: `${name}, page ${pageNumber}`, confidence: 98, method: "pdf" });
            if (rows.length === 0) {
              const canvas = await pdfPageCanvas(page);
              const recognized = await recognizeCanvas(canvas, getOcr, onProgress);
              rows = await parseOcrResult(recognized, { source: `${name}, page ${pageNumber} photo`, confidence: recognized.confidence, method: "ocr" }, canvas, await getOcr(), onProgress);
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
        const recognized = await recognizeCanvas(canvas, getOcr, onProgress);
        candidates.push(...await parseOcrResult(recognized, { source: name, confidence: recognized.confidence, method: "ocr" }, canvas, await getOcr(), onProgress));
        canvas.width = canvas.height = 1;
        continue;
      }
      throw new Error(`${name} is not a supported PDF, photo, CSV, or text file.`);
    }
  } finally {
    if (ocrWorkerPromise) {
      try { const worker = await ocrWorkerPromise; await worker.terminate(); } catch { /* surface extraction errors from the caller */ }
    }
  }
  return candidates;
}

