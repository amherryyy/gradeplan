const HEADER_ALIASES = {
  code: ["code", "course code", "course no", "course number", "subject code", "subject no", "subject number", "course"],
  name: ["name", "subject", "subject name", "description", "subject description", "course description", "course title", "course name", "subject title", "descriptive title"],
  units: ["units", "unit", "credit", "credits", "credit units", "total units", "total credits", "unit(s)", "credit hour", "credit hours"],
  grade: ["final grade", "final rating", "final grade/mark", "grade", "final mark", "mark", "rating", "grade/mark"],
  remark: ["remark", "remarks"],
  term: ["semester", "sem", "term", "semester term", "sem term", "academic term", "period"],
  year: ["school year", "academic year", "s y", "sy", "ay", "schoolyear"],
  level: ["year level", "yearlevel", "level", "year"],
  status: ["status", "grade status"],
};
const MARKS = new Set(["INC", "IP", "P", "F", "W", "DRP"]);
const CODE_PATTERN = /\b(?:[A-Z][A-Z0-9&]{1,}(?:[-/][A-Z0-9]+)?\s*\d{2,4}[A-Z]?|[A-Z]{2,6}[-/]\d{2,4})\b/i;
const NUMBER_PATTERN = /\b\d{1,3}(?:\.\d{1,3})?\b/g;

function clean(value) { return String(value ?? "").replace(/[\u2010-\u2015]/g, "-").replace(/[\u00a0\t]+/g, " ").replace(/\s+/g, " ").trim(); }
function headerKey(value) { return clean(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function fieldForHeader(value) {
  const key = headerKey(value);
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) if (aliases.includes(key)) return field;
  return null;
}
function splitLine(line) {
  const value = String(line);
  if (value.includes("\t")) return value.split("\t").map(clean);
  if (value.includes("|")) return value.split("|").map(clean);
  if (/(?:^|\S)\s{2,}\S/.test(value)) return value.split(/\s{2,}/).map(clean);
  return null;
}
function decodeRows(text) {
  const first = String(text).split(/\r?\n/, 1)[0] || "";
  const delimiter = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",";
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
    else if (ch === delimiter) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      row.push(field); if (row.some(v => clean(v))) rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (quoted) throw new Error("A quoted text or CSV field was not closed.");
  row.push(field); if (row.some(v => clean(v))) rows.push(row);
  return rows;
}
function findHeader(cells) {
  const map = {};
  cells.forEach((cell, index) => { const field = fieldForHeader(cell); if (field && map[field] === undefined) map[field] = index; });
  return map.code !== undefined && (map.name !== undefined || map.units !== undefined || map.grade !== undefined) ? map : null;
}
function contextualValue(text, field) {
  const source = String(text);
  if (field === "year") {
    const yearRange = "((?:19|20)\\d{2}\\s*[-/–]\\s*(?:(?:19|20)\\d{2}|\\d{2,4}))\\b";
    const match = source.match(new RegExp(`\\b(?:school\\s*year|academic\\s*year|s\\.?\\s*y\\.?|a\\.?\\s*y\\.?)\\s*[:#-]?\\s*${yearRange}`, "i"))
      || source.match(new RegExp(`\\b(?:1st|first|2nd|second|3rd|third)\\s*(?:semester|sem|term)\\s*[,;:]?\\s*${yearRange}`, "i"));
    return match ? clean(match[1]).replace(/\s*[-/–]\s*/g, "-") : "";
  }
  if (field === "term") {
    const match = source.match(/\b(summer(?:\s*\/\s*mid[- ]?yr|\s+mid[- ]?year)?|mid[- ]?y(?:r|yr|ear))\b/i)
      || source.match(/\b(1st|first|2nd|second|3rd|third)\s*(?:semester|sem|term)\b/i)
      || source.match(/\b(?:semester|sem|term)\s*[:#-]?\s*(1st|first|2nd|second|3rd|third)\b/i);
    if (!match) return "";
    const value = match[1].toLowerCase();
    if (value.includes("summer") || value.startsWith("mid")) return "summer term";
    if (value.startsWith("1") || value === "first") return "1st semester";
    if (value.startsWith("2") || value === "second") return "2nd semester";
    return "3rd semester";
  }
  if (field === "level") {
    const match = source.match(/\b(first|second|third|fourth|fifth|sixth|[1-6](?:st|nd|rd|th)?)\s+year\b/i)
      || source.match(/\b(?:year\s*level|year|level)\s*[:#-]?\s*(first|second|third|fourth|fifth|sixth|[1-6])(?:st|nd|rd|th)?\b/i);
    if (!match) return "";
    const value = match[1].toLowerCase();
    return ({ first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6" })[value] || value.replace(/(\d)(?:st|nd|rd|th)$/i, "$1");
  }
  return "";
}
function numericValue(value) {
  const match = clean(value).match(/^-?\d{1,3}(?:\.\d{1,3})?$/);
  return match ? Number(match[0]) : null;
}
function updateSectionContext(context, line) {
  const source = clean(line)
    .replace(/[^\p{L}\p{N}\s,/-]+/gu, " ")
    .replace(/\b[iIl]st(?=\s*(?:year|semester))/gi, "1st")
    .replace(/\b([1-6])\s*(st|nd|rd|th)(?=\s*(?:year|semester))/gi, "$1$2")
    .replace(/\b(1st|2nd|3rd|4th|5th|6th|first|second|third|fourth|fifth|sixth)\s*(?=year|semester)/gi, "$1 ");
  const year = contextualValue(source, "year"), term = contextualValue(source, "term"), level = contextualValue(source, "level");
  if (year && (/(?:school|academic)\s*year|\b(?:s\.?\s*y\.?|a\.?\s*y\.?)\b/i.test(source)
    || term && /\b(?:semester|sem|term)\b.*\b(?:19|20)\d{2}\s*[-/–]\s*(?:19|20)?\d{2}\b/i.test(source))) context.year = year;
  if (term && /\b(?:semester|sem|term|summer|mid[- ]?y(?:r|yr|ear))\b/i.test(source)) context.term = term;
  if (level && /\b(?:year|level)\b/i.test(source)) context.level = level;
  return context;
}
export function parseAcademicSectionHeading(value) {
  const context = parseAcademicContext(value);
  return context.level && context.term ? context : null;
}
export function parseAcademicContext(value, prior = { year: "", level: "", term: "" }) {
  const context = { year: clean(prior.year), level: clean(prior.level), term: clean(prior.term) };
  updateSectionContext(context, String(value ?? ""));
  return context;
}
function candidateFromFields(fields, { confidence, source, method = "text" }) {
  const code = clean(fields.code);
  const name = clean(fields.name);
  const unitsValue = numericValue(fields.units);
  const statusText = clean(fields.status || fields.grade).toUpperCase();
  const mark = MARKS.has(statusText) ? statusText : null;
  const gradeValue = mark ? null : numericValue(fields.grade);
  const explicitStatus = clean(fields.status).toLowerCase();
  const status = mark || (explicitStatus === "projected" ? "projected" : explicitStatus === "completed" ? "completed" : gradeValue === null ? "" : "completed");
  const grade = MARKS.has(status) || status === "incomplete" ? null : gradeValue;
  return {
    id: "", code, name, units: unitsValue ?? "", year: clean(fields.year), level: clean(fields.level), term: clean(fields.term),
    status, grade, category: fields.category || (gradeValue !== null || mark ? "completed" : ""), remark: clean(fields.remark),
    fieldConfidence: fields.fieldConfidence || {}, fieldAlternatives: fields.fieldAlternatives || {}, ocrGeometry: fields.ocrGeometry || null,
    excluded: false, repeatGroup: "", date: "", confidence: Math.max(0, Math.min(100, Math.round(confidence))), source, method,
  };
}
function rowHasCourseSignal(fields, line) {
  return Boolean(clean(fields.code) || CODE_PATTERN.test(String(line))) && (clean(fields.name) || numericValue(fields.units) !== null || clean(fields.grade) || clean(fields.status));
}
function looseFields(line, context) {
  const codeMatch = String(line).match(CODE_PATTERN);
  if (!codeMatch) return null;
  const restStart = codeMatch.index + codeMatch[0].length;
  const rest = String(line).slice(restStart).trim();
  const values = [...rest.matchAll(NUMBER_PATTERN)];
  const markMatch = rest.match(/\b(INC|IP|P|F|W|DRP)\b/i);
  let grade = "", units = "", name = rest;
  if (values.length >= 2) {
    const gradeToken = values.at(-1);
    const unitToken = values.at(-2);
    const unitNumber = Number(unitToken[0]);
    const gradeNumber = Number(gradeToken[0]);
    if (unitNumber > 0 && unitNumber <= 30 && gradeNumber >= 0 && gradeNumber <= 100 && unitToken.index < gradeToken.index) {
      units = unitToken[0]; grade = gradeToken[0];
      name = rest.slice(0, unitToken.index).trim();
    }
  } else if (values.length === 1 && Number(values[0][0]) > 0 && Number(values[0][0]) <= 30) {
    units = values[0][0]; name = rest.slice(0, values[0].index).trim();
  }
  if (markMatch) { grade = markMatch[1].toUpperCase(); const markIndex = markMatch.index; name = rest.slice(0, units ? rest.lastIndexOf(units, markIndex) : markIndex).trim() || name; }
  name = name.replace(/\b(?:completed|projected|incomplete)\b/ig, "").trim();
  return { code: codeMatch[0], name, units, grade, status: markMatch?.[1] || "", ...context };
}

export function analyzeAcademicText(text, { source = "Pasted text", confidence = 92, method = "text" } = {}) {
  const sourceText = String(text || "").trim();
  if (!sourceText) return [];
  const physicalLines = sourceText.split(/\r?\n/).map(line => line.trimEnd()).filter(line => line.trim());
  const initialContext = { year: contextualValue(sourceText, "year"), term: contextualValue(sourceText, "term"), level: contextualValue(sourceText, "level") };
  const candidates = [];
  let context = { ...initialContext };
  let header = null, headerLine = -1, headersSeen = 0;
  const handledRows = new Set();
  for (let index = 0; index < physicalLines.length; index++) {
    const line = physicalLines[index];
    updateSectionContext(context, line);
    const cells = splitLine(line) || line.split(/\s{2,}/).map(clean);
    const found = findHeader(cells);
    if (found) { header = found; headerLine = index; headersSeen++; continue; }
    if (header && index > headerLine) {
      const rowCells = splitLine(line);
      if (!rowCells || rowCells.length < 2) continue;
      const fields = { ...context };
      for (const [key, position] of Object.entries(header)) fields[key] = rowCells[position] || "";
      if (!rowHasCourseSignal(fields, line)) continue;
      const extracted = candidateFromFields(fields, { confidence: confidence * (headersSeen ? 1 : 0.7), source, method });
      if (extracted.code || extracted.name) { candidates.push(extracted); handledRows.add(index); }
    }
  }
  let fallbackContext = { ...initialContext };
  for (let index = 0; index < physicalLines.length; index++) {
    const line = physicalLines[index];
    updateSectionContext(fallbackContext, line);
    if (handledRows.has(index)) continue;
    const fields = looseFields(line, fallbackContext);
    if (!fields || !rowHasCourseSignal(fields, line)) continue;
    candidates.push(candidateFromFields(fields, { confidence: confidence * 0.62, source, method }));
  }
  return dedupeCandidates(candidates);
}

function flexibleSubjectCode(value) {
  const raw = clean(value);
  const code = raw.toUpperCase();
  const parts = code.split(/\s+/);
  const structural = code.length >= 2 && code.length <= 28 && parts.length <= 4 && /^[A-Z][A-Z0-9_/-]*$/.test(code.replace(/\s+/g, ""))
    && /^[A-Z][A-Z0-9_/-]{0,11}$/.test(parts[0]) && parts.slice(1).every(part => /^[A-Z0-9][A-Z0-9_/-]{0,11}$/.test(part));
  const numberlessCode = raw === code && parts.length >= 2 && /^[A-Z]{2,6}(?:\s+[A-Z]{2,12}){1,2}$/.test(code);
  return structural && (/\d/.test(code) || numberlessCode);
}

function ocrWord(raw) {
  const box = raw?.bbox || raw?.box || {};
  const x0 = Number(box.x0 ?? box.left), y0 = Number(box.y0 ?? box.top), x1 = Number(box.x1 ?? box.right), y1 = Number(box.y1 ?? box.bottom);
  const text = clean(raw?.text || raw?.word);
  if (!text || ![x0, y0, x1, y1].every(Number.isFinite) || x1 <= x0 || y1 <= y0) return null;
  const confidence = Number(raw.confidence);
  return { text, x0, y0, x1, y1, centerX: (x0 + x1) / 2, centerY: (y0 + y1) / 2, confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(100, confidence)) : null };
}

function ocrLines(rawWords) {
  const words = (rawWords || []).map(ocrWord).filter(Boolean).sort((a, b) => a.centerY - b.centerY || a.centerX - b.centerX);
  if (!words.length) return [];
  const heights = words.map(word => word.y1 - word.y0).sort((a, b) => a - b);
  const tolerance = Math.max(3, heights[Math.floor(heights.length / 2)] * 0.68);
  const lines = [];
  for (const word of words) {
    let best = null, distance = Infinity;
    for (const line of lines) {
      const delta = Math.abs(line.centerY - word.centerY);
      if (delta <= tolerance && delta < distance) { best = line; distance = delta; }
    }
    if (!best) lines.push({ centerY: word.centerY, words: [word] });
    else { best.words.push(word); best.centerY = best.words.reduce((sum, item) => sum + item.centerY, 0) / best.words.length; }
  }
  return lines.sort((a, b) => a.centerY - b.centerY).map(line => ({ ...line, words: line.words.sort((a, b) => a.centerX - b.centerX), text: line.words.map(word => word.text).join(" ") }));
}

function ocrHeader(words) {
  const fieldPositions = new Map();
  words.forEach(word => { const field = fieldForHeader(word.text); if (field && !fieldPositions.has(field)) fieldPositions.set(field, word.x0); });
  if (!fieldPositions.has("code") || !fieldPositions.has("units") || !fieldPositions.has("grade")) return null;
  // Scanned records often omit or blur the Name heading while retaining the
  // Code, Grade, and Units labels. Infer only the empty column's horizontal
  // bounds from those recognized headings; never infer a subject description.
  if (!fieldPositions.has("name")) {
    const codeX = fieldPositions.get("code");
    const rightX = Math.min(fieldPositions.get("grade"), fieldPositions.get("units"));
    if (!(rightX > codeX + 24)) return null;
    fieldPositions.set("name", codeX + (rightX - codeX) * 0.16);
  }
  const columns = [...fieldPositions].map(([field, x]) => ({ field, x }));
  const take = words.find(word => /^take$/i.test(word.text));
  if (take) columns.push({ field: "take", x: take.x0 });
  columns.sort((a, b) => a.x - b.x);
  const ranges = new Map();
  columns.forEach((column, index) => {
    const left = index === 0 ? -Infinity : column.x - 8;
    const right = index === columns.length - 1 ? Infinity : columns[index + 1].x - 8;
    ranges.set(column.field, { left, right });
  });
  return ranges;
}

function wordsInRange(words, range) {
  return range ? words.filter(word => word.centerX >= range.left && word.centerX < range.right) : [];
}
function textInRange(words, range) { return wordsInRange(words, range).map(word => word.text).join(" ").trim(); }
function normalizedDecimalReading(words, range) {
  return textInRange(words, range).replace(/\s*\.\s*/g, ".");
}
function meanConfidence(words, fallback) {
  const values = words.map(word => word.confidence).filter(Number.isFinite);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : fallback;
}
function wordBounds(words) {
  if (!words.length) return null;
  return {
    x0: Math.min(...words.map(word => word.x0)), y0: Math.min(...words.map(word => word.y0)),
    x1: Math.max(...words.map(word => word.x1)), y1: Math.max(...words.map(word => word.y1)),
  };
}
function isAlternativeTrack(code) { return /^(?:ROTC|LTS)\s*(?:\d|$)/i.test(clean(code)); }

export function findOcrColumnRanges(rawWords) {
  for (const line of ocrLines(rawWords)) {
    const ranges = ocrHeader(line.words);
    if (ranges) return Object.fromEntries(ranges);
  }
  return null;
}

function prunePositionedOcrRows(candidates) {
  const positioned = candidates.filter(candidate => candidate.ocrGeometry?.row);
  const anchors = positioned.filter(candidate => flexibleSubjectCode(candidate.code)
    && (Number.isFinite(Number(candidate.units)) && Number(candidate.units) > 0 || candidate.grade !== null));
  if (anchors.length < 2) return dedupeCandidates(candidates);
  const y = candidate => (candidate.ocrGeometry.row.y0 + candidate.ocrGeometry.row.y1) / 2;
  const anchorY = anchors.map(y).sort((a, b) => a - b);
  const spacings = anchorY.slice(1).map((value, index) => value - anchorY[index]).filter(value => value > 0).sort((a, b) => a - b);
  const typicalRowGap = spacings[Math.floor(spacings.length / 2)] || spacings[0] || 0;
  const tolerance = Math.min(80, Math.max(8, typicalRowGap * 1.05));
  const kept = candidates.filter(candidate => {
    if (!candidate.ocrGeometry?.row) return true;
    const rowY = y(candidate);
    const hasCellEvidence = Number.isFinite(Number(candidate.units)) && Number(candidate.units) > 0 || candidate.grade !== null;
    const hasCodeShape = /\d/.test(String(candidate.code || "")) || flexibleSubjectCode(candidate.code);
    return hasCellEvidence && anchors.some(anchor => Math.abs(y(anchor) - rowY) <= tolerance)
      || hasCodeShape && candidate.name && anchors.some(anchor => Math.abs(y(anchor) - rowY) <= tolerance);
  });
  return dedupeCandidates(kept);
}

/** Parse table-shaped OCR using word coordinates so historical Take columns cannot become grades. */
export function analyzeOcrWords(rawWords, { source = "Photo", confidence = 55, sectionAnchors = [] } = {}) {
  const lines = ocrLines(rawWords);
  let header = null;
  let anchorIndex = 0;
  const section = { year: "", level: "", term: "" };
  const candidates = [];
  for (const line of lines) {
    while (anchorIndex < sectionAnchors.length && Number(sectionAnchors[anchorIndex].y) <= line.centerY) {
      const anchor = sectionAnchors[anchorIndex++];
      section.year = "";
      section.level = "";
      section.term = "";
      updateSectionContext(section, anchor.text);
    }
    if (sectionAnchors.some(anchor => Number.isFinite(anchor.y0) && Number.isFinite(anchor.y1)
      && line.centerY >= anchor.y0 && line.centerY <= anchor.y1)) continue;
    const foundHeader = ocrHeader(line.words);
    if (foundHeader) { header = foundHeader; continue; }
    updateSectionContext(section, line.text);
    // Transcript scope may omit an explicit school-year or semester label.
    // Keep recognized rows with empty context so the student can review them;
    // do not silently assign a period from the curriculum edition or take data.
    if (!header) continue;
    const codeWords = wordsInRange(line.words, header.get("code"));
    const nameWords = wordsInRange(line.words, header.get("name"));
    const unitWords = wordsInRange(line.words, header.get("units"));
    const gradeWords = wordsInRange(line.words, header.get("grade"));
    const remarkWords = wordsInRange(line.words, header.get("remark"));
    const code = codeWords.map(word => word.text).join(" ").trim().replace(/^[^A-Z0-9]+/i, "");
    const name = nameWords.map(word => word.text).join(" ").trim();
    const unitReading = normalizedDecimalReading(line.words, header.get("units"));
    const grade = normalizedDecimalReading(line.words, header.get("grade"));
    if (/^(?:[1-6](?:st|nd|rd|th)?|first|second|third|fourth|fifth|sixth)\s+year\b/i.test(line.text)) continue;
    const unitsNumber = unitWords.length <= 3 ? numericValue(unitReading) : null;
    const gradeNumber = numericValue(grade);
    const hasNumericCourseCell = unitsNumber !== null || gradeNumber !== null || MARKS.has(clean(grade).toUpperCase());
    // Do not let unrelated page prose below a table header become a course row.
    // A usable subject code is strong row evidence; if OCR lost the code, keep a
    // row only when a description is aligned with an actual grade/units value.
    const alignedTableCells = codeWords.length && nameWords.length && (unitWords.length || gradeWords.length || remarkWords.length);
    if (!flexibleSubjectCode(code) && !alignedTableCells && !(nameWords.length && hasNumericCourseCell)) continue;
    const units = unitsNumber !== null && unitsNumber >= 0.25 && unitsNumber <= 30 ? String(unitsNumber) : "";
    const fractionalUnitReading = unitsNumber !== null && !Number.isInteger(unitsNumber);
    const category = gradeNumber !== null || MARKS.has(clean(grade).toUpperCase()) ? "completed" : isAlternativeTrack(code) ? "alternative" : "future";
    const fieldConfidence = {
      code: Math.min(meanConfidence(codeWords, confidence), flexibleSubjectCode(code) ? 100 : 54),
      name: meanConfidence(nameWords, confidence),
      // Fractional units are valid, but commonly confused with decimal punctuation in
      // low-resolution records. Keep the OCR value and ask the student to check it.
      units: units ? Math.min(meanConfidence(unitWords, confidence), fractionalUnitReading ? 65 : 100) : Math.min(meanConfidence(unitWords, confidence), 54),
      grade: gradeWords.length ? meanConfidence(gradeWords, confidence) : confidence,
    };
    const rowConfidence = [fieldConfidence.code, fieldConfidence.name, fieldConfidence.units, ...(gradeWords.length ? [fieldConfidence.grade] : [])].reduce((sum, value, _, values) => sum + value / values.length, 0);
    const rowBounds = wordBounds(line.words);
    const region = field => {
      const range = header.get(field);
      if (!range || !rowBounds) return null;
      return {
        x0: Number.isFinite(range.left) ? Math.max(0, range.left) : 0,
        x1: Number.isFinite(range.right) ? range.right : Math.max(...line.words.map(word => word.x1)),
        y0: rowBounds.y0, y1: rowBounds.y1,
      };
    };
    candidates.push(candidateFromFields({
      ...section, code, name, units, grade, category, remark: textInRange(line.words, header.get("remark")), fieldConfidence,
      ocrGeometry: { row: rowBounds, code: region("code"), units: region("units") },
    }, { confidence: rowConfidence, source, method: "ocr" }));
  }
  return prunePositionedOcrRows(candidates);
}

export function analyzeDelimitedText(text, { source = "CSV", confidence = 98, method = "csv" } = {}) {
  const rows = decodeRows(text);
  if (rows.length < 2) return analyzeAcademicText(text, { source, confidence, method });
  const header = findHeader(rows[0].map(clean));
  if (!header) return analyzeAcademicText(text, { source, confidence: confidence * 0.75, method });
  const contextText = rows[0].join(" ") + "\n" + rows.slice(1, 5).map(row => row.join(" ")).join("\n");
  const context = { year: contextualValue(contextText, "year"), term: contextualValue(contextText, "term"), level: contextualValue(contextText, "level") };
  const candidates = [];
  for (const cells of rows.slice(1)) {
    const fields = { ...context };
    for (const [key, position] of Object.entries(header)) fields[key] = cells[position] || "";
    if (!rowHasCourseSignal(fields, cells.join(" "))) continue;
    candidates.push(candidateFromFields(fields, { confidence, source, method }));
  }
  return dedupeCandidates(candidates);
}

function spreadsheetHeaderGroups(cells) {
  const fields = cells.map(fieldForHeader);
  const units = fields.flatMap((field, index) => field === "units" ? [index] : []);
  return units.flatMap((unitIndex, groupIndex) => {
    const groupStart = groupIndex === 0 ? 0 : units[groupIndex - 1] + 2;
    const groupEnd = units[groupIndex + 1] ?? cells.length;
    const gradeIndex = fields.findIndex((field, index) => index > unitIndex && index < groupEnd && field === "grade");
    if (gradeIndex < 0) return [];
    const codeIndex = fields.findIndex((field, index) => index >= groupStart && index < unitIndex && field === "code");
    const nameIndex = fields.findIndex((field, index) => index >= groupStart && index < unitIndex && field === "name");
    const statusIndex = fields.findIndex((field, index) => index > gradeIndex && index < groupEnd && field === "status");
    const remarkIndex = fields.findIndex((field, index) => index > gradeIndex && index < groupEnd && field === "remark");
    return [{ codeIndex, nameIndex, identityIndex: nameIndex >= 0 ? nameIndex : codeIndex >= 0 ? codeIndex : unitIndex - 1,
      unitIndex, gradeIndex, statusIndex, remarkIndex }];
  });
}

function splitSpreadsheetIdentity(value) {
  const text = clean(value);
  if (!text) return { code: "", name: "" };
  const tokens = text.match(/[\p{L}\p{N}_&./-]+/gu) || [];
  let count = 0, hasCodeMarker = false;
  for (const token of tokens.slice(0, 4)) {
    if (/\d|[_/-]/.test(token)) { count++; hasCodeMarker = true; break; }
    if (/^[A-Z][A-Z&/-]{1,7}$/.test(token)) count++;
    else break;
  }
  if (!hasCodeMarker && (count < 2 || count >= tokens.length || !/^[A-Z][a-z]/.test(tokens[count] || ""))) count = 0;
  const code = count ? tokens.slice(0, count).join(" ") : "";
  if (!code || !flexibleSubjectCode(code)) return { code: "", name: text };
  return { code, name: tokens.slice(count).join(" ") };
}

/** Parse spreadsheet tables by their unit/grade column pairs without assuming one school template. */
export function analyzeSpreadsheetSheets(sheets, { source = "Spreadsheet" } = {}) {
  if (!Array.isArray(sheets) || sheets.length > 20) throw new Error("This workbook has too many worksheets to read safely.");
  const candidates = [];
  for (const [sheetIndex, sheet] of sheets.entries()) {
    if (!Array.isArray(sheet?.rows) || sheet.rows.length > 2000) throw new Error("This workbook has a worksheet over the 2,000-row import limit.");
    let context = { year: "", level: "", term: "" }, groups = [];
    for (let rowIndex = 0; rowIndex < sheet.rows.length; rowIndex++) {
      const row = Array.isArray(sheet.rows[rowIndex]) ? sheet.rows[rowIndex] : [];
      if (row.length > 80) throw new Error("This workbook has a worksheet wider than the 80-column import limit.");
      context = parseAcademicContext(row.map(clean).join(" "), context);
      const detectedGroups = spreadsheetHeaderGroups(row);
      if (detectedGroups.length) {
        const byUnit = new Map(groups.map(group => [group.unitIndex, group]));
        for (const group of detectedGroups) byUnit.set(group.unitIndex, group);
        groups = [...byUnit.values()].sort((a, b) => a.unitIndex - b.unitIndex);
      }
      const headerUnits = new Set(detectedGroups.map(group => group.unitIndex));
      for (const group of groups.filter(item => !headerUnits.has(item.unitIndex))) {
        const identity = clean(row[group.identityIndex]);
        const units = clean(row[group.unitIndex]);
        const grade = clean(row[group.gradeIndex]);
        const status = group.statusIndex >= 0 ? clean(row[group.statusIndex]) : "";
        if (!identity || (numericValue(units) === null && !grade && !status)) continue;
        const separateCode = group.codeIndex >= 0 && group.nameIndex >= 0;
        const parsedIdentity = separateCode ? { code: clean(row[group.codeIndex]), name: clean(row[group.nameIndex]) } : splitSpreadsheetIdentity(identity);
        const fields = {
          ...context, ...parsedIdentity, units, grade,
          status,
          remark: group.remarkIndex >= 0 ? clean(row[group.remarkIndex]) : "",
          fieldConfidence: {
            code: parsedIdentity.code ? 99 : 0,
            name: parsedIdentity.name ? 99 : 0,
            units: numericValue(units) !== null ? 99 : 0,
            grade: grade ? 99 : 0,
          },
        };
        candidates.push(candidateFromFields(fields, {
          confidence: 99, source: `${source} · worksheet ${sheetIndex + 1} · row ${rowIndex + 1}`, method: "xlsx",
        }));
      }
    }
  }
  return candidates;
}

export function dedupeCandidates(candidates) {
  const seen = new Set();
  return candidates.filter(candidate => {
    const signature = [candidate.code, candidate.name, candidate.units, candidate.year, candidate.term, candidate.level, candidate.status, candidate.grade]
      .map(value => clean(value).toLowerCase()).join("|");
    if (!signature.replaceAll("|", "")) return false;
    if (seen.has(signature)) return false;
    seen.add(signature); return true;
  });
}

function duplicateKey(course) {
  const fields = [course.code, course.year, course.term, course.level].map(value => clean(value).toLowerCase());
  return fields.every(Boolean) ? fields.join("|") : "";
}
export function markPossibleDuplicates(candidates, existing) {
  const existingKeys = new Set(existing.map(duplicateKey).filter(Boolean));
  const seen = new Set(existingKeys);
  return candidates.map(candidate => {
    const key = duplicateKey(candidate);
    const duplicate = Boolean(key && seen.has(key));
    if (key) seen.add(key);
    return { ...candidate, duplicate };
  });
}

export function pdfItemsToLines(items) {
  const rows = [];
  for (const item of items || []) {
    if (!item.str?.trim()) continue;
    const x = item.transform?.[4] ?? 0, y = item.transform?.[5] ?? 0;
    let row = rows.find(entry => Math.abs(entry.y - y) < 3);
    if (!row) { row = { y, items: [] }; rows.push(row); }
    row.items.push({ x, width: item.width || 0, text: item.str });
  }
  return rows.sort((a, b) => b.y - a.y).map(row => {
    const ordered = row.items.sort((a, b) => a.x - b.x);
    let previousRight = null;
    return ordered.map(item => {
      const gap = previousRight === null ? "" : item.x - previousRight > 22 ? "  " : " ";
      previousRight = item.x + item.width;
      return gap + item.text;
    }).join("").trim();
  }).filter(Boolean).join("\n");
}
