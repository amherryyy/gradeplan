import { analyzeAcademicText, analyzeDelimitedText, pdfItemsToLines } from "./smart-import.js";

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
  return createWorker("eng", 1, {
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
}

async function recognizeCanvas(canvas, getWorker, onProgress) {
  const worker = await getWorker();
  report(onProgress, "Reading a photo locally…");
  const result = await worker.recognize(canvas);
  return { text: result.data.text || "", confidence: Number.isFinite(result.data.confidence) ? result.data.confidence : 55 };
}

async function imageToCanvas(file) {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const maxEdge = 2200;
  const factor = Math.min(1, maxEdge / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * factor));
  canvas.height = Math.max(1, Math.round(image.height * factor));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) { image.close(); throw new Error("This browser could not prepare the image for local text reading."); }
  context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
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
              rows = analyzeAcademicText(recognized.text, { source: `${name}, page ${pageNumber} photo`, confidence: recognized.confidence, method: "ocr" });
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
        candidates.push(...analyzeAcademicText(recognized.text, { source: name, confidence: recognized.confidence, method: "ocr" }));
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

