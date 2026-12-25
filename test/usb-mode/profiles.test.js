import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avatarSettings, selfviewMonitorRole, captureConnector, validResolution, validateSetting } from '../../macros/usb-mode/profiles.js';

const out2 = (role, offset) => [['Video Output Connector 2 MonitorRole', role], ['Video Output Connector 2 Location HorizontalOffset', offset]];
const out3 = (role, offset) => [['Video Output Connector 3 MonitorRole', role], ['Video Output Connector 3 Location HorizontalOffset', offset]];

for (const profile of ['room55', 'plus']) {
  test(`avatarSettings ${profile}: single screen, correction on`, () => {
    assert.deepEqual(avatarSettings(profile, 'Single', true, true), out2('First', '0'));
    assert.deepEqual(avatarSettings(profile, 'Single', false, true), out2('Second', '1'));
  });

  test(`avatarSettings ${profile}: single screen, correction off`, () => {
    assert.deepEqual(avatarSettings(profile, 'Single', true, false), []);
    assert.deepEqual(avatarSettings(profile, 'Dual', true, true), []);
    assert.deepEqual(avatarSettings(profile, 'Single', false, false), out2('Second', '1'));
  });
}

test('avatarSettings pro: single screen', () => {
  assert.deepEqual(avatarSettings('pro', 'Single', true, true), [...out2('First', '-1'), ...out3('First', '-1')]);
  assert.deepEqual(avatarSettings('pro', 'Single', false, true), [...out2('Second', '0'), ...out3('Third', '1')]);
});

test('avatarSettings pro: dual and DualPresentationOnly', () => {
  for (const monitors of ['Dual', 'DualPresentationOnly']) {
    assert.deepEqual(avatarSettings('pro', monitors, true, true), out3('First', '0'));
    assert.deepEqual(avatarSettings('pro', monitors, false, true), out3('Third', '1'));
    assert.deepEqual(avatarSettings('pro', monitors, true, false), []);
  }
});

test('selfviewMonitorRole', () => {
  assert.equal(selfviewMonitorRole('room55', 'Room 55', 'Third'), 'Second');
  assert.equal(selfviewMonitorRole('pro', 'Codec Pro', 'Second'), 'Third');
  assert.equal(selfviewMonitorRole('pro', 'SX80', 'Second'), 'Second');
});

test('captureConnector: output 2, or output 3 on a Codec Pro unless the SX80 override says Second', () => {
  assert.equal(captureConnector('room55', 'Room 55', 'Third'), 2);
  assert.equal(captureConnector('plus', 'Room Kit', 'Third'), 2);
  assert.equal(captureConnector('pro', 'Codec Pro', 'Second'), 3);
  assert.equal(captureConnector('pro', 'SX80', 'Third'), 3);
  assert.equal(captureConnector('pro', 'SX80', 'Second'), 2);
});

test('validResolution: Auto or <width>_<height>_<rate>', () => {
  for (const value of ['Auto', '1920_1080_60', '3840_2160_30', '720_480_60', '1920_1080_120']) assert.equal(validResolution(value), true, value);
  for (const value of ['', 'auto', '1920x1080', '1920_1080', '19200_1080_60', '1920_1080_6', '1920_1080_60 ', undefined, null, 1080]) assert.equal(validResolution(value), false, String(value));
  assert.equal(validateSetting('Video Output Connector 2 Resolution', '1920_1080_60'), '1920_1080_60');
  assert.equal(validateSetting('Video Output Connector 3 Resolution', 'Auto'), 'Auto');
  assert.equal(validateSetting('Video Output Connector 2 Resolution', 'bogus'), undefined);
});
