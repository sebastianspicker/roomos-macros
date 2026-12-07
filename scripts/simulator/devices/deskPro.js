//Cisco Desk Pro profile: one fixed camera documented without an index (ColorSaturation, ExposureCompensation), USB-C
//audio input. APPROXIMATION of a RoomOS 11 device.
import { buildDevice } from './common.js';

//audio: true adds the audio settings of audio.js (opt-in, so the other macros see the profile as before)
export function deskPro({ audio = false } = {}) {
  return buildDevice({
    name: 'deskPro',
    audio: audio ? 'deskPro' : undefined,
    platform: 'Desk Pro',
    productId: 'Cisco Webex Desk Pro',
    cameras: [{ model: 'Integrated Camera', ptz: false }],
    speakerTrack: false,
    usbcInput: true,
    colorSaturation: true
  });
}
