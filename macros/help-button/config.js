//Configuration that is edited on the device
//[Help_Button Configuration Start]************************/
export const config = {
  // Where a request goes. A list; the button is shown only when at least one target is usable. Types:
  //   { type: 'webhook', url: 'https://example.com/hook', headers: { 'Authorization': 'Bearer ...' } }  a generic JSON webhook
  //   { type: 'webex', token: '...', roomId: '...' }   (or toPersonEmail: 'name@example.com' instead of roomId)  a Webex bot message
  //   { type: 'teams', url: 'https://...' }            a Microsoft Teams Workflows (Power Automate) webhook
  // The url and the token are readable by everyone who can open this macro. A target may have an "id" (text or number): then it can
  // be moved in the list without the requests that wait for delivery being dropped. The placeholder below (an empty url) is no target
  targets: [
    { type: 'webhook', url: '', headers: {} }
  ],

  // false: only https URLs are used. true also allows http:// URLs (unencrypted, on a trusted network only; the device
  // setting HttpClient AllowHTTP must be True as well)
  allowHttp: false,

  // 1 to 4 categories to choose from. Text, or { en: 'Audio/video', de: 'Audio/Video' } (1 to 40 characters). The English text
  // is what is sent
  categories: [
    { en: 'Audio/video', de: 'Audio/Video' },
    { en: 'Display/laptop', de: 'Bildschirm/Laptop' },
    { en: 'Call/meeting', de: 'Anruf/Meeting' },
    { en: 'Other', de: 'Sonstiges' }
  ],

  // true: ask for a description of the problem (the answer may be empty)
  askDescription: true,

  // true: ask for the name, phone number or e-mail of the person (the answer may be empty). Personal data: see the README
  askContact: false,

  // The pause between two requests in seconds (0 to 3600)
  cooldownSeconds: 120,

  // At most this many requests within one hour (1 to 100)
  maxPerHour: 6,

  // An abandoned request is dropped after this many seconds (30 to 3600)
  flowTimeoutSeconds: 300,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Support' }, de: { panelName: 'Support' } }
  texts: { en: {}, de: {} }
};
//[Help_Button Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
