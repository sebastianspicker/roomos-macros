import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boot, cleanup, until, quiesce, settle, click, hasCommand, outputs, selfview, selfviewSets,
  MACRO_NAME, STORAGE_MACRO, LEGACY_STORAGE, MEMORY_TEMPLATE
} from './harness.js';

// Runs the same scenario on the unmodified 2-2-12 macro and on the current one and compares the
// device configuration they leave behind, for every USB mode profile.
after(cleanup);

const OLD_MACRO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'USB_Mode_Version_2.v2-2-12.js');
const T = { timeout: 30000 };

const FIXTURES = {
  'Room 55 single screen': {
    platform: 'Room 55',
    config: {
      'Video Monitors': 'Single', ...outputs(2), 'Audio Output Line 1 Mode': 'Off', 'Audio Output Line 1 OutputType': 'LocalOutput',
      'Audio Output HDMI 2 Mode': 'On'
    }
  },
  'Room Kit single screen': {
    platform: 'Room Kit',
    config: {
      'Video Monitors': 'Single', ...outputs(2), 'Audio Microphones AGC': 'On',
      'Audio Output Line 1 Mode': 'Off', 'Audio Output Line 1 OutputType': 'LocalOutput'
    }
  },
  'Room Kit dual screen': {
    platform: 'Room Kit',
    keepsOffset2: true,
    config: {
      'Video Monitors': 'Dual', ...outputs(2), 'Audio Microphones AGC': 'On',
      'Audio Output Line 1 Mode': 'Off', 'Audio Output Line 1 OutputType': 'LocalOutput'
    }
  },
  'Codec Pro single screen': {
    platform: 'Codec Pro',
    config: { 'Video Monitors': 'Single', ...outputs(3) }
  },
  'Codec Pro dual screen': {
    platform: 'Codec Pro',
    config: { 'Video Monitors': 'Dual', ...outputs(3) }
  },
  'SX80 dual screen': {
    platform: 'SX80',
    config: { 'Video Monitors': 'DualPresentationOnly', ...outputs(3) }
  }
};

// Intentional 2-5-0 differences, left out of the comparison with 2-2-12 and asserted separately below:
// - the Room 55 turns its HDMI 2 audio off while USB mode is on (the Inogeni mixes HDMI audio into its USB microphone)
// - the first-time setup shares no presentation (2-2-12 starts one and stops it again)
// - the saved defaults also hold userInterface_HideAll (2-4-0), audioOutHdmi_2 (Room 55), doNotDisturb and micMute
// The strict mock accepts the commands that only 2-2-12 uses (Macros Runtime Restart, Macro Deactivate, Panel Remove),
// see KNOWN_COMMANDS in scripts/simulator/xapiMock.js
const HDMI_2_MODE = 'Audio Output HDMI 2 Mode';
const OFFSET_2 = 'Video Output Connector 2 Location HorizontalOffset';

function snapshot(mock, keys) {
  return Object.fromEntries([...keys].filter((key) => key !== HDMI_2_MODE).sort().map((key) => [key, mock.getConfig(key)]));
}

const hdmi2 = (mock) => mock.getConfig(HDMI_2_MODE);

// First-time setup, then a fresh boot that enables and disables USB mode
async function runScenario(file, fixture) {
  const usbState = (mock) => mock.getStore(file ? LEGACY_STORAGE : STORAGE_MACRO)?.[MACRO_NAME]?.usbMode_Status?.state;
  const base = {
    file,
    config: { ...fixture.config, 'Video Presentation DefaultSource': '2', 'UserInterface Features HideAll': 'False' },
    status: { 'SystemUnit ProductPlatform': fixture.platform, ...selfview },
    // 2-2-12 expects the shared Memory_Storage to exist, the current macro creates its own USB_Mode_Storage
    macros: file ? { [LEGACY_STORAGE]: MEMORY_TEMPLATE } : undefined
  };
  const setup = await boot(base);
  // Both versions clear the setup alert when the setup has finished (2-2-12 then restarts the runtime)
  await until(() => hasCommand(setup, 'userinterface message alert clear'), { message: 'first-time setup finished' });
  await quiesce(setup);
  const keys = new Set([...Object.keys(base.config), ...setup.configLog.map((e) => e.path)]);
  const afterSetup = snapshot(setup, keys);
  const setupPresentationStarts = setup.commandsOf('presentation start').length;
  const hdmi2AfterSetup = hdmi2(setup);
  // 2-2-12 keeps its data in the shared Memory_Storage, the current macro in its own USB_Mode_Storage
  const savedDefaults = setup.getStore(file ? LEGACY_STORAGE : STORAGE_MACRO)[MACRO_NAME].usbMode_Defaults.defaults.saved_Defaults;

  const mock = await boot({
    ...base,
    config: hdmi2AfterSetup === undefined ? afterSetup : { ...afterSetup, [HDMI_2_MODE]: hdmi2AfterSetup },
    // All macros of the setup, so each version finds its own storage
    macros: Object.fromEntries(setup.macros)
  });
  await settle(mock);
  click(mock, 'prjUSB_widget_disabled');
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  const usbOn = snapshot(mock, keys);
  const hdmi2UsbOn = hdmi2(mock);
  const usbOnSelfview = selfviewSets(mock).at(-1);

  click(mock, 'prjUSB_widget_enabled');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  return {
    afterSetup, savedDefaults, setupPresentationStarts, usbOn, usbOnSelfview, usbOff: snapshot(mock, keys), usbOffSelfview: selfviewSets(mock).at(-1),
    hdmi2: { afterSetup: hdmi2AfterSetup, usbOn: hdmi2UsbOn, usbOff: hdmi2(mock) }
  };
}

for (const [name, fixture] of Object.entries(FIXTURES)) {
  test(`parity with 2-2-12: ${name}`, T, async () => {
    const before = await runScenario(OLD_MACRO, fixture);
    const now = await runScenario(undefined, fixture);
    const { userInterface_HideAll: hideAll, audioOutHdmi_2: savedHdmi2, doNotDisturb, micMute, ...savedDefaults } = now.savedDefaults;
    assert.equal(hideAll, 'False', 'saved HideAll');
    assert.equal(doNotDisturb, 'Inactive', 'saved Do Not Disturb');
    assert.equal(micMute, 'Off', 'saved microphone mute');
    assert.equal(now.setupPresentationStarts, 0, 'first-time setup starts no presentation');
    if (fixture.config[HDMI_2_MODE] !== undefined) {
      assert.deepEqual(savedHdmi2, { mode: fixture.config[HDMI_2_MODE] }, 'saved HDMI 2 audio mode');
      assert.deepEqual(now.hdmi2, { afterSetup: 'On', usbOn: 'Off', usbOff: 'On' }, 'HDMI 2 audio off only while USB mode is on');
    }
    if (fixture.keepsOffset2) {
      //Intentional since 2-7-0: outside USB mode output 2 keeps the room's own offset, 2-2-12 overwrites it at every start
      const own = fixture.config[OFFSET_2];
      assert.deepEqual([savedDefaults.hzOffset_2, now.afterSetup[OFFSET_2], now.usbOff[OFFSET_2]], [own, own, own], 'the offset of output 2 is kept');
      before.savedDefaults.hzOffset_2 = before.afterSetup[OFFSET_2] = before.usbOff[OFFSET_2] = own;
    }
    assert.deepEqual(savedDefaults, before.savedDefaults, 'saved defaults');
    assert.deepEqual(now.afterSetup, before.afterSetup, 'configuration after first-time setup');
    assert.deepEqual(now.usbOn, before.usbOn, 'configuration while USB mode is on');
    assert.deepEqual(now.usbOnSelfview, before.usbOnSelfview, 'selfview while USB mode is on');
    assert.deepEqual(now.usbOff, before.usbOff, 'configuration after USB mode is off');
    assert.deepEqual(now.usbOffSelfview, before.usbOffSelfview, 'selfview after USB mode is off');
  });
}
