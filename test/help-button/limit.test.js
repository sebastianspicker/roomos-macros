import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, answerCategory, restart, advance, cleanupAll, request, panelClicked, prompts, alerts, delivered, TARGETS, PANEL, MINUTE } from './helpers.js';

afterEach(cleanupAll);

const TWO = { ...TARGETS, cooldownSeconds: 0, maxPerHour: 2 };

test('a tap right after a request shows the wait, and no prompt', async () => {
  const run = await boot({ overrides: TARGETS });
  await request(run, { description: 'one' });
  assert.equal(delivered(run.mock).length, 1);
  const before = prompts(run.mock).length;
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, before, 'no prompt');
  const last = alerts(run.mock).at(-1);
  assert.match(last.args.Text, /^A request was just sent, please wait (\d+) seconds\.$/);
  const seconds = Number(/(\d+)/.exec(last.args.Text)[1]);
  assert.ok(seconds > 100 && seconds <= 120, `${seconds} seconds left`);
});

test('the wait is shown in German on a German device', async () => {
  const run = await boot({ overrides: TARGETS, config: { 'UserInterface Language': 'German' } });
  await request(run, { description: 'eins' });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.match(alerts(run.mock).at(-1).args.Text, /^Eine Anfrage wurde gerade gesendet, bitte warten Sie \d+ Sekunden\.$/);
});

test('after the cooldown the next request goes through', async () => {
  const run = await boot({ overrides: TARGETS });
  await request(run, { description: 'one' });
  await advance(run, 115000);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 1, 'still limited at 120 s - 5 s');
  await advance(run, 10000);
  await request(run, { description: 'two' });
  assert.deepEqual(delivered(run.mock).map((body) => body.text), ['one', 'two']);
});

test('a request that was cancelled does not count', async () => {
  const run = await boot({ overrides: TARGETS });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '5');
  await advance(run, 100);
  await request(run, { description: 'now' });
  assert.equal(delivered(run.mock).length, 1);
});

test('cooldownSeconds: 0 allows requests one after another', async () => {
  const run = await boot({ overrides: { ...TARGETS, cooldownSeconds: 0 } });
  await request(run, { description: 'one' });
  await request(run, { description: 'two' });
  assert.equal(delivered(run.mock).length, 2);
});

test('maxPerHour limits the requests of an hour, and the oldest one frees a place after the hour', async () => {
  const run = await boot({ overrides: TWO });
  await request(run, { description: 'one' });
  await advance(run, 10 * MINUTE);
  await request(run, { description: 'two' });
  await advance(run, 10 * MINUTE);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(delivered(run.mock).length, 2);
  const text = alerts(run.mock).at(-1).args.Text;
  assert.match(text, /^There were too many requests in the last hour, please try again in (\d+) minutes\.$/);
  const minutes = Number(/in (\d+) minutes/.exec(text)[1]);
  assert.ok(minutes >= 39 && minutes <= 41, `${minutes} minutes`);
  //after 41 minutes the first request is older than an hour
  await advance(run, 41 * MINUTE);
  await request(run, { description: 'three' });
  assert.deepEqual(delivered(run.mock).map((body) => body.text), ['one', 'two', 'three']);
});

test('the limit survives a restart', async () => {
  const first = await boot({ overrides: TWO });
  await request(first, { description: 'one' });
  await request(first, { description: 'two' });
  const second = await restart(first);
  panelClicked(second.mock, PANEL);
  await advance(second, 100);
  assert.equal(prompts(second.mock).length, 0);
  assert.match(alerts(second.mock).at(-1).args.Text, /too many requests/);
  //the pause as well
  const cooling = await boot({ overrides: TARGETS });
  await request(cooling, { description: 'one' });
  const again = await restart(cooling);
  panelClicked(again.mock, PANEL);
  await advance(again, 100);
  assert.equal(prompts(again.mock).length, 0);
  assert.match(alerts(again.mock).at(-1).args.Text, /please wait/);
  await advance(again, 2 * MINUTE);
  panelClicked(again.mock, PANEL);
  await advance(again, 100);
  assert.equal(prompts(again.mock).length, 1);
});

test('a request that was queued counts: the pause applies', async () => {
  const run = await boot({ overrides: TARGETS });
  run.mock.endpoint.up = false;
  await request(run, { description: 'queued', wait: 30000 });
  assert.match(alerts(run.mock).at(-1).args.Text, /saved/);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 1, 'only the prompt of the first request');
  assert.match(alerts(run.mock).at(-1).args.Text, /please wait/);
});

test('every submitted request counts, also one the server refused for good', async () => {
  const run = await boot({ overrides: TARGETS });
  run.mock.http.respond(/hooks\.example\.test/, { fail: 403, Body: 'forbidden' });
  await request(run, { description: 'refused', wait: 30000 });
  assert.match(alerts(run.mock).at(-1).args.Text, /could not be sent/);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 1, 'no new prompt: the pause applies');
  assert.match(alerts(run.mock).at(-1).args.Text, /please wait/);
});

test('a request that was refused counts for the limit of the hour as well', async () => {
  const run = await boot({ overrides: TWO });
  run.mock.http.respond(/hooks\.example\.test/, { fail: 403, Body: 'forbidden' });
  await request(run, { description: 'one', wait: 30000 });
  await request(run, { description: 'two', wait: 30000 });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.match(alerts(run.mock).at(-1).args.Text, /too many requests/);
});

test('a time in the future (the clock was set back) counts as now: the pause still applies', async () => {
  const run = await boot({ overrides: TARGETS });
  await request(run, { description: 'one' });
  const prompted = prompts(run.mock).length;
  //one hour back: the stored time lies in the future. It must not be forgotten
  await run.clock.set('2026-10-21T07:00:00');
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, prompted, 'no prompt');
  assert.match(alerts(run.mock).at(-1).args.Text, /^A request was just sent, please wait (\d+) seconds\.$/);
  const seconds = Number(/(\d+)/.exec(alerts(run.mock).at(-1).args.Text)[1]);
  assert.ok(seconds > 100 && seconds <= 120, `${seconds} seconds`);
  //and it ends after the pause, counted from the moment of the change
  await advance(run, 121000);
  await request(run, { description: 'two' });
  assert.equal(delivered(run.mock).length, 2);
});
