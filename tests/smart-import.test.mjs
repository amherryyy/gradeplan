import { analyzeAcademicText, analyzeDelimitedText, markPossibleDuplicates, pdfItemsToLines } from "../site/smart-import.js";
import { test } from "node:test";
import assert from "node:assert/strict";

test("header-led portal text extracts different semesters and Philippine school-year context", () => {
  const text = `Student Copy\nSchool Year: 2024-2025\nYear Level: 2\nCourse Code | Subject Description | Units | Final Grade | Semester\nIT 201 | Data Structures | 4 | 1.75 | 1st semester\nGE 203 | Ethics | 3 | 1.50 | 2nd semester`;
  const rows = analyzeAcademicText(text, { source: "redacted portal text", confidence: 93 });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => [row.code, row.name, row.units, row.grade, row.term, row.year, row.level]), [
    ["IT 201", "Data Structures", 4, 1.75, "1st semester", "2024-2025", "2"],
    ["GE 203", "Ethics", 3, 1.5, "2nd semester", "2024-2025", "2"],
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
  const rows = analyzeAcademicText("COURSE CODE  SUBJECT  UNITS  GRADE\nCS 1O1  Data Structures  4  1.75", { source: "synthetic photo", confidence: 48 });
  assert.equal(rows[0].confidence, 48);
  assert.ok(rows[0].name);
  assert.equal(rows[0].grade, 1.75);
});

test("plain OCR rows preserve a known unit count but do not invent missing grade or context", () => {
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
});

test("PDF text layout keeps separated columns when extracting positioned items", () => {
  const rows = pdfItemsToLines([
    { str: "Course Code", width: 55, transform: [1, 0, 0, 1, 10, 500] },
    { str: "Subject", width: 35, transform: [1, 0, 0, 1, 100, 500] },
    { str: "Units", width: 25, transform: [1, 0, 0, 1, 220, 500] },
    { str: "Grade", width: 25, transform: [1, 0, 0, 1, 300, 500] },
    { str: "CS 101", width: 30, transform: [1, 0, 0, 1, 10, 480] },
    { str: "Programming", width: 70, transform: [1, 0, 0, 1, 100, 480] },
    { str: "3", width: 6, transform: [1, 0, 0, 1, 220, 480] },
    { str: "1.5", width: 15, transform: [1, 0, 0, 1, 300, 480] },
  ]);
  const rowsParsed = analyzeAcademicText(rows);
  assert.equal(rowsParsed.length, 1);
  assert.equal(rowsParsed[0].code, "CS 101");
  assert.equal(rowsParsed[0].name, "Programming");
  assert.equal(rowsParsed[0].grade, 1.5);
});
