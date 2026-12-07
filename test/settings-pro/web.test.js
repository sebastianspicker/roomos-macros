import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, advance, press, pressWithPin, enterPin, cancelPin, pinPrompts, alerts, allLogs, STORAGE_NAME, W } from './helpers.js';
import { textInput, promptResponse } from '../support/macro-harness.js';

// the loader of 'xapi' is registered by the harness above, so the macro module is imported after it
const { resolveWebInput, addToHistory, isHttpUrl, storableUrl, logUrl, hostAllowed, validSearchUrl } = await import('../../macros/settings-pro/web.js');

afterEach(cleanupAll);

const SEARCH = 'https://duckduckgo.com/?q={q}';
const store = (mock) => mock.getStore(STORAGE_NAME).Settings_Pro;
const opened = (mock) => mock.ui.filter((u) => u.kind === 'webview display').map((u) => u.args.Url);

//*****[URL rules, pure]*****/
const CASES = [
  ['youtube.com', 'https://youtube.com'],
  ['  www.example.org/path  ', 'https://www.example.org/path'],
  ['http://example.com/a?x=1', 'http://example.com/a?x=1'],
  ['HTTPS://Example.com', 'HTTPS://Example.com'],
  ['example.com:8080/x', 'https://example.com:8080/x'],
  ['192.168.1.1:8080/x', 'https://192.168.1.1:8080/x'],
  ['localhost:8080', 'https://localhost:8080'],
  ['localhost:8080/admin', 'https://localhost:8080/admin'],
  ['intranet:3000?x=1', 'https://intranet:3000?x=1']
];
for (const [input, url] of CASES) {
  test(`web input "${input}" becomes ${url}`, () => {
    assert.deepEqual(resolveWebInput(input, SEARCH), { url });
  });
}

//A search is marked, so that it is never kept in the history
for (const [input, url] of [
  ['a b', 'https://duckduckgo.com/?q=a%20b'],
  ['cats', 'https://duckduckgo.com/?q=cats'],
  ['what is 1.5 m?', 'https://duckduckgo.com/?q=what%20is%201.5%20m%3F'],
  ['a&b=c d', 'https://duckduckgo.com/?q=a%26b%3Dc%20d'],
  ['100% $& wet', 'https://duckduckgo.com/?q=100%25%20%24%26%20wet'],
  ['Käse', 'https://duckduckgo.com/?q=K%C3%A4se']
]) {
  test(`web input "${input}" is a search for ${url}`, () => {
    assert.deepEqual(resolveWebInput(input, SEARCH), { url, search: true });
  });
}

for (const [input, error] of [
  // eslint-disable-next-line no-script-url -- the string is the hostile input that the test expects to be refused, it is never run
  ['javascript:alert(1)', 'scheme'],
  // eslint-disable-next-line no-script-url -- the string is the hostile input that the test expects to be refused, it is never run
  ['JavaScript:alert(document.cookie)', 'scheme'],
  ['file:///etc/passwd', 'scheme'],
  ['data:text/html,<b>x</b>', 'scheme'],
  ['ftp://example.com', 'scheme'],
  ['chrome://settings', 'scheme'],
  ['https://', 'invalid'],
  ['http://exa mple.com', 'invalid'],
  ['https://user:secret@example.com/', 'invalid'],
  ['http://admin@example.com', 'invalid'],
  ['name@example.com', 'invalid'],
  ['https://good.com\\.evil.com/', 'invalid'],
  ['https://good.com%2eevil.com/', 'invalid'],
  ['', 'empty'],
  ['   ', 'empty']
]) {
  test(`web input "${input}" is refused (${error})`, () => {
    assert.deepEqual(resolveWebInput(input, SEARCH), { error });
  });
}

test('isHttpUrl refuses userinfo and accepts the rest', () => {
  assert.equal(isHttpUrl('https://user:pw@example.com/'), false);
  assert.equal(isHttpUrl('https://example.com/a@b'), true, 'an @ in the path is no userinfo');
  assert.equal(isHttpUrl('https://example.com/?mail=a@b.c'), true);
  assert.equal(isHttpUrl('https://example.com:8443/x'), true);
});

test('storableUrl keeps scheme, host and path, logUrl only scheme and host', () => {
  assert.equal(storableUrl('https://example.com/a/b?token=SECRET#frag'), 'https://example.com/a/b');
  assert.equal(storableUrl('http://Example.com:8080?q=1'), 'http://Example.com:8080');
  assert.equal(storableUrl('https://user:pw@example.com/a'), undefined);
  // eslint-disable-next-line no-script-url -- the string is the hostile input that the test expects to be refused, it is never run
  assert.equal(storableUrl('javascript:alert(1)'), undefined);
  assert.equal(logUrl('https://Example.com/private/path?token=SECRET'), 'https://example.com');
  assert.equal(logUrl('https://user:pw@example.com/'), '***');
});

test('hostAllowed: empty allows all, a name matches exactly, a leading dot matches the hosts below it', () => {
  assert.equal(hostAllowed('https://anything.example/', []), true);
  const hosts = ['example.com', '.corp.test'];
  for (const [url, allowed] of [
    ['https://example.com/x', true], ['https://EXAMPLE.com:8443/x', true], ['https://www.example.com/', false],
    ['https://a.corp.test/', true], ['https://a.b.corp.test/', true], ['https://corp.test/', false], ['https://evilcorp.test/', false],
    ['https://example.com.evil.net/', false], ['https://xn--exmple-cua.com/', false], ['https://exämple.com/', false]
  ]) {
    assert.equal(hostAllowed(url, hosts), allowed, url);
  }
});

test('validSearchUrl: {q} must come after the host, no userinfo', () => {
  for (const url of ['https://duckduckgo.com/?q={q}', 'http://s.example/find/{q}', 'https://s.example?q={q}', 'https://s.example:8443#{q}']) assert.equal(validSearchUrl(url), true, url);
  for (const url of [
    'https://{q}.example.com/', 'https://s.example{q}', 'https://user:pw@s.example/?q={q}', 'https://s.example/', 'ftp://s.example/{q}',
    'https://s.example/{q}{q}', 'https://s.example/ {q}', '', undefined, 5, 'https://s{x}.example/{q}'
  ]) assert.equal(validSearchUrl(url), false, String(url));
});

test('the history is newest first, without duplicates, at most 5', () => {
  let list = [];
  for (const url of ['https://a.com', 'https://b.com', 'https://c.com', 'https://d.com', 'https://e.com', 'https://f.com']) list = addToHistory(list, url);
  assert.deepEqual(list, ['https://f.com', 'https://e.com', 'https://d.com', 'https://c.com', 'https://b.com']);
  assert.deepEqual(addToHistory(list, 'https://c.com'), ['https://c.com', 'https://f.com', 'https://e.com', 'https://d.com', 'https://b.com']);
});

//*****[Opening]*****/
async function open(run, text, { pin = true } = {}) {
  if (pin) await pressWithPin(run, W.webOpen, 'clicked', '');
  else await press(run, W.webOpen, 'clicked', '');
  textInput(run.mock, 'prjSP_url', text);
  await advance(run, 100);
}

test('Open asks for the PIN, then for the address, then shows the page', async () => {
  const run = await boot();
  await press(run, W.webOpen, 'clicked', '');
  assert.equal(run.mock.ui.filter((u) => u.args?.FeedbackId === 'prjSP_url').length, 0, 'no address question before the PIN');
  textInput(run.mock, 'prjSP_pin', '4711');
  await advance(run, 100);
  const question = run.mock.ui.filter((u) => u.kind === 'textinput display' && u.args.FeedbackId === 'prjSP_url');
  assert.equal(question.length, 1);
  assert.equal(question[0].args.Duration, 120, 'the dialog goes away when the macro stops listening (ASSUMED parameter)');
  textInput(run.mock, 'prjSP_url', 'youtube.com');
  await advance(run, 100);
  assert.deepEqual(opened(run.mock), ['https://youtube.com']);
  assert.deepEqual(run.mock.ui.find((u) => u.kind === 'webview display').args, { Url: 'https://youtube.com', Title: 'Web' });
});

test('the web view gets the configured title', async () => {
  const run = await boot({ overrides: { texts: { en: { webViewTitle: 'Browser' } } } });
  await open(run, 'example.com');
  assert.equal(run.mock.ui.find((u) => u.kind === 'webview display').args.Title, 'Browser');
});

test('a host:port without a dot is opened as an address', async () => {
  const run = await boot();
  await open(run, 'localhost:8080');
  assert.deepEqual(opened(run.mock), ['https://localhost:8080']);
});

test('an address with user:password is refused with the invalid-address alert', async () => {
  const run = await boot();
  await open(run, 'https://admin:hunter2@example.com/');
  assert.deepEqual(opened(run.mock), []);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /Only http and https/);
  assert.ok(!allLogs(run.mock).includes('hunter2'));
  assert.equal(store(run.mock).webHistory, undefined);
});

test('a search term is encoded and sent to the configured search address', async () => {
  const run = await boot({ overrides: { searchUrl: 'https://search.example.org/find?term={q}&safe=1' } });
  await open(run, 'a b&c');
  assert.deepEqual(opened(run.mock), ['https://search.example.org/find?term=a%20b%26c&safe=1']);
});

test('the default search is DuckDuckGo', async () => {
  const run = await boot();
  await open(run, 'a b');
  assert.deepEqual(opened(run.mock), ['https://duckduckgo.com/?q=a%20b']);
});

// eslint-disable-next-line no-script-url -- the string is the hostile input that the test expects to be refused, it is never run
for (const text of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi']) {
  test(`"${text}" is rejected with an alert and nothing is opened`, async () => {
    const run = await boot();
    await open(run, text);
    assert.deepEqual(opened(run.mock), []);
    assert.equal(alerts(run.mock).length, 1);
    assert.match(alerts(run.mock)[0].args.Text, /Only http and https/);
    assert.equal(store(run.mock).webHistory, undefined);
  });
}

test('an empty entry does nothing', async () => {
  const run = await boot();
  await open(run, '  ');
  assert.deepEqual(opened(run.mock), []);
  assert.equal(alerts(run.mock).length, 0);
});

test('an answer without a question, or twice, opens nothing', async () => {
  const run = await boot();
  textInput(run.mock, 'prjSP_url', 'example.com');
  await advance(run, 100);
  assert.deepEqual(opened(run.mock), []);
  await open(run, 'example.com');
  textInput(run.mock, 'prjSP_url', 'example.org');
  await advance(run, 100);
  assert.deepEqual(opened(run.mock), ['https://example.com']);
});

test('a question that nobody answers expires, and a late answer gets an alert instead of being dropped silently', async () => {
  const run = await boot();
  await pressWithPin(run, W.webOpen, 'clicked', '');
  await advance(run, 121000);
  textInput(run.mock, 'prjSP_url', 'example.com');
  await advance(run, 100);
  assert.deepEqual(opened(run.mock), []);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /The input expired/);
  //only once
  textInput(run.mock, 'prjSP_url', 'example.com');
  await advance(run, 100);
  assert.equal(alerts(run.mock).length, 1);
});

test('the expired-input alert is German in the German UI', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  await pressWithPin(run, W.webOpen, 'clicked', '');
  await advance(run, 121000);
  textInput(run.mock, 'prjSP_url', 'example.com');
  await advance(run, 100);
  assert.match(alerts(run.mock)[0].args.Text, /Die Eingabe ist abgelaufen/);
});

test('an answer that was never asked for gets no alert, and an answer to a closed question neither', async () => {
  const run = await boot();
  textInput(run.mock, 'prjSP_url', 'example.com');
  await advance(run, 100);
  assert.equal(alerts(run.mock).length, 0);
  await pressWithPin(run, W.webOpen, 'clicked', '');
  await advance(run, 700);
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: 'prjSP_url' });
  textInput(run.mock, 'prjSP_url', 'example.com');
  await advance(run, 100);
  assert.equal(alerts(run.mock).length, 0);
  assert.deepEqual(opened(run.mock), []);
});

//*****[The answer asks the gate again]*****/
test('an answer inside the unlock window opens the page without a new PIN prompt', async () => {
  const run = await boot();
  await open(run, 'example.com');
  assert.equal(pinPrompts(run.mock).length, 1);
  assert.deepEqual(opened(run.mock), ['https://example.com']);
});

test('an answer after the unlock window asks for the PIN again and opens the page only with it', async () => {
  const run = await boot({ overrides: { unlockMinutes: 1 } });
  await pressWithPin(run, W.webOpen, 'clicked', '');
  await advance(run, 61000);
  textInput(run.mock, 'prjSP_url', 'example.com');
  await advance(run, 100);
  assert.equal(pinPrompts(run.mock).length, 2, 'the window is over: the PIN is asked');
  assert.deepEqual(opened(run.mock), []);
  await enterPin(run);
  await advance(run, 100);
  assert.deepEqual(opened(run.mock), ['https://example.com']);
});

test('a refused or cancelled PIN after the unlock window opens nothing', async () => {
  const run = await boot({ overrides: { unlockMinutes: 1 } });
  await pressWithPin(run, W.webOpen, 'clicked', '');
  await advance(run, 61000);
  textInput(run.mock, 'prjSP_url', 'example.com');
  await advance(run, 100);
  await enterPin(run, '0000');
  await cancelPin(run);
  await advance(run, 500);
  assert.deepEqual(opened(run.mock), []);
});

test('the recent answer asks the gate again after the unlock window', async () => {
  const run = await boot({ overrides: { unlockMinutes: 1 } });
  await open(run, 'a.com');
  await press(run, W.webRecent, 'clicked', '');
  const prompt = run.mock.ui.filter((u) => u.kind === 'prompt display').at(-1).args;
  assert.equal(prompt.Duration, 120);
  await advance(run, 61000);
  promptResponse(run.mock, 'prjSP_recent', '1');
  await advance(run, 100);
  assert.equal(pinPrompts(run.mock).length, 2);
  assert.equal(opened(run.mock).length, 1);
  await enterPin(run);
  await advance(run, 100);
  assert.deepEqual(opened(run.mock), ['https://a.com', 'https://a.com']);
});

test('a late answer to the recent question gets the expired alert', async () => {
  const run = await boot();
  await open(run, 'a.com');
  await press(run, W.webRecent, 'clicked', '');
  await advance(run, 131000);
  promptResponse(run.mock, 'prjSP_recent', '1');
  await advance(run, 100);
  assert.equal(opened(run.mock).length, 1);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /The input expired/);
});

test('a page that cannot be shown gives an alert and is not remembered', async () => {
  const run = await boot();
  run.mock.failCommand('userinterface webview display');
  await open(run, 'example.com');
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /could not be opened/);
  assert.equal(store(run.mock).webHistory, undefined);
});

test('the error of WebView Display is logged redacted, without the address or the query', async () => {
  const run = await boot();
  run.mock.failCommand('userinterface webview display', new Error('Cannot show https://example.com/private/page?token=SECRET9 now'));
  await open(run, 'https://example.com/private/page?token=SECRET9');
  const text = allLogs(run.mock);
  assert.ok(text.includes('WebView Display failed'));
  for (const part of ['SECRET9', 'token', '/page']) assert.ok(!text.includes(part), `the log contains "${part}"`);
});

//*****[History]*****/
test('the history keeps scheme, host and path only: no query, fragment or userinfo', async () => {
  const run = await boot();
  await open(run, 'https://example.com/a/b?token=SECRET123&x=1#frag');
  await open(run, 'other.org:8443/p?q=1', { pin: false });
  assert.deepEqual(store(run.mock).webHistory, ['https://other.org:8443/p', 'https://example.com/a/b']);
  assert.deepEqual(opened(run.mock), ['https://example.com/a/b?token=SECRET123&x=1#frag', 'https://other.org:8443/p?q=1'], 'the page itself is opened as typed');
  assert.ok(!run.mock.macros.get(STORAGE_NAME).includes('SECRET123'));
  await press(run, W.webRecent, 'clicked', '');
  const prompt = run.mock.ui.filter((u) => u.kind === 'prompt display').at(-1).args;
  assert.equal(prompt['Option.1'], 'https://other.org:8443/p');
});

test('a search is shown but never kept in the history', async () => {
  const run = await boot();
  await open(run, 'my secret query');
  await open(run, 'cats', { pin: false });
  assert.equal(opened(run.mock).length, 2);
  assert.equal(store(run.mock).webHistory, undefined);
  assert.ok(!run.mock.macros.get(STORAGE_NAME).includes('secret'));
});

test('an entry with a query or userinfo in the storage is cut or ignored when it is read', async () => {
  const run = await boot();
  await open(run, 'a.com');
  const content = run.mock.macros.get(STORAGE_NAME)
    .replace('"https://a.com"', '"https://a.com/x?token=LEAK", "https://user:pw@b.com/"');
  run.mock.macros.set(STORAGE_NAME, content);
  await press(run, W.webRecent, 'clicked', '');
  const prompt = run.mock.ui.filter((u) => u.kind === 'prompt display').at(-1).args;
  assert.equal(prompt['Option.1'], 'https://a.com/x');
  assert.equal(prompt['Option.2'], undefined);
  assert.ok(!JSON.stringify(run.mock.ui).includes('LEAK'));
});

test('the history keeps 5 pages, newest first, without duplicates, and survives a restart', async () => {
  const first = await boot();
  for (const site of ['a.com', 'b.com', 'c.com', 'd.com', 'e.com', 'f.com', 'c.com']) await open(first, site, { pin: site === 'a.com' });
  const expected = ['https://c.com', 'https://f.com', 'https://e.com', 'https://d.com', 'https://b.com'];
  assert.deepEqual(store(first.mock).webHistory, expected);
  const second = await restart(first);
  await pressWithPin(second, W.webRecent, 'clicked', '');
  const prompt = second.mock.ui.filter((u) => u.kind === 'prompt display').at(-1).args;
  assert.equal(prompt.FeedbackId, 'prjSP_recent');
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => prompt[`Option.${i}`]), expected.map((url) => url));
  assert.equal(prompt['Option.6'], undefined);
});

test('choosing a recent page opens it and moves it to the front', async () => {
  const run = await boot();
  await open(run, 'a.com');
  await open(run, 'b.com', { pin: false });
  await press(run, W.webRecent, 'clicked', '');
  promptResponse(run.mock, 'prjSP_recent', '2');
  await advance(run, 100);
  assert.equal(opened(run.mock).at(-1), 'https://a.com');
  assert.deepEqual(store(run.mock).webHistory, ['https://a.com', 'https://b.com']);
  //the question is answered: a second answer does nothing
  promptResponse(run.mock, 'prjSP_recent', '2');
  await advance(run, 100);
  assert.equal(opened(run.mock).length, 3);
});

test('an answer to the recent question without the question opens nothing', async () => {
  const run = await boot();
  await open(run, 'a.com');
  promptResponse(run.mock, 'prjSP_recent', '1');
  await advance(run, 100);
  assert.equal(opened(run.mock).length, 1);
});

test('Recent without history gives a hint', async () => {
  const run = await boot();
  await pressWithPin(run, W.webRecent, 'clicked', '');
  assert.equal(run.mock.ui.filter((u) => u.kind === 'prompt display').length, 0);
  assert.match(alerts(run.mock)[0].args.Text, /no recent web pages/);
});

test('an entry of the history in the storage that is not http(s) is ignored', async () => {
  const run = await boot();
  await open(run, 'a.com');
  run.mock.macros.set(STORAGE_NAME, run.mock.macros.get(STORAGE_NAME).replace('"https://a.com"', '"javascript:alert(1)"'));
  await press(run, W.webRecent, 'clicked', '');
  assert.equal(run.mock.ui.filter((u) => u.kind === 'prompt display').length, 0);
});

//*****[Clear web data]*****/
test('the alert after clearing the web data comes after the result (success)', async () => {
  const run = await boot();
  const hold = run.mock.hold('WebEngine DeleteStorage');
  await pressWithPin(run, W.webClear, 'clicked', '');
  assert.equal(hold.arrivals, 1);
  assert.equal(alerts(run.mock).length, 0, 'no alert while the command is running');
  hold.release();
  await advance(run, 100);
  assert.equal(run.mock.recordsOf('webengine deletestorage').length, 1);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /was deleted/);
});

test('clearing the web data also clears the history', async () => {
  const run = await boot();
  await open(run, 'a.com');
  await open(run, 'b.com', { pin: false });
  assert.equal(store(run.mock).webHistory.length, 2);
  await pressWithPin(run, W.webClear, 'clicked', '');
  assert.deepEqual(store(run.mock).webHistory, []);
  await press(run, W.webRecent, 'clicked', '');
  assert.equal(run.mock.ui.filter((u) => u.kind === 'prompt display').length, 0);
  assert.match(alerts(run.mock).at(-1).args.Text, /no recent web pages/);
});

test('the history is cleared even when the web data command fails', async () => {
  const run = await boot();
  await open(run, 'a.com');
  run.mock.failCommand('webengine deletestorage');
  await pressWithPin(run, W.webClear, 'clicked', '');
  assert.deepEqual(store(run.mock).webHistory, []);
});

test('the alert after clearing the web data comes after the result (failure)', async () => {
  const run = await boot();
  run.mock.failCommand('webengine deletestorage');
  await pressWithPin(run, W.webClear, 'clicked', '');
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /could not be deleted/);
});

//*****[Logs]*****/
test('no log contains a query string, a search term or a PIN', async () => {
  const run = await boot();
  await open(run, 'example.com/private/path?token=SECRET123&x=1#frag');
  await open(run, 'my secret query', { pin: false });
  // eslint-disable-next-line no-script-url -- the string is the hostile input that the test expects to be refused, it is never run
  await open(run, 'javascript:alert("SECRETJS")', { pin: false });
  const text = allLogs(run.mock);
  for (const part of ['SECRET123', 'token=', 'secret query', 'secret%20query', 'SECRETJS', 'frag', 'x=1', '4711', 'private', '/path']) assert.ok(!text.includes(part), `the log contains "${part}"`);
  assert.ok(text.includes('Opening https://example.com'), 'scheme and host are logged');
  assert.ok(!text.includes('example.com/'), 'not even the first path segment');
  assert.ok(text.includes('https://duckduckgo.com'), 'the search host is logged');
});

//*****[searchUrl and webAllowedHosts in the configuration]*****/
for (const searchUrl of ['https://{q}.evil.example/', 'https://user:pw@search.example/?q={q}', 'https://search.example/', 'ftp://search.example/{q}']) {
  test(`searchUrl "${searchUrl}" falls back to the default with a warning`, async () => {
    const run = await boot({ overrides: { searchUrl } });
    assert.match(allLogs(run.mock), /searchUrl must start with/);
    await open(run, 'cats');
    assert.deepEqual(opened(run.mock), ['https://duckduckgo.com/?q=cats']);
    assert.ok(!allLogs(run.mock).includes('pw@'));
  });
}

test('a searchUrl with {q} after the host works', async () => {
  const run = await boot({ overrides: { searchUrl: 'https://search.example:8443?term={q}' } });
  await open(run, 'cats');
  assert.deepEqual(opened(run.mock), ['https://search.example:8443?term=cats']);
});

test('webAllowedHosts: only these hosts are opened, the others get an alert', async () => {
  const run = await boot({ overrides: { webAllowedHosts: ['example.com', '.corp.test', 'duckduckgo.com'] } });
  await open(run, 'example.com/page');
  await open(run, 'a.corp.test', { pin: false });
  await open(run, 'cats', { pin: false });
  assert.deepEqual(opened(run.mock), ['https://example.com/page', 'https://a.corp.test', 'https://duckduckgo.com/?q=cats']);
  assert.equal(alerts(run.mock).length, 0);
  for (const refused of ['www.example.com', 'corp.test', 'evil.org', 'https://example.com.evil.net/']) await open(run, refused, { pin: false });
  assert.equal(opened(run.mock).length, 3);
  assert.equal(alerts(run.mock).length, 4);
  assert.match(alerts(run.mock)[0].args.Text, /not on the list of allowed hosts/);
  assert.ok(!allLogs(run.mock).includes('evil.net/'));
});

test('webAllowedHosts: a search needs the host of searchUrl in the list', async () => {
  const run = await boot({ overrides: { webAllowedHosts: ['example.com'] } });
  assert.match(allLogs(run.mock), /host of searchUrl \(duckduckgo\.com\) is not in webAllowedHosts/);
  await open(run, 'cats');
  assert.deepEqual(opened(run.mock), []);
  assert.equal(alerts(run.mock).length, 1);
});

test('webAllowedHosts: Recent does not open a host that is no longer allowed', async () => {
  const first = await boot();
  await open(first, 'a.com');
  const second = await restart(first, { overrides: { webAllowedHosts: ['b.com'] } });
  await pressWithPin(second, W.webRecent, 'clicked', '');
  promptResponse(second.mock, 'prjSP_recent', '1');
  await advance(second, 100);
  assert.deepEqual(opened(second.mock), []);
  assert.match(alerts(second.mock).at(-1).args.Text, /not on the list/);
});

test('webAllowedHosts that is not usable allows no address at all', async () => {
  const run = await boot({ overrides: { webAllowedHosts: 'example.com' } });
  assert.match(allLogs(run.mock), /webAllowedHosts must be a list/);
  await open(run, 'example.com');
  assert.deepEqual(opened(run.mock), []);
  assert.equal(alerts(run.mock).length, 1);
});

test('webAllowedHosts with a bad entry ignores only that entry', async () => {
  const run = await boot({ overrides: { webAllowedHosts: ['example.com', 'not a host', 5] } });
  assert.match(allLogs(run.mock), /webAllowedHosts must be a list/);
  await open(run, 'example.com');
  assert.deepEqual(opened(run.mock), ['https://example.com']);
});
