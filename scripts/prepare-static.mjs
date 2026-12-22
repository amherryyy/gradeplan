import { cp, copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(root, "site", "vendor");
const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const expected = {
  "tesseract.js": "7.0.0",
  "pdfjs-dist": "6.5.438",
  xlsx: "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz",
};
for (const [name, version] of Object.entries(expected)) {
  if (manifest.devDependencies?.[name] !== version) throw new Error(`Vendor version differs from the reviewed ${name} pin.`);
}

const copy = async (source, destination) => {
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(source, destination);
};
const copyDirectory = async (source, destination) => {
  await mkdir(destination, { recursive: true });
  await cp(source, destination, { recursive: true, force: true });
};

const tesseract = path.join(root, "node_modules", "tesseract.js");
const core = path.join(root, "node_modules", "tesseract.js-core");
const pdf = path.join(root, "node_modules", "pdfjs-dist");
const xlsx = path.join(root, "node_modules", "xlsx");

await copy(path.join(tesseract, "dist", "tesseract.esm.min.js"), path.join(site, "tesseract", "tesseract.esm.min.js"));
await copy(path.join(tesseract, "dist", "worker.min.js"), path.join(site, "tesseract", "worker.min.js"));
await copy(path.join(tesseract, "LICENSE.md"), path.join(site, "licenses", "tesseract.js-LICENSE.txt"));
await copy(path.join(tesseract, "dist", "worker.min.js.LICENSE.txt"), path.join(site, "licenses", "tesseract.js-worker-bundle-LICENSE.txt"));
await copy(path.join(tesseract, "dist", "tesseract.min.js.LICENSE.txt"), path.join(site, "licenses", "tesseract.js-bundle-LICENSE.txt"));
await copy(path.join(core, "LICENSE"), path.join(site, "licenses", "tesseract.js-core-LICENSE.txt"));
await copy(path.join(core, "tesseract-core-lstm.wasm.js"), path.join(site, "tesseract", "core", "tesseract-core-lstm.wasm.js"));
await copy(path.join(core, "tesseract-core-lstm.wasm"), path.join(site, "tesseract", "core", "tesseract-core-lstm.wasm"));

await copy(path.join(pdf, "LICENSE"), path.join(site, "licenses", "pdfjs-dist-LICENSE.txt"));
await copy(path.join(pdf, "build", "pdf.min.mjs"), path.join(site, "pdfjs", "pdf.min.mjs"));
await copy(path.join(pdf, "build", "pdf.worker.min.mjs"), path.join(site, "pdfjs", "pdf.worker.min.mjs"));
for (const directory of ["cmaps", "standard_fonts", "wasm", "iccs", "image_decoders"]) {
  await copyDirectory(path.join(pdf, directory), path.join(site, "pdfjs", directory));
}

await copy(path.join(xlsx, "dist", "xlsx.full.min.js"), path.join(site, "xlsx", "xlsx.full.min.js"));
await copy(path.join(xlsx, "LICENSE"), path.join(site, "licenses", "xlsx-LICENSE.txt"));
console.log("Prepared pinned, self-hosted PDF.js, Tesseract, and lazy-loaded SheetJS browser assets.");
