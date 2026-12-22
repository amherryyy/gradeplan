import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeAcademicText, analyzeOcrWords, parseAcademicContext } from "../site/smart-import.js";
import { importChoiceGroup, importCourseStatus, remainingUnitsForPlan, validateCourse } from "../site/app.js";

const siasFixture = JSON.parse(await readFile(new URL("./fixtures/sias-synthetic-layout.json", import.meta.url), "utf8"));

function addOcrWords(target, text, x, y, confidence = 96) {
  let cursor = x;
  for (const token of String(text).trim().split(/\s+/)) {
    const width = Math.max(8, token.length * 7);
    target.push({ text: token, confidence, bbox: { x0: cursor, y0: y, x1: cursor + width, y1: y + 12 } });
    cursor += width + 6;
  }
}

function siasLayoutWords() {
  const words = []; let y = 12, sequence = 0;
  addOcrWords(words, siasFixture.curriculumLabel, 16, y); y += 22;
  for (const [label, x] of [["Code", 34], ["Name", 220], ["Units", 437], ["Grade", 491], ["Remark", 553], ["Take", 635], ["1", 668], ["Take", 700], ["2", 733]]) addOcrWords(words, label, x, y);
  y += 20;
  for (const section of siasFixture.sections) {
    addOcrWords(words, section.label, 34, y); y += 18;
    for (const category of ["completed", "alternative", "future"]) {
      const count = section[category] || 0;
      for (let index = 0; index < count; index++) {
        sequence++;
        const code = category === "alternative" ? (index % 2 ? `LTS ${sequence}` : `ROTC ${sequence}`) : category === "future" ? `CS PC ${String(sequence).padStart(3, "0")}` : sequence % 3 === 0 ? `CST${sequence}_1` : `CS PC ${String(sequence).padStart(3, "0")}`;
        const name = `Synthetic subject ${String(sequence).padStart(2, "0")}`;
        const grade = category === "completed" ? (sequence === 1 ? siasFixture.completedGrade : "1.50") : "";
        const remark = category === "completed" ? "Passed" : category === "future" ? "Pre-req" : "";
        addOcrWords(words, code, 18, y);
        addOcrWords(words, name, 220, y);
        addOcrWords(words, siasFixture.units, 438, y);
        if (grade) addOcrWords(words, grade, 492, y);
        if (remark) addOcrWords(words, remark, 554, y);
        if (category === "completed") {
          addOcrWords(words, siasFixture.historicalTakeGrade, 636, y);
          addOcrWords(words, siasFixture.historicalTakeTerm, 704, y);
        }
        y += 16;
      }
    }
  }
  return words;
}

test("SIAS-style positioned OCR separates Grade, Remark and Take columns across all nine sections", () => {
  const rows = analyzeOcrWords(siasLayoutWords(), { source: "synthetic-sias-layout.png", confidence: 91 });
  assert.equal(rows.length, 55);
  assert.equal(rows.filter(row => row.category === "completed" && row.grade !== null).length, 37);
  assert.equal(rows.filter(row => row.category === "future" && row.grade === null && row.status === "").length, 14);
  assert.equal(rows.filter(row => row.category === "alternative" && row.grade === null && row.status === "").length, 4);
  assert.deepEqual([rows[47].level, rows[47].term], ["3", "summer term"]);
  assert.equal(new Set(rows.map(row => `${row.level}|${row.term}`)).size, 9, JSON.stringify([...new Set(rows.map(row => `${row.level}|${row.term}`))]));
  assert.deepEqual([rows[0].grade, rows[0].status, rows[0].remark], [1.25, "completed", "Passed"]);
  assert.equal(rows[0].year, "", "curriculum edition year must not become an enrollment year");
  assert.equal(rows[0].name, "Synthetic subject 01", "descriptions must remain as read without expansion");
  assert.ok(rows[0].ocrGeometry.units.x1 > rows[0].ocrGeometry.units.x0, "the table column bounds are retained for selective retries");
  const alternative = rows.find(row => row.category === "alternative");
  assert.ok(alternative);
  assert.equal(alternative.status, "", "an ungraded NSTP alternative must not be marked projected or completed");
  assert.equal(rows[41].category, "future");
});

test("SIAS future curriculum and NSTP alternatives survive conversion into the academic plan", () => {
  const rows = analyzeOcrWords(siasLayoutWords(), { source: "synthetic-sias-layout.png", confidence: 91 });
  const courses = rows.map((row, index) => validateCourse({
    id: `sias-${index}`, code: row.code, name: row.name, units: row.units, term: row.term,
    year: row.year, level: row.level, status: importCourseStatus(row), grade: row.grade,
    excluded: false, choiceGroup: importChoiceGroup(row), choiceSelected: false,
  }, { min: 1, max: 5, step: 0.25 }));
  assert.equal(courses.length, 55);
  assert.equal(courses.filter(course => course.status === "completed" && course.grade !== null).length, 37);
  assert.equal(courses.filter(course => course.status === "planned" && course.grade === null).length, 14);
  assert.equal(courses.filter(course => course.status === "alternative" && course.grade === null).length, 4);
  assert.equal(remainingUnitsForPlan(courses), 42, "unselected alternative NSTP rows add no units");
  const groups = [...new Set(courses.filter(course => course.status === "alternative").map(course => course.choiceGroup))];
  assert.equal(groups.length, 2, "the two NSTP choices in each semester form one selection group");
  for (const group of groups) courses.find(course => course.choiceGroup === group).choiceSelected = true;
  assert.equal(remainingUnitsForPlan(courses), 48, "one three-unit NSTP choice per semester increases remaining units by six");
});

test("curriculum year text alone never fills School Year", () => {
  const rows = analyzeAcademicText("Curriculum: Sample Curriculum 2019-2020\n2nd Year, 1st Semester\nCode Name Units Grade\nCS PC 021 Synthetic subject 3.0 1.25");
  assert.equal(rows[0].year, "");
  assert.equal(rows[0].level, "2");
  assert.equal(rows[0].term, "1st semester");
});

test("academic context recognizes punctuated A.Y. and S.Y. labels but not unlabeled year ranges", () => {
  assert.equal(parseAcademicContext("First Semester, A.Y. 2026-2027").year, "2026-2027");
  assert.equal(parseAcademicContext("Second Semester of S.Y. 2025-2026").year, "2025-2026");
  assert.equal(parseAcademicContext("2nd Semester, 2024-2025").year, "2024-2025");
  assert.equal(parseAcademicContext("Curriculum edition 2024-2025").year, "");
});

test("positioned OCR keeps a subject row when its code or units need review", () => {
  const words = [];
  addOcrWords(words, "Code", 34, 12); addOcrWords(words, "Name", 220, 12);
  addOcrWords(words, "Units", 437, 12); addOcrWords(words, "Grade", 491, 12);
  addOcrWords(words, "Remark", 553, 12); addOcrWords(words, "Take", 635, 12);
  addOcrWords(words, "1st Year, 1st Semester", 34, 32);
  addOcrWords(words, "CS °C 043", 18, 52); addOcrWords(words, "Visible Subject Name", 220, 52);
  addOcrWords(words, "a9", 438, 52); addOcrWords(words, "4.00", 636, 52);
  addOcrWords(words, "CS PC 044", 18, 70); addOcrWords(words, "Another Subject", 220, 70);
  addOcrWords(words, "3.9", 438, 70);
  addOcrWords(words, "CS PC 045", 18, 88); addOcrWords(words, "Split Decimal Subject", 220, 88);
  addOcrWords(words, "3 . 0", 438, 88); addOcrWords(words, "1 . 25", 492, 88);
  const rows = analyzeOcrWords(words);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, "Visible Subject Name");
  assert.equal(rows[0].units, "", "unreadable units stay blank for correction");
  assert.equal(rows[0].grade, null, "a historical Take value is never promoted to Grade");
  assert.equal(rows[0].status, "");
  assert.ok(rows[0].fieldConfidence.code < 75);
  assert.ok(rows[0].fieldConfidence.units < 75);
  assert.ok(rows[0].ocrGeometry.units.x0 <= 437 && rows[0].ocrGeometry.units.x1 > 438,
    "missing unit text still receives the complete Units column crop bounds");
  assert.equal(rows[1].units, 3.9, "fractional units are preserved without automatic correction");
  assert.ok(rows[1].fieldConfidence.units < 75, "fractional OCR unit values are flagged for visual review");
  assert.equal(rows[2].units, 3, "OCR spaces around decimal points are normalized without joining separate digits");
  assert.equal(rows[2].grade, 1.25);
});

test("positioned OCR can use a missing Name heading without inventing semester context", () => {
  const words = [];
  addOcrWords(words, "Code", 34, 12);
  addOcrWords(words, "Grade", 491, 12);
  addOcrWords(words, "Units", 550, 12);
  addOcrWords(words, "CS PC 021", 18, 32);
  addOcrWords(words, "Visible Subject Description", 220, 32);
  addOcrWords(words, "1.25", 492, 32);
  addOcrWords(words, "3.0", 552, 32);

  const rows = analyzeOcrWords(words, { source: "sanitized-header-omission.png", confidence: 90 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].code, "CS PC 021");
  assert.equal(rows[0].name, "Visible Subject Description");
  assert.equal(rows[0].grade, 1.25);
  assert.equal(rows[0].units, 3);
  assert.equal(rows[0].level, "");
  assert.equal(rows[0].term, "");
  assert.equal(rows[0].year, "");
});

test("positioned OCR rejects semester headings and weighted-average footers outside the course-row band", () => {
  const words = [];
  for (const [label, x] of [["Code", 34], ["Name", 220], ["Units", 437], ["Grade", 491]]) addOcrWords(words, label, x, 12);
  addOcrWords(words, "1st Semester", 18, 30);
  for (let index = 0; index < 6; index++) {
    const y = 48 + index * 18;
    addOcrWords(words, `GE COURSE ${index + 1}`, 18, y);
    addOcrWords(words, `Synthetic course ${index + 1}`, 220, y);
    addOcrWords(words, "3.0", 438, y);
    addOcrWords(words, "1.25", 492, y);
  }
  addOcrWords(words, "General Weighted Average", 18, 220);
  addOcrWords(words, "18", 438, 220);
  addOcrWords(words, "1.1667", 492, 220);

  const rows = analyzeOcrWords(words);
  assert.equal(rows.length, 6);
  assert.equal(rows.every(row => row.code.startsWith("GE COURSE")), true);
});
