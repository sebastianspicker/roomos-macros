// Texts of the whole collection: English and German are complete and alike, the texts are short enough for a touch panel
// (Room Navigator), and nothing is told by colour or sound alone. The rules are described in CONTRIBUTING.md ("Texts").
import '../../scripts/simulator/loader.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MACROS } from '../../scripts/collection.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LANGS = ['en', 'de'];

// Where the texts of a macro live: macros/<slug>/texts.js, except for the macros listed here
const TEXT_FILE = { 'usb-mode': 'config.js' };

// Length limits in characters, measured after the placeholders are filled with a worst-case value (see worstCase()).
// They are stricter than what RoomOS accepts (the xAPI reference allows up to 255 characters for the Title, Text, Option and
// Placeholder arguments of UserInterface Message Alert/Prompt/TextInput Display; that number is not documented in this repo,
// so XAPI_MAX below only guards that nobody raises a limit above it). Small touch panels show about 40 characters of a title and
// about 30 of a button before they cut or wrap it.
const XAPI_MAX = 255;
const LIMITS = {
  title: 40,          // Title of an alert, prompt or text input
  text: 160,          // Text of an alert, prompt or text input
  option: 30,         // Prompt option, SubmitText, the label of a button the user taps in a prompt
  placeholder: 40,    // Placeholder of a text input
  name: 30,           // panel, page, row, widget and button names, and the words that fill in a sentence (steps, states)
  line: 200,          // a line of text in a panel (Text widget) or the value shown next to a row name
  messageTitle: 100,  // title of a notification message (Webex, Teams, ...), not shown in the room; macros/shared/notify.js cuts at 200
  messageText: 400    // text of a notification message; notify.js cuts at 2000
};
for (const [kind, limit] of Object.entries(LIMITS).filter(([kind]) => !kind.startsWith('message'))) {
  assert.ok(limit <= XAPI_MAX, `the limit of ${kind} must not exceed the ${XAPI_MAX} characters of the xAPI`);
}

// Macros whose texts are notification messages (not shown on the touch panel): Title and Text use the message limits
const MESSAGE_MACROS = ['health-monitor', 'room-usage'];

// How a key is classified (the first rule that matches wins), then the per-macro table KINDS for what the name does not tell.
// A key that neither the rules nor KINDS classify fails the test: add it to KINDS with a comment instead of guessing.
const RULES = [
  [/^messageTitle$/, 'messageTitle'],
  [/Title$/, 'title'],
  [/Placeholder$/, 'placeholder'],
  [/^(panelName|page|row|button|tool)/, 'name'],
  [/^option[A-Z]|Option$|^pinSubmit$/, 'option'],
  [/Text(One|Ok|Optional|Required|Host)?$|Error$|Failed$|Busy$|^alert[A-Z]/, 'text']
];

const KINDS = {
  'call-feedback': {
    // the answers of the two prompts
    rating1: 'option', rating2: 'option', rating3: 'option', rating4: 'option', rating5: 'option',
    problem1: 'option', problem2: 'option', problem3: 'option', problem4: 'option', problem5: 'option'
  },
  'call-guard': {
    endNow: 'option', close: 'option'   // the options of the prompt that shows the time left
  },
  'camera-control': {
    // names of buttons in the panel
    camera: 'name', composite: 'name', preset: 'name',
    noPtz: 'line'   // text in the panel
  },
  'health-monitor': {
    storageAtLeast: 'name'   // a few words that fill in {atLeast} of the storage message
  },
  'help-button': {
    next: 'option', send: 'option'   // SubmitText of the two text inputs
  },
  'image-tuning': {
    // names in the panel: the camera selector, the text next to an Auto toggle, the buttons and the rows of the user looks
    camera: 'name', auto: 'name', look: 'name', apply: 'name', save: 'name', reset: 'name',
    // the status line of the page "Looks"
    statusSaved: 'line', statusApplied: 'line', statusEmpty: 'line', statusReset: 'line', statusSaveFailed: 'line', statusSetFailed: 'line', statusUnavailable: 'line'
  },
  'audio-tuning': {
    // the connector part of a row name ('Microphone 2'), the lock hint after a risky row, the buttons and the rows of the user looks
    connMicrophone: 'name', connUSBMicrophone: 'name', connHDMI: 'name', connLine: 'name', connOutputHDMI: 'name', connUSBC: 'name',
    pinHint: 'name', look: 'name', apply: 'name', save: 'name', reset: 'name',
    // the status line of the page "Profiles"
    statusSaved: 'line', statusApplied: 'line', statusEmpty: 'line', statusReset: 'line', statusSaveFailed: 'line', statusSetFailed: 'line',
    statusUnavailable: 'line', statusCallOnly: 'line'
  },
  'join-zoom': {
    // buttons of the prompts and text inputs
    enter: 'option', connect: 'name', roleParticipant: 'option', roleHost: 'option', next: 'option', save: 'option', dismiss: 'option',
    confirmConnect: 'option', confirmChangeId: 'option', confirmChangePasscode: 'option', confirmChangeHostKey: 'option',
    missingPasscodeEnter: 'option', missingPasscodeJoin: 'option',
    // values and buttons in the panel
    meetingIdValue: 'line', meetingIdEmpty: 'name', passcodeValue: 'line', passcodeEmpty: 'name', hostKeyValue: 'line', hostKeyEmpty: 'name',
    personalInfo: 'line', personalIdNotSet: 'name', set: 'name', notSet: 'name',
    storeMeetingId: 'name', storePasscode: 'name', storeHostKey: 'name', personalStart: 'name', personalClear: 'name',
    // the prompts
    meetingIdError: 'text', passcodeError: 'text', hostKeyError: 'text',
    connectingHost: 'text', connectingParticipant: 'text',
    personalNotSet: 'text'
  },
  'language-selector': {
    ok: 'option', cancel: 'option'
  },
  'macro-manager': {
    unknown: 'name', stateOn: 'name', stateOff: 'name',
    // lines of text in the panel
    noRowsText: 'line', listChangedText: 'line', countText: 'line', countUnknownText: 'line', hiddenText: 'line',
    usageText: 'line', usageAtLeastText: 'line', usageOkText: 'line', usageWarnText: 'line',
    pendingNone: 'line', pendingOne: 'line', pendingMany: 'line',
    applyMoreText: 'name'   // the end of the list of names in applyText
  },
  'room-control': {
    // buttons and the steps that failTitle's text lists
    selfviewOff: 'name', selfviewPip: 'name', selfviewFullscreen: 'name', standbyAwake: 'name', standbyHalfwake: 'name', standbyStandby: 'name',
    stepWake: 'name', stepCamera: 'name', stepVolume: 'name', stepSelfview: 'name', stepSpeakerTrack: 'name', stepDnd: 'name',
    stepStandby: 'name', stepPresentation: 'name',
    presetNotFound: 'text', endButton: 'name', endButtonGeneric: 'name'
  },
  'settings-pro': {
    presetCenter: 'name', presetBottomLeft: 'name', presetBottomRight: 'name',
    urlSubmit: 'option'
  },
  'sip-join': {
    otherNumber: 'name', next: 'option', connect: 'option',
    connecting: 'text'
  },
  'soft-mute': {
    // the names of the two buttons (muted/unmuted, privacy on/off)
    muted: 'name', unmuted: 'name', privacyOn: 'name', privacyOff: 'name',
    guardText: 'text', guardUnmute: 'option'
  },
  'quick-help': {
    openGuide: 'name', closeGuide: 'name'
  },
  'usb-mode': {
    welcomeDismiss: 'option', pinSubmit: 'option', panelEnable: 'name', panelDisable: 'name'
  }
};

// Keys that may be empty or whitespace-only in a language: { '<slug>': { '<key>': 'why' } }. None today.
const EMPTY_ALLOWED = {};

// Texts that are longer than their limit and are not fixed yet: { '<slug>': { '<key>': maximum length } }. The maximum is the
// length today, so the text cannot grow. Keep this list empty; an entry needs a comment that says why it cannot be shortened.
const TOO_LONG_ALLOWED = {
  // macros/usb-mode/config.js is the block that administrators edit on the device (and its texts are quoted in the README of
  // the macro); it is left as it is until that file is touched for another reason
  'usb-mode': {
    welcomeText: 260, missingSourceText: 260, monitorsAutoText: 290, storageErrorText: 190, restoreIncompleteText: 200, restoreIncompleteTitle: 49
  }
};

// Worst-case values for {placeholders}. A name is 20 characters, a number two digits (a meeting ID is up to 11 digits), a list
// of names or steps 40 characters, a time or date range 16 characters
const NUMBERS = new Set(['min', 'max', 'minutes', 'seconds', 'count', 'percent', 'warn', 'active', 'unknown', 'hidden', 'more', 'boots',
  'samples', 'connector', 'level']);
const BIG_NUMBERS = new Set(['total', 'limit', 'used']);
const LISTS = new Set(['steps', 'names', 'issues']);
const TIMES = new Set(['from', 'to', 'start', 'end']);
function worstCase(name) {
  if (NUMBERS.has(name)) return '99';
  if (BIG_NUMBERS.has(name)) return '9999';
  if (name === 'id') return '12345678901';
  if (LISTS.has(name)) return 'x'.repeat(40);
  if (TIMES.has(name)) return 'x'.repeat(16);
  if (name === 'time' || name === 'uptime') return 'x'.repeat(12);
  if (name === 'atLeast') return 'x'.repeat(11);
  if (name === 'submit') return 'x'.repeat(10);
  return 'x'.repeat(20);
}
const fill = (text) => text.replace(/\{(\w+)\}/g, (match, name) => worstCase(name));
const placeholders = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();

function kindOf(slug, key) {
  const own = KINDS[slug] && KINDS[slug][key];
  let kind = own;
  if (kind === undefined) {
    const rule = RULES.find(([pattern]) => pattern.test(key));
    kind = rule && rule[1];
  }
  if (MESSAGE_MACROS.includes(slug)) {
    if (kind === 'title') kind = 'messageTitle';
    if (kind === 'text') kind = 'messageText';
  }
  return kind;
}

// German: "Sie" (formal) or "du" (informal) per macro. Sentence-initial "Sie" can be "she/it", so only a "Sie" that follows
// another word, and Ihr/Ihnen, count as formal
const FORMAL = /(?<=[\p{L},:;] )Sie\b|\bIhr(?:e|en|em|er|es)?\b|\bIhnen\b/u;
const INFORMAL = /\b(?:du|dich|dir|dein(?:e|en|em|er|es)?|euch)\b/i;

const sources = [];
for (const macro of MACROS) {
  const { slug } = macro;
  const file = path.join(ROOT, 'macros', slug, TEXT_FILE[slug] || 'texts.js');
  if (fs.existsSync(file)) sources.push({ macro: macro.name, slug, file });
}

test('every macros/*/texts.js belongs to a macro in scripts/collection.js', () => {
  const bundled = new Set(sources.map((source) => source.slug));
  const found = fs.readdirSync(path.join(ROOT, 'macros'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(ROOT, 'macros', entry.name, 'texts.js'))).map((entry) => entry.name);
  assert.deepEqual(found.filter((slug) => !bundled.has(slug)), []);
  assert.ok(sources.length >= 17, `expected the texts of at least 17 macros, found ${sources.length}`);
});

for (const { macro, slug, file } of sources) {
  const load = async () => (await import(pathToFileURL(file).href)).texts;

  test(`${macro}: English and German have the same keys`, async () => {
    const texts = await load();
    const missing = {};
    for (const lang of LANGS) {
      const other = LANGS.find((l) => l !== lang);
      missing[lang] = Object.keys(texts[other]).filter((key) => !Object.hasOwn(texts[lang], key));
    }
    assert.deepEqual(missing, { en: [], de: [] }, 'keys missing in the language named');
  });

  test(`${macro}: no text is empty`, async () => {
    const texts = await load();
    const allowed = EMPTY_ALLOWED[slug] || {};
    const empty = [];
    for (const lang of LANGS) {
      for (const [key, value] of Object.entries(texts[lang])) {
        assert.equal(typeof value, 'string', `${lang}.${key} must be a string`);
        if (value.trim() === '' && !Object.hasOwn(allowed, key)) empty.push(`${lang}.${key}`);
      }
    }
    assert.deepEqual(empty, []);
  });

  test(`${macro}: English and German use the same {placeholders}`, async () => {
    const texts = await load();
    const different = [];
    for (const key of Object.keys(texts.en)) {
      if (typeof texts.de[key] !== 'string') continue;
      const en = placeholders(texts.en[key]);
      const de = placeholders(texts.de[key]);
      if (en.join() !== de.join()) different.push(`${key}: en {${en.join(', ')}} / de {${de.join(', ')}}`);
    }
    assert.deepEqual(different, []);
  });

  test(`${macro}: every text has a kind and stays within its length`, async () => {
    const texts = await load();
    const unclassified = [];
    const tooLong = [];
    const allowed = TOO_LONG_ALLOWED[slug] || {};
    for (const lang of LANGS) {
      for (const [key, value] of Object.entries(texts[lang])) {
        const kind = kindOf(slug, key);
        if (kind === undefined) {
          if (lang === 'en') unclassified.push(key);
          continue;
        }
        const length = [...fill(value)].length;
        const limit = Object.hasOwn(allowed, key) ? allowed[key] : LIMITS[kind];
        if (length > limit) tooLong.push(`${lang}.${key} (${kind}): ${length} > ${limit}: ${fill(value)}`);
      }
    }
    assert.deepEqual(tooLong, []);
    assert.deepEqual(unclassified, [], 'add the key to KINDS in test/collection/texts.test.js');
  });

  test(`${macro}: the German texts address the user in one register`, async () => {
    const texts = await load();
    const formal = Object.keys(texts.de).filter((key) => FORMAL.test(texts.de[key]));
    const informal = Object.keys(texts.de).filter((key) => INFORMAL.test(texts.de[key]));
    assert.ok(formal.length === 0 || informal.length === 0, `Sie in ${formal.join(', ')} but du in ${informal.join(', ')}`);
    // the collection uses "Sie"
    assert.deepEqual(informal, [], 'the collection addresses the user with "Sie"');
  });
}

test('TOO_LONG_ALLOWED and EMPTY_ALLOWED only name existing keys that still need them', async () => {
  const stale = [];
  for (const { slug, file } of sources) {
    const texts = (await import(pathToFileURL(file).href)).texts;
    for (const key of Object.keys(EMPTY_ALLOWED[slug] || {})) {
      if (!LANGS.some((lang) => texts[lang][key] !== undefined && texts[lang][key].trim() === '')) stale.push(`${slug}.${key} (empty)`);
    }
    for (const [key, max] of Object.entries(TOO_LONG_ALLOWED[slug] || {})) {
      const lengths = LANGS.map((lang) => [...fill(texts[lang][key] || '')].length);
      const limit = LIMITS[kindOf(slug, key)];
      if (Math.max(...lengths) <= limit) stale.push(`${slug}.${key} (now within ${limit})`);
      else assert.ok(Math.max(...lengths) <= max, `${slug}.${key} grew to ${Math.max(...lengths)}, the allowance is ${max}`);
    }
  }
  assert.deepEqual(stale, [], 'remove the entry');
});

// *****[Accessibility]*****

const MACRO_FILES = (slug) => fs.readdirSync(path.join(ROOT, 'macros', slug)).filter((file) => file.endsWith('.js')).map((file) => path.join('macros', slug, file));
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('colour never carries a state alone: every file that sets a colour is known and pairs it with a different name', async () => {
  // Files (macros/ without legacy/ and the diagnostics) that mention a colour. A new file fails here: check that the state it
  // shows by colour has a text of its own, then add the file to this list
  const known = [
    'macros/soft-mute/config.js',     // colors.muted / colors.unmuted: the names of the two states differ (checked below)
    'macros/soft-mute/constants.js',  // the format of a colour
    'macros/soft-mute/main.js',       // validation of config.colors
    'macros/soft-mute/mute.js',       // the mute button: name and colour from describe()
    'macros/soft-mute/privacy.js',    // the privacy button: name and colour from describe()
    'macros/shared/panel.js',         // writes <Color> into a panel
    'macros/usb-mode/ui.js',          // the Enable/Disable panels: two panels with two names and two colours
    'macros/image-tuning/config.js',     // the camera setting ColorSaturation, not a colour of the user interface
    'macros/image-tuning/constants.js',  // the same setting name
    'macros/image-tuning/texts.js',      // the row name of that setting ("Colour" / "Farbe")
    'macros/collection-probe/ui.js',  // a probe of the xAPI, no user interface of its own
    'macros/collection-probe/reads.js'
  ];
  const slugs = fs.readdirSync(path.join(ROOT, 'macros'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const found = slugs.flatMap(MACRO_FILES).filter((file) => /colou?r/i.test(read(file)) && !file.includes('/legacy/'));
  assert.deepEqual(found.filter((file) => !known.includes(file)), [], 'a new file uses a colour');
  assert.deepEqual(known.filter((file) => !found.includes(file)), [], 'a file in the list no longer uses a colour');

  // Soft_Mute: the button that changes colour with the state also changes its name
  const { texts } = await import(pathToFileURL(path.join(ROOT, 'macros/soft-mute/texts.js')).href);
  for (const file of ['macros/soft-mute/mute.js', 'macros/soft-mute/privacy.js']) {
    const pairs = [...read(file).matchAll(/name: i18n\.t\('(\w+)'\), color: config\.colors\.(\w+)/g)].map((match) => ({ key: match[1], state: match[2] }));
    assert.deepEqual(pairs.map((pair) => pair.state).sort(), ['muted', 'unmuted'], `${file} must give each of the two colours a name`);
    for (const lang of LANGS) {
      const [first, second] = pairs.map((pair) => texts[lang][pair.key]);
      assert.notEqual(first, second, `${file}: the two states need different names in ${lang}`);
    }
  }

  // USB Mode: the Enable and the Disable panel have different colours and different names
  const usb = (await import(pathToFileURL(path.join(ROOT, 'macros/usb-mode/config.js')).href)).texts;
  assert.match(read('macros/usb-mode/ui.js'), /\[PANEL_ENABLE, 'panelEnable', '#\w+'\], \[PANEL_DISABLE, 'panelDisable', '#\w+'\]/);
  for (const lang of LANGS) {
    assert.notEqual(usb[lang].panelEnable, usb[lang].panelDisable, `USB Mode: the two panels need different names in ${lang}`);
  }
});

test('every sound is accompanied by an alert or a prompt, or is listed here with the reason', () => {
  // File -> why a sound without its own message is acceptable. Everything else must show an alert or prompt in the file named
  // under companion
  const soundOnly = {
    'macros/audio-tuning/catalogue.js': 'names the configuration path Audio SoundsAndAlerts RingVolume (a volume setting on the panel); the macro plays no sound',
    'macros/join-zoom/tools.js': 'dtmfFeedback "Tone" (default "Off"): a key tone acknowledges the tap on a Zoom Tools button; the tool itself shows nothing, so '
      + 'this cannot be fixed by a text alone'
  };
  // Where the companion text is shown, for the sounds that have one
  const companion = {
    'macros/join-zoom/prompts.js': 'macros/join-zoom/prompts.js',                  // playError() runs before the input with the error text
    'macros/meeting-end-warning/display.js': 'macros/meeting-end-warning/display.js'  // sound() follows the alert with the warning text
  };
  const slugs = fs.readdirSync(path.join(ROOT, 'macros'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const files = slugs.flatMap(MACRO_FILES).filter((file) => !file.includes('/legacy/') && !file.includes('/collection-probe/'));
  const playing = files.filter((file) => /Sound\.Play|Ringtone|SoundsAndAlerts/.test(read(file)));
  const unknown = playing.filter((file) => !(file in soundOnly) && !(file in companion));
  assert.deepEqual(unknown, [], 'a new file plays a sound: show an alert or a prompt with it (and list the file in this test)');
  for (const [file, shownIn] of Object.entries(companion)) {
    assert.ok(playing.includes(file), `${file} no longer plays a sound, remove it from the list`);
    assert.match(read(shownIn), /Message\.(Alert|Prompt|TextInput)\.Display/, `${file}: the sound needs an alert or a prompt`);
  }
  for (const file of Object.keys(soundOnly)) {
    assert.ok(playing.includes(file), `${file} no longer plays a sound, remove it from the list`);
  }
});
