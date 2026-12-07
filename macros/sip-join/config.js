//Configuration that is edited on the device
//[SIP_Join Configuration Start]************************/
export const config = {
  // The conference providers (1 to 4 are used). Each one:
  //   id:           a short unique name (letters, digits, _ and -)
  //   name:         what the touch panel shows (1 to 40 characters)
  //   verified:     true when the dial format and the PIN handling were checked against the provider. false is only noted once in the log
  //   dialTemplate: the SIP address that is dialled. {number} (once, required) is the meeting number, {pin} (once, optional, only with
  //                 pin.ask 'required') is the PIN for bridges that take it in the address. Everything else is literal text from
  //                 A-Z a-z 0-9 . @ _ + * # -. The result must be user@host with one @, both placeholders in front of it and a valid host name
  //   numberDigits: how many digits a meeting number has (1 to 20, min not above max)
  //   pin:          ask: 'never', 'optional' (an empty entry is allowed) or 'required'; digits: how many digits the PIN has (1 to 20);
  //                 dtmfTemplate: what is sent as DTMF after the call connected, only {pin} and 0-9 * # ('' sends nothing, for a
  //                 {pin} in the dialTemplate); delaySeconds: how long after connecting it is sent (0 to 60)
  // Example of a generic Pexip bridge:
  //   { id: 'pexip', name: 'Pexip', verified: false, dialTemplate: '{number}@pexip.example.com', numberDigits: { min: 4, max: 12 },
  //     pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 } }
  providers: [
    {
      id: 'dfnconf', name: 'DFNconf',
      // The address form KONFERENZ-ID@conf.dfn.de is documented by DFN (example 97912345@conf.dfn.de, test call 9791@conf.dfn.de):
      // https://www.conf.dfn.de/dfnconf/anleitungen-und-dokumentation/pexip/zugangswege/sip-und-h-323/
      verified: true,
      dialTemplate: '{number}@conf.dfn.de',
      numberDigits: { min: 4, max: 12 },
      // UNVERIFIED: DFN only says that the host PIN (Veranstalter-PIN) is entered in the waiting room. PIN entry via DTMF '{pin}#' is
      // the usual behaviour of Pexip, not stated by DFN: check it on the first real call. Guests join without a PIN, so it is optional
      pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 }
    }
  ],

  // Favourites (0 to 6): a button on the panel for a meeting that is dialled often. Each one:
  //   id:       a short unique name (1 to 20 characters: letters, digits, _ and -; not case sensitive), the only thing that is logged about it
  //   name:     the text of the button, 1 to 40 characters; a text or { en: '...', de: '...' }
  //   Neither the id nor the name may contain the number or any run of 4 or more digits. No other key is allowed
  //   provider: the id of a provider above
  //   number:   the meeting number as digits in a text, valid for numberDigits of that provider
  // A favourite never holds a PIN: it is asked on the touch panel as for a typed number. The number is readable by everyone who can open the macro
  // Example: { id: 'lecture', name: { en: 'Lecture room', de: 'Hörsaal' }, provider: 'dfnconf', number: '97912345' }
  favourites: [],

  // Where the button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls' or 'ControlPanel'
  location: 'HomeScreen',

  // Icon of the button. The name must be an icon that RoomOS has built in (for example 'Briefing', 'Handset', 'Webex')
  icon: 'Briefing',

  // Deletes the call-history entry of a SIP_Join call after it ended (also after a dial that failed), when its number has the host of the provider.
  // 'auto': for providers with {pin} in the dialTemplate (the PIN is part of the entry) and for every call of a favourite (its number is sensitive);
  // true: for every SIP_Join call; false: never, also not for favourites
  clearCallHistory: 'auto',

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (the keys are in texts.js), e.g.
  // texts: { en: { panelName: 'Conference' }, de: { panelName: 'Konferenz' } }
  texts: { en: {}, de: {} }
};
//[SIP_Join Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
