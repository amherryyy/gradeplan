# GradePlan (public beta)

GradePlan is a lightweight academic planner for Filipino college students. It tracks subjects by school year, year level, and semester; calculates weighted current and projected GWA; and supports target averages, what-if estimates, performance charts, and JSON/CSV backups.

## Use GradePlan

Open [`site/index.html`](site/index.html) in a modern browser. No account, server, database, paid service, or install step is needed. The app is usable offline after its static files have loaded.

GradePlan supports configurable grading scales and repeat-subject rules, variable units, excluded subjects, projected grades, incomplete marks, and common transcript marks such as INC, IP, P, F, W, and DRP. Numeric grades and units are used for weighted calculations according to the selected policy. Schools set their own grading scales, repeat rules, academic-standing requirements, and honors criteria; GradePlan does not infer those policies. Confirm important results against your school's handbook and official records.

## Privacy and backups

Academic records stay in the browser. GradePlan has no account, analytics, tracking, backend, or runtime data upload. Browser storage is off until you enable it in Calculation & storage settings. Import and export are user initiated; exported files can contain sensitive academic records, so store them carefully.

## Development and checks

The application has no runtime or development package dependencies. With Node.js 22 or newer, run its calculation, validation, and import/export tests:

```sh
npm test
```

## GitHub Pages

The Pages workflow runs `npm test` for pull requests and pushes, uploads only `site/`, and deploys only after a successful push to `main`. In repository Settings ? Pages, select **GitHub Actions** as the publishing source. The expected project URL is <https://amherryyy.github.io/gradeplan/>.

## License and attribution

GradePlan source is licensed under Apache-2.0; see [`LICENSE`](LICENSE). The three Solar outline SVGs are by 480 Design and licensed under CC BY 4.0; see [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
