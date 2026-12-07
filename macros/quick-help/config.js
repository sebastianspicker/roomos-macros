//Configuration that is edited on the device
//[Quick_Help Configuration Start]************************/
export const config = {
  // Where the help button is shown: 'HomeScreen', 'HomeScreenAndCallControls' or 'ControlPanel'
  location: 'HomeScreen',

  // true adds topics for the macros of this collection that are installed (USB_Mode_Version_2, Join_Zoom, SIP_Join, Help_Button,
  // Room_Reset), plus "Laptop / HDMI" and "Who to call" (the latter only when contact below is filled in)
  builtInTopics: true,

  // Ids of built-in topics to leave out: 'usbmode', 'zoom', 'sip', 'report', 'reset', 'laptop', 'contact'
  hideTopics: [],

  // Your own topics, at most 8 (together with the built-in ones the panel has at most 8 pages). A topic with the id of a built-in one replaces it.
  // { id: 'printer', title: { en: 'Printer', de: 'Drucker' }, lines: { en: ['Line 1', 'Line 2'], de: ['Zeile 1', 'Zeile 2'] }, url: 'https://example.com/guide', webViewTarget: 'OSD' }
  // id: 1 to 20 characters of a-z, 0-9 and _; at most 8 lines per topic, each is cut after 200 characters; url (optional): https, at most 500 characters; webViewTarget (optional): overrides the one below for this topic
  topics: [],

  // The topic "Who to call". Empty fields are left out; if all are empty the topic is not shown
  contact: { name: '', phone: '', email: '', hours: { en: '', de: '' } },

  // true shows the address of the guide of a topic as the last line of its page (without 'https://', cut to 60 characters with …), so it can be
  // typed on a phone. The "Open guide" button stays as it is. There is no QR code: RoomOS 11 panels have no image widget
  showUrl: true,

  // Where the guide web page of a topic is shown: '' (device default), 'Controller' or 'OSD'. A topic can set its own webViewTarget with the same values
  webViewTarget: '',

  // Language of the texts of this macro: 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: panelName, openGuide, closeGuide), e.g.
  // texts: { en: { panelName: 'Help' }, de: { panelName: 'Hilfe' } }
  texts: { en: {}, de: {} }
};
//[Quick_Help Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
