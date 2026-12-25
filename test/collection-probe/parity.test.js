import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootMacro, cleanupAll } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { makeTempDir, removeTempDir } from '../support/tmp.js';

afterEach(cleanupAll);

// The bundled Collection_Probe must log what the single-file macro (test/collection-probe/fixtures/Collection_Probe.v1.js, a copy of the
// dist file before the refactoring) logged: same [probe] lines, same question ids, labels and order. Only the questions that were
// appended after the last question of the old macro (sections F and G) are left out of the comparison, and so are the event lines of the
// listeners of section G.
const here = path.dirname(fileURLToPath(import.meta.url));
const OLD = path.join(here, 'fixtures', 'Collection_Probe.v1.js');
const NAME = 'Collection_Probe';
const T = { timeout: 120000 };
const created = [];

// The old macro with active: true (the same edit an admin makes in the configuration block)
function oldVariant(active) {
  if (!active) return OLD;
  const dir = makeTempDir('probe-parity');
  created.push(dir);
  const file = path.join(dir, `${NAME}.js`);
  const code = fs.readFileSync(OLD, 'utf8');
  assert.ok(code.includes('  active: false,'), 'the old macro has the active switch');
  fs.writeFileSync(file, code.replace('  active: false,', '  active: true,'));
  return file;
}

after(() => {
  for (const dir of created.splice(0)) removeTempDir(dir);
});

const probeLines = (mock) => mock.logs.filter((l) => l.level === 'log' && String(l.args[0]).startsWith('[probe] ')).map((l) => String(l.args[0]));
// Timestamps and durations of the run are the only things that may differ
//(and the name of one event, which the old macro asked for under a name that Cisco's documentation does not have)
const normalise = (line) => line
  .replace(/Camera PresetListUpdated/g, 'CameraPresetListUpdated')
  .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<time>')
  .replace(/"(now|parsedMs)":\d+/g, '"$1":<ms>')
  .replace(/"seconds":-?[\d.]+/g, '"seconds":<s>');

async function run(file, profile) {
  const { mock, clock } = await bootMacro({ name: NAME, file, profile });
  for (let i = 0; i < 400 && !probeLines(mock).includes('[probe] Done'); i++) await clock.advance(5000);
  assert.ok(probeLines(mock).includes('[probe] Done'), 'reaches Done');
  // The same events on both, then the end of the event window
  for (let i = 0; i < 25; i++) mock.emit('UserInterface Extensions Widget Action', { WidgetId: `w${i}`, Type: 'clicked', Value: '' });
  mock.emit('UserInterface Extensions Event PageOpened', { PageId: 'p', PanelId: 'q' });
  mock.emit('UserInterface Message TextInput Response', { FeedbackId: 'f', Text: '4711' });
  mock.emit('Message Send', { Text: '{"a":1}' });
  mock.emit('CallDisconnect', { CauseType: 'LocalDisconnect', CauseValue: '16', RemoteURI: 'sip:bob@example.com' });
  mock.setStatus('Standby State', 'Standby');
  await clock.advance(30 * 60000);
  assert.ok(probeLines(mock).includes('[probe] Events end'), 'reaches Events end');
  return mock;
}

const SECTION_G_EVENT = /^\[probe\] Event \S+ (NumberOfActiveCalls|NumberOfInProgressCalls|Call \(fields\)|PeoplePresence|PeopleCount Current|AmbientNoise Level A|LocalInstance|OutgoingCallIndication|CallDisconnect \(CallId, Duration\)|Microphone level)[: ]/;

const questionNumber = (line) => {
  const match = /^\[probe\] (?:Summary )?Q(\d+) /.exec(line);
  return match ? Number(match[1]) : undefined;
};

// Section D of the bundled macro asks two more questions than the old one (Message Send with a JSON envelope and with umlauts):
// they are taken out, with their Event line and Summary lines, and the ids after them move back by two, so that the rest still compares
const NEW_UI_QUESTION = /^\[probe\] (Summary )?Q(\d+) (answered |unavailable |failed )?Command Message Send with (a JSON envelope|umlauts)/;
function withoutNewUiQuestions(lines) {
  const first = lines.map((line) => NEW_UI_QUESTION.exec(line)).find((m) => m);
  if (!first) return lines;
  const id = Number(first[2]);
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    if (NEW_UI_QUESTION.test(lines[i]) || NEW_UI_QUESTION.test(lines[i + 1] ?? '') && /^\[probe\] Event \S+ Message Send: /.test(lines[i])) continue;
    kept.push(lines[i].replace(/^(\[probe\] (?:Summary )?)Q(\d+) /, (all, head, n) => (Number(n) > id + 1 ? `${head}Q${String(Number(n) - 2).padStart(2, '0')} ` : all)));
  }
  return kept;
}

for (const profile of ['room55', 'deskPro', 'codecProDualPtz']) {
  for (const active of [false, true]) {
    test(`Collection_Probe parity with the single-file macro on ${profile} (active: ${active})`, T, async () => {
      const before = probeLines(await run(oldVariant(active), profile)).map(normalise);
      cleanupAll();
      const bundled = withoutNewUiQuestions(probeLines(await run(active ? configVariant(NAME, { active: true }) : undefined, profile)).map(normalise));

      const last = Math.max(...before.map(questionNumber).filter((n) => n !== undefined));
      assert.ok(last >= 105, `the old macro asks ${last} questions`);
      const appended = bundled.filter((line) => questionNumber(line) > last);
      const same = bundled.filter((line) => !(questionNumber(line) > last) && !SECTION_G_EVENT.test(line));
      assert.deepEqual(same, before);
      // What was appended is sections F and G only: it continues the numbering and nothing earlier moved
      assert.ok(appended.length > 0, 'sections F and G add questions');
      assert.equal(Math.min(...appended.map(questionNumber)), last + 1);
    });
  }
}
