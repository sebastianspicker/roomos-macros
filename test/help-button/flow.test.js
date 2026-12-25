import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, advance, cleanupAll, request, dismiss, panelClicked, textInput, answerCategory, answerText, idOf, stepOfId, prompts, inputs, alerts, posts, delivered,
  usbAnswering, promptResponse, URL, TARGETS, FB, PANEL, DESCRIPTION, CONTACT, MINUTE
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const DIAGNOSTICS = [
  { Level: 'Warning', Type: 'CameraStatus', Description: 'The camera is not connected' },
  { Level: 'Info', Type: 'Other', Description: 'Only information' },
  { Level: 'Error', Type: 'Network', Description: 'No DHCP answer' },
  { Level: 'Critical', Type: 'Disk', Description: 'Disk almost full' },
  { Level: 'Warning', Type: 'Audio', Description: 'Microphone muted by the system' }
];

test('a click asks for a category: the four categories and Cancel, in English', async () => {
  const run = await boot({ overrides: TARGETS });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 1);
  const [prompt] = prompts(run.mock);
  assert.match(prompt.args.FeedbackId, /^prjHELP_fb_category_\d+$/);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => prompt.args[`Option.${n}`]), ['Audio/video', 'Display/laptop', 'Call/meeting', 'Other', 'Cancel']);
  assert.equal(prompt.args['Option.6'], undefined);
  assert.equal(inputs(run.mock).length, 0, 'nothing else yet');
  assert.equal(run.mock.http.requests.length, 0);
});

test('the categories and texts are German on a German device', async () => {
  const run = await boot({ overrides: TARGETS, config: { 'UserInterface Language': 'German' } });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  const [prompt] = prompts(run.mock);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => prompt.args[`Option.${n}`]), ['Audio/Video', 'Bildschirm/Laptop', 'Anruf/Meeting', 'Sonstiges', 'Abbrechen']);
  answerCategory(run.mock, '4');
  await advance(run, 100);
  assert.equal(inputs(run.mock)[0].args.Title, 'Problem beschreiben');
  answerText(run.mock, 'description', '');
  await advance(run, 5000);
  assert.equal(alerts(run.mock)[0].args.Text, 'Danke, die Anfrage wurde gesendet.');
  //the category that is sent stays English
  assert.equal(delivered(run.mock)[0].fields.Category, 'Other');
});

test('the full flow sends one request with the title, the text and the fields', async () => {
  const run = await boot({
    overrides: { ...TARGETS, askContact: true },
    extraCommands: usbAnswering(true),
    status: { 'Diagnostics Message': DIAGNOSTICS, 'SystemUnit State NumberOfActiveCalls': '1' }
  });
  await request(run, { category: '2', description: DESCRIPTION, contact: CONTACT });
  assert.equal(posts(run.mock).length, 1);
  const [post] = posts(run.mock);
  assert.equal(post.url, 'https://hooks.example.test/services/T000/SECRET-PATH-TOKEN');
  assert.deepEqual(post.args.Header.sort(), ['Authorization: Bearer SECRET-HEADER-TOKEN', 'Content-Type: application/json']);
  const body = JSON.parse(post.body);
  assert.equal(body.title, 'Help request: Display/laptop – Room 55');
  assert.equal(body.text, DESCRIPTION);
  assert.equal(body.severity, 'warning');
  assert.deepEqual(body.fields, {
    'Category': 'Display/laptop',
    'Contact': CONTACT,
    'Active calls': 1,
    'Diagnostics warnings and errors': 4,
    'Diagnostics': 'The camera is not connected; No DHCP answer; Disk almost full',
    'USB mode': 'active'
  });
  assert.equal(body.device.name, 'Room 55');
  assert.match(body.device.softwareVersion, /^11\.28/);
  assert.equal(body.device.productId, 'Cisco Webex Room 55');
  //the person is thanked
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'Thanks, the request was sent.');
  assert.equal(alerts(run.mock)[0].args.Title, 'Request help');
  assertContract(run.mock, { prefix: 'prjHELP_' });
});

test('the inputs ask for a description, then a contact; the contact is not asked by default', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '1');
  await advance(run, 100);
  assert.deepEqual(inputs(run.mock).map((input) => stepOfId(input.args.FeedbackId)), [FB.description]);
  assert.equal(inputs(run.mock)[0].args.Title, 'Describe the problem');
  assert.equal(inputs(run.mock)[0].args.SubmitText, 'Next');
  answerText(run.mock, 'description', 'Text');
  await advance(run, 100);
  assert.deepEqual(inputs(run.mock).map((input) => stepOfId(input.args.FeedbackId)), [FB.description, FB.contact]);
  assert.equal(inputs(run.mock)[1].args.SubmitText, 'Send');
  assert.equal(posts(run.mock).length, 0, 'nothing is sent before the last answer');
});

test('an empty description is allowed, and the contact is left out of the fields', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  await request(run, { category: '1', description: '', contact: '   ' });
  const [body] = delivered(run.mock);
  assert.equal(body.text, '');
  assert.equal(Object.hasOwn(body.fields, 'Contact'), false);
  assert.equal(body.title, 'Help request: Audio/video – Room 55');
});

test('askDescription: false sends right after the category', async () => {
  const run = await boot({ overrides: { ...TARGETS, askDescription: false } });
  await request(run, { category: '3' });
  assert.equal(inputs(run.mock).length, 0);
  assert.equal(delivered(run.mock).length, 1);
  assert.equal(delivered(run.mock)[0].fields.Category, 'Call/meeting');
  assert.equal(delivered(run.mock)[0].text, '');
});

test('without diagnostics, calls and USB mode answers the fields say so', async () => {
  const run = await boot({ overrides: TARGETS });
  await request(run, { description: 'x' });
  const [body] = delivered(run.mock);
  assert.equal(body.fields['Diagnostics warnings and errors'], 0);
  assert.equal(Object.hasOwn(body.fields, 'Diagnostics'), false);
  assert.equal(body.fields['USB mode'], 'unknown', 'no answer to the bus query');
  assert.equal(body.fields['Active calls'], 0);
});

test('a status that cannot be read is left out of the fields, the request is still sent', async () => {
  const run = await boot({ overrides: TARGETS });
  run.mock.failStatus('Diagnostics Message');
  run.mock.failStatus('SystemUnit State NumberOfActiveCalls');
  await request(run, { description: 'x' });
  const [body] = delivered(run.mock);
  assert.equal(Object.hasOwn(body.fields, 'Active calls'), false);
  assert.equal(Object.hasOwn(body.fields, 'Diagnostics warnings and errors'), false);
  assert.equal(body.fields['USB mode'], 'unknown');
});

test('long answers are shortened, and the text of an input is trimmed', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  await request(run, { description: `  ${'d'.repeat(5000)}  `, contact: `${'c'.repeat(900)}` });
  const [body] = delivered(run.mock);
  assert.ok(body.text.length <= 1000);
  assert.ok(body.fields.Contact.length <= 200);
});

// --- Cancel and dismissal ----------------------------------------------------------------------------------------------

test('Cancel in the category prompt sends nothing', async () => {
  const run = await boot({ overrides: TARGETS });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '5');
  await advance(run, 30 * MINUTE);
  assert.equal(inputs(run.mock).length, 0);
  assert.equal(run.mock.http.requests.length, 0);
  assert.equal(alerts(run.mock).length, 0);
});

test('dismissing the category prompt cancels the request; an answer that comes later is dropped', async () => {
  const run = await boot({ overrides: TARGETS });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  await dismiss(run, 'category');
  answerCategory(run.mock, '1');
  await advance(run, 100);
  answerText(run.mock, 'description', 'late');
  await advance(run, 30 * MINUTE);
  assert.equal(inputs(run.mock).length, 0);
  assert.equal(run.mock.http.requests.length, 0);
  assert.equal(alerts(run.mock).length, 0);
});

test('dismissing the description or the contact cancels the request', async () => {
  for (const step of ['description', 'contact']) {
    const run = await boot({ overrides: { ...TARGETS, askContact: true } });
    panelClicked(run.mock, PANEL);
    await advance(run, 100);
    answerCategory(run.mock, '1');
    await advance(run, 100);
    if (step === 'contact') {
      answerText(run.mock, 'description', 'first');
      await advance(run, 100);
    }
    const id = idOf(run.mock, step);
    await dismiss(run, step);
    //an answer that arrives after the dismissal is dropped
    textInput(run.mock, id, 'late');
    await advance(run, 30 * MINUTE);
    assert.equal(run.mock.http.requests.length, 0, `${step}: nothing is sent`);
    assert.equal(alerts(run.mock).length, 0);
    cleanupAll();
  }
});

test('a Clear event right after an input was shown or answered is no dismissal', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '1');
  //the device clears the prompt after the answer, and the input right after it was displayed
  run.mock.emit('UserInterface Message Prompt Cleared', { FeedbackId: idOf(run.mock, 'category') });
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: idOf(run.mock, 'description') });
  await advance(run, 100);
  answerText(run.mock, 'description', 'still there');
  await advance(run, 100);
  assert.deepEqual(inputs(run.mock).map((input) => stepOfId(input.args.FeedbackId)), [FB.description, FB.contact]);
});

test('answers to inputs that are not on the screen are dropped', async () => {
  const run = await boot({ overrides: TARGETS });
  //no flow at all
  answerText(run.mock, 'description', 'x');
  answerText(run.mock, 'contact', 'x');
  answerCategory(run.mock, '1');
  await advance(run, 1000);
  assert.equal(inputs(run.mock).length, 0);
  assert.equal(prompts(run.mock).length, 0);
  //in the description step: the contact answer, a repeated category answer and an unknown id are dropped
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '2');
  await advance(run, 100);
  answerText(run.mock, 'contact', 'wrong step');
  answerCategory(run.mock, '3');
  textInput(run.mock, 'other_feedback', 'x');
  await advance(run, 1000);
  assert.equal(inputs(run.mock).length, 1);
  assert.equal(run.mock.http.requests.length, 0);
  answerText(run.mock, 'description', 'right');
  await advance(run, 5000);
  const [body] = delivered(run.mock);
  assert.equal(body.fields.Category, 'Display/laptop', 'the first answer counted');
  assert.equal(body.text, 'right');
  //an answer after the request was sent changes nothing
  answerText(run.mock, 'description', 'again');
  await advance(run, 1000);
  assert.equal(posts(run.mock).length, 1);
});

test('an unknown option number cancels the request', async () => {
  const run = await boot({ overrides: TARGETS });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '9');
  await advance(run, 1000);
  assert.equal(inputs(run.mock).length, 0);
  assert.equal(run.mock.http.requests.length, 0);
});

test('a new tap while the prompt is open starts again', async () => {
  const run = await boot({ overrides: TARGETS });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 2);
  assert.equal(run.mock.commandsOf('userinterface message prompt clear').length, 1, 'the first prompt is taken down');
});

// --- The timeout -------------------------------------------------------------------------------------------------------

test('an abandoned request resets after 5 minutes and takes its input down', async () => {
  const run = await boot({ overrides: TARGETS });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '1');
  await advance(run, 4 * MINUTE);
  assert.equal(run.mock.commandsOf('userinterface message textinput clear').length, 0, 'still waiting after 4 minutes');
  await advance(run, 61000);
  assert.deepEqual(run.mock.commandsOf('userinterface message textinput clear').map((c) => c.args), [{ FeedbackId: idOf(run.mock, 'description') }]);
  //the answer that comes now is dropped
  answerText(run.mock, 'description', 'too late');
  await advance(run, 1000);
  assert.equal(run.mock.http.requests.length, 0);
  assert.equal(alerts(run.mock).length, 0);
  //the next tap starts a new request
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 2);
});

test('every answer restarts the timeout', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  await advance(run, 4 * MINUTE);
  answerCategory(run.mock, '1');
  await advance(run, 4 * MINUTE);
  answerText(run.mock, 'description', 'd');
  await advance(run, 4 * MINUTE);
  answerText(run.mock, 'contact', 'c');
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 1, 'twelve minutes in all, but never five minutes without an answer');
});

test('flowTimeoutSeconds sets the timeout', async () => {
  const run = await boot({ overrides: { ...TARGETS, flowTimeoutSeconds: 30 } });
  panelClicked(run.mock, PANEL);
  await advance(run, 31000);
  assert.equal(run.mock.commandsOf('userinterface message prompt clear').length, 1);
});

// --- Per-request FeedbackIds, the timeout race, the response time --------------------------------------------------------

test('every request has its own FeedbackIds; the answer of an earlier request is dropped', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  const first = idOf(run.mock, 'category');
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  const second = idOf(run.mock, 'category');
  assert.notEqual(first, second);
  assert.match(first, /^prjHELP_fb_category_\d+$/);
  //the answer to the first prompt (still on the screen of a slow device) does nothing
  promptResponse(run.mock, first, '1');
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, 0);
  promptResponse(run.mock, second, '1');
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, 1);
  const description = inputs(run.mock)[0].args.FeedbackId;
  assert.match(description, /^prjHELP_fb_description_\d+$/);
  //an answer with the id of the first request, and one with the plain name, are dropped
  textInput(run.mock, description.replace(/\d+$/, String(Number(/\d+$/.exec(description)[0]) - 1)), 'old');
  textInput(run.mock, 'prjHELP_fb_description', 'plain');
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, 1, 'no contact step yet');
  textInput(run.mock, description, 'new');
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, 2);
});

test('a late answer of a request that was finished is dropped even when a new one is open', async () => {
  const run = await boot({ overrides: { ...TARGETS, cooldownSeconds: 0 } });
  await request(run, { description: 'one' });
  const oldDescription = idOf(run.mock, 'description');
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '1');
  await advance(run, 100);
  textInput(run.mock, oldDescription, 'stale');
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 1, 'the stale answer sent nothing');
  answerText(run.mock, 'description', 'fresh');
  await advance(run, 5000);
  assert.deepEqual(delivered(run.mock).map((body) => body.text), ['one', 'fresh']);
});

test('the timeout does not drop a request that an answer moved on while the prompt was taken down', async () => {
  const run = await boot({ overrides: TARGETS });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  const hold = run.mock.hold('userinterface message prompt clear');
  await advance(run, 5 * MINUTE);
  assert.equal(hold.arrivals, 1, 'the timeout takes the prompt down, and that waits');
  //the person answers just now
  answerCategory(run.mock, '1');
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, 1, 'the description is asked');
  hold.release();
  await advance(run, 100);
  answerText(run.mock, 'description', 'made it');
  await advance(run, 5000);
  assert.deepEqual(delivered(run.mock).map((body) => body.text), ['made it']);
});

test('a tap while the prompt is taken down, with an answer that sends the request, does not reset the answers', async () => {
  const run = await boot({ overrides: { ...TARGETS, askDescription: false } });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 1);
  const hold = run.mock.hold('userinterface message prompt clear');
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(hold.arrivals, 1, 'the second tap takes the prompt down, and that waits');
  //the answer comes just now: the request is sent
  answerCategory(run.mock, '1');
  await advance(run, 100);
  hold.release();
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 1, 'the request was sent');
  assert.equal(prompts(run.mock).length, 1, 'no new request was started over the one that was sent');
});

test('a delivery that takes longer than 12 seconds is answered with the queued alert, and goes on in the background', async () => {
  const run = await boot({ overrides: TARGETS });
  const hold = run.mock.http.respond(URL, { hold: true });
  await request(run, { description: 'slow', wait: 10000 });
  assert.equal(alerts(run.mock).length, 0, 'still waiting after 10 seconds');
  await advance(run, 5000);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'Thanks, the request is saved. It will be sent as soon as the connection works.');
  //it arrives after all
  hold.release();
  await advance(run, 30000);
  assert.deepEqual(run.mock.getStore('Help_Button_Storage').Help_Button.outbox, [], 'delivered, nothing waits any more');
  assert.equal(alerts(run.mock).length, 1, 'no second alert');
});
