//Configuration that is edited on the device
//[Meeting_End_Warning Configuration Start]************************/
export const config = {
  // Minutes before the end of the current booking at which the alert is shown: 1 to 60, no duplicates, at most 4 values
  warnings: [10, 5],

  // When the alert is shown: 'call' (only in a call), 'callOrPresence' (in a call, while presenting or when people are in the room),
  // 'always' (whenever there is a booking)
  when: 'callOrPresence',

  // How long the alert stays on the screen (5 to 60 seconds)
  alertSeconds: 20,

  // true: play a short sound with the alert
  sound: true,

  // true: add "The room is booked again from HH:MM" when the next booking starts within 15 minutes of the end
  mentionNextBooking: true,

  // true: at the end time, while still in a call and when the next booking starts within 15 minutes, a prompt "End call" / "Continue".
  // A call is only ended by a tap on "End call"
  endPrompt: false,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: alertTitle, alertText, alertTextOne, alertNext, promptTitle, promptText, optionEnd, optionContinue), e.g.
  // texts: { en: { alertTitle: 'Time is nearly up' }, de: { alertTitle: 'Gleich ist Schluss' } }
  // {minutes} and {time} in the texts are replaced
  texts: { en: {}, de: {} }
};
//[Meeting_End_Warning Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
