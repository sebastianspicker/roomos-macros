import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { captureConsole } from './helpers.js';

const { createLogger } = await import('../../macros/shared/log.js');

let capture;
afterEach(() => capture?.restore());

test('every level logs an object with the macro name first', () => {
  capture = captureConsole();
  const log = createLogger('My_Macro');
  log.debug({ Message: 'd' });
  log.info({ Message: 'i', Extra: 1 });
  log.warn({ Message: 'w', Associated_Function: 'f()' });
  log.error({ Message: 'e', Error: 'boom' });
  assert.deepEqual(capture.calls, [
    { level: 'debug', args: [{ Macro: 'My_Macro', Message: 'd' }] },
    { level: 'info', args: [{ Macro: 'My_Macro', Message: 'i', Extra: 1 }] },
    { level: 'warn', args: [{ Macro: 'My_Macro', Message: 'w', Associated_Function: 'f()' }] },
    { level: 'error', args: [{ Macro: 'My_Macro', Message: 'e', Error: 'boom' }] }
  ]);
  assert.deepEqual(Object.keys(capture.calls[0].args[0]), ['Macro', 'Message']);
});

test('a string becomes the Message', () => {
  capture = captureConsole();
  createLogger('M').warn('careful');
  assert.deepEqual(capture.calls[0].args, [{ Macro: 'M', Message: 'careful' }]);
});
