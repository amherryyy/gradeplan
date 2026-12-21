const HEADER_ALIASES = {
  code: ["code", "course code", "course no", "course number", "subject code", "subject no", "subject number", "course"],
  name: ["subject", "subject name", "description", "subject description", "course description", "course title", "course name", "subject title", "descriptive title"],
  units: ["units", "unit", "credit", "credits", "credit units", "total units", "total credits", "unit(s)", "credit hour", "credit hours"],
  grade: ["final grade", "final rating", "final grade/mark", "grade", "final mark", "mark", "rating", "remarks", "grade/mark"],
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
    const match = source.match(/\b(?:school\s*year|academic\s*year|sy|ay)\s*[:#-]?\s*((?:19|20)\d{2}\s*[-/–]\s*(?:(?:19|20)\d{2}|\d{2,4}))\b/i)
      || source.match(/\b((?:19|20)\d{2}\s*[-/–]\s*(?:(?:19|20)\d{2}|\d{2,4}))\b/);
    return match ? clean(match[1]).replace(/\s*[-/–]\s*/g, "-") : "";
  }
  if (field === "term") {
    const match = source.match(/\b(1st|first|2nd|second|3rd|third|summer|midyear)\s*(?:semester|sem|term)?\b/i)
      || source.match(/\b(semester|term)\s*[:#-]?\s*(1st|first|2nd|second|3rd|third|summer|midyear)\b/i);
    if (!match) return "";
    const value = (match[2] || match[1]).toLowerCase();
    if (value.includes("summer") || value.includes("midyear")) return "summer term";
    if (value.startsWith("1") || value === "first") return "1st semester";
    if (value.startsWith("2") || value === "second") return "2nd semester";
    return "3rd semester";
  }
  if (field === "level") {
    const match = source.match(/\b(?:year\s*level|year|level)\s*[:#-]?\s*(first|second|third|fourth|fifth|sixth|[1-6])(?:st|nd|rd|th)?\b/i);
    if (!match) return "";
    const value = match[1].toLowerCase();
    return ({ first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6" })[value] || value;
  }
  return "";
}
function numericValue(value) {
  const match = clean(value).match(/^-?\d{1,3}(?:\.\d{1,3})?$/);
  return match ? Number(match[0]) : null;
}
function updateSectionContext(context, line) {
  const year = contextualValue(line, "year"), term = contextualValue(line, "term"), level = contextualValue(line, "level");
  if (year && /(?:school|academic)\s*year|\b(?:sy|ay)\b/i.test(line)) context.year = year;
  if (term && /\b(?:semester|sem|term)\b/i.test(line)) context.term = term;
  if (level && /\b(?:year|level)\b/i.test(line)) context.level = level;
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
    status, grade, excluded: false, repeatGroup: "", date: "", confidence: Math.max(0, Math.min(100, Math.round(confidence))), source, method,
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
  return [course.code, course.year, course.term, course.level].map(value => clean(value).toLowerCase()).join("|");
}
export function markPossibleDuplicates(candidates, existing) {
  const existingKeys = new Set(existing.map(duplicateKey));
  const seen = new Set(existingKeys);
  return candidates.map(candidate => {
    const key = duplicateKey(candidate);
    const duplicate = Boolean(clean(candidate.code) && seen.has(key));
    seen.add(key);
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
