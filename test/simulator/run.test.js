import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMock } from '../../scripts/simulator/xapiMock.js';
import {
  restartMacro, cleanupAll, settle, widget, panelClicked, message, promptResponse, textInput, PROFILES
} from '../support/macro-harness.js';
import { contractChecks, assertNoPanelResave } from '../support/contract.js';
import { commonCommands } from '../../scripts/simulator/devices/commands.js';
import { schemaFromDocs } from '../../scripts/simulator/devices/common.js';
import { bootFixture as boot, fixtureSource, seen, FIXTURE_PANEL as PANEL } from '../support/fixture.js';

afterEach(cleanupAll);
after(cleanupAll);

// --- Boot, restart and profiles -------------------------------------------------------------------------------------
test('bootMacro: events from the helpers reach the macro and unhandled rejections are tracked', async () => {
  // The test runner fails a test on an unhandled rejection; it is muted here so the harness's own tracking can be seen
  const runnerListeners = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  try {
    await unhandledScenario();
  } finally {
    for (const listener of runnerListeners) process.on('unhandledRejection', listener);
  }
});

async function unhandledScenario() {
  const { mock } = await boot(`
    const on = (event, tag) => event.on((e) => globalThis.__fx.seen.push([tag, e]));
    on(xapi.Event.UserInterface.Extensions.Widget.Action, 'widget');
    on(xapi.Event.UserInterface.Extensions.Panel.Clicked, 'panel');
    on(xapi.Event.UserInterface.Message.TextInput.Response, 'text');
    on(xapi.Event.UserInterface.Message.Prompt.Response, 'prompt');
    on(xapi.Event.Message.Send, 'message');
    Promise.reject(new Error('lost'));
  `);
  widget(mock, 'w', 'clicked', '1');
  panelClicked(mock, 'p');
  textInput(mock, 'f', 'hi');
  promptResponse(mock, 'f2', '3');
  message(mock, 'm');
  assert.deepEqual(seen().map(([tag]) => tag), ['widget', 'panel', 'text', 'prompt', 'message']);
  assert.deepEqual(seen()[0][1], { WidgetId: 'w', Type: 'clicked', Value: '1' });
  await settle(mock);
  assert.equal(mock.unhandled.length, 1);
  assert.match(contractChecks(mock, {})[0], /unhandled rejection: lost/);
}

test('bootMacro: a macro that fails while loading rejects the boot', async () => {
  await assert.rejects(boot(`throw new Error('broken macro');`), /broken macro/);
});

test('restartMacro keeps storage, panels, config and status, and the second boot does not re-save the panel', async () => {
  const source = `
    const panels = await xapi.Command.UserInterface.Extensions.List();
    const exists = panels.Extensions?.Panel?.some((p) => p.PanelId === 'fx_panel');
    if (!exists) await xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: 'fx_panel' }, ${JSON.stringify(PANEL)});
    const { Macro } = await xapi.Command.Macros.Macro.Get({ Name: 'Fixture_Storage', Content: 'True' });
    globalThis.__fx.stored = Macro[0].Content;
    if (Macro[0].Content === 'first') await xapi.Command.Macros.Macro.Save({ Name: 'Fixture_Storage' }, 'second');
  `;
  const first = await boot(source, { macros: { Fixture_Storage: 'first' } });
  assert.equal(globalThis.__fx.stored, 'first');
  await first.mock.config.set('Audio DefaultVolume', 33);
  first.mock.setStatus('Audio Volume', 12);
  await first.clock.advance(5000);
  const second = await restartMacro(first, { source: fixtureSource(source) });
  assert.equal(globalThis.__fx.stored, 'second');
  assert.equal(second.mock.getConfig('Audio DefaultVolume'), 33);
  assert.equal(second.mock.getStatus('Audio Volume'), 12);
  assert.equal(second.clock.now, first.clock.now);
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0);
  assertNoPanelResave(first.mock, second.mock);
});

for (const name of Object.keys(PROFILES)) {
  test(`profile ${name}: boots with the expected status and validated config`, async () => {
    const { mock } = await boot(``, { profile: name });
    assert.equal(mock.getStatus('UserInterface Language'), undefined);
    assert.equal(mock.getConfig('UserInterface Language'), 'English');
    assert.equal(mock.getStatus('SystemUnit State NumberOfActiveCalls'), '0');
    assert.equal(mock.getStatus('RoomAnalytics PeoplePresence'), 'No');
    assert.deepEqual(mock.getStatus('Diagnostics Message'), []);
    assert.equal(mock.getStatus('Peripherals ConnectedDevice')[0].Type, 'TouchPanel');
    assert.equal(mock.getStatus('Cameras Camera 1 Connected'), 'True');
    const languages = (await mock.doc('Configuration UserInterface Language')).ValueSpace.Value;
    for (const language of ['English', 'German', 'French', 'Spanish', 'Italian', 'Norwegian', 'Japanese', 'ChineseSimplified']) {
      assert.ok(languages.includes(language), language);
    }
    await mock.config.set('UserInterface Language', 'German');
    await assert.rejects(mock.config.set('UserInterface Language', 'Klingon'), /Invalid value/);
    await mock.config.set('Audio DefaultVolume', 40);
    await assert.rejects(mock.config.set('Audio DefaultVolume', 101), /Invalid value/);
    assert.equal((await mock.doc('Status Audio Volume')).ValueSpace.Max, '100');
  });
}

test('profiles differ where the hardware does', async () => {
  const room = PROFILES.room55();
  const desk = PROFILES.deskPro();
  const codec = PROFILES.codecProDualPtz();
  const board = PROFILES.boardPro();
  assert.equal(room.status['Cameras SpeakerTrack Availability'], 'Available');
  assert.equal('Audio Input USBC 1 Level' in room.status, false);
  assert.equal(Object.keys(room.docs).some((k) => k.includes('ColorSaturation')), false);
  assert.ok('Configuration Cameras Camera ColorSaturation Level' in desk.docs);
  assert.ok('Configuration Cameras Camera ExposureCompensation Level' in desk.docs);
  assert.equal(desk.status['Audio Input USBC 1 Level'], 0);
  assert.ok('Configuration Cameras Camera 1 Brightness DefaultLevel' in codec.docs);
  assert.ok('Configuration Cameras Camera 2 Brightness DefaultLevel' in codec.docs);
  assert.equal(codec.status['Cameras Camera 2 Connected'], 'True');
  assert.equal(codec.cameraPresets.length, 2);
  assert.equal(Object.keys(board.status).some((k) => k.endsWith('Position Pan')), false);
  // un-indexed docs accept both forms of the path
  const mock = createMock({ extraConfigSchema: desk.configSchema });
  await mock.config.set('Cameras Camera ColorSaturation Level', 10);
  await mock.config.set('Cameras Camera 1 ColorSaturation Level', 10);
  await assert.rejects(mock.config.set('Cameras Camera ColorSaturation Level', 200), /Invalid value/);
});

test('schemaFromDocs derives validators from the value spaces', () => {
  const schema = schemaFromDocs({
    'Configuration A B': { ValueSpace: { type: 'Literal', Value: ['On', 'Off'] } },
    'Configuration A C': { ValueSpace: { type: 'Integer', Min: '1', Max: '5' } },
    'Configuration A D': { ValueSpace: { type: 'String' } },
    'Status A E': { ValueSpace: { type: 'Integer', Min: '1', Max: '5' } }
  });
  assert.equal(schema.length, 3);
  const check = (name, value) => schema.find(([re]) => re.test(name))[1](value);
  assert.equal(check('A B', 'On'), true);
  assert.equal(check('A B', 'Maybe'), false);
  assert.equal(check('A C', '5'), true);
  assert.equal(check('A C', 6), false);
  assert.equal(check('A D', 'anything'), true);
});

test('commonCommands returns a fresh object and does not touch the global KNOWN_COMMANDS', async () => {
  const { KNOWN_COMMANDS } = await import('../../scripts/simulator/xapiMock.js');
  assert.notEqual(commonCommands(), commonCommands());
  assert.equal(KNOWN_COMMANDS.has('audio volume set'), false);
});
