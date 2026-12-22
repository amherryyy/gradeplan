# GradePlan (public beta)

GradePlan is a lightweight academic planner for Filipino college students. It tracks subjects by school year, year level, and semester; calculates weighted current and projected GWA; and supports target averages, what-if estimates, performance charts, and JSON/CSV backups.

## Use GradePlan

Open [`site/index.html`](site/index.html) in a modern browser. No account, server, database, or paid service is needed. GradePlan is installable from a supported browser menu; its static app shell works offline after the first online visit. Document and OCR assets load only when needed and are cached locally after use, so the first use of a format still needs a connection.

Smart Import reads screenshots and photos, camera captures, multi-page PDFs, CSV and XLSX workbooks, and pasted portal tables. PDF text and workbook cells are extracted locally; scanned pages and images use a locally hosted English OCR model. XLSX workbooks are processed in a temporary browser worker and limited to 10 MB, 10 sheets, 2,000 rows, and 80 columns per sheet. Review and correct every candidate, check possible duplicates, and explicitly add selected subjects. Missing values stay blank; no grade or policy is guessed. The flexible parser recognizes common table headers and row layouts instead of relying on university-specific portal connectors. Files stay in the browser and are not uploaded. Files are limited to 10 at a time, 16 MB per photo, 20 MB per PDF, and 30 PDF pages. Recognition may be inaccurate on blurry, angled, handwritten, or unusual records.

GradePlan supports configurable grading scales and repeat-subject rules, variable units, excluded subjects, projected grades, incomplete marks, and common transcript marks such as INC, IP, P, F, W, and DRP. Numeric grades and units are used for weighted calculations according to the selected policy. Schools set their own grading scales, repeat rules, academic-standing requirements, and honors criteria; GradePlan does not infer those policies. Confirm important results against your school's handbook and official records.

## Privacy and backups

Academic records stay in the browser. GradePlan has no account, analytics, tracking, backend, or runtime data upload. Browser storage is off until you enable it in Calculation & storage settings. Import and export are user initiated; exported files can contain sensitive academic records, so store them carefully.

## Visual design

GradePlan uses a record-first application workspace with contextual navigation, compact semester rows, direct grade editing, and independent planning tools. Its light and dark themes share the same hierarchy and use neutral surfaces, readable numbers, and restrained semantic color. Change appearance in Settings. Mobile navigation keeps subjects, targets, what-if estimates, progress, and settings directly reachable. See [`DESIGN.md`](DESIGN.md).

## Development and checks

The browser application has no runtime network or backend dependencies. OCR and PDF code, worker files, and language data are self-hosted; the libraries load only when needed. Exact-pinned build packages are used to prepare the static files. With Node.js 22 or newer, run calculation, Smart Import parsing, validation, and import/export tests:

```sh
npm test
```

To rebuild the self-hosted library files from the pinned lockfile:

```sh
npm ci --ignore-scripts
npm run prepare:static
```

## GitHub Pages

The Pages workflow runs `npm test` for pull requests and pushes, uploads only `site/`, and deploys only after a successful push to `main`. In repository Settings ? Pages, select **GitHub Actions** as the publishing source. The expected project URL is <https://amherryyy.github.io/gradeplan/>.

## License and attribution

GradePlan source is licensed under Apache-2.0; see [`LICENSE`](LICENSE). Third-party software and asset notices are in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
