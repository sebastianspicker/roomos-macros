import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostOf } from '../../macros/shared/hostname.js';

test('hostOf cuts at ; : ? > and white space, lower-cases and strips one trailing dot', () => {
  assert.equal(hostOf('sip:4711@Host.example:5060;transport=tcp'), 'host.example');
  assert.equal(hostOf('<sip:123.pw@zoomcrc.com>'), 'zoomcrc.com');
  assert.equal(hostOf('sip:1@zoomcrc.com.'), 'zoomcrc.com');
  assert.equal(hostOf(undefined), '');
});
