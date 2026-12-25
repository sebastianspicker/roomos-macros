//Keeps the assumption table of docs/collection-probe.md in step with the code (npm run assumptions).
//A marker is a comment line in macros/**/*.js that starts with ASSUMPTION. Every marker has one row in the table (column "Macro file:line"),
//every row points at one marker. Rows are matched to markers by file and order when the markers only moved (a row whose line still is a marker
//keeps it, the others take the remaining markers in order without crossing), so --fix can follow them without any id in the comments.
//  node scripts/assumptions.js           prints the markers and the problems (exit 0)
//  node scripts/assumptions.js --check   exit 1 when a row does not point at its marker, a marker has no row or a row no marker, or the count sentence is stale
//  node scripts/assumptions.js --fix     rewrites only the line numbers and the count sentence in docs/collection-probe.md
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { root } from './paths.js';
import { isMain } from './cli.js';

const DOC = 'docs/collection-probe.md';
const MARKER = /^\s*\/\/\s*ASSUMPTION\b/;
const TABLE_HEADING = /^## Assumption /;
const REF = /`(macros\/[^`:]+\.js)(?::(\d+))?`/;
const COUNT = /<!--count-->.*?<!--\/count-->/;

//Pure: [{ file, line }] of the markers in the files ({ file: text }), sorted by file and line
export function findMarkers(files) {
  const markers = [];
  for (const file of Object.keys(files).sort()) {
    files[file].split('\n').forEach((text, index) => {
      if (MARKER.test(text)) {
        markers.push({ file, line: index + 1 });
      }
    });
  }
  return markers;
}

//Pure: the rows of the table in the document text: [{ index (line index in the document), file, line (number or null), qid }]
export function parseRows(doc) {
  const lines = doc.split('\n');
  const start = lines.findIndex(text => TABLE_HEADING.test(text));
  const rows = [];
  if (start < 0) {
    return rows;
  }
  for (let index = start + 1; index < lines.length && !lines[index].startsWith('## '); index++) {
    if (!lines[index].startsWith('| ') || /^\| (Assumption|---)/.test(lines[index])) {
      continue;
    }
    const cells = lines[index].split(' | ');
    const ref = REF.exec(cells[1] || '');
    if (ref) {
      rows.push({ index, file: ref[1], line: ref[2] === undefined ? null : Number(ref[2]), qid: (cells[2] || '').replace(/ \|$/, '') });
    }
  }
  return rows;
}

//Pure: the sentence about the kinds of answer, from the Q-id column
export function countSentence(rows) {
  const kinds = { pending: 0, device: 0, f: 0, g: 0, earlier: 0 };
  for (const { qid } of rows) {
    if (/^pending/.test(qid)) {
      kinds.pending++;
    } else if (/^device test/.test(qid)) {
      kinds.device++;
    } else if (qid.includes('(G, new')) {
      kinds.g++;
    } else if (qid.includes('(F, new')) {
      kinds.f++;
    } else {
      kinds.earlier++;
    }
  }
  const parts = [`${kinds.earlier} are covered by an earlier question (A to E)`];
  if (kinds.f > 0) {
    parts.push(`${kinds.f} by a question added in section F`);
  }
  if (kinds.g > 0) {
    parts.push(`${kinds.g} by a question added in section G`);
  }
  if (kinds.device > 0) {
    parts.push(`${kinds.device} can only be checked with a device test`);
  }
  if (kinds.pending > 0) {
    parts.push(`${kinds.pending} are pending`);
  }
  return `<!--count-->${rows.length} comments: ${parts.join(', ')}<!--/count-->`;
}

//Pairs the rows with the markers of the same file, only when the markers moved as a whole (a pure shift): a row whose line still is a marker keeps
//it, the other rows take the remaining markers in order, and no row may cross another. Otherwise the file is unpaired and --fix leaves it to a person.
//Returns { pairs: [{ row, marker }], problems }
function pair(rows, markers) {
  const problems = [];
  const pairs = [];
  const files = [...new Set([...rows.map(row => row.file), ...markers.map(marker => marker.file)])].sort();
  for (const file of files) {
    //Rows in the order of their current line numbers (the table need not be sorted), so a row keeps its marker when all of them moved
    const fileRows = rows.filter(row => row.file === file).sort((a, b) => (a.line === null ? Infinity : a.line) - (b.line === null ? Infinity : b.line));
    const fileMarkers = markers.filter(marker => marker.file === file);
    const describe = `${file}: ${fileMarkers.length} marker(s) at line ${fileMarkers.map(m => m.line).join(', ') || '-'} but ${fileRows.length} row(s) at line ${fileRows.map(r => r.line).join(', ') || '-'}`;
    if (fileRows.length !== fileMarkers.length) {
      problems.push(describe);
      continue;
    }
    const kept = new Set(fileRows.filter(row => fileMarkers.some(marker => marker.line === row.line)).map(row => row.line));
    const free = fileMarkers.filter(marker => !kept.has(marker.line));
    const assigned = fileRows.map(row => (kept.has(row.line) ? fileMarkers.find(marker => marker.line === row.line) : free.shift()));
    if (assigned.some((marker, i) => marker === undefined || (i > 0 && assigned[i - 1].line >= marker.line))) {
      problems.push(`${describe}; the markers did not just move, edit the rows by hand`);
      continue;
    }
    fileRows.forEach((row, i) => pairs.push({ row, marker: assigned[i] }));
  }
  return { pairs, problems };
}

//Pure: { problems, unpaired, fixed } for the document text and the markers. problems is what --check reports; unpaired lists files whose
//rows cannot be paired with the markers by a pure shift (--fix cannot decide there); fixed is the document with the line numbers and the sentence corrected
export function checkAssumptions({ doc, markers }) {
  const rows = parseRows(doc);
  const problems = [];
  const keys = new Set(markers.map(marker => `${marker.file}:${marker.line}`));
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.file}:${row.line}`;
    if (row.line === null || !keys.has(key)) {
      const others = markers.filter(marker => marker.file === row.file).map(marker => marker.line);
      problems.push(`row ${key} points at no marker${others.length > 0 ? ` (markers of the file: line ${others.join(', ')})` : ' (the file has no marker)'}`);
    } else if (seen.has(key)) {
      problems.push(`two rows point at ${key}`);
    }
    seen.add(key);
  }
  const rowKeys = new Set(rows.map(row => `${row.file}:${row.line}`));
  for (const marker of markers) {
    if (!rowKeys.has(`${marker.file}:${marker.line}`)) {
      problems.push(`marker ${marker.file}:${marker.line} has no row`);
    }
  }
  const lines = doc.split('\n');
  const { pairs, problems: unpaired } = pair(rows, markers);
  for (const { row, marker } of pairs) {
    //Only the file:line cell, with a function replacer, so the other cells (and any $ in them) stay as they are
    const cells = lines[row.index].split(' | ');
    cells[1] = cells[1].replace(REF, () => `\`${row.file}:${marker.line}\``);
    lines[row.index] = cells.join(' | ');
  }
  let fixed = lines.join('\n');
  const sentence = countSentence(rows);
  if (!COUNT.test(fixed)) {
    problems.push('the count sentence (between <!--count--> and <!--/count-->) is missing');
  } else {
    if (COUNT.exec(fixed)[0] !== sentence) {
      problems.push('the count sentence is stale');
    }
    fixed = fixed.replace(COUNT, () => sentence);
  }
  return { problems, unpaired, fixed };
}

function readMacros(dir = path.join(root, 'macros'), prefix = 'macros') {
  const files = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      Object.assign(files, readMacros(path.join(dir, entry.name), `${prefix}/${entry.name}`));
    } else if (entry.name.endsWith('.js')) {
      files[`${prefix}/${entry.name}`] = readFileSync(path.join(dir, entry.name), 'utf8');
    }
  }
  return files;
}

//Reads the repository: { doc, markers }
export function readRepo() {
  return { doc: readFileSync(path.join(root, DOC), 'utf8'), markers: findMarkers(readMacros()) };
}

//undefined for a wrong option: a mistyped --check must not count as a pass
export function parseMode(argv) {
  return argv.length === 0 ? 'list' : argv.length === 1 && ['--check', '--fix'].includes(argv[0]) ? argv[0].slice(2) : undefined;
}

if (isMain(import.meta.url)) {
  const mode = parseMode(process.argv.slice(2));
  if (mode === undefined) {
    console.error('Usage: node scripts/assumptions.js [--check | --fix]');
    process.exit(2);
  }
  const { doc, markers } = readRepo();
  const { problems, unpaired, fixed } = checkAssumptions({ doc, markers });
  if (mode === 'fix') {
    if (unpaired.length > 0) {
      console.error(`Cannot fix, add or remove rows first or edit them by hand:\n${unpaired.join('\n')}`);
      process.exit(1);
    }
    if (!COUNT.test(doc)) {
      console.error('Cannot fix: the count sentence (between <!--count--> and <!--/count-->) is missing');
      process.exit(1);
    }
    if (fixed !== doc) {
      writeFileSync(path.join(root, DOC), fixed);
    }
    console.log(`${markers.length} markers, ${parseRows(doc).length} rows; ${DOC} ${fixed === doc ? 'was already correct' : 'updated'}`);
  } else if (mode === 'check') {
    if (problems.length > 0) {
      console.error(`${problems.join('\n')}\nRun npm run assumptions -- --fix for moved lines and the count sentence.`);
      process.exit(1);
    }
    console.log(`${markers.length} markers, all with a row in ${DOC}`);
  } else {
    for (const marker of markers) {
      console.log(`${marker.file}:${marker.line}`);
    }
    console.log(problems.length > 0 ? `\n${problems.join('\n')}` : `\n${markers.length} markers, no problems`);
  }
}
