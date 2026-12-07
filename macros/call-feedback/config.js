//Configuration that is edited on the device
//[Call_Feedback Configuration Start]************************/
export const config = {
  // Where an answer goes. A list; the macro asks only when at least one target is usable. Types:
  //   { type: 'webhook', url: 'https://example.com/hook', headers: { 'Authorization': 'Bearer ...' } }  a generic JSON webhook
  //   { type: 'webex', token: '...', roomId: '...' }   (or toPersonEmail: 'name@example.com' instead of roomId)  a Webex bot message
  //   { type: 'teams', url: 'https://...' }            a Microsoft Teams Workflows (Power Automate) webhook
  // The url and the token are readable by everyone who can open this macro. A target may have an "id" (text or number): then it can
  // be moved in the list without the answers that wait for delivery being dropped. The placeholder below (an empty url) is no target
  targets: [
    { type: 'webhook', url: '', headers: {} }
  ],

  // false: only https URLs are used. true also allows http:// URLs (unencrypted, on a trusted network only; the device
  // setting HttpClient AllowHTTP must be True as well)
  allowHttp: false,

  // A call shorter than this many minutes (from connected to ended) is not asked about (0 to 1440)
  minCallMinutes: 5,

  // At most one question in this many minutes, also across a restart of the macro (0 to 10080)
  cooldownMinutes: 60,

  // The question comes this many seconds after the last call ended (0 to 60)
  askAfterSeconds: 2,

  // The question disappears without an answer after this many seconds; nothing is sent then (10 to 300)
  promptSeconds: 45,

  // true: a rating of 1 or 2 is followed by a second question for the kind of problem
  askProblem: true,

  // true: a short alert thanks for an answer
  thanks: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { ratingTitle: 'How was it?' }, de: { ratingTitle: 'Wie war es?' } }
  texts: { en: {}, de: {} }
};
//[Call_Feedback Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
