//The topics: the built-in ones, the ones of the administrator (checked), and the list that becomes the pages of the panel
import { isPlainObject } from '../shared/xapi.js';
import { ID_REGEX, TARGETS, MAX_TOPICS, MAX_LINES, MAX_LINE_LENGTH, MAX_URL_LENGTH, MAX_SHOWN_URL_LENGTH } from './constants.js';

//A topic is { id, title: { en, de }, lines: { en: [...], de: [...] }, url? }

//*****[Built-in topics]****************/
//needs: the macro of this collection that must be active for the topic (none: always);
//panels: ids of its buttons, at least one must exist on the device (none listed: the active macro is enough);
//extra: lines that are added when the panel with that id exists
const BUILT_IN = [
  {
    id: 'usbmode', needs: 'USB_Mode_Version_2', panels: ['prjUSB_widget_disabled', 'prjUSB_widget_enabled'],
    title: { en: 'Meeting on my laptop', de: 'Meeting am Laptop' },
    lines: {
      en: [
        'Connect your laptop to the HDMI and USB cable of the room, then tap \'Meeting on my laptop\' on the home screen.',
        'In the app on your laptop (Zoom, Teams, ...) choose the USB camera and the USB microphone of the room. The sound plays on the room display.',
        'When you are done, tap \'End laptop mode\'.'
      ],
      de: [
        'Verbinden Sie Ihren Laptop mit dem HDMI- und dem USB-Kabel des Raums und tippen Sie auf dem Startbildschirm auf \'Meeting am Laptop\'.',
        'Wählen Sie in der App auf Ihrem Laptop (Zoom, Teams, ...) die USB-Kamera und das USB-Mikrofon des Raums. Der Ton kommt über das Raumdisplay.',
        'Zum Beenden tippen Sie auf \'Laptop-Modus beenden\'.'
      ]
    }
  },
  {
    id: 'zoom', needs: 'Join_Zoom', panels: ['prjZOOM_join'],
    title: { en: 'Join a Zoom meeting', de: 'Zoom-Meeting beitreten' },
    lines: {
      en: [
        'Tap \'Join Zoom\' on the home screen.',
        'Enter the meeting ID and, if asked, the passcode.',
        'Follow the steps on the screen to connect.'
      ],
      de: [
        'Tippen Sie auf dem Startbildschirm auf \'Zoom beitreten\'.',
        'Geben Sie die Meeting-ID und, falls verlangt, den Kenncode ein.',
        'Folgen Sie den Schritten auf dem Bildschirm, um die Verbindung herzustellen.'
      ]
    }
  },
  {
    id: 'sip', needs: 'SIP_Join', panels: ['prjSIP_join'],
    title: { en: 'Join a SIP meeting', de: 'SIP-Meeting beitreten' },
    lines: {
      en: [
        "Tap 'Other meeting (SIP)' on the home screen and choose the service if you are asked (e.g. DFNconf).",
        'Enter the meeting number from your invitation.',
        'Enter the PIN if you have one, or leave it empty. It is sent by itself once the call is connected.'
      ],
      de: [
        "Tippen Sie auf dem Startbildschirm auf 'Anderes Meeting (SIP)' und wählen Sie den Dienst, falls gefragt (z. B. DFNconf).",
        'Geben Sie die Meeting-Nummer aus Ihrer Einladung ein.',
        'Geben Sie die PIN ein, falls Sie eine haben, oder lassen Sie das Feld leer. Sie wird nach dem Verbindungsaufbau automatisch gesendet.'
      ]
    }
  },
  {
    id: 'report', needs: 'Help_Button', panels: ['prjHELP_panel'],
    title: { en: 'Report a problem', de: 'Problem melden' },
    lines: {
      en: [
        'If something does not work, tap \'Request help\' on the home screen.',
        'Choose what is wrong and send the request.'
      ],
      de: [
        'Wenn etwas nicht funktioniert, tippen Sie auf dem Startbildschirm auf \'Hilfe anfordern\'.',
        'Wählen Sie aus, was nicht funktioniert, und senden Sie die Meldung ab.'
      ]
    }
  },
  {
    id: 'reset', needs: 'Room_Reset',
    title: { en: 'After the meeting', de: 'Nach dem Meeting' },
    lines: {
      en: [
        'End the call and unplug your laptop.',
        'The room resets itself after the meeting.'
      ],
      de: [
        'Beenden Sie den Anruf und trennen Sie Ihren Laptop.',
        'Der Raum setzt sich nach dem Meeting selbst zurück.'
      ]
    },
    extra: {
      panel: 'prjRR_panel',
      lines: {
        en: ['The button \'Reset room\' on the home screen does this by hand.'],
        de: ['Die Taste \'Raum zurücksetzen\' auf dem Startbildschirm macht das von Hand.']
      }
    }
  },
  {
    id: 'laptop',
    title: { en: 'Laptop / HDMI', de: 'Laptop / HDMI' },
    lines: {
      en: [
        'Connect your laptop with the HDMI cable of the room.',
        'Wait a few seconds for the picture. Share it with \'Share\' on the touch panel if it does not appear by itself.',
        'No picture? Check the cable and the display settings of your laptop.'
      ],
      de: [
        'Verbinden Sie Ihren Laptop mit dem HDMI-Kabel des Raums.',
        'Warten Sie einige Sekunden auf das Bild. Teilen Sie es mit \'Teilen\' auf dem Touch-Panel, falls es nicht von selbst erscheint.',
        'Kein Bild? Prüfen Sie das Kabel und die Anzeigeeinstellungen Ihres Laptops.'
      ]
    }
  }
];

//*****[Helpers]************************/
const isText = (value) => typeof value === 'string' && value.trim() !== '';

//The text for a language; the other language when it has none
export function pickText(map, lang) {
  const other = lang === 'de' ? 'en' : 'de';
  return isText(map[lang]) ? map[lang] : (isText(map[other]) ? map[other] : '');
}

export function pickLines(topic, lang) {
  const other = lang === 'de' ? 'en' : 'de';
  return topic.lines[lang].length > 0 ? topic.lines[lang] : topic.lines[other];
}

//An https URL without whitespace and without user information, with a host (and a port of digits if there is one), at most MAX_URL_LENGTH characters
export function validUrl(url) {
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH || /\s/.test(url)) {
    return false;
  }
  const match = /^https:\/\/([^/?#]*)/i.exec(url);
  if (!match || match[1].includes('@')) {
    return false;
  }
  const [host, port, ...more] = match[1].split(':');
  return host !== '' && more.length === 0 && (port === undefined || /^\d{1,5}$/.test(port));
}

//The address as shown on a page: 'https://' removed, cut to MAX_SHOWN_URL_LENGTH characters with '…' as the last one
export function shortUrl(url) {
  //Cut by code points, so a character outside the BMP (a surrogate pair) is never split
  const chars = Array.from(String(url).replace(/^https:\/\//i, ''));
  return chars.length > MAX_SHOWN_URL_LENGTH ? `${chars.slice(0, MAX_SHOWN_URL_LENGTH - 1).join('')}…` : chars.join('');
}

//Lines of one language: strings only, trimmed; the result tells whether a line was cut or dropped
function cleanLines(raw, state) {
  const lines = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!isText(entry)) {
      state.dropped = true;
      continue;
    }
    const text = entry.trim();
    if (lines.length >= MAX_LINES) {
      state.cut = true;
      continue;
    }
    if (text.length > MAX_LINE_LENGTH) {
      state.cut = true;
    }
    lines.push(text.slice(0, MAX_LINE_LENGTH));
  }
  return lines;
}

//One topic of config.topics: the normalised topic, or undefined (with a warning) when it cannot be used
export function checkTopic(raw, index, log) {
  const where = `topics[${index}]`;
  if (!isPlainObject(raw)) {
    log.warn({ 'Message': `${where} must be an object, it is skipped`, 'Associated_Function': 'checkTopic()' });
    return undefined;
  }
  if (typeof raw.id !== 'string' || !ID_REGEX.test(raw.id)) {
    log.warn({ 'Message': `${where}: the id "${raw.id}" is not valid (1 to 20 characters of a-z, 0-9 and _), the topic is skipped`, 'Associated_Function': 'checkTopic()' });
    return undefined;
  }
  const titles = isPlainObject(raw.title) ? raw.title : {};
  if (!isText(titles.en) && !isText(titles.de)) {
    log.warn({ 'Message': `${where} ("${raw.id}") has no title in title.en or title.de, it is skipped`, 'Associated_Function': 'checkTopic()' });
    return undefined;
  }
  const state = { cut: false, dropped: false };
  const given = isPlainObject(raw.lines) ? raw.lines : {};
  const lines = { en: cleanLines(given.en, state), de: cleanLines(given.de, state) };
  if (lines.en.length === 0 && lines.de.length === 0) {
    log.warn({ 'Message': `${where} ("${raw.id}") has no lines in lines.en or lines.de, it is skipped`, 'Associated_Function': 'checkTopic()' });
    return undefined;
  }
  if (state.cut || state.dropped) {
    log.warn({
      'Message': `Topic "${raw.id}": at most ${MAX_LINES} lines of ${MAX_LINE_LENGTH} characters are shown, longer text is cut and entries that are not text are left out`,
      'Associated_Function': 'checkTopic()'
    });
  }
  const topic = { id: raw.id, title: { en: isText(titles.en) ? titles.en.trim() : '', de: isText(titles.de) ? titles.de.trim() : '' }, lines };
  if (raw.url !== undefined && raw.url !== '') {
    if (validUrl(raw.url)) {
      topic.url = raw.url;
    } else {
      log.warn({
        'Message': `Topic "${raw.id}": url is not valid (https only, at most ${MAX_URL_LENGTH} characters, no spaces), the guide button is left out`,
        'Associated_Function': 'checkTopic()'
      });
    }
  }
  if (raw.webViewTarget !== undefined) {
    if (TARGETS.includes(raw.webViewTarget)) {
      topic.webViewTarget = raw.webViewTarget;
    } else {
      log.warn({
        'Message': `Topic "${raw.id}": webViewTarget is not valid ('', 'Controller' or 'OSD'), the global one is used`,
        'Associated_Function': 'checkTopic()'
      });
    }
  }
  return topic;
}

//The topic "Who to call" from config.contact; undefined when every field is empty
export function contactTopic(contact, log) {
  if (!isPlainObject(contact)) {
    log.warn({ 'Message': 'contact must be an object, the topic "Who to call" is left out', 'Associated_Function': 'contactTopic()' });
    return undefined;
  }
  const hours = isPlainObject(contact.hours) ? contact.hours : {};
  const field = (name, value) => {
    if (value !== undefined && typeof value !== 'string') {
      log.warn({ 'Message': `contact.${name} must be text, it is left out`, 'Associated_Function': 'contactTopic()' });
    }
    return isText(value) ? value.trim() : '';
  };
  const name = field('name', contact.name);
  const phone = field('phone', contact.phone);
  const email = field('email', contact.email);
  const hoursEn = field('hours.en', hours.en);
  const hoursDe = field('hours.de', hours.de);
  if (!name && !phone && !email && !hoursEn && !hoursDe) {
    return undefined;
  }
  const labels = {
    en: { name: 'Contact', phone: 'Phone', email: 'E-mail', hours: 'Hours' },
    de: { name: 'Ansprechpartner', phone: 'Telefon', email: 'E-Mail', hours: 'Erreichbar' }
  };
  const build = (lang, hours) => [['name', name], ['phone', phone], ['email', email], ['hours', hours]]
    .filter(([, value]) => value !== '').map(([key, value]) => `${labels[lang][key]}: ${value}`);
  const state = { cut: false, dropped: false };
  const lines = { en: cleanLines(build('en', hoursEn || hoursDe), state), de: cleanLines(build('de', hoursDe || hoursEn), state) };
  if (state.cut) {
    log.warn({ 'Message': `Topic "contact": lines are cut after ${MAX_LINE_LENGTH} characters`, 'Associated_Function': 'contactTopic()' });
  }
  return { id: 'contact', title: { en: 'Who to call', de: 'Wen anrufen' }, lines };
}

//*****[The list]***********************/
//The topics of the administrator and the contact topic, checked once (with their warnings). admin: [topic], contact: topic or undefined
export function prepareTopics(config, log) {
  const admin = [];
  const seen = [];
  (Array.isArray(config.topics) ? config.topics : []).forEach((raw, index) => {
    if (index >= MAX_TOPICS) {
      if (index === MAX_TOPICS) {
        log.warn({ 'Message': `topics holds more than ${MAX_TOPICS} entries, the rest is skipped`, 'Associated_Function': 'prepareTopics()' });
      }
      return;
    }
    const topic = checkTopic(raw, index, log);
    if (!topic) {
      return;
    }
    if (seen.includes(topic.id)) {
      log.warn({ 'Message': `topics[${index}]: the id "${topic.id}" is used twice, the topic is skipped`, 'Associated_Function': 'prepareTopics()' });
      return;
    }
    seen.push(topic.id);
    admin.push(topic);
  });
  return { admin, contact: config.builtInTopics ? contactTopic(config.contact, log) : undefined };
}

//installed: { macros: names of the active macros, panels: ids of the panels on the device }. The result has at most MAX_TOPICS topics.
//quiet: no warning about topics that do not fit (a repeated look)
export function buildTopics({ config, prepared, installed, log, quiet = false }) {
  const hidden = config.hideTopics;
  const admin = prepared.admin;

  let builtIn = [];
  if (config.builtInTopics) {
    builtIn = BUILT_IN
      .filter((topic) => !topic.needs || (installed.macros.includes(topic.needs) && (!topic.panels || topic.panels.some((id) => installed.panels.includes(id)))))
      .map((topic) => {
        const more = topic.extra && installed.panels.includes(topic.extra.panel) ? topic.extra.lines : { en: [], de: [] };
        return { id: topic.id, title: topic.title, lines: { en: topic.lines.en.concat(more.en), de: topic.lines.de.concat(more.de) } };
      });
    if (prepared.contact) {
      builtIn.push(prepared.contact);
    }
    builtIn = builtIn.filter((topic) => !hidden.includes(topic.id));
  }
  //An admin topic with the id of a built-in one takes its place
  const replaced = builtIn.map((topic) => admin.find((own) => own.id === topic.id) || topic);
  const added = admin.filter((own) => !builtIn.some((topic) => topic.id === own.id));
  //Own topics always stay, also one that took the place of a built-in one: only built-in topics make room
  const room = MAX_TOPICS - admin.length;
  if (replaced.length + added.length > MAX_TOPICS && !quiet) {
    log.warn({ 'Message': `At most ${MAX_TOPICS} topics fit, only the first ${room} built-in topics are shown`, 'Associated_Function': 'buildTopics()' });
  }
  let free = room;
  return replaced.filter((topic) => admin.includes(topic) || free-- > 0).concat(added);
}
