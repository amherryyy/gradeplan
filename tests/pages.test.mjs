import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const root = path.resolve(import.meta.dirname, "..");
const site = path.join(root, "site");

test("Pages entrypoint points only to local app assets and includes search metadata", () => {
  const html = readFileSync(path.join(site, "index.html"), "utf8");
  assert.match(html, /<title>GradePlan/);
  assert.match(html, /<meta name="description"/);
  assert.match(html, /rel="canonical" href="https:\/\/amherryyy\.github\.io\/gradeplan\//);
  assert.match(html, /property="og:title"/);
  for (const asset of ["./app.css", "./app.js", "./icons/add-circle.svg", "./icons/upload.svg", "./icons/download.svg"]) {
    assert.ok(html.includes(asset), `entrypoint references ${asset}`);
    assert.ok(existsSync(path.join(site, asset.slice(2))), `Pages artifact contains ${asset}`);
  }
});

test("installable offline shell is scoped to static app assets", () => {
  const html = readFileSync(path.join(site, "index.html"), "utf8");
  const app = readFileSync(path.join(site, "app.js"), "utf8");
  const manifest = JSON.parse(readFileSync(path.join(site, "manifest.webmanifest"), "utf8"));
  const worker = readFileSync(path.join(site, "sw.js"), "utf8");
  assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.match(app, /navigator\.serviceWorker\.register\("\.\/sw\.js",\s*\{\s*scope:\s*"\.\/"\s*\}\)/);
  assert.match(html, /id="connectivity-status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(app, /window\.addEventListener\("offline",\s*updateConnectivity\)/);
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.display, "standalone");
  assert.match(worker, /const CACHE_PREFIX = "gradeplan-shell-"/);
  assert.match(worker, /const CACHE_NAME = `\$\{CACHE_PREFIX\}v3`/);
  assert.ok(manifest.icons.some(icon => icon.src === "./icons/gradeplan-192.png" && icon.sizes === "192x192" && icon.purpose.includes("maskable")));
  assert.ok(manifest.icons.some(icon => icon.src === "./icons/gradeplan-512.png" && icon.sizes === "512x512" && icon.purpose.includes("maskable")));
  for (const asset of ["./sw.js", "./manifest.webmanifest", "./icons/gradeplan.svg", "./icons/gradeplan-192.png", "./icons/gradeplan-512.png"]) {
    assert.ok(existsSync(path.join(site, asset.slice(2))), `Pages artifact contains ${asset}`);
  }
  assert.match(worker, /request\.method !== "GET"/);
  assert.match(worker, /new URL\(request\.url\)\.origin !== self\.location\.origin/);
  assert.match(worker, /vendor\//);
  assert.doesNotMatch(worker, /localStorage|STORAGE_KEY|GradeRef/,
    "academic records stay in the application and are never cached by the worker");
  assert.match(worker, /cache\.put\(request, response\.clone\(\)\)/);
  assert.match(worker, /cache\.match\(new URL\("\.\/index\.html", scope\)\.pathname\)/,
    "an offline navigation reopens the cached planner shell");
});

test("mobile planner navigation exposes four focused views with text and icons", () => {
  const html = readFileSync(path.join(site, "index.html"), "utf8");
  const app = readFileSync(path.join(site, "app.js"), "utf8");
  const css = readFileSync(path.join(site, "app.css"), "utf8");
  for (const destination of ["#overview", "#subjects", "#planning", "#settings"]) {
    assert.match(html, new RegExp(`href="${destination}"[^>]*data-dock-link`));
  }
  assert.match(app, /setAttribute\("aria-current",\s*"page"\)/);
  assert.match(html, /data-app-view="overview"/);
  assert.match(html, /data-app-view="subjects"/);
  assert.match(html, /data-app-view="planning"/);
  assert.match(html, /data-app-view="settings"/);
  assert.match(css, /\.mobile-dock a\s*\{[^}]*min-height:\s*46px/);
  assert.match(css, /\.top-actions \.button\s*\{[^}]*font-size:\s*0/);
  assert.match(html, /aria-label="Export JSON backup"/);
  assert.match(html, /aria-label="Export CSV"/);
});

test("academic planner separates views and uses a solid, flat navigation baseline", () => {
  const html = readFileSync(path.join(site, "index.html"), "utf8");
  const app = readFileSync(path.join(site, "app.js"), "utf8");
  const css = readFileSync(path.join(site, "app.css"), "utf8");
  assert.match(html, /class="workspace-sidebar"/);
  for (const destination of ["#overview", "#subjects", "#planning", "#settings"]) {
    assert.match(html, new RegExp(`href="${destination}"[^>]*data-section-link`));
  }
  assert.match(html, /id="open-add-subject"[^>]*type="button"/);
  assert.match(app, /panel\.open = true/);
  assert.match(app, /querySelector\('input\[name="code"\]'\)\?\.focus\(\)/);
  assert.match(html, /id="theme-toggle"/);
  assert.match(app, /localStorage\.setItem\("gradeplan-theme",\s*theme\)/);
  assert.match(css, /:root\[data-theme="dark"\]/);
  assert.match(css, /--surface-selected:/);
  assert.doesNotMatch(css, /\.mobile-dock[^\{]*\{[^}]*backdrop-filter:/);
  assert.doesNotMatch(css, /\.mobile-dock a\[aria-current="page"\][^\{]*\{[^}]*box-shadow:\s*inset/);
  assert.match(css, /\.mobile-dock[^\{]*\{[^}]*box-shadow:none/);
  assert.match(css, /\.mobile-dock a\[aria-current="page"\][^\{]*\{[^}]*box-shadow:none/);
  assert.match(app, /dataset\.theme = theme/);
  assert.match(app, /window\.addEventListener\("hashchange",\s*updateView\)/);
});

test("switching focused planner views returns to the new view heading", () => {
  const html = readFileSync(path.join(site, "index.html"), "utf8");
  const app = readFileSync(path.join(site, "app.js"), "utf8");
  for (const view of ["overview", "subjects", "planning", "settings"]) {
    assert.doesNotMatch(html, new RegExp(`id="${view}" data-app-view`),
      "route hashes must not trigger native jumps to a content section");
  }
  assert.match(app, /const updateView = \(\) => \{[\s\S]*?activateView\(view\);[\s\S]*?window\.setTimeout\(\(\) => window\.scrollTo\(\{ top: 0, behavior: "instant" \}\), 0\)/);
});

test("keyboard focus is visible on transparent Smart Import file pickers", () => {
  const css = readFileSync(path.join(site, "app.css"), "utf8");
  assert.match(css, /\.import-picker:focus-within,\.import-backup:focus-within\s*\{[^}]*outline:\s*3px solid/,
    "focus on visually transparent inputs must outline their visible labels");
});

test("runtime processing is local while document packages are pinned build-only dependencies", () => {
  for (const file of ["app.js", "smart-import.js", "smart-import-runtime.js", "xlsx-worker.js"]) {
    const app = readFileSync(path.join(site, file), "utf8");
    assert.doesNotMatch(app, /\bfetch\s*\(|XMLHttpRequest|new WebSocket|https?:\/\//);
  }
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.dependencies, undefined);
  assert.deepEqual(manifest.devDependencies, { "pdfjs-dist": "6.5.438", "tesseract.js": "7.0.0", xlsx: "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz" });
  for (const asset of ["vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs", "vendor/tesseract/tesseract.esm.min.js", "vendor/tesseract/worker.min.js", "vendor/tesseract/core/tesseract-core-lstm.wasm.js", "vendor/tesseract/core/tesseract-core-lstm.wasm", "vendor/tesseract/lang/eng.traineddata", "vendor/xlsx/xlsx.full.min.js", "vendor/licenses/xlsx-LICENSE.txt"]) {
    const full = path.join(site, asset);
    assert.ok(existsSync(full), `self-hosted runtime includes ${asset}`);
    assert.ok(readFileSync(full).length > 0, `${asset} is not empty`);
  }
  const model = readFileSync(path.join(site, "vendor/tesseract/lang/eng.traineddata"));
  assert.equal(createHash("sha256").update(model).digest("hex"), "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2");
  const html = readFileSync(path.join(site, "index.html"), "utf8");
  assert.match(html, /id="smart-import-dialog"/);
  assert.match(html, /capture="environment"/);
  assert.match(html, /\.xlsx/);
  const runtime = readFileSync(path.join(site, "smart-import-runtime.js"), "utf8");
  assert.match(runtime, /recognize\(canvas,\s*\{\},\s*\{\s*text:\s*true,\s*blocks:\s*true\s*\}\)/,
    "Tesseract must return positioned word data for table reconstruction");
  assert.match(runtime, /result\.data\.words/);
  assert.match(runtime, /tessedit_pageseg_mode:\s*"11"/);
  assert.match(runtime, /retryUncertainFields\(canvas, worker, positioned, onProgress, signal\)/);
  assert.match(runtime, /tessedit_pageseg_mode:\s*"7"/);
  assert.match(runtime, /const factor = Math\.min\(1\.6, maxEdge \/ Math\.max\(image\.width, image\.height\)\)/,
    "full-page OCR keeps the tested bounded scale for table-row context");
  assert.match(runtime, /normalizeRetryValue/);
  assert.match(runtime, /fieldAlternatives\[field\]/,
    "selective OCR retries must remain explicit review suggestions");
  const worker = readFileSync(path.join(site, "xlsx-worker.js"), "utf8");
  assert.match(worker, /importScripts\("\.\/vendor\/xlsx\/xlsx\.full\.min\.js"\)/);
  assert.match(worker, /MAX_CELLS/);
});
test("Pages workflow pins actions and deploys only main after verification", () => {
  const workflow = readFileSync(path.join(root, ".github", "workflows", "pages.yml"), "utf8");
  const pins = [...workflow.matchAll(/^\s+uses:\s+[^@\s]+@([a-f0-9]{40})/gm)];
  assert.equal(pins.length, 5);
  assert.ok(pins.every(([, sha]) => /^[a-f0-9]{40}$/.test(sha)));
  assert.match(workflow, /needs: verify/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /pages: write/);
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /npm ci --ignore-scripts/);
  assert.match(workflow, /npm run prepare:static/);
  assert.match(workflow, /path: site/);
});
