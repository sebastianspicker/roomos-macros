// The formatting helpers of scripts/format.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kb } from '../../scripts/format.js';

test('kb: one decimal', () => {
  assert.equal(kb(1536), '1.5 KB');
});
