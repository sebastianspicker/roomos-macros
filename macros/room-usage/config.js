//Configuration that is edited on the device
//[Room_Usage Configuration Start]************************/
export const config = {
  // Where the figures go. A list; without a usable target the macro still runs and the figures are only written to the log. Types:
  //   { type: 'webhook', url: 'https://example.com/hook', headers: { 'Authorization': 'Bearer ...' } }  a generic JSON webhook
  //   { type: 'webex', token: '...', roomId: '...' }   (or toPersonEmail: 'name@example.com' instead of roomId)  a Webex bot message
  //   { type: 'teams', url: 'https://...' }            a Microsoft Teams Workflows (Power Automate) webhook
  // The url and the token are readable by everyone who can open this macro. A target may have an "id" (text or number): then it can
  // be moved in the list without the messages that wait for delivery being dropped. The placeholder below (an empty url) is no target
  targets: [
    { type: 'webhook', url: '', headers: {} }
  ],

  // false: only https URLs are used. true also allows http:// URLs (unencrypted, on a trusted network only; the device
  // setting HttpClient AllowHTTP must be True as well)
  allowHttp: false,

  // Minutes of one set of figures: 5, 10, 12, 15, 20, 30 or 60. The room is sampled once a minute
  intervalMinutes: 15,

  // What is sent. A figure that the device cannot deliver is left out of the message (once in the log)
  metrics: {
    // occupiedMinutes: the minutes with a person present (presence, people count or a call)
    presence: true,
    // peopleMax and peopleAvg: needs people counting on the device
    peopleCount: true,
    // 0 to 10. A count of one or two can point to a single person. With 3, an interval with at most 2 people says "peopleBelow: 3"
    // instead of the figures. 0 = always the figures
    minPeople: 0,
    // noiseAvg and noiseMax in dBA
    ambientNoise: true,
    // inCallMinutes
    inCall: true,
    // bookedMinutes: needs a calendar
    booked: true
  },

  // A booking where nobody was present and no call was made in the first minutes gets one message { type: 'no-show', bookingStart,
  // bookingEnd }: the times only, never the title or the organizer. Off by default: the times can tell who booked the room
  noShow: {
    enabled: false,
    // Minutes after the start of the booking (a whole number from 1 to 120)
    afterMinutes: 10
  },

  // true: the state "occupied" (presence, people or a call) is published on the bus of the collection (topic room/occupied)
  publishOccupied: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { usageTitle: 'Room usage' }, de: { usageTitle: 'Raumnutzung' } }
  texts: { en: {}, de: {} }
};
//[Room_Usage Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
