import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS, academicPlanProgress, effectiveAttempts, editNumericGrade, exportBackup, parseCSV, parseJSONBackup,
  requiredAverage, requiredAverageForPlan, remainingCoursesForPlan, remainingUnitsForPlan, roundForDisplay,
  sampleCourses, serializeCSV, validateCourse, validateScale, weightedAverage,
} from "../site/app.js";

const scale = DEFAULT_SETTINGS.scale;

test("weighted GWA uses units and omits projected, incomplete, and excluded subjects", () => {
  const courses = [
    { id: "a", units: 3, grade: 1, status: "completed", excluded: false },
    { id: "b", units: 1, grade: 2, status: "completed", excluded: false },
    { id: "c", units: 6, grade: 5, status: "completed", excluded: true },
    { id: "d", units: 3, grade: null, status: "incomplete", excluded: false },
    { id: "e", units: 3, grade: 4, status: "projected", excluded: false },
  ];
  assert.deepEqual(weightedAverage(courses), { value: 1.25, units: 4, subjects: 2 });
  const withProjection = weightedAverage(courses, { status: "projected" });
  assert.equal(withProjection.units, 7);
  assert.equal(withProjection.value, (1 * 3 + 2 + 4 * 3) / 7);
  assert.equal(weightedAverage([{ id: "inc", units: 3, grade: null, status: "incomplete", excluded: false }]).value, null);
});

test("repeat policies use latest date, best grade in the configured direction, or every attempt", () => {
  const courses = [
    { id: "old", repeatGroup: "cs101", date: "2025-06-01", grade: 2.5, units: 3, status: "completed", excluded: false },
    { id: "new", repeatGroup: "CS101", date: "2026-06-01", grade: 1.75, units: 3, status: "completed", excluded: false },
  ];
  assert.deepEqual(effectiveAttempts(courses, "latest").map(c => c.id), ["new"]);
  assert.deepEqual(effectiveAttempts(courses, "best", "lower").map(c => c.id), ["new"]);
  assert.deepEqual(effectiveAttempts(courses, "best", "higher").map(c => c.id), ["old"]);
  assert.equal(weightedAverage(courses, { repeatPolicy: "all" }).units, 6);
});

test("projected repeats follow the selected policy without changing completed GWA", () => {
  const courses = [
    { id: "old", repeatGroup: "cs101", date: "2025-06-01", grade: 2.5, units: 3, status: "completed", excluded: false },
    { id: "future", repeatGroup: "CS101", date: "2027-06-01", grade: 1.5, units: 3, status: "projected", excluded: false },
  ];
  assert.equal(weightedAverage(courses).value, 2.5);
  assert.deepEqual(weightedAverage(courses, { status: "projected" }), { value: 1.5, units: 3, subjects: 1 });
  assert.equal(weightedAverage(courses, { status: "projected", repeatPolicy: "all" }).units, 6);
});

test("transcript marks stay non-counting without a numeric grade and count only after one is entered", () => {
  const special = ["INC", "IP", "P", "F", "W", "DRP"].map((status, index) => ({
    id: `mark-${index}`, code: `SUB ${index}`, name: `Status ${status}`, units: 3, term: "1st semester", year: "2026–27", level: "1", status, grade: null, excluded: false,
  }));
  assert.equal(weightedAverage(special).units, 0);
  const finalGrade = editNumericGrade(special[3], "5", scale);
  assert.equal(finalGrade.status, "F");
  assert.deepEqual(weightedAverage([...special.slice(0, 3), finalGrade, ...special.slice(4)]), { value: 5, units: 3, subjects: 1 });
  assert.throws(() => editNumericGrade({ ...special[0], status: "completed" }, "", scale), /need a grade/);
  assert.equal(editNumericGrade(special[0], "", scale).grade, null);
});

test("target average is unit-weighted and identifies the current and remaining unit basis", () => {
  const courses = [
    { id: "a", units: 3, grade: 1.5, status: "completed", excluded: false },
    { id: "b", units: 3, grade: 2, status: "completed", excluded: false },
  ];
  const result = requiredAverage(courses, 1.6875, 6);
  assert.equal(result.value, 1.625);
  assert.equal(result.currentUnits, 6);
  assert.equal(result.remainingUnits, 6);
  assert.equal(requiredAverage(courses, 1.6875, 0).value, null);
  assert.equal(requiredAverage([], 1.6875, 6).value, null);
});

test("future subjects remain ungraded, excluded courses and unselected NSTP alternatives do not add units", () => {
  const plan = [
    { id: "done", code: "GE 1", name: "Completed", units: 3, term: "1st semester", year: "2025-26", level: "1", status: "completed", grade: 1.5, excluded: false },
    { id: "future", code: "CS 1", name: "Future", units: 3, term: "2nd semester", year: "2025-26", level: "1", status: "planned", grade: null, excluded: false },
    { id: "excluded", code: "PE 1", name: "Excluded", units: 2, term: "2nd semester", year: "2025-26", level: "1", status: "planned", grade: null, excluded: true },
    { id: "rotc", code: "ROTC 1", name: "NSTP", units: 3, term: "2nd semester", year: "2025-26", level: "1", status: "alternative", grade: null, excluded: false, choiceGroup: "nstp-1", choiceSelected: false },
    { id: "lts", code: "LTS 1", name: "NSTP", units: 3, term: "2nd semester", year: "2025-26", level: "1", status: "alternative", grade: null, excluded: false, choiceGroup: "nstp-1", choiceSelected: true },
  ].map(course => validateCourse(course, scale));
  assert.equal(weightedAverage(plan).value, 1.5);
  assert.equal(remainingUnitsForPlan(plan), 6, "one confirmed NSTP option adds units; the excluded and unselected option do not");
  assert.deepEqual(remainingCoursesForPlan(plan).map(course => course.id), ["future", "lts"]);
  const target = requiredAverageForPlan(plan, 1.75, remainingCoursesForPlan(plan), { repeatPolicy: "latest", direction: "lower" }, scale);
  assert.ok(Math.abs(target.value - 1.875) < 1e-8);
  assert.equal(target.remainingUnits, 6);
});

test("planned grade editing remains hypothetical until a grade is explicitly entered and can be cleared", () => {
  const planned = validateCourse({ id: "future", code: "CS 1", name: "Planned", units: 3, term: "2nd semester", year: "2025-26", level: "1", status: "planned", grade: null, excluded: false }, scale);
  assert.equal(planned.grade, null);
  const projected = editNumericGrade(planned, "2.25", scale);
  assert.equal(projected.status, "projected");
  assert.equal(editNumericGrade(projected, "", scale).status, "planned");
  const option = validateCourse({ ...planned, status: "alternative", choiceGroup: "nstp-1" }, scale);
  assert.equal(editNumericGrade(option, "1.5", scale).status, "projected");
  assert.equal(editNumericGrade({ ...option, status: "projected", grade: 1.5 }, "", scale).status, "alternative");
});

test("planned target math follows higher-is-better scales too", () => {
  const higher = validateScale({ min: 0, max: 100, step: 1, direction: "higher" });
  const courses = [validateCourse({ id: "done", code: "MATH 1", name: "Completed", units: 3, term: "1st semester", year: "2025-26", level: "1", status: "completed", grade: 80, excluded: false }, higher)];
  const planned = [validateCourse({ id: "future", code: "MATH 2", name: "Future", units: 3, term: "2nd semester", year: "2025-26", level: "1", status: "planned", grade: null, excluded: false }, higher)];
  const result = requiredAverageForPlan(courses, 85, planned, { repeatPolicy: "latest", direction: "higher" }, higher);
  assert.ok(Math.abs(result.value - 90) < 1e-8);
});

test("remaining repeated subjects follow latest, best, and count-all policies", () => {
  const attempts = [
    { id: "done", code: "CS 200", name: "Repeat", units: 3, term: "1st semester", year: "2025-26", level: "2", status: "completed", grade: 2.5, repeatGroup: "CS200", excluded: false },
    { id: "planned-a", code: "CS 200", name: "Repeat", units: 3, term: "1st semester", year: "2026-27", level: "3", status: "planned", grade: null, repeatGroup: "CS200", excluded: false },
    { id: "planned-b", code: "CS 200", name: "Repeat", units: 3, term: "2nd semester", year: "2026-27", level: "3", status: "planned", grade: null, repeatGroup: "CS200", excluded: false },
  ].map(course => validateCourse(course, scale));
  assert.equal(remainingUnitsForPlan(attempts, { repeatPolicy: "latest" }), 3);
  assert.equal(remainingUnitsForPlan(attempts, { repeatPolicy: "best" }), 3);
  assert.equal(remainingUnitsForPlan(attempts, { repeatPolicy: "all" }), 6);
});

test("academic progress separates final, estimated, and ungraded planned units with exclusions and NSTP choices", () => {
  const plan = [
    { id: "done", units: 3, grade: 1.5, status: "completed", excluded: false },
    { id: "estimate", units: 3, grade: 2, status: "projected", excluded: false },
    { id: "planned", units: 3, grade: null, status: "planned", excluded: false },
    { id: "excluded", units: 4, grade: null, status: "planned", excluded: true },
    { id: "rotc", units: 3, grade: null, status: "alternative", excluded: false, choiceGroup: "nstp", choiceSelected: false },
    { id: "lts", units: 2, grade: null, status: "alternative", excluded: false, choiceGroup: "nstp", choiceSelected: true },
    { id: "incomplete", units: 3, grade: null, status: "incomplete", excluded: false },
  ];
  assert.deepEqual(academicPlanProgress(plan), {
    finalUnits: 3, finalSubjects: 1, estimatedUnits: 3, estimatedSubjects: 1, plannedUnits: 5, plannedSubjects: 2,
  });
});

test("display rounding is configurable while the underlying average stays precise", () => {
  assert.equal(roundForDisplay(1.23456, 2, "nearest"), 1.23);
  assert.equal(roundForDisplay(1.239, 2, "nearest"), 1.24);
  assert.equal(roundForDisplay(1.575, 2, "nearest"), 1.58);
  assert.equal(roundForDisplay(1.239, 2, "truncate"), 1.23);
  assert.equal(weightedAverage([{ id: "a", units: 3, grade: 1.239, status: "completed", excluded: false }]).value, 1.239);
  assert.throws(() => roundForDisplay(1, 8, "nearest"), /Invalid/);
});

test("scale and course validation reject impossible bounds, increments, units, and grades", () => {
  assert.throws(() => validateScale({ min: 5, max: 1, step: 0.25, direction: "lower" }), /ordered bounds/);
  assert.throws(() => validateScale({ min: 1, max: 5, step: 0, direction: "lower" }), /positive increment/);
  const base = { id: "a", code: "CS 101", name: "Intro", units: 3, term: "1st semester", year: "2026–27", level: "1", status: "completed", grade: 1.25, excluded: false };
  assert.equal(validateCourse(base, scale).grade, 1.25);
  assert.throws(() => validateCourse({ ...base, grade: 1.3 }, scale), /increments/);
  assert.throws(() => validateCourse({ ...base, units: 0 }, scale), /units/);
  assert.throws(() => validateCourse({ ...base, grade: null }, scale), /need a grade/);
  assert.throws(() => validateCourse({ ...base, date: "2026-02-31" }, scale), /YYYY-MM-DD/);
  assert.equal(validateCourse({ ...base, status: "incomplete", grade: null }, scale).grade, null);
});

test("JSON backup round trip preserves settings and validates imported records", () => {
  const settings = { ...DEFAULT_SETTINGS, scale: { ...scale }, repeatPolicy: "best", persist: false };
  const text = exportBackup(settings, sampleCourses);
  const backup = parseJSONBackup(text);
  assert.equal(backup.courses.length, sampleCourses.length);
  assert.equal(backup.settings.repeatPolicy, "best");
  assert.equal(backup.courses[3].excluded, true);
  const olderV1 = parseJSONBackup(JSON.stringify({ schema: "gradeplan-backup", version: 1, courses: [
    { id: "old-completed", code: "CS 101", name: "Intro", units: 3, term: "1st semester", year: "2025–26", level: "1", status: "completed", grade: 1.5, excluded: false },
    { id: "old-projected", code: "CS 102", name: "Next", units: 3, term: "2nd semester", year: "2025–26", level: "1", status: "projected", grade: 2, excluded: false },
    { id: "old-incomplete", code: "CS 103", name: "Pending", units: 3, term: "2nd semester", year: "2025–26", level: "1", status: "incomplete", grade: null, excluded: false },
  ] }));
  assert.deepEqual(olderV1.courses.map(c => c.status), ["completed", "projected", "incomplete"]);
  const transcriptBackup = parseJSONBackup(JSON.stringify({ schema: "gradeplan-backup", version: 1, courses: [
    { id: "mark-inc", code: "CS 104", name: "Pending mark", units: 3, term: "2nd semester", year: "2025–26", level: "1", status: "INC", grade: null, excluded: false },
  ] }));
  assert.equal(transcriptBackup.courses[0].status, "INC");
  assert.equal(weightedAverage(transcriptBackup.courses).value, null);
  assert.throws(() => parseJSONBackup('{"schema":"wrong","version":1,"courses":[]}'), /supported/);
  const duplicate = JSON.stringify({ schema: "gradeplan-backup", version: 1, courses: [sampleCourses[0], sampleCourses[0]] });
  assert.throws(() => parseJSONBackup(duplicate), /unique/);
  const badGrade = JSON.stringify({ schema: "gradeplan-backup", version: 1, courses: [{ ...sampleCourses[0], grade: 1.3 }] });
  assert.throws(() => parseJSONBackup(badGrade), /increments/);
});

test("JSON backup round trip preserves ungraded curriculum and NSTP selections", () => {
  const courses = [
    validateCourse({ id: "future", code: "CS 201", name: "Future subject", units: 3, term: "1st semester", year: "2027-28", level: "3", status: "planned", grade: null, excluded: false }, scale),
    validateCourse({ id: "nstp", code: "LTS 2", name: "Literacy Training Service 2", units: 3, term: "2nd semester", year: "2027-28", level: "3", status: "alternative", grade: null, excluded: false, choiceGroup: "NSTP:2027-28:3:2nd semester", choiceSelected: true }, scale),
  ];
  const restored = parseJSONBackup(exportBackup(DEFAULT_SETTINGS, courses));
  assert.deepEqual(restored.courses, courses);
});

test("records with unlisted course codes or semester context remain importable and survive backup", () => {
  const course = validateCourse({
    id: "source-row", code: "", name: "Source-listed subject", units: 3, term: "", year: "", level: "",
    status: "completed", grade: 1.5, excluded: false,
  }, scale);
  assert.deepEqual([course.code, course.name, course.year, course.term, course.level], ["", "Source-listed subject", "", "", ""]);
  assert.throws(() => validateCourse({ ...course, code: "", name: "" }, scale), /code or subject title/);
  const restored = parseJSONBackup(exportBackup(DEFAULT_SETTINGS, [course]));
  assert.deepEqual(restored.courses, [course]);
});

test("CSV export/import handles delimiters, quotes, newlines, incomplete grades and excluded rows", () => {
  const courses = [
    { id: "one", code: "ENG, 1", name: '=SUM("and",1)', units: 3, term: "1st semester", year: "2026–27", level: "1", status: "completed", grade: 1.75, excluded: true, repeatGroup: "", date: "2026-10-01" },
    { id: "two", code: "CS 2", name: "Structures\nand Data", units: 4, term: "2nd semester", year: "2026–27", level: "2", status: "incomplete", grade: null, excluded: false, repeatGroup: "CS200", date: "" },
  ];
  const csv = serializeCSV(courses);
  assert.match(csv, /\t=SUM/);
  const parsed = parseCSV(csv, scale);
  assert.deepEqual(parsed, courses.map(course => ({ ...course, choiceGroup: "", choiceSelected: false })));
  assert.throws(() => parseCSV('code,name,units,term,year,level,status,grade\nCS 1,"unclosed,3,1st,2026,1,completed,1', scale), /unclosed/);
  assert.throws(() => parseCSV('code,name,units,term,year,level,status,grade\nCS 1,Intro,0,1st,2026,1,completed,1', scale), /units/);
});
