import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMarkers, parseRows, countSentence, checkAssumptions, readRepo, parseMode } from '../../scripts/assumptions.js';

const table = rows => [
  '## Assumption → macro file:line → Q-id',
  '',
  '<!--count-->x<!--/count-->',
  '',
  '| Assumption | Macro file:line | Q-id |',
  '| --- | --- | --- |',
  ...rows,
  '',
  '## Next section'
].join('\n');

const FILES = {
  'macros/a/one.js': 'const a = 1;\n//ASSUMPTION, to verify on a device: first\nconst b = 2;\n  //ASSUMPTION: second\n',
  'macros/a/two.js': '// ASSUMPTION, to verify on a device: third\n// not a marker: ASSUMPTION inside the text\n'
};

const ROWS = [
  '| first | `macros/a/one.js:2` | Q01 |',
  '| second | `macros/a/one.js:4` | Q02 (F, new) |',
  '| third | `macros/a/two.js:1` | pending |'
];

const withSentence = doc => doc.replace(/<!--count-->.*?<!--\/count-->/, countSentence(parseRows(doc)));

test('findMarkers finds comment lines that start with ASSUMPTION only', () => {
  assert.deepEqual(findMarkers(FILES), [
    { file: 'macros/a/one.js', line: 2 },
    { file: 'macros/a/one.js', line: 4 },
    { file: 'macros/a/two.js', line: 1 }
  ]);
});

test('a correct table has no problems', () => {
  const doc = withSentence(table(ROWS));
  const { problems, unpaired, fixed } = checkAssumptions({ doc, markers: findMarkers(FILES) });
  assert.deepEqual(problems, []);
  assert.deepEqual(unpaired, []);
  assert.equal(fixed, doc);
});

test('a moved marker is reported and fixed (line numbers only)', () => {
  const doc = withSentence(table(ROWS));
  const moved = { ...FILES, 'macros/a/one.js': `//new line\n//new line\n//new line\n${FILES['macros/a/one.js']}` };
  const { problems, fixed } = checkAssumptions({ doc, markers: findMarkers(moved) });
  assert.deepEqual(problems, ['row macros/a/one.js:2 points at no marker (markers of the file: line 5, 7)', 'row macros/a/one.js:4 points at no marker (markers of the file: line 5, 7)', 'marker macros/a/one.js:5 has no row', 'marker macros/a/one.js:7 has no row']);
  assert.equal(fixed, doc.replace('| first | `macros/a/one.js:2`', '| first | `macros/a/one.js:5`').replace('| second | `macros/a/one.js:4`', '| second | `macros/a/one.js:7`'));
  assert.deepEqual(checkAssumptions({ doc: fixed, markers: findMarkers(moved) }).problems, []);
});

test('rows that are not sorted by line keep their marker when the markers move', () => {
  const doc = withSentence(table([ROWS[1], ROWS[0], ROWS[2]]));
  const moved = { ...FILES, 'macros/a/one.js': `//new line\n${FILES['macros/a/one.js']}` };
  const { fixed } = checkAssumptions({ doc, markers: findMarkers(moved) });
  assert.match(fixed, /\| first \| `macros\/a\/one\.js:3` \|/);
  assert.match(fixed, /\| second \| `macros\/a\/one\.js:5` \|/);
});

test('--fix refuses a file whose markers did not just move (one deleted, another added later)', () => {
  const doc = withSentence(table(ROWS));
  //The marker at line 2 is gone, a new one is added at line 6: the rows 2 and 4 would be re-pointed to 4 and 6 and cross
  const edited = { ...FILES, 'macros/a/one.js': 'const a = 1;\nconst x = 0;\nconst b = 2;\n  //ASSUMPTION: second\nconst c = 3;\n//ASSUMPTION: new\n' };
  const { unpaired, fixed } = checkAssumptions({ doc, markers: findMarkers(edited) });
  assert.equal(unpaired.length, 1);
  assert.match(unpaired[0], /one\.js.*by hand/);
  assert.ok(fixed.includes('`macros/a/one.js:2`') && fixed.includes('`macros/a/one.js:4`'));
});

test('only the file:line cell is rewritten, with no $ interpretation', () => {
  const rows = ["| uses `macros/x.js` and $' here | `macros/a/one.js:2` | Q01 |", ROWS[1], ROWS[2]];
  const doc = withSentence(table(rows));
  const moved = { ...FILES, 'macros/a/one.js': `//new line\n${FILES['macros/a/one.js']}` };
  const { fixed } = checkAssumptions({ doc, markers: findMarkers(moved) });
  assert.ok(fixed.includes("| uses `macros/x.js` and $' here | `macros/a/one.js:3` | Q01 |"));
});

test('a marker without a row is reported and cannot be fixed', () => {
  const doc = withSentence(table(ROWS.slice(0, 2)));
  const { problems, unpaired } = checkAssumptions({ doc, markers: findMarkers(FILES) });
  assert.deepEqual(problems.filter(text => !text.includes('count')), ['marker macros/a/two.js:1 has no row']);
  assert.equal(unpaired.length, 1);
});

test('a row without a marker is reported and cannot be fixed', () => {
  const doc = withSentence(table([...ROWS, '| gone | `macros/a/three.js:9` | Q03 |']));
  const { problems, unpaired } = checkAssumptions({ doc, markers: findMarkers(FILES) });
  assert.deepEqual(problems.filter(text => !text.includes('count')), ['row macros/a/three.js:9 points at no marker (the file has no marker)']);
  assert.match(unpaired[0], /three\.js/);
});

test('a stale or missing count sentence is reported and fixed', () => {
  const doc = table(ROWS);
  const { problems, fixed } = checkAssumptions({ doc, markers: findMarkers(FILES) });
  assert.deepEqual(problems, ['the count sentence is stale']);
  assert.match(fixed, /<!--count-->3 comments: 1 are covered by an earlier question \(A to E\), 1 by a question added in section F, 1 are pending<!--\/count-->/);
  const missing = checkAssumptions({ doc: doc.replace('<!--count-->x<!--/count-->', ''), markers: findMarkers(FILES) });
  assert.match(missing.problems[0], /count sentence .* is missing/);
});

test('the table of docs/collection-probe.md matches the markers in macros/', () => {
  const { problems } = checkAssumptions(readRepo());
  assert.deepEqual(problems, [], 'run npm run assumptions -- --fix');
});

test('a mistyped option is an error, not a pass', () => {
  assert.deepEqual([[], ['--check'], ['--fix']].map(parseMode), ['list', 'check', 'fix']);
  for (const argv of [['--chek'], ['check'], ['--check', '--fix'], ['--check', 'x']]) assert.equal(parseMode(argv), undefined, argv.join(' '));
});
