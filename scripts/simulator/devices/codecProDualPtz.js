//Cisco Codec Pro with two PTZ cameras (indexed camera docs) and SpeakerTrack. APPROXIMATION of a RoomOS 11 device.
import { buildDevice } from './common.js';

//The video outputs of a Codec Pro with one monitor (three connectors), as the USB Mode tests of the pro profile configure it.
//APPROXIMATION: no setup guide of Cisco's USB Mode package covers the Codec Pro
export const CODEC_PRO_OUTPUTS = {
  'Video Monitors': 'Single',
  'Video Output Connector 1 MonitorRole': 'First',
  'Video Output Connector 1 Location HorizontalOffset': '0',
  'Video Output Connector 2 MonitorRole': 'Second',
  'Video Output Connector 2 Location HorizontalOffset': '0',
  'Video Output Connector 3 MonitorRole': 'Second',
  'Video Output Connector 3 Location HorizontalOffset': '0',
  'Video Presentation DefaultSource': '2',
  'UserInterface Features HideAll': 'False'
};

//audio: true adds the audio settings of audio.js (opt-in, so the other macros see the profile as before)
export function codecProDualPtz({ audio = false } = {}) {
  return buildDevice({
    name: 'codecProDualPtz',
    audio: audio ? 'codecPro' : undefined,
    platform: 'Codec Pro',
    productId: 'Cisco Webex Codec Pro',
    cameras: [{ model: 'PTZ 4K Camera', ptz: true }, { model: 'PTZ 4K Camera', ptz: true }],
    speakerTrack: true,
    indexedCameraDocs: true,
    presets: [
      { PresetId: '1', Name: 'Podium', CameraId: '1' },
      { PresetId: '2', Name: 'Audience', CameraId: '2' }
    ],
    config: CODEC_PRO_OUTPUTS
  });
}
