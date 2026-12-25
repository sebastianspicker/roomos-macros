//Configuration that is edited on the device
//[Call_Guard Configuration Start]************************/
export const config = {
  // The destinations that may be called (empty = Call_Guard is inactive and does nothing). Each entry is one of:
  //   a domain:        'zoomcrc.com' matches user@zoomcrc.com and user@x.zoomcrc.com; '.zoomcrc.com' (leading dot) only subdomains
  //   an exact number: '+493413355' (spaces, hyphens and brackets are ignored; write the number as the device shows it: with + or 00)
  //   a number prefix: 'prefix:+49341' (every number that starts with it)
  //   an IPv4 address: '10.1.2.3' matches that address only
  // A SIP address (user@host) is judged by its host only, a number without @ only by the number entries. A domain needs a dot and
  // must be plain ASCII (an international name in punycode: xn--...). An address that is not clear (more than one @, a maddr
  // parameter, another scheme than sip, sips, h323 or tel, an IPv6 address) is never allowed.
  // Zoom X (Telekom) shows a zoomcrc.com call as ...@lej.zmeu.us: list both, ['zoomcrc.com', 'zmeu.us']
  allow: [],

  // Exact numbers that are never blocked (a bare number only, no @ and no host). Extend it per country, for example '911' or '999',
  // and for an outside line: '112' does not cover '0112' or '00112'. 112 and 110 stay allowed whatever is listed here; [] means none
  alwaysAllow: ['112', '110'],

  // true: incoming calls from remotes that are not allowed are rejected (or hung up) too
  blockIncoming: false,

  // An outgoing call is decided as soon as its remote number is known. When it is not known after numberWaitMs milliseconds
  // (500 to 30000), or when the call connects without one, unknownAction applies: 'allow' (a warning is logged) or 'disconnect'.
  // WARNING: with 'disconnect' an emergency call whose number the device never reports would be hung up
  numberWaitMs: 5000,
  unknownAction: 'allow',

  // A button that allows every call for a limited time after a PIN. Without a valid pin (4 to 8 digits as text) there is no button
  bypass: {
    pin: '',
    // How long the bypass lasts, in minutes (1 to 60). It also ends when the device goes to standby
    minutes: 10,
    // Where the button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls' or 'ControlPanel'
    location: 'HomeScreenAndCallControls'
  },

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (the keys are in texts.js), e.g.
  // texts: { en: { blockedTitle: 'Call blocked' }, de: { blockedTitle: 'Anruf gesperrt' } }
  texts: { en: {}, de: {} }
};
//[Call_Guard Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
