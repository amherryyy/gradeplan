# GradePlan interface direction

## Product and audience

GradePlan helps Filipino college students understand completed grades, plan remaining subjects, test possible grades, and prepare for changing academic policies. It is a private local tool, not an official source for school standing or honors.

## Direction: Signal Ledger

Treat the record as an active academic plan. Keep semester grouping and editable grade values easy to scan. Use tabular figures, a native system font stack, cool paper-like surfaces, deep blue-green ink, and a small amber signal for estimates and progress. Let the subjects, periods, units, and grade calculations carry the visual identity.

Use open row rhythm for desktop course lists and compact subject panels on mobile. Keep current and projected GWA distinct; keep estimate actions separate from actual records. Avoid dense dashboard chrome when the task is a single subject edit.

## Responsive behavior

- Keep import, add subject, grade entry, and row actions within direct reach on phones.
- Provide persistent links to Subjects, Target GWA, What-if, Progress, and Settings on narrow screens.
- Keep each subject's grade, units, and actions together when rows reflow; do not depend on horizontal scrolling.
- Use native controls, safe-area padding, visible focus, readable text at zoom, and reduced-motion behavior.

## Product constraints

- Preserve local-only processing and opt-in browser persistence.
- Never imply that a calculated estimate is an official academic policy.
- Keep uncertain imported fields editable and show the original source when available.
- Keep the static app dependency-free at runtime and support offline use after the shell and needed processing assets are cached.
