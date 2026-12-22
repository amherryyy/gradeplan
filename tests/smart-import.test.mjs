import { analyzeAcademicText, analyzeDelimitedText, markPossibleDuplicates, pdfItemsToLines } from "../site/smart-import.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeSpreadsheetSheets } from "../site/smart-import.js";

test("header-led portal text extracts different semesters and Philippine school-year context", () => {
  const text = `Student Copy\nSchool Year: 2024-2025\nYear Level: 2\nCourse Code | Subject Description | Units | Final Grade | Semester\nIT 201 | Data Structures | 4 | 1.75 | 1st semester\nGE 203 | Ethics | 3 | 1.50 | 2nd semester`;
  const rows = analyzeAcademicText(text, { source: "redacted portal text", confidence: 93 });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => [row.code, row.name, row.units, row.grade, row.term, row.year, row.level]), [
    ["IT 201", "Data Structures", 4, 1.75, "1st semester", "2024-2025", "2"],
    ["GE 203", "Ethics", 3, 1.5, "2nd semester", "2024-2025", "2"],
  ]);
});

test("repeated semester sections inherit only their own school-year and level headings", () => {
  const text = `School Year: 2023-2024\nYear Level: 1\n1st Semester\nCourse Code | Subject | Total Units | Final Grade\nCS 101 | Programming | 3 | 1.75\nSchool Year: 2024-2025\nYear Level: 2\n2nd Semester\nCourse Code | Subject | Total Units | Final Grade\nIT 202 | Networks | 4 | 2.00`;
  const rows = analyzeAcademicText(text);
  assert.deepEqual(rows.map(row => [row.code, row.year, row.term, row.level]), [
    ["CS 101", "2023-2024", "1st semester", "1"],
    ["IT 202", "2024-2025", "2nd semester", "2"],
  ]);
});

test("collapsed OCR table rows keep the correct semester, year and year level section", () => {
  const text = `School Year: 2024-2025 Year Level: 1
1st Semester
COURSE CODE SUBJECT DESCRIPTION UNITS FINAL GRADE
CS 101 Programming Fundamentals 3 1.75
School Year: 2025-2026 Year Level: 2
2nd Semester
COURSE CODE SUBJECT DESCRIPTION UNITS FINAL GRADE
IT 202 Networks 4 2.00`;
  const rows = analyzeAcademicText(text, { confidence: 58, method: "ocr" });
  assert.deepEqual(rows.map(row => [row.code, row.year, row.term, row.level, row.grade]), [
    ["CS 101", "2024-2025", "1st semester", "1", 1.75],
    ["IT 202", "2025-2026", "2nd semester", "2", 2],
  ]);
});

test("CSV aliases preserve incomplete marks and never fill a missing grade", () => {
  const csv = "Subject Code,Course Description,Credit Units,Final Rating,Sem/Term,S.Y.,Year Level\nCS 101,Programming Fundamentals,3,1.5,1st semester,2025-2026,1\nBIO 102,General Biology,4,INC,2nd semester,2025-2026,1\nMATH 103,Calculus,3,,2nd semester,2025-2026,1";
  const rows = analyzeDelimitedText(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].grade, 1.5);
  assert.equal(rows[1].status, "INC");
  assert.equal(rows[1].grade, null);
  assert.equal(rows[2].status, "");
  assert.equal(rows[2].grade, null);
});

test("uncertain OCR remains editable data and reports low recognition confidence", () => {
  const rows = analyzeAcademicText("COURSE CODE  SUBJECT  UNITS  GRADE\nCS 1O1  Data Structures  4  1.75", { source: "synthetic photo", confidence: 48, method: "ocr" });
  assert.equal(rows[0].confidence, 48);
  assert.equal(rows[0].method, "ocr");
  assert.ok(rows[0].name);
  assert.equal(rows[0].grade, 1.75);
});

test("plain OCR rows preserve units but keep absent grades and academic status blank", () => {
  const rows = analyzeAcademicText("CS 101 Programming Fundamentals 3\nBIO 102 General Biology 4 INC", { confidence: 65 });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].units, 3);
  assert.equal(rows[0].grade, null);
  assert.equal(rows[0].status, "");
  assert.equal(rows[0].term, "");
  assert.equal(rows[0].year, "");
  assert.equal(rows[1].units, 4);
  assert.equal(rows[1].status, "INC");
  assert.equal(rows[1].grade, null);
});

test("duplicate matching is scoped by subject, school year, semester and year level", () => {
  const candidate = { code: "CS 101", year: "2025-26", term: "1st semester", level: "1" };
  const rows = markPossibleDuplicates([{ ...candidate }, { ...candidate }, { ...candidate, term: "2nd semester" }], []);
  assert.deepEqual(rows.map(row => row.duplicate), [false, true, false]);
  assert.equal(markPossibleDuplicates([{ ...candidate }], [candidate])[0].duplicate, true);
  assert.equal(markPossibleDuplicates([{ code: "CS 101", year: "", term: "", level: "" }, { code: "CS 101", year: "", term: "", level: "" }], [])[1].duplicate, false);
});

test("PDF text layout keeps separated columns when extracting positioned items", () => {
  const rows = pdfItemsToLines([
    { str: "Course Code", width: 55, transform: [1, 0, 0, 1, 10, 500] }, { str: "Subject", width: 35, transform: [1, 0, 0, 1, 100, 500] },
    { str: "Units", width: 25, transform: [1, 0, 0, 1, 220, 500] }, { str: "Grade", width: 25, transform: [1, 0, 0, 1, 300, 500] },
    { str: "CS 101", width: 30, transform: [1, 0, 0, 1, 10, 480] }, { str: "Programming", width: 70, transform: [1, 0, 0, 1, 100, 480] },
    { str: "3", width: 6, transform: [1, 0, 0, 1, 220, 480] }, { str: "1.5", width: 15, transform: [1, 0, 0, 1, 300, 480] },
  ]);
  const parsed = analyzeAcademicText(rows);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].code, "CS 101");
  assert.equal(parsed[0].name, "Programming");
  assert.equal(parsed[0].grade, 1.5);
});

test("workbook import reads repeated side-by-side tables and preserves context and marks", () => {
  const rows = analyzeSpreadsheetSheets([{ name: "synthetic", rows: [
    ["", "", "First Year, First Semester, School Year 2026-27"],
    ["COURSE", "UNITS", "GRADE", "", "COURSE", "UNITS", "GRADE", "", "COURSE", "UNITS", "GRADE"],
    ["CS 101 Introduction to Programming", 3, 1.5, "", "COURSE", "UNITS", "GRADE", "", "GE ARTS Art Appreciation", 3, 1.25],
    ["", "", "", "", "", "", "", "", "Biology Concepts", 3, "INC"],
    ["", "", "", "", "", "", "", "", "", "", ""],
    ["COURSE", "UNITS", "GRADE"],
    ["IT 202 Data Management", 4, ""],
  ] }]);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.slice(0, 3).map(row => [row.code, row.name, row.units, row.status, row.grade]), [
    ["CS 101", "Introduction to Programming", 3, "completed", 1.5],
    ["GE ARTS", "Art Appreciation", 3, "completed", 1.25],
    ["", "Biology Concepts", 3, "INC", null],
  ]);
  assert.deepEqual([rows[0].year, rows[0].level, rows[0].term], ["2026-27", "1", "1st semester"]);
  assert.deepEqual([rows[3].code, rows[3].name, rows[3].status, rows[3].grade], ["IT 202", "Data Management", "", null]);
});

test("workbook import leaves missing academic context and grades blank and enforces worksheet bounds", () => {
  const rows = analyzeSpreadsheetSheets([{ rows: [["Course", "Units", "Grade"], ["CS 301 Capstone", 3, ""]] }]);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].year, rows[0].level, rows[0].term, rows[0].status, rows[0].grade], ["", "", "", "", null]);
  assert.throws(() => analyzeSpreadsheetSheets([{ rows: Array.from({ length: 2001 }, () => []) }]), /2,000-row/);
  assert.throws(() => analyzeSpreadsheetSheets([{ rows: [[...Array(81).fill("")]] }]), /80-column/);
});
