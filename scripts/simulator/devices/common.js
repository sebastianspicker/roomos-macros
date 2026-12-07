//Shared builder of the device profiles. ALL VALUES ARE APPROXIMATIONS of RoomOS 11 devices (typical values and value
//spaces), not dumps from real hardware; verify against a device before relying on a detail.
import { addAudio } from './audio.js';

const LANGUAGES = [
  'English', 'German', 'French', 'Spanish', 'Italian', 'Norwegian', 'Japanese', 'ChineseSimplified', 'ChineseTraditional',
  'Korean', 'Portuguese', 'PortugueseBrazilian', 'Russian', 'Swedish', 'Danish', 'Dutch', 'Finnish', 'Polish', 'Turkish', 'Catalan'
];

const literal = (...Value) => ({ ValueSpace: { type: 'Literal', Value } });
const integer = (Min, Max) => ({ ValueSpace: { type: 'Integer', Min: String(Min), Max: String(Max) } });
export { literal, integer };

const enumOf = (values) => (v) => typeof v === 'string' && values.includes(v);
const intRange = (min, max) => (v) =>
  (typeof v === 'number' ? Number.isInteger(v) : typeof v === 'string' && /^-?\d+$/.test(v)) && Number(v) >= min && Number(v) <= max;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

//Config validators derived from the value spaces of the 'Configuration ...' docs, as createMock({ extraConfigSchema })
//entries. A doc path of the un-indexed form 'Cameras Camera X' (a device with one camera) also accepts 'Cameras Camera 1 X'.
export function schemaFromDocs(docs) {
  const schema = [];
  for (const [path, doc] of Object.entries(docs)) {
    if (!path.startsWith('Configuration ')) continue;
    const name = path.slice('Configuration '.length);
    const pattern = new RegExp(`^${escapeRegex(name).replace(/^Cameras Camera /, 'Cameras Camera( \\d+)? ')}$`, 'i');
    const space = doc?.ValueSpace;
    if (space?.type === 'Literal') schema.push([pattern, enumOf(space.Value)]);
    else if (space?.type === 'Integer') schema.push([pattern, intRange(Number(space.Min), Number(space.Max))]);
    else if (space?.type === 'String') schema.push([pattern, (v) => typeof v === 'string']);
  }
  return schema;
}

//options: name, platform, productId, cameras: [{ model, ptz }], speakerTrack, usbcInput, indexedCameraDocs,
//colorSaturation, touchPanel, audio ('room55' | 'deskPro' | 'boardPro' | 'codecPro': the audio settings of audio.js),
//config: further configuration values of the device
export function buildDevice({
  name, platform, productId, cameras, speakerTrack = false, usbcInput = false, indexedCameraDocs = false,
  colorSaturation = false, presets = [], audio, config: deviceConfig = {}
}) {
  const config = {
    'UserInterface Language': 'English',
    'Audio DefaultVolume': '50',
    'Standby Control': 'On',
    'Standby Delay': '10',
    'Video Selfview Default Mode': 'Off',
    'Video Selfview Default FullscreenMode': 'Off',
    'Video Selfview Default OnMonitorRole': 'First',
    'Video Selfview Default PIPPosition': 'UpperRight',
    'Conference DoNotDisturb DefaultTimeout': '60',
    ...deviceConfig
  };
  const status = {
    'SystemUnit ProductPlatform': platform,
    'SystemUnit ProductId': productId,
    'SystemUnit Software Version': '11.28.1.2 d1f9a4c7a1e',
    'SystemUnit State NumberOfActiveCalls': '0',
    'Audio Volume': '50',
    'Audio Microphones Mute': 'Off',
    'Standby State': 'Off',
    'Video Selfview Mode': 'Off',
    'Video Selfview FullscreenMode': 'Off',
    'Video Selfview OnMonitorRole': 'First',
    'Video Selfview PIPPosition': 'UpperRight',
    'Video Input MainVideoSource': '1',
    'Video Input MainVideoMute': 'Off',
    'Conference DoNotDisturb': 'Inactive',
    'RoomAnalytics PeoplePresence': 'No',
    'Peripherals ConnectedDevice': [
      { ID: 'touch-1', Type: 'TouchPanel', Name: 'Cisco Touch 10', Status: 'Connected', SoftwareInfo: '11.28.1.2', HardwareInfo: '' }
    ],
    'Diagnostics Message': []
  };
  const docs = {
    'Configuration UserInterface Language': literal(...LANGUAGES),
    'Configuration Audio DefaultVolume': integer(0, 100),
    'Configuration Standby Control': literal('On', 'Off'),
    'Configuration Standby Delay': integer(1, 480),
    'Configuration Video Selfview Default Mode': literal('On', 'Off', 'Current'),
    'Configuration Video Selfview Default FullscreenMode': literal('On', 'Off', 'Current'),
    'Configuration Video Selfview Default PIPPosition': literal('Current', 'UpperLeft', 'UpperCenter', 'UpperRight', 'CenterLeft', 'CenterRight', 'LowerLeft', 'LowerRight'),
    'Configuration Conference DoNotDisturb DefaultTimeout': integer(1, 1440),
    'Status Audio Volume': integer(0, 100),
    'Command Audio Volume Set': { Level: integer(0, 100) },
    'Command Audio Volume SetToDefault': {}
  };
  cameras.forEach((camera, i) => {
    const n = i + 1;
    status[`Cameras Camera ${n} Connected`] = 'True';
    status[`Cameras Camera ${n} Model`] = camera.model;
    status[`Cameras Camera ${n} Manufacturer`] = 'Cisco';
    if (camera.ptz) {
      for (const axis of ['Pan', 'Tilt', 'Zoom', 'Focus']) status[`Cameras Camera ${n} Position ${axis}`] = '0';
    }
    if (indexedCameraDocs) {
      //APPROXIMATION: the Room series names the brightness level DefaultLevel (Cisco documentation of the Room 55)
      docs[`Configuration Cameras Camera ${n} Brightness DefaultLevel`] = integer(1, 31);
      docs[`Configuration Cameras Camera ${n} Brightness Mode`] = literal('Auto', 'Manual');
      config[`Cameras Camera ${n} Brightness DefaultLevel`] = 1;
      config[`Cameras Camera ${n} Brightness Mode`] = 'Auto';
      //APPROXIMATION of the image settings of a Room-series camera (the paths Image_Tuning finds; ranges as documented for RoomOS 11)
      docs[`Configuration Cameras Camera ${n} Whitebalance Level`] = integer(1, 16);
      docs[`Configuration Cameras Camera ${n} Whitebalance Mode`] = literal('Auto', 'Manual');
      docs[`Configuration Cameras Camera ${n} Gamma Level`] = integer(0, 7);
      docs[`Configuration Cameras Camera ${n} Gamma Mode`] = literal('Auto', 'Manual');
      docs[`Configuration Cameras Camera ${n} Backlight DefaultMode`] = literal('Off', 'On');
      config[`Cameras Camera ${n} Whitebalance Level`] = 1;
      config[`Cameras Camera ${n} Whitebalance Mode`] = 'Auto';
      config[`Cameras Camera ${n} Gamma Level`] = 0;
      config[`Cameras Camera ${n} Gamma Mode`] = 'Auto';
      config[`Cameras Camera ${n} Backlight DefaultMode`] = 'Off';
    }
  });
  if (!indexedCameraDocs && colorSaturation) {
    //Devices with a single camera document these without an index. APPROXIMATION after the Instacam sample: saturation -20 (black
    //and white) to 20, 0 is normal; exposure -3 to 3
    docs['Configuration Cameras Camera ColorSaturation Level'] = integer(-20, 20);
    docs['Configuration Cameras Camera ExposureCompensation Level'] = integer(-3, 3);
    config['Cameras Camera ColorSaturation Level'] = 0;
    config['Cameras Camera ExposureCompensation Level'] = 0;
  }
  if (speakerTrack) {
    status['Cameras SpeakerTrack Availability'] = 'Available';
    status['Cameras SpeakerTrack Status'] = 'Inactive';
    config['Cameras SpeakerTrack Mode'] = 'Auto';
    docs['Configuration Cameras SpeakerTrack Mode'] = literal('Auto', 'Off');
  }
  if (usbcInput) {
    status['Audio Input USBC 1 Level'] = 0;
    status['Video Input Connector 3 Type'] = 'USB-C';
    status['Video Input Connector 3 SignalState'] = 'OK';
    docs['Status Audio Input USBC 1 Level'] = integer(0, 70);
  }
  if (audio) addAudio(audio, config, status, docs);
  return {
    name,
    config,
    status,
    docs,
    configSchema: schemaFromDocs(docs),
    cameraPresets: presets.map((preset) => ({ ...preset }))
  };
}
