import { analyzeAcademicText, analyzeDelimitedText, markPossibleDuplicates } from "./smart-import.js";
import { extractAcademicFiles } from "./smart-import-runtime.js";

const STORAGE_KEY = "gradeplan-local-v1";

export const DEFAULT_SETTINGS = {
  scale: { min: 1, max: 5, step: 0.25, direction: "lower", label: "1.00–5.00 · lower is better" },
  repeatPolicy: "latest",
  precision: 2,
  rounding: "nearest",
  persist: false,
};

export const TRANSCRIPT_MARKS = ["INC", "IP", "P", "F", "W", "DRP"];

export const sampleCourses = [
  { id: "g-1", code: "GE 101", name: "The Contemporary World", units: 3, term: "1st semester", year: "2026–27", level: "1", status: "completed", grade: 1.5, excluded: false, repeatGroup: "", date: "2026-10-18" },
  { id: "g-2", code: "MATH 110", name: "Mathematics in the Modern World", units: 3, term: "1st semester", year: "2026–27", level: "1", status: "completed", grade: 1.75, excluded: false, repeatGroup: "", date: "2026-10-18" },
  { id: "g-3", code: "CS 111", name: "Introduction to Computing", units: 4, term: "1st semester", year: "2026–27", level: "1", status: "completed", grade: 1.25, excluded: false, repeatGroup: "", date: "2026-10-18" },
  { id: "g-4", code: "PE 101", name: "Movement Competency Training", units: 2, term: "1st semester", year: "2026–27", level: "1", status: "completed", grade: 1, excluded: true, repeatGroup: "", date: "2026-10-18" },
  { id: "g-5", code: "CS 121", name: "Programming Fundamentals", units: 4, term: "2nd semester", year: "2026–27", level: "1", status: "projected", grade: 1.5, excluded: false, repeatGroup: "", date: "2027-03-01" },
  { id: "g-6", code: "IT 120", name: "Discrete Structures", units: 3, term: "2nd semester", year: "2026–27", level: "1", status: "projected", grade: 2, excluded: false, repeatGroup: "", date: "2027-03-01" },
  { id: "g-7", code: "CS 122", name: "Data Management Fundamentals", units: 3, term: "2nd semester", year: "2026–27", level: "1", status: "planned", grade: null, excluded: false, repeatGroup: "", date: "" },
];

export function validateScale(scale) {
  if (!scale || !Number.isFinite(Number(scale.min)) || !Number.isFinite(Number(scale.max)) || !Number.isFinite(Number(scale.step))) throw new Error("Enter numeric scale minimum, maximum, and increment.");
  if (Number(scale.min) >= Number(scale.max) || Number(scale.step) <= 0 || !["lower", "higher"].includes(scale.direction)) throw new Error("The scale needs a positive increment, ordered bounds, and a grading direction.");
  if (Math.abs((Number(scale.max) - Number(scale.min)) / Number(scale.step) - Math.round((Number(scale.max) - Number(scale.min)) / Number(scale.step))) > 1e-6) throw new Error("The scale range must divide evenly by its grade increment.");
  return { min: Number(scale.min), max: Number(scale.max), step: Number(scale.step), direction: scale.direction, label: String(scale.label || "Custom scale").slice(0, 80) };
}

export function validateCourse(course, scale) {
  const c = { ...course };
  c.id = String(c.id || "");
  c.code = String(c.code || "").trim();
  c.name = String(c.name || "").trim();
  c.term = String(c.term || "").trim();
  c.year = String(c.year || "").trim();
  c.level = String(c.level || "").trim();
  c.units = Number(c.units);
  c.excluded = Boolean(c.excluded);
  c.repeatGroup = String(c.repeatGroup || "").trim();
  c.choiceGroup = String(c.choiceGroup || "").trim();
  c.choiceSelected = Boolean(c.choiceSelected);
  c.date = String(c.date || "");
  if (!c.id || (!c.code && !c.name)) throw new Error("A course code or subject title is required.");
  if (c.id.length > 80 || c.code.length > 32 || c.name.length > 100 || c.term.length > 40 || c.year.length > 20 || c.level.length > 20 || c.repeatGroup.length > 60 || c.choiceGroup.length > 120) throw new Error("A course field exceeds its supported length.");
  const parsedDate = c.date ? new Date(`${c.date}T00:00:00Z`) : null;
  if (c.date && (!/^\d{4}-\d{2}-\d{2}$/.test(c.date) || Number.isNaN(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== c.date)) throw new Error("Course dates must use YYYY-MM-DD.");
  if (!Number.isFinite(c.units) || c.units <= 0 || c.units > 30) throw new Error("Course units must be greater than 0 and no more than 30.");
  if (!["completed", "projected", "planned", "alternative", "incomplete", ...TRANSCRIPT_MARKS].includes(c.status)) throw new Error("Choose a supported course status.");
  if (c.status === "alternative" && !c.choiceGroup) throw new Error("Add a group label for alternative subjects so only the selected option counts.");
  if (c.status === "incomplete") c.grade = null;
  else if (["planned", "alternative"].includes(c.status) && (c.grade === null || c.grade === undefined || c.grade === "")) c.grade = null;
  else if (TRANSCRIPT_MARKS.includes(c.status) && (c.grade === null || c.grade === undefined || c.grade === "")) c.grade = null;
  else {
    if (c.grade === null || c.grade === undefined || c.grade === "") throw new Error("Completed and projected courses need a grade.");
    c.grade = Number(c.grade);
    if (!Number.isFinite(c.grade) || c.grade < scale.min - 1e-8 || c.grade > scale.max + 1e-8) throw new Error(`Grade must be between ${scale.min} and ${scale.max}.`);
    const ticks = (c.grade - scale.min) / scale.step;
    if (Math.abs(ticks - Math.round(ticks)) > 1e-6) throw new Error(`Grade must use ${scale.step} increments.`);
    if (["planned", "alternative"].includes(c.status)) c.status = "projected";
  }
  return c;
}

export function editNumericGrade(course, value, scale) {
  const blank = value === "" || value === null;
  const status = blank && course.status === "projected" ? (course.choiceGroup ? "alternative" : "planned")
    : !blank && ["planned", "alternative"].includes(course.status) ? "projected" : course.status;
  return validateCourse({ ...course, status, grade: blank ? null : value }, scale);
}

export function effectiveAttempts(courses, policy, direction = "lower", includeProjected = false) {
  const active = courses.filter(c => !c.excluded && (c.status === "completed" || (includeProjected && c.status === "projected") || TRANSCRIPT_MARKS.includes(c.status)) && c.grade !== null && c.grade !== undefined);
  const groups = new Map();
  for (const c of active) {
    const key = c.repeatGroup ? `group:${c.repeatGroup.toLocaleLowerCase()}` : `course:${c.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const selected = [];
  for (const attempts of groups.values()) {
    if (attempts.length === 1 || policy === "all") { selected.push(...attempts); continue; }
    if (policy === "best") {
      selected.push([...attempts].sort((a, b) => direction === "lower" ? a.grade - b.grade : b.grade - a.grade)[0]);
    } else {
      selected.push([...attempts].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || String(a.id).localeCompare(String(b.id))).at(-1));
    }
  }
  return selected;
}

export function weightedAverage(courses, { status = "completed", repeatPolicy = "latest", direction = "lower" } = {}) {
  let included;
  if (status === "completed") included = effectiveAttempts(courses, repeatPolicy, direction);
  else included = effectiveAttempts(courses, repeatPolicy, direction, true);
  const units = included.reduce((sum, c) => sum + Number(c.units), 0);
  if (!units) return { value: null, units: 0, subjects: 0 };
  const total = included.reduce((sum, c) => sum + Number(c.grade) * Number(c.units), 0);
  return { value: total / units, units, subjects: included.length };
}

export function requiredAverage(courses, target, remainingUnits, options = {}) {
  const targetN = Number(target), remaining = Number(remainingUnits);
  if (!Number.isFinite(targetN) || !Number.isFinite(remaining) || remaining <= 0) return { value: null, reason: "Enter a target and positive remaining units." };
  const current = weightedAverage(courses, { ...options, status: "completed" });
  if (current.value === null) return { value: null, reason: "Add at least one included completed course first." };
  const value = (targetN * (current.units + remaining) - current.value * current.units) / remaining;
  return { value, currentUnits: current.units, remainingUnits: remaining };
}

export function remainingCoursesForPlan(courses, { repeatPolicy = "latest", year = "", level = "", term = "" } = {}) {
  const eligible = courses.filter(course => !course.excluded && ["planned", "alternative"].includes(course.status)
    && (course.status !== "alternative" || course.choiceSelected)
    && (!year || course.year === year) && (!level || course.level === level) && (!term || course.term === term));
  const choices = new Map();
  for (const course of eligible) {
    if (!course.choiceGroup) continue;
    const key = course.choiceGroup.toLocaleLowerCase();
    if (!choices.has(key)) choices.set(key, []);
    choices.get(key).push(course);
  }
  const selectedChoiceIds = new Set([...choices.values()].flatMap(group => {
    const selected = group.filter(course => course.choiceSelected);
    return selected.length === 1 ? [selected[0].id] : [];
  }));
  const selectedChoices = eligible.filter(course => !course.choiceGroup || selectedChoiceIds.has(course.id));
  const attempts = new Map();
  for (const course of selectedChoices) {
    const key = course.repeatGroup ? `group:${course.repeatGroup.toLocaleLowerCase()}` : `course:${course.id}`;
    if (!attempts.has(key)) attempts.set(key, []);
    attempts.get(key).push(course);
  }
  return [...attempts.values()].flatMap(group => group.length > 1 && repeatPolicy !== "all" ? [group.at(-1)] : group);
}

export function remainingUnitsForPlan(courses, options = {}) {
  return remainingCoursesForPlan(courses, options).reduce((total, course) => total + Number(course.units), 0);
}

export function academicPlanProgress(courses, options = {}) {
  const current = weightedAverage(courses, { ...options, status: "completed" });
  const policy = options.repeatPolicy || "latest", direction = options.direction || "lower";
  const finalIds = new Set(effectiveAttempts(courses, policy, direction).map(course => course.id));
  const estimated = effectiveAttempts(courses, policy, direction, true)
    .filter(course => course.status === "projected" && !finalIds.has(course.id));
  const planned = remainingCoursesForPlan(courses, options);
  return {
    finalUnits: current.units,
    finalSubjects: current.subjects,
    estimatedUnits: estimated.reduce((sum, course) => sum + Number(course.units), 0),
    estimatedSubjects: estimated.length,
    plannedUnits: planned.reduce((sum, course) => sum + Number(course.units), 0),
    plannedSubjects: planned.length,
  };
}

export function requiredAverageForPlan(courses, target, plannedCourses, options = {}, scale = DEFAULT_SETTINGS.scale) {
  const targetN = Number(target), remaining = plannedCourses.reduce((total, course) => total + Number(course.units), 0);
  if (!Number.isFinite(targetN) || targetN < scale.min || targetN > scale.max) return { value: null, reason: `Enter a target between ${scale.min} and ${scale.max}.` };
  if (!Number.isFinite(remaining) || remaining <= 0) return { value: null, reason: "No included planned units are available for this target." };
  const base = weightedAverage(courses, { ...options, status: "projected" });
  const atGrade = grade => weightedAverage([...courses, ...plannedCourses.map(course => ({ ...course, status: "projected", grade, date: "9999-12-31" }))], { ...options, status: "projected" });
  const endpoints = [atGrade(scale.min).value, atGrade(scale.max).value].filter(Number.isFinite);
  const lowAverage = Math.min(...endpoints), highAverage = Math.max(...endpoints);
  if (targetN < lowAverage - 1e-8 || targetN > highAverage + 1e-8) return { value: null, currentUnits: base.units, remainingUnits: remaining, reason: `This target is outside the achievable range (${lowAverage.toFixed(2)}–${highAverage.toFixed(2)}) for the included plan and repeat policy.` };
  let low = scale.min, high = scale.max;
  for (let iteration = 0; iteration < 60; iteration++) {
    const middle = (low + high) / 2, average = atGrade(middle).value;
    if (average < targetN) low = middle; else high = middle;
  }
  return { value: (low + high) / 2, currentUnits: base.units, remainingUnits: remaining };
}

function safeCourseFromImport(row, scale, index) {
  const status = row.status || (row.category === "future" ? "planned" : row.category === "alternative" ? "alternative" : "completed");
  const choiceGroup = importChoiceGroup({ ...row, status });
  return validateCourse({ id: String(row.id || `import-${index + 1}`), code: row.code, name: row.name, units: row.units, term: row.term, year: row.year, level: row.level, status, grade: row.grade === "" || row.grade === null || row.grade === undefined ? null : row.grade, excluded: row.excluded === true || String(row.excluded).toLowerCase() === "true", repeatGroup: row.repeatGroup || "", choiceGroup, choiceSelected: row.choiceSelected === true || String(row.choiceSelected).toLowerCase() === "true", date: row.date || "" }, scale);
}

export function importCourseStatus(row) {
  return row.category === "future" ? "planned" : row.category === "alternative" ? "alternative" : row.status || "completed";
}

export function importChoiceGroup(row) {
  const nstp = /^(?:ROTC|LTS|CWTS)\s*\d+/i.test(String(row.code || ""));
  const alternative = row.category === "alternative" || row.status === "alternative";
  return row.choiceGroup || (alternative ? `${nstp ? "NSTP" : "ALT"}:${row.year || ""}:${row.level || ""}:${row.term || ""}` : "");
}

export function parseJSONBackup(text) {
  const payload = JSON.parse(text);
  if (!payload || payload.schema !== "gradeplan-backup" || payload.version !== 1 || !Array.isArray(payload.courses)) throw new Error("This is not a supported GradePlan backup file.");
  const settings = { ...DEFAULT_SETTINGS, ...(payload.settings || {}) };
  settings.scale = validateScale(settings.scale);
  if (!["latest", "best", "all"].includes(settings.repeatPolicy)) throw new Error("Unsupported repeated-course policy in backup.");
  if (![2, 3, 4].includes(Number(settings.precision)) || !["nearest", "truncate"].includes(settings.rounding)) throw new Error("Unsupported display rounding policy in backup.");
  if (payload.courses.length > 2000) throw new Error("A backup may contain at most 2,000 courses.");
  const courses = payload.courses.map((row, i) => safeCourseFromImport(row, settings.scale, i));
  if (new Set(courses.map(c => c.id)).size !== courses.length) throw new Error("Course identifiers must be unique.");
  return { settings, courses };
}

export function quoteCsv(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[\t ]*[=+@-]/.test(text)) text = `\t${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function serializeCSV(courses) {
  const fields = ["id", "code", "name", "units", "term", "year", "level", "status", "grade", "excluded", "repeatGroup", "choiceGroup", "choiceSelected", "date"];
  return [fields.join(","), ...courses.map(c => fields.map(k => quoteCsv(c[k])).join(","))].join("\r\n");
}

export function parseCSV(text, scale) {
  const rows = [];
  let row = [], field = "", quoted = false;
  const source = String(text).replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field.length === 0) quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      row.push(field); if (row.some(v => v !== "")) rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (quoted) throw new Error("The CSV file has an unclosed quoted value.");
  row.push(field); if (row.some(v => v !== "")) rows.push(row);
  if (rows.length < 2) throw new Error("The CSV needs a header and at least one course row.");
  const header = rows.shift().map(v => v.trim());
  if (new Set(header).size !== header.length) throw new Error("CSV column names must be unique.");
  const required = ["code", "name", "units", "term", "year", "level", "status", "grade"];
  if (required.some(k => !header.includes(k))) throw new Error(`CSV is missing required columns: ${required.filter(k => !header.includes(k)).join(", ")}.`);
  if (rows.length > 2000) throw new Error("A CSV may contain at most 2,000 courses.");
  const courses = rows.map((values, i) => {
    if (values.length !== header.length) throw new Error(`CSV row ${i + 2} has ${values.length} values; expected ${header.length}.`);
    const fields = Object.fromEntries(header.map((k, n) => [k, values[n].replace(/^\t(?=[\t ]*[=+@-])/, "")]));
    return safeCourseFromImport(fields, scale, i);
  });
  if (new Set(courses.map(c => c.id)).size !== courses.length) throw new Error("Course identifiers must be unique.");
  return courses;
}

export function exportBackup(settings, courses) {
  return JSON.stringify({ schema: "gradeplan-backup", version: 1, exportedAt: new Date().toISOString(), settings, courses }, null, 2);
}

export function roundForDisplay(value, precision = 2, rounding = "nearest") {
  if (!Number.isFinite(Number(value)) || ![2, 3, 4].includes(Number(precision)) || !["nearest", "truncate"].includes(rounding)) throw new Error("Invalid display rounding input.");
  const number = Number(value), factor = 10 ** Number(precision);
  if (rounding === "truncate") return Math.trunc(number * factor) / factor;
  const scaled = number * factor;
  const tieSafe = Number.EPSILON * Math.max(1, Math.abs(scaled));
  return Math.floor(scaled + 0.5 + tieSafe) / factor;
}

const $ = selector => document.querySelector(selector);
let state = { settings: { ...DEFAULT_SETTINGS, scale: { ...DEFAULT_SETTINGS.scale } }, courses: [...sampleCourses] };
let scenario = { period: "", grades: new Map() };
let isExample = true;
let courseFormStatus = "completed";
let editingCourseId = "";
let importDraft = [];
let importSourceUrls = [];
let selectedSmartFiles = [];
let smartFileObjectUrls = new Map();
let smartReadController = null;

const fmt = (value, digits = Number(state.settings.precision || 2)) => {
  if (value === null || !Number.isFinite(value)) return "—";
  const adjusted = roundForDisplay(value, digits, state.settings.rounding);
  return adjusted.toFixed(digits);
};
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const options = () => ({ repeatPolicy: state.settings.repeatPolicy, direction: state.settings.scale.direction });
const setNotice = (message, type = "ok") => { const el = $("#notice"); el.textContent = message; el.className = `notice ${type}`; el.hidden = !message; };
function announceChange(message, saved) {
  if (saved === null) return;
  setNotice(`${message}${saved ? " Saved in this browser." : " This change is in this tab only; export a backup or turn on browser saving in Settings to keep it."}`);
}

function displayCourses() {
  const filterYear = $("#year-filter").value;
  const filterTerm = $("#term-filter").value;
  const filterLevel = $("#level-filter").value;
  return state.courses.filter(c => (!filterYear || c.year === filterYear) && (!filterTerm || c.term === filterTerm) && (!filterLevel || c.level === filterLevel));
}

function statusText(course) {
  if (course.status === "incomplete") return "Incomplete";
  if (course.status === "completed") return "Completed";
  if (course.status === "projected") return "Projected";
  if (course.status === "planned") return "Planned";
  if (course.status === "alternative") return course.choiceSelected ? "NSTP choice" : "NSTP option";
  return `${course.status} · ${course.grade === null || course.grade === undefined ? "no numeric grade" : "numeric grade entered"}`;
}

function updateCourseFormStatus() {
  const status = $("#course-status").value;
  const grade = $("#course-grade");
  const special = TRANSCRIPT_MARKS.includes(status);
  const noGrade = special || status === "incomplete" || status === "planned" || status === "alternative";
  if (noGrade) {
    if (status !== courseFormStatus) grade.value = "";
  } else if ((TRANSCRIPT_MARKS.includes(courseFormStatus) || ["incomplete", "planned", "alternative"].includes(courseFormStatus)) && grade.value === "") {
    grade.value = state.settings.scale.min;
  }
  courseFormStatus = status;
  grade.disabled = noGrade;
  grade.required = status === "completed" || status === "projected";
  $("#alternative-group-field").hidden = status !== "alternative";
  $("#alternative-group-field input").required = status === "alternative";
  $("#course-grade-label").textContent = status === "projected" ? "Estimated Grade" : special ? "Final Grade (optional)" : "Final Grade";
}

function updateEditGradeStatus() {
  const status = $("#edit-subject-status").value, grade = $("#edit-subject-grade");
  const noGrade = status === "planned" || status === "alternative" || status === "incomplete";
  if (noGrade) grade.value = "";
  grade.disabled = noGrade;
  grade.required = status === "completed" || status === "projected";
  grade.min = state.settings.scale.min; grade.max = state.settings.scale.max; grade.step = state.settings.scale.step;
  $("#edit-subject-grade-label").textContent = status === "projected" ? "Estimated Grade" : "Final Grade";
  $("#edit-choice-group-field").hidden = status !== "alternative";
  $("#edit-choice-group-field input").required = status === "alternative";
  $("#edit-choice-selected-field").hidden = status !== "alternative";
}

function openCourseEditor(id) {
  const course = state.courses.find(item => item.id === id);
  if (!course) return;
  editingCourseId = id;
  const form = $("#edit-subject-form");
  for (const key of ["code", "name", "units", "year", "level", "term", "status", "repeatGroup", "choiceGroup"]) form.elements.namedItem(key).value = course[key] ?? "";
  form.elements.namedItem("grade").value = course.grade ?? "";
  form.elements.namedItem("excluded").checked = course.excluded;
  form.elements.namedItem("choiceSelected").checked = course.choiceSelected;
  $("#edit-subject-error").hidden = true;
  updateEditGradeStatus();
  $("#edit-subject-dialog").showModal();
  form.elements.namedItem("code").focus();
}

function saveEditedCourse(event) {
  event.preventDefault();
  const index = state.courses.findIndex(course => course.id === editingCourseId);
  if (index < 0) { $("#edit-subject-dialog").close(); return; }
  const source = state.courses[index], data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    const course = validateCourse({ ...source, ...data, units: Number(data.units), grade: data.grade === "" ? null : Number(data.grade), excluded: data.excluded === "on", choiceSelected: data.choiceSelected === "on" }, state.settings.scale);
    state.courses[index] = course;
    if (course.choiceGroup && course.choiceSelected) for (const attempt of state.courses) if (attempt.id !== course.id && attempt.choiceGroup === course.choiceGroup) attempt.choiceSelected = false;
    isExample = false;
    const saved = saveIfEnabled(); $("#edit-subject-dialog").close(); render(); announceChange(`${course.code} details updated.`, saved);
  } catch (error) {
    const output = $("#edit-subject-error"); output.textContent = error.message; output.hidden = false;
    $("#edit-subject-form").querySelector(":invalid")?.focus();
  }
}

const VIEW_TITLES = { overview: "Overview", subjects: "Subjects", planning: "Planning", settings: "Settings" };
function viewFromHash(hash = location.hash) {
  const key = hash.replace(/^#/, "");
  if (["target-title", "scenario-title"].includes(key)) return "planning";
  if (key === "chart-title") return "overview";
  return Object.hasOwn(VIEW_TITLES, key) ? key : "overview";
}

function activateView(view = "overview") {
  const active = Object.hasOwn(VIEW_TITLES, view) ? view : "overview";
  document.querySelectorAll("[data-app-view]").forEach(section => { section.hidden = section.dataset.appView !== active; });
  $("#page-title").textContent = VIEW_TITLES[active];
  $("#open-add-subject").hidden = active !== "subjects";
  document.querySelectorAll("[data-section-link], [data-dock-link]").forEach(link => {
    if (viewFromHash(link.getAttribute("href")) === active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

function render() {
  $("#sample-banner").hidden = !isExample;
  $("#course-grade").min = state.settings.scale.min;
  $("#course-grade").max = state.settings.scale.max;
  $("#course-grade").step = state.settings.scale.step;
  const courseGrade = Number($("#course-grade").value);
  if (!Number.isFinite(courseGrade) || courseGrade < state.settings.scale.min || courseGrade > state.settings.scale.max || Math.abs((courseGrade - state.settings.scale.min) / state.settings.scale.step - Math.round((courseGrade - state.settings.scale.min) / state.settings.scale.step)) > 1e-6) $("#course-grade").value = state.settings.scale.min;
  $("#target-value").min = state.settings.scale.min;
  $("#target-value").max = state.settings.scale.max;
  const completed = weightedAverage(state.courses, { ...options(), status: "completed" });
  const projected = weightedAverage(state.courses, { ...options(), status: "projected" });
  const progress = academicPlanProgress(state.courses, options());
  $("#gwa-current").textContent = fmt(completed.value);
  $("#gwa-current-meta").textContent = `${completed.units} units · ${completed.subjects} subjects`;
  $("#gwa-projected").textContent = fmt(projected.value);
  $("#gwa-projected-meta").textContent = `${projected.units} units included`;
  const progressParts = [];
  if (progress.finalUnits) progressParts.push(`${progress.finalUnits} graded units`);
  if (progress.estimatedUnits) progressParts.push(`${progress.estimatedUnits} estimated units`);
  if (progress.plannedUnits) progressParts.push(`${progress.plannedUnits} planned units`);
  $("#plan-progress").textContent = state.courses.length
    ? progressParts.join(" · ") || "No included units yet"
    : "No subjects yet";
  const filters = [["#year-filter", "year", "All school years"], ["#term-filter", "term", "All semesters"], ["#level-filter", "level", "All year levels"]];
  for (const [selector, key, label] of filters) {
    const el = $(selector);
    const old = el.value; const values = [...new Set(state.courses.map(c => c[key]).filter(Boolean))].sort();
    el.innerHTML = `<option value="">${label}</option>${values.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("")}`;
    if (values.includes(old)) el.value = old;
  }
  const sorted = [...displayCourses()].sort((a, b) => `${a.year} ${a.level} ${a.term} ${a.code}`.localeCompare(`${b.year} ${b.level} ${b.term} ${b.code}`));
  const groups = [], groupsByKey = new Map();
  for (const course of sorted) {
    const key = `${course.year}\u0000${course.level}\u0000${course.term}`;
    let group = groupsByKey.get(key);
    if (!group) { group = { year: course.year, level: course.level, term: course.term, courses: [] }; groups.push(group); groupsByKey.set(key, group); }
    group.courses.push(course);
  }
  $("#course-rows").innerHTML = groups.length ? groups.map((group, groupIndex) => {
    const headingId = `semester-heading-${groupIndex + 1}`;
    const termLabel = group.term || "Semester not listed";
    const label = [group.year || "School Year not listed", group.level ? `Year Level ${group.level}` : "Year level not listed", termLabel].join(" · ");
    const unitTotal = group.courses.reduce((total, course) => total + course.units, 0);
    const rows = group.courses.map(c => {
    const projected = c.status === "projected";
    const special = TRANSCRIPT_MARKS.includes(c.status);
    const editable = c.status === "completed" || projected || c.status === "planned" || c.status === "alternative" || special;
    const gradeLabel = projected || c.status === "planned" || c.status === "alternative" ? "Estimated Grade" : special ? "Final Grade (optional)" : "Final Grade";
    const specialStatus = special ? `status-special` : `status-${c.status}`;
    const statusBadge = c.status === "completed" ? "" : `<span class="status ${specialStatus}">${escapeHtml(statusText(c))}</span>`;
    return `<article class="subject-row ${c.excluded ? "is-excluded" : ""}" role="listitem">
      <div class="subject-heading">
        <div><p class="subject-code">${escapeHtml(c.code || "Course code not listed")}</p><h3 class="subject-title">${escapeHtml(c.name || "Subject description not listed")}</h3></div>
        ${statusBadge}
      </div>
      <dl class="subject-facts"><div><dt>Units</dt><dd>${c.units}</dd></div></dl>
      ${c.repeatGroup ? `<p class="repeat-group">Repeat group: ${escapeHtml(c.repeatGroup)}</p>` : ""}
      <div class="subject-controls">
        <label class="grade-edit-label">${gradeLabel}<span class="sr-only"> for ${escapeHtml(c.code || c.name || "subject")}</span><input data-grade="${escapeHtml(c.id)}" type="number" ${editable ? "" : "disabled"} ${projected || c.status === "completed" ? "required" : ""} min="${state.settings.scale.min}" max="${state.settings.scale.max}" step="${state.settings.scale.step}" value="${c.grade === null || c.grade === undefined ? "" : escapeHtml(c.grade)}" placeholder="${special || c.status === "incomplete" ? "Not counted" : c.status === "planned" || c.status === "alternative" ? "Enter estimate" : "Enter grade"}"></label>
        <div class="subject-actions"><button class="text-button" type="button" data-edit="${escapeHtml(c.id)}" aria-label="Edit ${escapeHtml(c.code || c.name || "subject")}">Edit</button><button class="icon-button delete-course" type="button" data-delete="${escapeHtml(c.id)}" aria-label="Remove ${escapeHtml(c.code || c.name || "subject")}">Remove</button></div>
      </div>
    </article>`;
    }).join("");
    return `<section class="semester-group" aria-labelledby="${headingId}">
      <header class="semester-heading"><div><h3 id="${headingId}">${escapeHtml(termLabel)}</h3><p>${group.year ? `${escapeHtml(group.year)} · ` : "School year not listed · "}${group.level ? `Year Level ${escapeHtml(group.level)}` : "Year level not listed"}</p></div><p class="semester-summary">${group.courses.length} subjects · ${unitTotal} units</p></header>
      <div class="subject-list" role="list" aria-label="${escapeHtml(label)} subjects">${rows}</div>
    </section>`;
  }).join("") : state.courses.length
    ? `<p class="empty-row">No subjects match these filters. Clear the filters to see your record.</p>`
    : `<section class="empty-plan" aria-labelledby="empty-plan-title"><h3 id="empty-plan-title">Your plan is empty</h3><p>Add a subject or import your grade record to start calculating GWA.</p><div><button class="button button-accent" type="button" data-empty-add>Add Subject</button><button class="button button-light" type="button" data-empty-import>Import records</button></div></section>`;
  renderChart(); renderRepeatNote(); renderScenario(); renderTarget();
}

function renderChart() {
  const byTerm = new Map();
  const included = effectiveAttempts(state.courses, state.settings.repeatPolicy, state.settings.scale.direction);
  for (const c of included) {
    if (!c.term) continue;
    const key = `${c.year ? `${c.year} · ` : ""}${c.term}`;
    const bucket = byTerm.get(key) || { weighted: 0, units: 0 };
    bucket.weighted += c.grade * c.units; bucket.units += c.units; byTerm.set(key, bucket);
  }
  const entries = [...byTerm.entries()].map(([label, b]) => ({ label, value: b.weighted / b.units, units: b.units })).sort((a, b) => a.label.localeCompare(b.label)).slice(-8);
  const chart = $("#performance-chart");
  if (!entries.length) {
    const hasGrades = included.some(course => course.grade !== null && course.grade !== undefined);
    chart.innerHTML = `<p class="chart-empty">${hasGrades ? "Add semester details to compare GWA by term." : "Complete an included course to see term performance."}</p>`;
    return;
  }
  const min = state.settings.scale.min, max = state.settings.scale.max;
  chart.innerHTML = `<div class="chart-grid" role="list" aria-label="Completed GWA by term">${entries.map((e, i) => {
    const ratio = state.settings.scale.direction === "lower" ? (max - e.value) / (max - min) : (e.value - min) / (max - min);
    const h = Math.round(18 + Math.max(0, Math.min(1, ratio)) * 82);
    return `<div class="chart-col" role="listitem"><div class="bar-value">${fmt(e.value)}</div><div class="bar-track"><div class="bar-fill" style="height:${h}%" aria-hidden="true"></div></div><div class="bar-term">${escapeHtml(e.label)}</div><div class="bar-units">${e.units} units</div></div>`;
  }).join("")}</div><p class="chart-caption">Numeric final grades only · ${escapeHtml(state.settings.scale.direction === "lower" ? "shorter bars indicate a lower GWA" : "taller bars indicate a higher GWA")}</p>`;
}

function renderRepeatNote() {
  const attempts = state.courses.filter(c => c.repeatGroup && (c.status === "completed" || TRANSCRIPT_MARKS.includes(c.status)) && c.grade !== null).length;
  const policies = { latest: "latest dated attempt", best: "best grade", all: "all attempts" };
  $("#repeat-note").hidden = !attempts;
  $("#repeat-note").textContent = attempts ? `${attempts} repeated attempt${attempts === 1 ? "" : "s"} · counted by ${policies[state.settings.repeatPolicy]}.` : "";
}

function periodKey(course) { return JSON.stringify([course.year, course.level, course.term]); }
function periodCourses() {
  const groups = new Map();
  for (const course of state.courses) {
    const key = periodKey(course);
    if (!groups.has(key)) groups.set(key, { key, year: course.year, level: course.level, term: course.term, courses: [] });
    groups.get(key).courses.push(course);
  }
  return [...groups.values()].sort((a, b) => a.year.localeCompare(b.year) || a.level.localeCompare(b.level) || a.term.localeCompare(b.term));
}
function periodLabel(period) { return [period.term || "Semester not listed", period.level ? `Year ${period.level}` : "", period.year].filter(Boolean).join(" · "); }
function periodFromKey(key) { return periodCourses().find(period => period.key === key); }
function planCoursesForPeriod(period) { return period ? remainingCoursesForPlan(period.courses, options()) : []; }
function targetScope() {
  const mode = $("#target-mode").value;
  if (mode === "graduation") return { label: "cumulative GWA", courses: state.courses, planned: remainingCoursesForPlan(state.courses, options()) };
  if (mode === "custom") {
    const units = Number($("#custom-units").value);
    const planned = Number.isFinite(units) && units > 0 ? [{ id: "custom-units", code: "Custom units", name: "Custom remaining units", units, term: "Custom", year: "", level: "1", status: "planned", grade: null, excluded: false }] : [];
    return { label: "cumulative GWA", courses: state.courses, planned };
  }
  const period = periodFromKey($("#target-period").value);
  return { label: "semester GWA", courses: period?.courses || [], planned: planCoursesForPeriod(period) };
}
function renderTarget() {
  const mode = $("#target-mode").value, periodSelect = $("#target-period");
  const periods = periodCourses().filter(period => period.term && (mode === "semester"
    ? period.courses.some(course => ["completed", "projected"].includes(course.status)) || planCoursesForPeriod(period).length
    : mode === "future-semester" ? planCoursesForPeriod(period).length : false));
  const periodMode = ["semester", "future-semester"].includes(mode);
  periodSelect.hidden = !periodMode || !periods.length;
  $("#target-period-field").hidden = periodSelect.hidden;
  periodSelect.setAttribute("aria-label", mode === "semester" ? "Semester for semester GWA target" : "Future semester for GWA target");
  const previous = periodSelect.value;
  periodSelect.innerHTML = periods.map(period => `<option value='${escapeHtml(period.key)}'>${escapeHtml(periodLabel(period))}</option>`).join("");
  if (periods.some(period => period.key === previous)) periodSelect.value = previous;
  else if (periods.length) periodSelect.value = periods.at(-1).key;
  const custom = mode === "custom";
  $("#custom-units-field").hidden = !custom;
  $("#target-period-note").textContent = mode === "graduation" ? "Uses all included completed and estimated grades, plus the remaining curriculum. This is a cumulative estimate, not an honors rule." : custom ? "Enter only the units you still expect to complete." : !periods.length ? mode === "future-semester" ? "No future subjects with a semester are listed. Add a semester or enter custom remaining units." : "No semester is listed in your records. Add one when known, or choose Graduation GWA for a cumulative target." : "Remaining units come from ungraded subjects in this semester. Select any NSTP option you will take.";
  const scope = targetScope(), units = scope.planned.reduce((total, course) => total + Number(course.units), 0);
  $("#remaining-units").value = units ? String(units) : "";
  $("#remaining-units").placeholder = custom ? "Enter units" : "No planned units";
  $("#remaining-units").readOnly = !custom;
  calculateTarget();
}
function calculateTarget() {
  const output = $("#target-result"), rawTarget = $("#target-value").value.trim();
  if (!rawTarget) { output.textContent = "Choose a target GWA to see the average needed."; return; }
  const target = Number(rawTarget);
  if (!Number.isFinite(target)) { output.textContent = "Enter a valid target GWA."; return; }
  const scope = targetScope();
  const result = scope.planned.length ? requiredAverageForPlan(scope.courses, target, scope.planned, options(), state.settings.scale) : { value: null, reason: "No included planned units are available for this target. Add or import future subjects, or enter custom units." };
  if (result.value === null) { output.textContent = result.reason; return; }
  output.textContent = `Required ${scope.label}: ${fmt(result.value)} across ${result.remainingUnits} remaining units, based on ${result.currentUnits || 0} included ${scope.label === "semester GWA" ? "semester" : "cumulative"} units.`;
}
function scenarioCourses() {
  const period = periodFromKey($("#scenario-period").value);
  if (!period) return { period: null, candidates: [], actual: [] };
  const candidates = period.courses.filter(course => !course.excluded && (course.status === "projected" || (["planned", "alternative"].includes(course.status) && (!course.choiceGroup || course.choiceSelected))));
  return { period, candidates, actual: period.courses };
}
function renderScenario() {
  const select = $("#scenario-period");
  const periods = periodCourses().filter(period => period.term && period.courses.some(course => course.status === "projected" || ["planned", "alternative"].includes(course.status)));
  const previous = scenario.period || select.value;
  select.innerHTML = periods.map(period => `<option value='${escapeHtml(period.key)}'>${escapeHtml(periodLabel(period))}</option>`).join("");
  scenario.period = periods.some(period => period.key === previous) ? previous : periods.at(-1)?.key || "";
  select.value = scenario.period;
  const { candidates } = scenarioCourses(), rows = $("#scenario-subjects");
  rows.innerHTML = candidates.length ? candidates.map(course => {
    const initial = scenario.grades.has(course.id) ? scenario.grades.get(course.id) : course.status === "projected" ? course.grade : "";
    return `<label class="scenario-subject"><span><strong>${escapeHtml(course.code || course.name || "Subject")}</strong><small>${escapeHtml(course.name || "Subject description not listed")} · ${course.units} units</small></span><input data-scenario-grade="${escapeHtml(course.id)}" aria-label="Possible grade for ${escapeHtml(course.code || course.name || "subject")}" type="number" min="${state.settings.scale.min}" max="${state.settings.scale.max}" step="${state.settings.scale.step}" placeholder="Possible grade" value="${initial === "" ? "" : escapeHtml(initial)}"></label>`;
  }).join("") : `<p class="empty-row">${state.courses.some(course => ["planned", "alternative", "projected"].includes(course.status) && !course.term) ? "Add a semester to a planned subject to simulate it by term." : "Add or import projected or planned subjects to simulate grades."}</p>`;
  updateScenarioResults();
}
function updateScenarioResults() {
  const { period, candidates, actual } = scenarioCourses();
  if (!period) { $("#scenario-result").textContent = "Add planned or projected subjects to start a what-if estimate."; $("#apply-scenario").disabled = true; return; }
  const changed = candidates.filter(course => scenario.grades.has(course.id) || course.status === "projected");
  const valid = changed.every(course => {
    const raw = scenario.grades.has(course.id) ? scenario.grades.get(course.id) : course.grade;
    return raw === "" || (Number.isFinite(Number(raw)) && Number(raw) >= state.settings.scale.min && Number(raw) <= state.settings.scale.max && Math.abs((Number(raw) - state.settings.scale.min) / state.settings.scale.step - Math.round((Number(raw) - state.settings.scale.min) / state.settings.scale.step)) < 1e-6);
  });
  if (!valid) { $("#scenario-result").textContent = "Use grades within the selected scale and increments."; $("#apply-scenario").disabled = true; return; }
  const hypothetical = state.courses.map(course => {
    if (!scenario.grades.has(course.id)) return course;
    const raw = scenario.grades.get(course.id);
    return raw === "" ? { ...course, status: course.choiceGroup ? "alternative" : "planned", grade: null } : { ...course, status: "projected", grade: Number(raw) };
  });
  const semester = weightedAverage(actual.map(course => hypothetical.find(item => item.id === course.id)), { ...options(), status: "projected" });
  const cumulative = weightedAverage(hypothetical, { ...options(), status: "projected" });
  $("#scenario-result").textContent = `${changed.length} subject${changed.length === 1 ? "" : "s"} in the estimate · Estimated semester GWA: ${fmt(semester.value)} across ${semester.units} units · Projected cumulative GWA: ${fmt(cumulative.value)} across ${cumulative.units} units.`;
  $("#apply-scenario").disabled = ![...scenario.grades.values()].some(value => value !== "");
}

function populateSettings() {
  $("#scale-min").value = state.settings.scale.min;
  $("#scale-max").value = state.settings.scale.max;
  $("#scale-step").value = state.settings.scale.step;
  $("#scale-direction").value = state.settings.scale.direction;
  $("#scale-label").value = state.settings.scale.label;
  $("#repeat-policy").value = state.settings.repeatPolicy;
  $("#rounding-precision").value = String(state.settings.precision);
  $("#rounding-mode").value = state.settings.rounding;
  $("#save-locally").checked = state.settings.persist;
}

function saveIfEnabled() {
  try {
    if (state.settings.persist) { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); return true; }
    localStorage.removeItem(STORAGE_KEY);
    return false;
  } catch {
    state.settings.persist = false;
    if (typeof document !== "undefined") { $("#save-locally").checked = false; setNotice("Browser storage is unavailable here. Your plan remains in memory; export a backup to keep it.", "error"); }
    return null;
  }
}

function newId() { return globalThis.crypto?.randomUUID?.() || `course-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }

function addCourse(event) {
  event.preventDefault();
  try {
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    const course = validateCourse({ ...data, id: newId(), units: Number(data.units), grade: data.grade === undefined || data.grade === "" ? null : Number(data.grade), excluded: false, repeatGroup: data.repeatGroup || "", choiceGroup: data.choiceGroup || "", choiceSelected: false, date: data.date || new Date().toISOString().slice(0, 10) }, state.settings.scale);
    const replacedExample = isExample;
    state.courses = replacedExample ? [course] : [...state.courses, course]; isExample = false; event.currentTarget.reset();
    for (const field of ["year", "level", "term"]) event.currentTarget.elements.namedItem(field).value = data[field];
    $("#course-status").value = "completed"; $("#course-grade").value = String(state.settings.scale.min); updateCourseFormStatus(); const saved = saveIfEnabled(); render();
    announceChange(`${course.code} added to your plan.${replacedExample ? " The example rows were replaced." : ""}`, saved);
    $("#course-form [name=code]").focus();
  } catch (error) { setNotice(error.message, "error"); }
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type })); const anchor = document.createElement("a"); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importFile(file) {
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error("Backup files must be 2 MB or smaller.");
    const text = await file.text();
    let imported;
    if (file.name.toLowerCase().endsWith(".csv")) imported = { settings: state.settings, courses: parseCSV(text, state.settings.scale) };
    else imported = parseJSONBackup(text);
    if (!confirm(`Replace the current plan with ${imported.courses.length} imported course${imported.courses.length === 1 ? "" : "s"}?`)) return;
    state = imported; isExample = false; populateSettings(); const saved = saveIfEnabled(); render(); announceChange(`Imported ${state.courses.length} subjects from ${file.name}.`, saved); $("#smart-import-dialog")?.close();
  } catch (error) { setNotice(`Import failed: ${error.message}`, "error"); }
  finally { $("#import-file").value = ""; }
}

function setSmartProgress(message, isError = false) {
  const output = $("#smart-progress"); output.textContent = message; output.classList.toggle("is-error", isError);
}
function smartFileKey(file) { return `${file.name}|${file.size}|${file.lastModified}`; }
function renderSmartSelection() {
  const panel = $("#smart-selection"), list = $("#smart-file-list");
  list.replaceChildren();
  panel.hidden = selectedSmartFiles.length === 0;
  $("#smart-selection-count").textContent = selectedSmartFiles.length
    ? `${selectedSmartFiles.length} file${selectedSmartFiles.length === 1 ? "" : "s"} ready to read` : "";
  selectedSmartFiles.forEach((file, index) => {
    const item = document.createElement("li"); item.className = "smart-file-item";
    const preview = document.createElement("span"); preview.className = "smart-file-preview";
    if (file.type.startsWith("image/")) {
      const key = smartFileKey(file);
      let url = smartFileObjectUrls.get(key);
      if (!url) { url = URL.createObjectURL(file); smartFileObjectUrls.set(key, url); }
      const image = document.createElement("img"); image.src = url; image.alt = ""; preview.append(image);
    } else { preview.textContent = file.name.toLowerCase().endsWith(".pdf") ? "PDF" : file.name.split(".").at(-1)?.toUpperCase() || "FILE"; }
    const detail = document.createElement("span"); detail.className = "smart-file-detail";
    const name = document.createElement("strong"); name.textContent = file.name;
    const size = document.createElement("small"); size.textContent = `${(file.size / 1024 / 1024).toFixed(file.size < 1000000 ? 2 : 1)} MB`;
    detail.append(name, size);
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "smart-file-remove"; remove.dataset.smartFileRemove = String(index); remove.setAttribute("aria-label", `Remove ${file.name}`); remove.textContent = "Remove";
    remove.disabled = Boolean(smartReadController);
    item.append(preview, detail, remove); list.append(item);
  });
  $("#clear-smart-files").disabled = Boolean(smartReadController);
  const analyze = $("#analyze-import");
  analyze.disabled = Boolean(smartReadController);
  analyze.textContent = selectedSmartFiles.length ? `Read ${selectedSmartFiles.length} selected file${selectedSmartFiles.length === 1 ? "" : "s"}` : "Read pasted records";
}
function addSmartFiles(files) {
  const known = new Set(selectedSmartFiles.map(smartFileKey));
  for (const file of files) if (!known.has(smartFileKey(file))) { selectedSmartFiles.push(file); known.add(smartFileKey(file)); }
  renderSmartSelection();
  if (selectedSmartFiles.length) setSmartProgress(`${selectedSmartFiles.length} file${selectedSmartFiles.length === 1 ? " is" : "s are"} ready. Choose Read selected files to review the subjects.`);
}
function clearSmartFiles() {
  for (const url of smartFileObjectUrls.values()) URL.revokeObjectURL(url);
  smartFileObjectUrls.clear(); selectedSmartFiles = [];
  $("#smart-files").value = ""; $("#smart-camera").value = ""; renderSmartSelection();
}
function updateImportCount() {
  const count = importDraft.filter(row => row.selected).length;
  const duplicates = importDraft.filter(row => row.duplicate).length;
  $("#import-count").textContent = count + " selected" + (duplicates ? " · " + duplicates + " possible duplicate" + (duplicates === 1 ? "" : "s") : "");
  $("#confirm-import").disabled = count === 0;
}
function reviewInput(labelText, key, value, type = "text", confidence = null, reviewIndex = "", alternatives = []) {
  const label = document.createElement("label"); label.className = "review-field";
  const title = document.createElement("span"); title.textContent = labelText;
  const input = document.createElement("input"); input.type = type; input.value = value === null || value === undefined ? "" : String(value); input.dataset.reviewKey = key;
  if (key === "units") { input.min = "0.25"; input.max = "30"; input.step = "0.25"; input.inputMode = "decimal"; }
  if (key === "grade") { input.min = String(state.settings.scale.min); input.max = String(state.settings.scale.max); input.step = String(state.settings.scale.step); input.inputMode = "decimal"; }
  label.append(title, input);
  if (Number.isFinite(confidence) && confidence < 75 && String(value ?? "").trim()) {
    label.classList.add("needs-review");
    const hint = document.createElement("span"); hint.className = "review-uncertain"; hint.textContent = "Check this reading";
    const hintId = `review-uncertain-${reviewIndex}-${key}`;
    input.setAttribute("aria-describedby", hintId); hint.id = hintId;
    label.append(hint);
  }
  if (alternatives.length) {
    const suggestions = document.createElement("div"); suggestions.className = "review-suggestions";
    for (const alternative of alternatives) {
      const button = document.createElement("button"); button.type = "button"; button.className = "text-button review-suggestion";
      button.dataset.reviewSuggestion = String(reviewIndex); button.dataset.reviewSuggestionKey = key; button.dataset.reviewSuggestionValue = alternative.value;
      button.textContent = `Check OCR retry: ${alternative.value}`;
      suggestions.append(button);
    }
    label.append(suggestions);
  }
  return label;
}
function reviewStatusField(value) {
  const label = document.createElement("label"); label.className = "review-field";
  const title = document.createElement("span"); title.textContent = "Status";
  const select = document.createElement("select"); select.dataset.reviewKey = "status";
  for (const [optionValue, text] of [["", "Choose status"], ["completed", "Completed"], ["projected", "Projected"], ["planned", "Future subject (no grade yet)"], ["alternative", "NSTP option (no grade yet)"], ["incomplete", "Incomplete"], ...TRANSCRIPT_MARKS.map(mark => [mark, mark])]) {
    const option = document.createElement("option"); option.value = optionValue; option.textContent = text; select.append(option);
  }
  select.value = value; label.append(title, select); return label;
}
function missingImportFields(candidate) {
  const missing = [];
  if (!String(candidate.code ?? "").trim() && !String(candidate.name ?? "").trim()) missing.push("course code or subject title");
  if (!String(candidate.units ?? "").trim()) missing.push("units");
  if (!candidate.status) missing.push("status");
  if (["completed", "projected"].includes(candidate.status) && (candidate.grade === "" || candidate.grade === null || candidate.grade === undefined)) missing.push("grade");
  return missing;
}
function refreshImportNote(article, candidate) {
  const note = article?.querySelector(".review-missing"); if (!note) return;
  const missing = missingImportFields(candidate);
  const blank = [["code", "course code"], ["name", "subject title"], ["year", "School Year"], ["term", "semester"], ["level", "year level"]]
    .filter(([key]) => !String(candidate[key] ?? "").trim()).map(([, label]) => label);
  note.classList.toggle("has-missing", missing.length > 0);
  note.textContent = missing.length ? "Needs details: " + missing.join(", ") + "."
    : blank.length ? "Still blank: " + blank.join(", ") + ". Leave details not shown in your record blank."
      : "Check the values against your record.";
}
function clearImportSourcePreviews() {
  for (const source of importSourceUrls) URL.revokeObjectURL(source.url);
  importSourceUrls = [];
  const panel = $("#import-source-panel"), select = $("#import-source-select"), image = $("#import-source-image"), full = $("#import-source-full");
  if (panel) { panel.hidden = true; panel.open = false; }
  select?.replaceChildren(); image?.removeAttribute("src"); image?.setAttribute("hidden", "");
  full?.removeAttribute("href");
}
function setImportSourcePreview(name) {
  const source = importSourceUrls.find(item => item.name === name);
  if (!source) return false;
  const panel = $("#import-source-panel"), select = $("#import-source-select"), image = $("#import-source-image"), full = $("#import-source-full");
  select.value = source.name; image.src = source.url; image.alt = `Preview of local source image ${source.name}`; image.hidden = false;
  full.href = source.url; full.hidden = false; panel.hidden = false;
  return true;
}
function prepareImportSourcePreviews(files) {
  clearImportSourcePreviews();
  for (const file of files) {
    const extension = file.name.split(".").at(-1)?.toLowerCase();
    if (!file.type.startsWith("image/") && !["jpg", "jpeg", "png", "webp", "bmp"].includes(extension)) continue;
    importSourceUrls.push({ name: file.name, url: URL.createObjectURL(file) });
  }
  const select = $("#import-source-select");
  for (const source of importSourceUrls) { const option = document.createElement("option"); option.value = source.name; option.textContent = source.name; select.append(option); }
  const panel = $("#import-source-panel");
  if (!importSourceUrls.length) return;
  panel.hidden = false; panel.open = window.matchMedia("(min-width: 641px)").matches;
  setImportSourcePreview(importSourceUrls[0].name);
}
function candidateSourceImage(candidate) {
  return importSourceUrls.find(item => candidate.source === item.name || String(candidate.source || "").startsWith(item.name + ", page"));
}
function renderImportReview() {
  const container = $("#import-candidates"); container.replaceChildren();
  importDraft.forEach((candidate, index) => {
    const article = document.createElement("article"); article.className = "import-row" + (candidate.duplicate ? " is-duplicate" : ""); article.dataset.reviewIndex = String(index);
    const heading = document.createElement("div"); heading.className = "import-row-head";
    const toggleLabel = document.createElement("label"); toggleLabel.className = "import-include";
    const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.checked = candidate.selected; toggle.dataset.reviewSelect = String(index);
    const toggleText = document.createElement("span"); toggleText.textContent = "Include"; toggleLabel.append(toggle, toggleText);
    const identity = document.createElement("strong"); identity.className = "import-row-title"; identity.textContent = candidate.code || "Subject " + (index + 1);
    const confidence = document.createElement("span"); confidence.className = "confidence-tag" + (candidate.confidence < 75 ? " needs-check" : "");
    confidence.textContent = candidate.method === "ocr" ? candidate.confidence < 75 ? "OCR " + candidate.confidence + "% (check)" : "OCR " + candidate.confidence + "%" : candidate.method === "csv" ? "CSV match" : candidate.method === "xlsx" ? "Excel values" : "Text match";
    heading.append(toggleLabel, identity, confidence); article.append(heading);
    if (candidate.category === "future" || candidate.category === "alternative") {
      const category = document.createElement("p"); category.className = `import-category import-category-${candidate.category}`;
      category.textContent = candidate.category === "future" ? "Future curriculum · not graded" : "NSTP alternative · not graded";
      article.append(category);
    }
    const sourceImage = candidateSourceImage(candidate);
    if (sourceImage) {
      const compare = document.createElement("button"); compare.type = "button"; compare.className = "text-button import-source-link"; compare.textContent = "Compare with source image";
      compare.addEventListener("click", () => { setImportSourcePreview(sourceImage.name); $("#import-source-panel").open = true; $("#import-source-panel").scrollIntoView({ behavior: "smooth", block: "start" }); });
      article.append(compare);
    }
    if (candidate.duplicate) { const warning = document.createElement("p"); warning.className = "duplicate-warning"; warning.textContent = "Possible duplicate: this course, year, semester and year level already appear in your plan or this import. It is unchecked by default."; article.append(warning); }
    const grid = document.createElement("div"); grid.className = "review-grid";
    grid.append(reviewInput("Course code", "code", candidate.code, "text", candidate.fieldConfidence?.code, index, candidate.fieldAlternatives?.code), reviewInput("Subject", "name", candidate.name, "text", candidate.fieldConfidence?.name, index), reviewInput("Units", "units", candidate.units, "number", candidate.fieldConfidence?.units, index, candidate.fieldAlternatives?.units), reviewInput("School Year", "year", candidate.year), reviewInput("Semester", "term", candidate.term), reviewInput("Year Level", "level", candidate.level), reviewStatusField(candidate.status), reviewInput(candidate.status === "projected" ? "Estimated Grade" : "Final Grade", "grade", candidate.grade ?? "", "number", candidate.fieldConfidence?.grade, index), reviewInput("Repeat group", "repeatGroup", candidate.repeatGroup || ""));
    article.append(grid);
    const note = document.createElement("p"); note.className = "review-missing"; article.append(note); refreshImportNote(article, candidate);
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "text-button import-remove"; remove.textContent = "Remove this row"; remove.dataset.reviewRemove = String(index); article.append(remove);
    container.append(article);
  });
  $("#import-review").hidden = false; updateImportCount();
}
async function analyzeSmartImport() {
  const files = [...selectedSmartFiles];
  const paste = $("#portal-text").value.trim();
  if (!files.length && !paste) { setSmartProgress("Choose a file or paste grade rows first.", true); return; }
  const backup = files.filter(file => file.name.toLowerCase().endsWith(".json"));
  if (backup.length) {
    if (files.length !== 1 || paste) { setSmartProgress("Import a GradePlan backup by itself, or clear it before reading other records.", true); return; }
    $("#smart-import-dialog").close(); await importFile(backup[0]); return;
  }
  smartReadController = new AbortController();
  $("#analyze-import").disabled = true; $("#cancel-reading").hidden = false; $("#smart-progress-bar").hidden = false; $("#smart-progress-bar").removeAttribute("value"); $("#import-review").hidden = true;
  renderSmartSelection();
  const startedAt = performance.now();
  try {
    let candidates = await extractAcademicFiles(files, setSmartProgress, { signal: smartReadController.signal });
    if (paste) {
      const firstLine = paste.split(/\r?\n/, 1)[0];
      const parsed = /,|\t/.test(firstLine) ? analyzeDelimitedText(paste, { source: "Pasted text", confidence: 98 }) : analyzeAcademicText(paste, { source: "Pasted text", confidence: 92 });
      candidates.push(...parsed);
    }
    prepareImportSourcePreviews(files);
    candidates = markPossibleDuplicates(candidates, state.courses).map(row => {
      const status = importCourseStatus(row);
      return { ...row, status, choiceGroup: importChoiceGroup(row), choiceSelected: false, selected: !row.duplicate };
    });
    if (!candidates.length) { setSmartProgress("No subject rows were recognized. Try a sharper, well-lit photo, a text-based PDF, CSV, or paste the subject table. Your selected file is still here so you can retry.", true); return; }
    importDraft = candidates; renderImportReview();
    const summary = ["completed", "future", "alternative"].map(category => {
      const count = candidates.filter(row => row.category === category).length;
      return count ? `${count} ${category === "completed" ? "graded" : category === "future" ? "future" : "alternative"}` : "";
    }).filter(Boolean).join(", ");
    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
    setSmartProgress(`Found ${candidates.length} possible subjects${summary ? ` (${summary})` : ""} in ${seconds}s. Compare uncertain fields with the source, then choose the subjects to add.`);
  } catch (error) {
    if (error.name === "AbortError") setSmartProgress("Reading cancelled. Your selected files are ready to retry.");
    else setSmartProgress(`${error.message || "This record could not be read."} Your selected files are still here; choose another file or try again.`, true);
  } finally {
    smartReadController = null; $("#cancel-reading").hidden = true; $("#cancel-reading").disabled = false; $("#smart-progress-bar").hidden = true; $("#smart-progress-bar").value = 0; renderSmartSelection();
  }
}
function confirmSmartImport() {
  const selected = importDraft.filter(row => row.selected);
  if (!selected.length) { setSmartProgress("Select at least one subject to add.", true); return; }
  const imported = [];
  for (let index = 0; index < selected.length; index++) {
    const row = selected[index];
    try {
      const { category, remark, fieldConfidence, fieldAlternatives, ocrGeometry, confidence, source, method, selected: _selected, duplicate: _duplicate, ...course } = row;
      imported.push(validateCourse({ ...course, id: newId(), units: row.units === "" ? NaN : Number(row.units), grade: row.grade === "" || row.grade === null || row.grade === undefined ? null : Number(row.grade), date: new Date().toISOString().slice(0, 10) }, state.settings.scale));
    } catch (error) {
      const originalIndex = importDraft.indexOf(row); const article = $("#import-candidates").querySelector('[data-review-index="' + originalIndex + '"]');
      const fieldKey = missingImportFields(row)[0]; const field = fieldKey ? article?.querySelector('[data-review-key="' + fieldKey + '"]') : null;
      setSmartProgress("Subject " + (row.code || index + 1) + ": " + error.message, true); field?.focus(); return;
    }
  }
  const replacedExample = isExample;
  state.courses = replacedExample ? imported : [...state.courses, ...imported]; isExample = false; const saved = saveIfEnabled(); render(); $("#smart-import-dialog").close(); importDraft = [];
  announceChange(`${replacedExample ? "Replaced the example with" : "Added"} ${imported.length} subject${imported.length === 1 ? "" : "s"} from Smart Import.`, saved);
}
function wireSmartImport() {
  $("#open-import").addEventListener("click", () => { clearImportSourcePreviews(); clearSmartFiles(); $("#portal-text").value = ""; $("#import-review").hidden = true; setSmartProgress("Choose a file or paste grade rows to get started."); $("#smart-import-dialog").showModal(); });
  $("#close-import").addEventListener("click", () => $("#smart-import-dialog").close());
  $("#smart-import-dialog").addEventListener("close", () => { smartReadController?.abort(); importDraft = []; clearImportSourcePreviews(); clearSmartFiles(); });
  $("#smart-files").addEventListener("change", event => { addSmartFiles(event.target.files); event.target.value = ""; });
  $("#smart-camera").addEventListener("change", event => { addSmartFiles(event.target.files); event.target.value = ""; });
  $("#smart-file-list").addEventListener("click", event => {
    const button = event.target.closest("[data-smart-file-remove]"); if (!button) return;
    const index = Number(button.dataset.smartFileRemove), [file] = selectedSmartFiles.splice(index, 1);
    if (file) { URL.revokeObjectURL(smartFileObjectUrls.get(smartFileKey(file)) || ""); smartFileObjectUrls.delete(smartFileKey(file)); }
    renderSmartSelection(); setSmartProgress(selectedSmartFiles.length ? `${selectedSmartFiles.length} file${selectedSmartFiles.length === 1 ? " is" : "s are"} ready to read.` : "File removed. Choose another file or paste grade rows.");
  });
  $("#clear-smart-files").addEventListener("click", () => { clearSmartFiles(); setSmartProgress("Files cleared. Choose another file or paste grade rows."); });
  $("#cancel-reading").addEventListener("click", () => { if (smartReadController) { $("#cancel-reading").disabled = true; setSmartProgress("Cancelling local reading…"); smartReadController.abort(); } });
  $("#cancel-import").addEventListener("click", () => { $("#import-review").hidden = true; $("#import-candidates").replaceChildren(); importDraft = []; clearImportSourcePreviews(); setSmartProgress("You can choose another file or edit the plan."); });
  $("#import-source-select").addEventListener("change", event => setImportSourcePreview(event.target.value));
  $("#analyze-import").addEventListener("click", analyzeSmartImport);
  $("#confirm-import").addEventListener("click", confirmSmartImport);
  $("#import-candidates").addEventListener("input", event => {
    const index = Number(event.target.closest("[data-review-index]")?.dataset.reviewIndex); const key = event.target.dataset.reviewKey;
    if (Number.isInteger(index) && key && importDraft[index]) {
      const candidate = importDraft[index];
      candidate[key] = event.target.value;
      if (key === "grade" && event.target.value !== "" && ["planned", "alternative"].includes(candidate.status)) {
        candidate.status = "projected";
        const select = event.target.closest(".import-row")?.querySelector('[data-review-key="status"]');
        if (select) select.value = "projected";
        const label = event.target.parentElement?.querySelector("span");
        if (label) label.textContent = "Estimated Grade";
      }
      refreshImportNote(event.target.closest(".import-row"), candidate);
    }
  });
  $("#import-candidates").addEventListener("click", event => {
    const button = event.target.closest("[data-review-suggestion]");
    if (!button) return;
    const index = Number(button.dataset.reviewSuggestion), key = button.dataset.reviewSuggestionKey;
    const candidate = importDraft[index], article = button.closest("[data-review-index]");
    if (!candidate || !article || !key) return;
    const value = button.dataset.reviewSuggestionValue;
    candidate[key] = value;
    const input = article.querySelector(`[data-review-key="${key}"]`);
    if (input) { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }
    button.closest(".review-suggestions")?.remove();
    refreshImportNote(article, candidate);
  });
  $("#import-candidates").addEventListener("change", event => {
    const index = Number(event.target.closest("[data-review-index]")?.dataset.reviewIndex);
    if (event.target.dataset.reviewSelect !== undefined && importDraft[index]) { importDraft[index].selected = event.target.checked; updateImportCount(); }
    if (Number.isInteger(index) && event.target.dataset.reviewKey === "status" && importDraft[index]) {
      importDraft[index].status = event.target.value;
      const article = event.target.closest(".import-row");
      const gradeInput = article?.querySelector("[data-review-key=grade]");
      const gradeLabel = gradeInput?.parentElement?.querySelector("span");
      if (["incomplete", "planned", "alternative", ...TRANSCRIPT_MARKS].includes(event.target.value)) { importDraft[index].grade = null; if (gradeInput) gradeInput.value = ""; }
      if (gradeLabel) gradeLabel.textContent = event.target.value === "projected" ? "Estimated Grade" : "Final Grade";
      refreshImportNote(article, importDraft[index]);
    }
  });
  $("#import-candidates").addEventListener("click", event => {
    const index = Number(event.target.dataset.reviewRemove);
    if (Number.isInteger(index) && importDraft[index]) { importDraft.splice(index, 1); renderImportReview(); }
  });
}
function wire() {
  wireSmartImport();
  $("#course-form").addEventListener("submit", addCourse);
  $("#course-status").addEventListener("change", updateCourseFormStatus);
  $("#year-filter").addEventListener("change", render); $("#term-filter").addEventListener("change", render); $("#level-filter").addEventListener("change", render);
  $("#course-rows").addEventListener("change", event => {
    const gradeId = event.target.dataset.grade;
    if (gradeId) {
      const course = state.courses.find(c => c.id === gradeId);
      if (!course) return;
      try {
        const updated = editNumericGrade(course, event.target.value, state.settings.scale);
        course.grade = updated.grade; course.status = updated.status; isExample = false;
        const saved = saveIfEnabled(); render();
        announceChange(`${course.status === "projected" ? "Estimated" : "Final"} grade updated for ${course.code}.`, saved);
      } catch (error) {
        event.target.value = course.grade === null || course.grade === undefined ? "" : course.grade;
        setNotice(error.message, "error");
      }
      return;
    }
    const choiceId = event.target.dataset.choice;
    if (choiceId) {
      const chosen = state.courses.find(course => course.id === choiceId);
      if (!chosen) return;
      for (const course of state.courses) if (course.choiceGroup === chosen.choiceGroup) course.choiceSelected = course.id === choiceId && event.target.checked;
      isExample = false; const saved = saveIfEnabled(); render();
      announceChange(event.target.checked ? `${chosen.code} selected for remaining-unit calculations.` : `${chosen.code} removed from remaining-unit calculations.`, saved);
      return;
    }
    const id = event.target.dataset.exclude;
    if (!id) return;
    const course = state.courses.find(c => c.id === id);
    if (course) { course.excluded = event.target.checked; isExample = false; const saved = saveIfEnabled(); render(); announceChange(`${course.code} ${course.excluded ? "excluded from" : "included in"} GWA calculations.`, saved); }
  });
  $("#course-rows").addEventListener("click", event => {
    if (event.target.closest("[data-empty-add]")) { $("#add-subject").open = true; $("#add-subject").querySelector('input[name="code"]')?.focus(); return; }
    if (event.target.closest("[data-empty-import]")) { $("#open-import").click(); return; }
    const editId = event.target.closest("[data-edit]")?.dataset.edit;
    if (editId) { openCourseEditor(editId); return; }
    const id = event.target.closest("[data-delete]")?.dataset.delete;
    if (!id) return;
    const course = state.courses.find(c => c.id === id);
    if (course && confirm(`Remove ${course.code} from this plan?`)) { state.courses = state.courses.filter(c => c.id !== id); isExample = false; const saved = saveIfEnabled(); render(); announceChange(`${course.code} removed.`, saved); }
  });
  $("#edit-subject-status").addEventListener("change", updateEditGradeStatus);
  $("#edit-subject-form").addEventListener("submit", saveEditedCourse);
  $("#close-edit-subject").addEventListener("click", () => $("#edit-subject-dialog").close());
  $("#cancel-edit-subject").addEventListener("click", () => $("#edit-subject-dialog").close());
  $("#settings-form").addEventListener("submit", event => {
    event.preventDefault();
    try {
      const scale = validateScale({ min: $("#scale-min").value, max: $("#scale-max").value, step: $("#scale-step").value, direction: $("#scale-direction").value, label: $("#scale-label").value });
      const policy = $("#repeat-policy").value;
      if (!["latest", "best", "all"].includes(policy)) throw new Error("Choose a repeated-course policy.");
      const precision = Number($("#rounding-precision").value), rounding = $("#rounding-mode").value;
      if (![2, 3, 4].includes(precision) || !["nearest", "truncate"].includes(rounding)) throw new Error("Choose a supported display precision and rounding rule.");
      for (const course of state.courses) validateCourse(course, scale);
      state.settings = { ...state.settings, scale, repeatPolicy: policy, precision, rounding }; const saved = saveIfEnabled(); render(); announceChange("Scale and calculation policy updated.", saved);
    } catch (error) { setNotice(error.message, "error"); }
  });
  $("#save-locally").addEventListener("change", event => {
    state.settings.persist = event.target.checked;
    const saved = saveIfEnabled();
    if (saved === null) return;
    setNotice(saved ? "This plan will be stored in this browser on this device." : "Browser saving is off. This plan stays in this tab; export a backup to keep it.");
  });
  $("#target-form").addEventListener("submit", event => { event.preventDefault(); calculateTarget(); });
  $("#target-mode").addEventListener("change", renderTarget);
  $("#target-period").addEventListener("change", renderTarget);
  $("#target-value").addEventListener("input", calculateTarget);
  $("#custom-units").addEventListener("input", renderTarget);
  $("#scenario-period").addEventListener("change", event => { scenario.period = event.target.value; renderScenario(); });
  $("#scenario-subjects").addEventListener("input", event => {
    const id = event.target.dataset.scenarioGrade;
    if (!id) return;
    scenario.grades.set(id, event.target.value);
    updateScenarioResults();
  });
  $("#apply-scenario").addEventListener("click", () => {
    const updates = [...scenario.grades].filter(([, grade]) => grade !== "");
    if (!updates.length) return;
    try {
      const next = state.courses.map(course => {
        if (!scenario.grades.has(course.id) || scenario.grades.get(course.id) === "") return course;
        return validateCourse({ ...course, status: "projected", grade: scenario.grades.get(course.id) }, state.settings.scale);
      });
      state.courses = next; isExample = false;
      const saved = saveIfEnabled(); scenario.grades.clear(); render();
      announceChange(`Applied ${updates.length} estimate${updates.length === 1 ? "" : "s"} to your plan.`, saved);
    } catch (error) { setNotice(error.message, "error"); }
  });
  $("#export-json").addEventListener("click", () => { download("gradeplan-backup.json", exportBackup(state.settings, state.courses), "application/json"); setNotice("JSON backup download started. It includes your subjects and calculation settings."); });
  $("#export-csv").addEventListener("click", () => { download("gradeplan-courses.csv", serializeCSV(state.courses), "text/csv;charset=utf-8"); setNotice("CSV download started. It includes your subject rows and grade statuses."); });
  $("#open-add-subject").addEventListener("click", () => {
    const panel = $("#add-subject");
    panel.open = true;
    panel.querySelector('input[name="code"]')?.focus();
  });
  document.querySelectorAll("[data-section-link], [data-dock-link]").forEach(link => {
    link.addEventListener("click", () => activateView(viewFromHash(link.getAttribute("href"))));
  });
  $("#import-file").addEventListener("change", event => importFile(event.target.files?.[0]));
  $("#start-blank").addEventListener("click", () => { if (confirm("Clear the example rows and start a blank plan?")) { state.courses = []; isExample = false; const saved = saveIfEnabled(); render(); announceChange("Blank plan ready. Add a subject or import records.", saved); } });
  $("#reset-demo").addEventListener("click", () => { if (confirm("Replace this plan with the included example?")) { state = { settings: { ...DEFAULT_SETTINGS, scale: { ...DEFAULT_SETTINGS.scale } }, courses: structuredClone(sampleCourses) }; isExample = true; populateSettings(); const saved = saveIfEnabled(); render(); announceChange("Example plan restored.", saved); } });
}

function init() {
  let saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* Storage is optional; this tab still works. */ }
  if (saved) {
    try { const parsed = parseJSONBackup(JSON.stringify({ ...JSON.parse(saved), schema: "gradeplan-backup", version: 1 })); state = parsed; isExample = false; }
    catch { localStorage.removeItem(STORAGE_KEY); }
  }
  initTheme();
  populateSettings(); wire(); render();
  const updateConnectivity = () => {
    const status = $("#connectivity-status");
    if (!status) return;
    status.hidden = navigator.onLine;
    status.textContent = navigator.onLine ? "" : "You're offline. Your current plan still works in this tab; local imports and calculations stay on this device.";
  };
  window.addEventListener("online", updateConnectivity);
  window.addEventListener("offline", updateConnectivity);
  updateConnectivity();
  const updateView = () => {
    const view = viewFromHash();
    activateView(view);
    if (Object.hasOwn(VIEW_TITLES, location.hash.slice(1))) {
      window.setTimeout(() => window.scrollTo({ top: 0, behavior: "instant" }), 0);
    }
  };
  window.addEventListener("hashchange", updateView);
  updateView();
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
  }
}

function initTheme() {
  const button = $("#theme-toggle");
  if (!button) return;
  let theme = "light";
  try { theme = localStorage.getItem("gradeplan-theme") === "dark" ? "dark" : "light"; }
  catch { /* Theme is optional and never affects academic data. */ }
  const apply = () => {
    document.documentElement.dataset.theme = theme;
    button.setAttribute("aria-pressed", String(theme === "dark"));
    button.textContent = theme === "dark" ? "Use light theme" : "Use dark theme";
    const color = document.querySelector('meta[name="theme-color"]');
    if (color) color.content = theme === "dark" ? "#111318" : "#f6f7f8";
  };
  button.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("gradeplan-theme", theme); } catch { /* Keep theme in this tab. */ }
    apply();
  });
  apply();
}

if (typeof document !== "undefined") init();
