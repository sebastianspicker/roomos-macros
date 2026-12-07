//Section B: configuration and status reads
import xapi from 'xapi';
import { shape, pick, scrub, attempt, failed, show, panelSummary } from '../shared/probe.js';
import { ask, askConfig, askStatus, askConfigTree, askEach, get, status, LONG_MS } from './context.js';

export async function askCameras() {
  await askStatus('Cameras Camera');
  await askStatus('Cameras SpeakerTrack');
  await askStatus('Video Input MainVideoSource');
  await askStatus('Video Input Source');
  await ask('Config Video Input Connector <n> CameraControl CameraId (n = 1..8, existing ones)', async q => {
    const result = {};
    for (let n = 1; n <= 8; n++) {
      const r = await attempt(() => get(`Video Input Connector ${n} CameraControl CameraId`));
      if (r.timeout) {
        result[n] = '<timeout>';
      } else if (r.error === undefined) {
        result[n] = r.value;
      }
    }
    q.answered = Object.keys(result).length > 0;
    return result;
  }, LONG_MS);
  await ask('Command Camera Preset List', () => xapi.command('Camera Preset List'));
}

//Also asked with DefaultLevel and DefaultMode at the end of section G (round2.js), so the ids of section B stay as they are
export const IMAGE_SETTINGS = ['ColorSaturation', 'ExposureCompensation', 'Brightness', 'Whitebalance', 'Gamma', 'Backlight', 'Focus'];

export async function askImageTuning() {
  await askConfigTree('Cameras Camera');
  for (const name of IMAGE_SETTINGS) {
    const paths = [];
    for (const index of ['', ' 1']) {
      for (const suffix of ['', ' Level', ' Mode']) {
        paths.push(`Configuration Cameras Camera${index} ${name}${suffix}`);
      }
    }
    await askEach(`doc Configuration Cameras Camera[ 1] ${name}[ Level| Mode]`, paths, path => xapi.doc(path));
  }
}

const SETTINGS_PRO_PATHS = [
  'Standby Halfwake Mode',
  'RoomCleanup AutoRun ContentType WebData',
  'WebEngine RemoteDebugging',
  'Audio Input USBC 1 Level',
  'Audio Ultrasound MaxVolume',
  'Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo',
  'UserInterface Features HideAll',
  'Audio Microphones Mute Enabled',
  'UserInterface Language'
];

export async function askSettingsPro() {
  for (const path of SETTINGS_PRO_PATHS) {
    await askConfig(path);
  }
}

export async function askTime() {
  await askStatus('Time SystemTime');
  await askConfig('Time Zone');
  await askConfig('Time TimeFormat');
  await ask('Date (toString, toISOString, getTimezoneOffset, now)', () => ({
    toString: new Date().toString(),
    toISOString: new Date().toISOString(),
    timezoneOffset: new Date().getTimezoneOffset(),
    now: Date.now()
  }));
  await ask('Date.now() minus Status Time SystemTime (seconds)', async () => {
    const systemTime = await status('Time SystemTime');
    const parsed = Date.parse(systemTime);
    return { systemTime, parsedMs: Number.isNaN(parsed) ? null : parsed, seconds: Number.isNaN(parsed) ? null : (Date.now() - parsed) / 1000 };
  });
  await ask('getTimezoneOffset on 2026-03-29 12:00 (DST data?)', () => new Date(2026, 2, 29, 12).getTimezoneOffset());
}

export async function askMeetings() {
  await ask('Command Bookings List {DayOffset: 0, Days: 1} (shape)', async () => {
    const withArgs = await attempt(async () => shape(await xapi.command('Bookings List', { DayOffset: 0, Days: 1 })));
    if (!failed(withArgs)) {
      return { withArguments: withArgs.value };
    }
    const without = await attempt(async () => shape(await xapi.command('Bookings List')));
    return { withArguments: show(withArgs), withoutArguments: show(without) };
  }, LONG_MS);
  await ask('Status Bookings (shape)', async () => shape(await status('Bookings')));
  await askStatus('RoomAnalytics');
  await askConfigTree('RoomAnalytics');
}

//Type, Status, Name (peripherals) or Type, Level, Description (diagnostics) of each entry
function describeEntries(value, fields) {
  const list = Array.isArray(value) ? value : (value && typeof value === 'object' ? [value] : []);
  return list.map(item => Object.fromEntries(fields.map(field => [field, item[field] === undefined ? null : scrub(item[field])])));
}

export async function askHealth() {
  await ask('Status Peripherals ConnectedDevice (shape, Type/Status/Name)', async () => {
    const value = await status('Peripherals ConnectedDevice');
    return { shape: shape(value), devices: describeEntries(value, ['Type', 'Status', 'Name']) };
  });
  await ask('Status Diagnostics Message (Type, Level, Description)', async () => describeEntries(await status('Diagnostics Message'), ['Type', 'Level', 'Description']));
  await askStatus('SystemUnit Uptime');
  await askStatus('SystemUnit Software');
  await askStatus('SystemUnit ProductPlatform');
  await askStatus('SystemUnit ProductId');
  await ask('Status SIP Registration (Status, Reason)', async () => pick(await status('SIP Registration'), ['Status', 'Reason']));
  await ask('Status Webex (Status, Reason)', async () => pick(await status('Webex'), ['Status', 'Reason']));
  await askConfigTree('HttpClient');
  await askConfigTree('UserInterface Features Call');
}

//Name, Active and the number of characters of each macro; the content itself is never logged
export async function askMacros() {
  const names = await ask('Command Macros Macro Get (Name, Active)', async () => {
    const result = await xapi.command('Macros Macro Get');
    return [].concat((result && result.Macro) || []).map(macro => ({ Name: macro.Name, Active: macro.Active }));
  });
  if (!names) {
    return;
  }
  await ask('Command Macros Macro Get Content (length only)', async () => {
    const items = [];
    let total = 0;
    for (const { Name } of names) {
      const r = await attempt(() => xapi.command('Macros Macro Get', { Name, Content: 'True' }));
      if (failed(r)) {
        items.push({ name: Name, length: show(r) });
        continue;
      }
      const macro = [].concat((r.value && r.value.Macro) || [])[0];
      const length = macro && typeof macro.Content === 'string' ? macro.Content.length : null;
      total += length || 0;
      items.push({ name: Name, length });
    }
    return { macros: items, totalCharacters: total };
  }, LONG_MS);
}

//PanelId, Name, Location and Type of each panel, no XML
export async function askPanels() {
  await ask('Command UserInterface Extensions List (PanelId, Name, Location, Type)', async () => {
    return panelSummary(await xapi.command('UserInterface Extensions List'));
  });
}
