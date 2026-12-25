// The old Join Zoom suite in macros/join-zoom/legacy: its main macro runs with a stub of xapi and of its storage. The suite is
// not built, so the files are loaded as text with their import and export lines taken out
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const DIR = new URL('../../macros/join-zoom/legacy/', import.meta.url);
const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
const source = (file) => fs.readFileSync(new URL(file, DIR), 'utf8')
  .replace(/^import .*$/gm, '').replace(/export \{[\s\S]*?\};?\s*$/m, '').replace(/import\.meta/g, '({})');
const load = (file, params, result = '') => vm.compileFunction(source(file) + result, params);

async function run(style = 'classic', settings = {}, history = []) {
  const sent = [];
  const on = {};
  const xapi = {
    command: (path, args) => { sent.push([path, args]); return Promise.resolve(path === 'CallHistory Get' ? { Entry: history } : {}); },
    config: { set: async () => {} },
    status: { get: async () => 'False', once: () => () => {} },
    event: { on: (path, fn) => { on[path] = fn; }, once: () => () => {} }
  };
  const lib = load('JoinZoom_Config_4-1-1.js', ['xapi', 'console'], 'return { config, checkRegex, findDTMF, sendDTMF, dialZoom, handleDualScreen };')(xapi, quiet);
  lib.config.ui.settings.style = style;
  Object.assign(lib.config, settings);
  const { page } = load('JoinZoom_JoinText_4-1-1.js', ['xapi', 'config'], 'return { page };')(xapi, lib.config);
  const mem = { for: () => ({ read: async () => ({}), write: async () => {}, update: async () => ({}) }), remove: { global: async () => {} } };
  load('JoinZoom_Main_4-1-1.js', ['xapi', 'console', 'config', 'sleep', 'checkRegex', 'findDTMF', 'sendDTMF', 'dialZoom', 'handleDualScreen', 'page', 'mem', 'localScriptNameFrom', 'memoryReady'])(
    xapi, quiet, lib.config, () => Promise.resolve(), lib.checkRegex, lib.findDTMF, lib.sendDTMF, lib.dialZoom, () => {}, page, mem, () => 'x', Promise.resolve());
  const emit = async (path, value) => {
    on[path](value);
    for (let i = 0; i < 20; i++) await new Promise((resolve) => { setImmediate(resolve); });
  };
  const ID = 'join_zoom_v_4-1-1~';
  const all = (path) => sent.filter(([name]) => name === path).map(([, args]) => args);
  return {
    lib, emit, all,
    dials: () => all('Dial').map((args) => args.Number),
    last: (path) => all(path).at(-1),
    open: () => emit('UserInterface Extensions Panel Clicked', { PanelId: 'joinZoom~4-1-1' }),
    text: (page_, Text) => emit('UserInterface Message TextInput Response', { FeedbackId: ID + page_, Text }),
    choose: (page_, OptionId) => emit('UserInterface Message Prompt Response', { FeedbackId: ID + page_, OptionId }),
    widget: (name, Value) => emit('UserInterface Extensions Widget Action', { WidgetId: `joinZoom~4-1-1~Style_New~${name}`, Type: 'released', Value })
  };
}

const INPUT = 'UserInterface Message TextInput Display';

//The classic prompts up to the confirmation
async function toConfirmation(suite, { id = '123456789', passcode = '4242', hostKey } = {}) {
  await suite.open();
  await suite.text('01~opr', id);
  await suite.choose('02~opr', hostKey === undefined ? '1' : '2');
  await suite.text('03~opr', passcode);
  if (hostKey !== undefined) await suite.text('04~opr', hostKey);
}

test('legacy suite, classic: only the first button of the confirmation dials', async () => {
  for (const [role, options] of [['participant', ['2', '3', '4']], ['host', ['2', '3', '4', '5']]]) {
    for (const option of options) {
      const suite = await run();
      await toConfirmation(suite, role === 'host' ? { hostKey: '111111' } : {});
      const before = suite.all(INPUT).length;
      await suite.choose(`05~${role}`, option);
      assert.deepEqual(suite.dials(), [], `${role}, option ${option}`);
      const dismiss = option === (role === 'host' ? '5' : '4');
      assert.equal(suite.all(INPUT).length, before + (dismiss ? 0 : 1), `${role}, option ${option}`);
      if (!dismiss) {
        assert.match(suite.last(INPUT).FeedbackId, new RegExp(`~0${{ 2: 1, 3: 3, 4: 4 }[option]}~opr$`));
      }
    }
    const suite = await run();
    await toConfirmation(suite, role === 'host' ? { hostKey: '111111' } : {});
    await suite.choose(`05~${role}`, '1');
    assert.equal(suite.dials().length, 1);
    assert.equal(/\.111111@/.test(suite.dials()[0]), role === 'host');
  }
});

test('legacy suite, classic: the host key of the last user is not dialled for the next one', async () => {
  const suite = await run();
  await toConfirmation(suite, { hostKey: '111111' });
  await toConfirmation(suite, { id: '987654321', passcode: '7777' });
  await suite.choose('05~participant', '1');
  assert.equal(suite.dials().length, 1);
  assert.match(suite.dials()[0], /^987654321\.7777/);
  assert.doesNotMatch(suite.dials()[0], /111111/);
});

test('legacy suite, new style: the role Participant drops the host key and shows it as empty', async () => {
  const suite = await run('new');
  await suite.open();
  await suite.text('01~opr', '123456789');
  await suite.text('03~opr', '4242');
  await suite.widget('Role', 'joinZoom~4-1-1~Style_New~Role~Host');
  await suite.text('04~opr', '111111');
  await suite.widget('Role', 'joinZoom~4-1-1~Style_New~Role~Participant');
  assert.match(suite.last('UserInterface Extensions Widget SetValue').Value, /^[- ]+$/);
  await suite.widget('HostKey~CallZoom');
  assert.equal(suite.dials().length, 1);
  assert.doesNotMatch(suite.dials()[0], /111111/);
});

test('legacy suite: passcode and host key are masked on the panel and in the prompts', async () => {
  const classic = await run();
  await toConfirmation(classic, { passcode: '4242', hostKey: '135791' });
  const shown = JSON.stringify([...classic.all(INPUT), ...classic.all('UserInterface Message Prompt Display')]);
  assert.doesNotMatch(shown, /4242|135791/);
  assert.match(classic.last(INPUT).Text, /123456789/, 'the host key prompt names the meeting');
  const modern = await run('new');
  await modern.open();
  await modern.text('03~opr', '4242');
  await modern.text('04~opr', '135791');
  assert.doesNotMatch(JSON.stringify(modern.all('UserInterface Extensions Widget SetValue')), /4242|135791/);
});

test('legacy suite: securityMode finds Zoom entries with a sip: prefix and of the configured address', async () => {
  const history = [
    { CallHistoryId: '1', CallbackNumber: 'sip:123456789.4242@zoomcrc.com' }, { CallHistoryId: '2', CallbackNumber: '123.4@zoom.example.test' },
    { CallHistoryId: '3', CallbackNumber: 'sip:room@example.test' }
  ];
  const suite = await run('classic', { securityMode: 'On', sipPattern: 'zoom.example.test' }, history);
  await suite.emit('CallDisconnect', {});
  assert.deepEqual(suite.all('CallHistory DeleteEntry').map((args) => args.CallHistoryId), ['1', '2']);
});

test('legacy suite: dualScreen Off switches dual screen off', async () => {
  const suite = await run('classic', { dualScreen: 'Off' });
  const dual = suite.lib.config.advancedZoomOptions.find((option) => String(option.value) === '308');
  dual.mode = true;
  await suite.lib.handleDualScreen();
  assert.equal(dual.mode, false);
});
