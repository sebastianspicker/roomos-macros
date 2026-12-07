import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, request, dismiss, panelClicked, answerCategory, answerText, allLogs, answeringAtStart,
  infoLines, TARGETS, URL, HEADER, DESCRIPTION, CONTACT, MINUTE, PANEL, STORAGE
} from './helpers.js';

afterEach(cleanupAll);

// Whatever the person typed, the URL of the target and its headers must not reach the log
const SECRETS = [DESCRIPTION, CONTACT, 'SECRET-DESCRIPTION', 'SECRET-CONTACT', 'anna@example.test', 'SECRET-PATH-TOKEN', '/services/T000', URL, HEADER, 'SECRET-HEADER-TOKEN'];
const assertClean = (mock, what) => {
  const text = allLogs(mock);
  for (const secret of SECRETS) assert.equal(text.includes(secret), false, `${what}: the log shows "${secret}"`);
};

test('a sent request logs the category and the result, nothing the person typed', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  await request(run, { category: '2', description: DESCRIPTION, contact: CONTACT });
  assertClean(run.mock, 'sent');
  assert.match([...infoLines(run.mock)].join('\n'), /Help request "Display\/laptop": sent/);
});

test('a queued request, a failing endpoint and a retry leave no secret in the log', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true }, config: { 'HttpClient Mode': 'Off' } });
  await request(run, { description: DESCRIPTION, contact: CONTACT, wait: 30000 });
  await advance(run, 12 * MINUTE);
  run.mock.setConfig('HttpClient Mode', 'On');
  await advance(run, 12 * MINUTE);
  assertClean(run.mock, 'queued');
  assert.match([...infoLines(run.mock)].join('\n'), /Help request "Audio\/video": queued/);
  //the redacted address may be shown, never the path with the secret
  assert.match(allLogs(run.mock), /hooks\.example\.test/);
});

test('a refused request and an error text with the URL leave no secret in the log', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  run.mock.http.respond(URL, { fail: 401, Body: `unauthorized ${HEADER} ${DESCRIPTION}` });
  await request(run, { description: DESCRIPTION, contact: CONTACT, wait: 30000 });
  assertClean(run.mock, 'refused');
  assert.match([...infoLines(run.mock)].join('\n'), /Help request "Audio\/video": failed/);
});

test('a cancelled request and a dismissed input leave no secret in the log', async () => {
  const run = await boot({ overrides: { ...TARGETS, askContact: true } });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '1');
  await advance(run, 100);
  answerText(run.mock, 'description', DESCRIPTION);
  await advance(run, 100);
  await dismiss(run, 'contact');
  answerText(run.mock, 'contact', CONTACT);
  await advance(run, 10 * MINUTE);
  assertClean(run.mock, 'cancelled');
});

test('the storage holds neither the URL nor the headers, and its writes show no values in the log', async () => {
  const run = await boot({ overrides: TARGETS });
  run.mock.endpoint.up = false;
  await request(run, { description: DESCRIPTION, wait: 30000 });
  const store = JSON.stringify(run.mock.getStore(STORAGE));
  for (const secret of [URL, 'SECRET-PATH-TOKEN', HEADER, 'SECRET-HEADER-TOKEN']) assert.equal(store.includes(secret), false, `the storage holds "${secret}"`);
  assertClean(run.mock, 'storage');
  assert.match(allLogs(run.mock), /Local Write Complete => "Help_Button" : \{"outbox" : <\d+ characters>\}/);
});

test('a restart with a waiting request leaves no secret in the log', async () => {
  const first = await boot({ overrides: TARGETS });
  first.mock.endpoint.up = false;
  await request(first, { description: DESCRIPTION, wait: 30000 });
  const second = await restart(first, { extraCommands: answeringAtStart() });
  await advance(second, 30000);
  assertClean(first.mock, 'before the restart');
  assertClean(second.mock, 'after the restart');
});
