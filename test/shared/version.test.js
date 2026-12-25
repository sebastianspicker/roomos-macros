import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseVersion, compareVersions } from '../../macros/shared/version.js';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');

test('parseVersion reads the banner of a bundle (line 2)', () => {
  assert.equal(parseVersion('/********************************************************\nCall_Guard 1-0-0\n\nText'), '1-0-0');
  assert.equal(parseVersion('/****\r\nSoft_Mute 1-12-3\r\n'), '1-12-3');
  assert.equal(parseVersion('/****\nName 001-002-003  \n'), '001-002-003');
});

test('parseVersion reads the header of USB_Mode_Version_2 (inside the first comment block)', () => {
  const header = '/****\nCopyright (c) 2022 Cisco\nLicense, Version 1.1 (the "License")\n *\n * Version: 2-5-0\n * Released: 03/24/21\n ****/\ncode';
  assert.equal(parseVersion(header), '2-5-0');
  //after the end of the first comment block it does not count
  assert.equal(parseVersion('/* short */\n// Version: 2-5-0\n'), undefined);
  assert.equal(parseVersion('/****\n * x\n ****/\n * Version: 2-5-0\n'), undefined);
});

test('parseVersion returns nothing but a version', () => {
  for (const content of [undefined, null, 5, {}, '', 'x', '\n', 'a\nb', '/****\nName 1-0\n', '/****\nName 1-0-0-1\n', '/****\nName 1-0-x\n',
    '/****\nName 1-0-0 and more text\n', '/****\nName 1234-0-0\n', '/****\n1-0-0\n', '/****\nTwo Words 1-0-0\n', 'const x = "Name 1-0-0";']) {
    assert.equal(parseVersion(content), undefined, JSON.stringify(content));
  }
  //only the first 2000 characters are looked at
  assert.equal(parseVersion(`/****\n${'x'.repeat(2100)}\nName 1-0-0\n`), undefined);
  assert.equal(parseVersion(`/****\n${'x'.repeat(2100)}\n * Version: 1-0-0\n`), undefined);
  assert.equal(parseVersion(`/****\n${'x'.repeat(1900)} * Version: 1-0-0\n`), undefined, 'only a line of its own');
  //text of the content never leaks: the result is a version or undefined
  const secret = parseVersion('/****\nName 1-0-0 SECRET_TOKEN\n');
  assert.equal(secret, undefined);
});

test('parseVersion needs a comment on line 1, ignores a BOM and leading space, and reads every line ending', () => {
  //the banner form needs the comment as well
  assert.equal(parseVersion('const x = 1;\nCall_Guard 1-0-0\n'), undefined);
  assert.equal(parseVersion('// Call_Guard\nCall_Guard 1-0-0\n'), undefined);
  assert.equal(parseVersion('\nCall_Guard 1-0-0\n'), undefined);
  assert.equal(parseVersion('\uFEFF/****\nCall_Guard 1-0-0\n'), '1-0-0');
  assert.equal(parseVersion('\uFEFF\n  \t/****\nCall_Guard 1-0-0\n'), '1-0-0');
  assert.equal(parseVersion('/****\rCall_Guard 1-0-0\rText\r'), '1-0-0', 'CR only');
  assert.equal(parseVersion('/****\r\nCall_Guard 1-0-0\r\n'), '1-0-0');
  assert.equal(parseVersion('/****\r * Version: 2-5-0\r ****/\rcode'), '2-5-0');
  assert.equal(parseVersion('\uFEFF/****\r\n * Version: 2-5-0\r\n ****/\r\n'), '2-5-0');
  assert.equal(parseVersion('/****\r ****/\r * Version: 2-5-0\r'), undefined, 'after the first comment block');
});

test('parseVersion finds a version in every current dist/*.js file', () => {
  const files = fs.readdirSync(DIST).filter((file) => file.endsWith('.js'));
  assert.ok(files.length >= 20, `${files.length} files`);
  for (const file of files) {
    const content = fs.readFileSync(path.join(DIST, file), 'utf8');
    const version = parseVersion(content);
    assert.match(String(version), /^\d{1,3}-\d{1,3}-\d{1,3}$/, file);
    if (file !== 'USB_Mode_Version_2.js') {
      assert.equal(content.split('\n')[1], `${file.slice(0, -3)} ${version}`, file);
    }
  }
  //The version in the text of the banner, not one of the many in its changelog
  const usb = fs.readFileSync(path.join(DIST, 'USB_Mode_Version_2.js'), 'utf8');
  assert.equal(parseVersion(usb), /^ \* Version: (\S+)$/m.exec(usb)[1]);
});

test('compareVersions is numeric per part', () => {
  assert.equal(compareVersions('1-0-0', '1-0-0'), 0);
  assert.equal(compareVersions('1-0-0', '1-1-0'), -1);
  assert.equal(compareVersions('1-1-0', '1-0-0'), 1);
  assert.equal(compareVersions('1-9-0', '1-10-0'), -1, 'not as text');
  assert.equal(compareVersions('2-0-0', '1-99-99'), 1);
  assert.equal(compareVersions('1-0-1', '1-0-2'), -1);
  assert.equal(compareVersions('01-0-0', '1-0-0'), 0);
  for (const bad of [undefined, null, '', 'x', '1-0', 5]) {
    assert.equal(compareVersions(bad, '1-0-0'), undefined);
    assert.equal(compareVersions('1-0-0', bad), undefined);
  }
});
