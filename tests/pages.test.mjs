import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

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

test("static app has no network client or package dependencies", () => {
  const app = readFileSync(path.join(site, "app.js"), "utf8");
  assert.doesNotMatch(app, /\bfetch\s*\(|XMLHttpRequest|new WebSocket/);
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.devDependencies, undefined);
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
  assert.match(workflow, /path: site/);
});
