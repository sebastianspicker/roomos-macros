import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll } from './helpers.js';

const { createCapabilities } = await import('../../macros/shared/capabilities.js');

afterEach(cleanupAll);

test('ColorSaturation exists only on the Desk Pro profile', async () => {
  const path = 'Cameras Camera ColorSaturation Level';
  await boot({ profile: 'deskPro' });
  assert.equal(await createCapabilities().hasConfig(path), true);
  await boot({ profile: 'room55' });
  assert.equal(await createCapabilities().hasConfig(path), false);
  assert.equal(await createCapabilities().hasConfig('Cameras SpeakerTrack Mode'), true);
});

test('hasStatus and hasCommand follow the docs', async () => {
  await boot({ profile: 'deskPro' });
  const caps = createCapabilities();
  assert.equal(await caps.hasStatus('Audio Input USBC 1 Level'), true);
  assert.equal(await caps.hasStatus('Audio Volume'), true);
  assert.equal(await caps.hasStatus('Audio Nothing'), false);
  assert.equal(await caps.hasCommand('Audio Volume Set'), true);
  assert.equal(await caps.hasCommand('Audio Nothing'), false);
  assert.equal(await caps.hasCommand('Audio Nothing', { fallback: true }), false);
});

test('without xapi.doc a path counts when it can be read and a command gets the fallback', async () => {
  const { mock } = await boot({ profile: 'room55' });
  mock.doc = undefined;
  const caps = createCapabilities();
  assert.equal(await caps.hasConfig('Audio DefaultVolume'), true);
  assert.equal(await caps.hasConfig('Cameras Camera ColorSaturation Level'), false);
  assert.equal(await caps.hasStatus('Audio Volume'), true);
  assert.equal(await caps.hasStatus('Audio Nothing'), false);
  assert.equal(await caps.hasCommand('Audio Volume Set'), true);
  assert.equal(await caps.hasCommand('Audio Volume Set', { fallback: false }), false);
  assert.equal(await caps.hasCommand('Audio Volume Set', {}), true);
  assert.equal(await caps.valueSpace('Audio DefaultVolume'), undefined);
  assert.equal(mock.commands.length, 0, 'a command is never called to probe it');
});

test('a doc that rejects falls back to reading the path', async () => {
  const { mock } = await boot({ profile: 'room55' });
  mock.doc = () => Promise.reject(new Error('doc broke'));
  const caps = createCapabilities();
  assert.equal(await caps.hasConfig('UserInterface Language'), true);
  assert.equal(await caps.hasStatus('Audio Nothing'), false);
  assert.equal(await caps.hasCommand('Audio Volume Set'), false);
});

test('valueSpace: Literal and Integer, anything else is undefined', async () => {
  await boot({ profile: 'deskPro' });
  const caps = createCapabilities();
  const language = await caps.valueSpace('UserInterface Language');
  assert.equal(language.type, 'Literal');
  assert.ok(language.values.includes('German') && language.values.includes('English'));
  assert.deepEqual(await caps.valueSpace('Audio DefaultVolume'), { type: 'Integer', min: 0, max: 100 });
  assert.deepEqual(await caps.valueSpace('Cameras Camera ExposureCompensation Level'), { type: 'Integer', min: -3, max: 3 });
  assert.equal(await caps.valueSpace('Audio Nothing'), undefined);
  // a command doc has no ValueSpace
  assert.equal(await caps.valueSpace('Audio Volume SetToDefault'), undefined);
});

test('valueSpace: a String space and a broken doc are undefined', async () => {
  const { mock } = await boot({ docs: {
    'Configuration A String': { ValueSpace: { type: 'String' } },
    'Configuration A Bad': { ValueSpace: { type: 'Integer', Min: 'x', Max: '5' } }
  } });
  const caps = createCapabilities();
  assert.equal(await caps.valueSpace('A String'), undefined);
  assert.equal(await caps.valueSpace('A Bad'), undefined);
  assert.deepEqual(mock.unhandled, []);
});

test('productPlatform', async () => {
  await boot({ profile: 'room55' });
  assert.equal(await createCapabilities().productPlatform(), 'Room 55');
  await boot({ profile: 'deskPro' });
  assert.equal(await createCapabilities().productPlatform(), 'Desk Pro');
  const { mock } = await boot({ profile: 'deskPro' });
  mock.failStatus('SystemUnit ProductPlatform');
  assert.equal(await createCapabilities().productPlatform(), undefined);
});

test('the answers are cached per instance', async () => {
  const { mock } = await boot({ profile: 'deskPro' });
  const caps = createCapabilities();
  assert.equal(await caps.hasConfig('Cameras Camera ColorSaturation Level'), true);
  mock.doc = () => Promise.reject(new Error('doc gone'));
  assert.equal(await caps.hasConfig('Cameras Camera ColorSaturation Level'), true);
  // a new instance asks again: the doc is gone, the config is still readable
  assert.equal(await createCapabilities().hasConfig('Cameras Camera ColorSaturation Level'), true);
  mock.failConfigGet('Cameras Camera ColorSaturation Level');
  assert.equal(await createCapabilities().hasConfig('Cameras Camera ColorSaturation Level'), false);
});

test('a timeout or another error is not cached, a definitive answer is', async () => {
  const { mock } = await boot({ profile: 'deskPro' });
  const realDoc = mock.doc;
  const caps = createCapabilities();
  // doc and get both fail without saying that the path is missing
  mock.doc = () => Promise.reject(new Error('doc timed out'));
  mock.failConfigGet('Cameras Camera ColorSaturation Level');
  assert.equal(await caps.hasConfig('Cameras Camera ColorSaturation Level'), false);
  mock.doc = realDoc;
  assert.equal(await caps.hasConfig('Cameras Camera ColorSaturation Level'), true);
  // true is cached
  mock.doc = () => Promise.reject(new Error('doc timed out'));
  assert.equal(await caps.hasConfig('Cameras Camera ColorSaturation Level'), true);
  mock.doc = realDoc;
  // a path that does not exist is a definitive false
  assert.equal(await caps.hasStatus('Audio Nothing'), false);
  mock.doc = () => Promise.resolve({});
  assert.equal(await caps.hasStatus('Audio Nothing'), false);
});

test('hasCommand and valueSpace cache a missing path but not a timeout', async () => {
  const { mock } = await boot({ profile: 'deskPro' });
  const realDoc = mock.doc;
  const caps = createCapabilities();
  mock.doc = () => Promise.reject(new Error('doc timed out'));
  assert.equal(await caps.hasCommand('Audio Volume Set'), false);
  assert.equal(await caps.valueSpace('Audio DefaultVolume'), undefined);
  mock.doc = realDoc;
  assert.equal(await caps.hasCommand('Audio Volume Set'), true);
  assert.equal((await caps.valueSpace('Audio DefaultVolume')).type, 'Integer');
  assert.equal(await caps.hasCommand('Audio Nothing'), false);
  mock.doc = () => Promise.resolve({});
  assert.equal(await caps.hasCommand('Audio Nothing'), false);
});

test('productPlatform is cached only when it is a non-empty string', async () => {
  const { mock } = await boot({ profile: 'deskPro' });
  const caps = createCapabilities();
  mock.failStatus('SystemUnit ProductPlatform');
  assert.equal(await caps.productPlatform(), undefined);
  mock.clearFailures();
  assert.equal(await caps.productPlatform(), 'Desk Pro');
  mock.failStatus('SystemUnit ProductPlatform');
  assert.equal(await caps.productPlatform(), 'Desk Pro');
});

test('probeConfig, probeStatus and probeCommand say whether an answer is certain', async () => {
  const { mock } = await boot({ profile: 'deskPro' });
  const realDoc = mock.doc;
  const caps = createCapabilities();
  assert.deepEqual(await caps.probeConfig('Cameras Camera ColorSaturation Level'), { value: true, definitive: true });
  assert.deepEqual(await caps.probeStatus('Audio Nothing'), { value: false, definitive: true });
  assert.deepEqual(await caps.probeCommand('Audio Volume Set'), { value: true, definitive: true });
  // a timeout is a false that is not certain, and it is asked again next time
  mock.doc = () => Promise.reject(new Error('doc timed out'));
  mock.failConfigGet('Audio DefaultVolume');
  assert.deepEqual(await caps.probeConfig('Audio DefaultVolume'), { value: false, definitive: false });
  assert.deepEqual(await caps.probeCommand('Audio Volume Decrease'), { value: false, definitive: false });
  mock.doc = realDoc;
  assert.deepEqual(await caps.probeConfig('Audio DefaultVolume'), { value: true, definitive: true });
  // the plain questions give the same values
  assert.equal(await caps.hasConfig('Audio DefaultVolume'), true);
});

test('without xapi.doc an empty list ("No match") is not cached as a definitive false', async () => {
  const { mock } = await boot({ profile: 'room55' });
  mock.doc = undefined;
  const caps = createCapabilities();
  mock.failStatus('Peripherals ConnectedDevice', new Error('No match on address expression'));
  assert.deepEqual(await caps.probeStatus('Peripherals ConnectedDevice'), { value: false, definitive: false });
  mock.clearFailures();
  mock.setStatus('Peripherals ConnectedDevice', [{ ID: '1' }]);
  assert.equal(await caps.hasStatus('Peripherals ConnectedDevice'), true, 'asked again, not a stale false');
});

test('a value space whose first answer fails is asked once more; a device that never answers is not asked twice for every path', async () => {
  const { mock } = await boot({ profile: 'room55' });
  let calls = 0;
  mock.doc = () => (++calls === 1 ? Promise.reject(new Error('timed out')) : Promise.resolve({ ValueSpace: { type: 'Integer', Min: '0', Max: '9' } }));
  assert.deepEqual(await createCapabilities().valueSpace('Audio DefaultVolume'), { type: 'Integer', min: 0, max: 9 });
  assert.equal(calls, 2);
  calls = 0;
  mock.doc = () => { calls++; return Promise.reject(new Error('timed out')); };
  const caps = createCapabilities();
  for (const path of ['A', 'B', 'C']) assert.equal(await caps.valueSpace(path), undefined);
  assert.equal(calls, 4, 'only the first path is asked twice');
});
