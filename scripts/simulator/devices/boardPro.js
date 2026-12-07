//Cisco Board Pro profile: integrated camera without PTZ, documented without an index like the Desk Pro (ColorSaturation,
//ExposureCompensation). APPROXIMATION of a RoomOS 11 device.
import { buildDevice } from './common.js';

//audio: true adds the audio settings of audio.js (opt-in, so the other macros see the profile as before)
export function boardPro({ audio = false } = {}) {
  return buildDevice({
    name: 'boardPro',
    audio: audio ? 'boardPro' : undefined,
    platform: 'Board Pro',
    productId: 'Cisco Webex Board Pro 75',
    cameras: [{ model: 'Integrated Camera', ptz: false }],
    speakerTrack: false,
    usbcInput: true,
    colorSaturation: true
  });
}
