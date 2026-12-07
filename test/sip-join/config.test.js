import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, tap, answer, dials, providers, warnings, infoLines, logsOf, messageOf, lastInput, DFN, PEXIP, NEVER, IN_DIAL, PANEL } from './helpers.js';
import { assertContract } from '../support/contract.js';

const rules = await import('../../macros/sip-join/rules.js');

afterEach(cleanupAll);

const withTemplate = (dialTemplate, extra = {}) => ({ ...NEVER, dialTemplate, ...extra });

test('the default configuration: a panel, no warning, no error, and no note about an unverified preset (DFN is verified)', async () => {
  const run = await boot();
  assert.ok(run.mock.panelXml.has(PANEL));
  assert.deepEqual(warnings(run.mock), []);
  assert.deepEqual(logsOf(run.mock, 'error'), []);
  assert.equal(infoLines(run.mock).filter((line) => /unverified/.test(line)).length, 0);
  assertContract(run.mock, { prefix: 'prjSIP_' });
  const entry = run.mock.getStore('SIP_Join_Storage')?.SIP_Join ?? {};
  assert.match(JSON.stringify(entry), /panelHash/);
});

test('a provider with verified: false is noted once in the log (info), never on the touch panel', async () => {
  const run = await boot({ overrides: providers(DFN, PEXIP) });
  const notes = infoLines(run.mock).filter((line) => /unverified/.test(line));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /pexip/);
  assert.deepEqual(warnings(run.mock), []);
  assert.equal(run.mock.panelXml.get(PANEL).includes('unverified'), false);
  await tap(run);
  assert.equal(JSON.stringify(run.mock.ui).includes('unverified'), false);
});

const BAD_TEMPLATES = [
  ['no {number}', 'abc@conf.dfn.de'],
  ['{number} twice', '{number}{number}@conf.dfn.de'],
  ['{pin} twice with ask required', '{number}{pin}{pin}@conf.dfn.de'],
  ['a forbidden character /', '{number}@conf.dfn.de/x'],
  ['a space', '{number}@conf dfn.de'],
  ['a semicolon', '{number};x@conf.dfn.de'],
  ['a colon (sip: scheme)', 'sip:{number}@conf.dfn.de'],
  ['a brace that is no placeholder', '{number}{x}@conf.dfn.de'],
  ['a placeholder in other case', '{Number}@conf.dfn.de'],
  ['a template inside a placeholder', '{{number}}@conf.dfn.de'],
  ['a host that starts with a hyphen', '{number}@-bad.example.com'],
  ['an empty label in the host', '{number}@bad..example.com'],
  ['an underscore in the host', '{number}@bad_host.example.com'],
  ['two @', '{number}@a.example.com@b.example.com'],
  ['no @', '{number}'],
  ['an empty user part', '@conf.dfn.de'],
  ['an empty host', '{number}@'],
  ['a placeholder in the host', '{number}@{number}.example.com'],
  ['a placeholder after the @', 'user@{number}.example.com'],
  ['a non-text', 42],
  ['too long', `{number}@${'a'.repeat(120)}.example.com`]
];

for (const [name, template] of BAD_TEMPLATES) {
  test(`an invalid dial template is rejected (${name}): the provider is skipped with a warning, the next one is kept`, async () => {
    const run = await boot({ overrides: providers(withTemplate(template, { id: 'bad', pin: { ...PEXIP.pin, ask: 'required' } }), NEVER) });
    const lines = warnings(run.mock);
    assert.equal(lines.filter((line) => /providers\[0\] is skipped/.test(line)).length, 1, lines.join('\n'));
    assert.equal(lines.length, 1);
    await tap(run);
    //the one valid provider is used directly
    assert.match(lastInput(run.mock).Title, /Plain/);
  });
}

test('no valid provider: no panel (an earlier one is removed), one extra warning, and nothing is dialled', async () => {
  const first = await boot();
  assert.ok(first.mock.panelXml.has(PANEL));
  const run = await boot({ overrides: providers(withTemplate('{number}@bad host'), { ...DFN, pin: { ask: 'sometimes' } }), panels: [{ PanelId: PANEL, xml: '<Extensions/>' }] });
  assert.equal(run.mock.panelXml.has(PANEL), false);
  assert.equal(warnings(run.mock).filter((line) => /No valid provider/.test(line)).length, 1);
  assert.equal(warnings(run.mock).length, 3);
  await tap(run);
  assert.deepEqual(dials(run.mock), []);
  assert.equal(run.mock.ui.length, 0);
});

test('providers that are no list: no panel, one warning', async () => {
  const run = await boot({ overrides: { providers: 'x' } });
  assert.equal(run.mock.panelXml.has(PANEL), false);
  assert.equal(warnings(run.mock).length, 2);
});

const BAD_PROVIDERS = [
  ['id with a space', { ...NEVER, id: 'a b' }],
  ['an empty name', { ...NEVER, name: ' ' }],
  ['verified as text', { ...NEVER, verified: 'yes' }],
  ['numberDigits min above max', { ...NEVER, numberDigits: { min: 9, max: 3 } }],
  ['numberDigits above 20', { ...NEVER, numberDigits: { min: 1, max: 21 } }],
  ['pin.ask unknown', { ...NEVER, pin: { ask: 'sometimes' } }],
  ['pin.digits missing', { ...PEXIP, pin: { ask: 'required', dtmfTemplate: '{pin}#', delaySeconds: 1 } }],
  ['dtmfTemplate with a letter', { ...PEXIP, pin: { ...PEXIP.pin, dtmfTemplate: 'A{pin}#' } }],
  ['dtmfTemplate with a comma', { ...PEXIP, pin: { ...PEXIP.pin, dtmfTemplate: '{pin},#' } }],
  ['dtmfTemplate without {pin}', { ...PEXIP, pin: { ...PEXIP.pin, dtmfTemplate: '1234#' } }],
  ['dtmfTemplate too long', { ...PEXIP, pin: { ...PEXIP.pin, dtmfTemplate: `${'1'.repeat(60)}{pin}` } }],
  ['delaySeconds above 60', { ...PEXIP, pin: { ...PEXIP.pin, delaySeconds: 61 } }],
  ['delaySeconds not whole', { ...PEXIP, pin: { ...PEXIP.pin, delaySeconds: 1.5 } }],
  ['a PIN that is used nowhere', { ...PEXIP, pin: { ...PEXIP.pin, dtmfTemplate: '' } }],
  ['{pin} in the dialTemplate with ask optional', { ...IN_DIAL, pin: { ...IN_DIAL.pin, ask: 'optional' } }],
  ['{pin} in the dialTemplate with ask never', { ...IN_DIAL, pin: { ask: 'never' } }],
  ['not an object', 'DFNconf']
];

for (const [name, bad] of BAD_PROVIDERS) {
  test(`an invalid provider is skipped with a warning (${name})`, async () => {
    const run = await boot({ overrides: providers(bad, { ...NEVER, id: 'ok' }) });
    assert.equal(warnings(run.mock).filter((line) => /providers\[0\] is skipped/.test(line)).length, 1, warnings(run.mock).join('\n'));
    await tap(run);
    assert.match(lastInput(run.mock).Title, /Plain/);
  });
}

test('a duplicate id is skipped', async () => {
  const run = await boot({ overrides: providers(NEVER, { ...PEXIP, id: NEVER.id }) });
  assert.equal(warnings(run.mock).filter((line) => /already/.test(line)).length, 1);
});

test('wrong values elsewhere fall back with a warning each', async () => {
  const run = await boot({ overrides: { location: 'Nowhere', icon: 'bad icon!', language: 'fr', texts: 'x', surprise: 1 } });
  const lines = warnings(run.mock);
  for (const key of ['location', 'icon', 'language', 'texts', 'surprise']) {
    assert.equal(lines.filter((line) => line.includes(key)).length, 1, key);
  }
  assert.ok(run.mock.panelXml.get(PANEL).includes('<Icon>Briefing</Icon>'));
  assert.ok(run.mock.panelXml.get(PANEL).includes('<Location>HomeScreen</Location>'));
  assert.deepEqual(run.mock.unhandled, []);
});

test('location and icon are used', async () => {
  const run = await boot({ overrides: { location: 'ControlPanel', icon: 'Handset' } });
  assert.ok(run.mock.panelXml.get(PANEL).includes('<Location>ControlPanel</Location>'));
  assert.ok(run.mock.panelXml.get(PANEL).includes('<Icon>Handset</Icon>'));
});

// --- Transport -------------------------------------------------------------------------------------------------------
const transport = [[/^SIP DefaultTransport$/, (v) => ['TCP', 'UDP', 'TLS', 'Auto'].includes(v)]];

test('SIP DefaultTransport UDP logs one warning; TCP, TLS, Auto and an unreadable setting do not', async () => {
  const udp = await boot({ config: { 'SIP DefaultTransport': 'UDP' }, extraConfigSchema: transport });
  const lines = warnings(udp.mock).filter((line) => /DefaultTransport/.test(line));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /TCP/);
  cleanupAll();
  for (const value of ['TCP', 'TLS', 'Auto']) {
    const run = await boot({ config: { 'SIP DefaultTransport': value }, extraConfigSchema: transport });
    assert.deepEqual(warnings(run.mock), [], value);
    cleanupAll();
  }
  const unknown = await boot();
  assert.deepEqual(warnings(unknown.mock), []);
  assert.deepEqual(logsOf(unknown.mock, 'error'), []);
});

// --- The pure rules --------------------------------------------------------------------------------------------------
test('rules: buildDialString replaces the placeholders once and checks the result', () => {
  const provider = { dialTemplate: '{number}*{pin}@bridge.example.org', numberDigits: { min: 4, max: 12 }, pin: { digits: { min: 4, max: 8 } } };
  assert.equal(rules.buildDialString(provider, '123456', '9999'), '123456*9999@bridge.example.org');
  for (const [number, pin] of [['12@x.de', '9999'], ['123456', '99{number}'], ['$&$&$&$&', '9999'], ['123456', '$`$`$`$`'], ['123456', ''], ['1234 56', '9999'], ['', '9999']]) {
    assert.equal(rules.buildDialString(provider, number, pin), undefined, `${number} ${pin}`);
  }
  assert.equal(rules.buildDialString({ ...provider, dialTemplate: '{number}@conf.dfn.de' }, '9791', ''), '9791@conf.dfn.de');
  //a template that is not valid gives no dial string even if an entry is valid
  assert.equal(rules.buildDialString({ ...provider, dialTemplate: '{number}@bad host' }, '9791', ''), undefined);
  assert.equal(rules.buildDialString({ ...provider, dialTemplate: '{number}@a.example.org@b.example.org' }, '9791', ''), undefined);
});

test('rules: buildDtmf', () => {
  const provider = { pin: { digits: { min: 4, max: 8 }, dtmfTemplate: '{pin}#' } };
  assert.equal(rules.buildDtmf(provider, '1234'), '1234#');
  assert.equal(rules.buildDtmf({ pin: { ...provider.pin, dtmfTemplate: '*{pin}#{pin}' } }, '1234'), '*1234#1234');
  assert.equal(rules.buildDtmf(provider, '12'), undefined);
  assert.equal(rules.buildDtmf(provider, '12#4'), undefined);
  assert.equal(rules.buildDtmf({ pin: { ...provider.pin, dtmfTemplate: '' } }, '1234'), undefined);
  assert.equal(messageOf({ args: [{ Message: 'x' }] }), 'x');
});

test('rules: the DFNconf form is the one of the DFN documentation (97912345@conf.dfn.de, test call 9791)', async () => {
  const run = await boot();
  await tap(run);
  await answer(run, 'number', '97912345');
  await answer(run, 'pin', '');
  await tap(run);
  assert.deepEqual(dials(run.mock), ['97912345@conf.dfn.de']);
});

test('an invalid clearCallHistory falls back to auto with a warning', async () => {
  const run = await boot({ overrides: { clearCallHistory: 'sometimes' } });
  assert.ok(warnings(run.mock).some((w) => w.includes('clearCallHistory')));
});

test('one warning per provider with {pin} in the dial template', async () => {
  const run = await boot({ overrides: providers(DFN, IN_DIAL, { ...IN_DIAL, id: 'second', name: 'Second' }) });
  const pinWarnings = warnings(run.mock).filter((w) => w.includes('{pin} in its dialTemplate'));
  assert.equal(pinWarnings.length, 2);
  assert.match(pinWarnings[0], /indial/);
});
