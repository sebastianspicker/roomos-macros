//Cisco Room 55 profile: one camera, SpeakerTrack, no USB-C input, no ColorSaturation. APPROXIMATION of a RoomOS 11 device.
import { buildDevice } from './common.js';

//The video and audio outputs of a Room 55 Single as Cisco's USB Mode "Web Interface Setup Guide" sets it up for USB Mode
//(read by USB_Mode_Version_2; its tests start from these values)
export const ROOM55_SINGLE_OUTPUTS = {
  'Video Monitors': 'Single',
  'Video Output Connector 1 MonitorRole': 'First',
  'Video Output Connector 2 MonitorRole': 'First',
  'Video Output Connector 2 Location HorizontalOffset': '0',
  'Audio Output Line 1 Mode': 'Off',
  'Audio Output Line 1 OutputType': 'LocalOutput',
  'Audio Output HDMI 2 Mode': 'On',
  'Video Presentation DefaultSource': '2',
  'UserInterface Features HideAll': 'False',
  'Video Output HDMI Passthrough Allowed': 'False'
};

//audio: true adds the audio settings of audio.js (opt-in, so the other macros see the profile as before)
export function room55({ audio = false } = {}) {
  return buildDevice({
    name: 'room55',
    audio: audio ? 'room55' : undefined,
    platform: 'Room 55',
    productId: 'Cisco Webex Room 55',
    cameras: [{ model: 'Quad Camera', ptz: true }],
    speakerTrack: true,
    indexedCameraDocs: true,
    presets: [{ PresetId: '1', Name: 'Whole room', CameraId: '1' }],
    config: ROOM55_SINGLE_OUTPUTS
  });
}
