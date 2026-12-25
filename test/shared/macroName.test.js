import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';

const { detectMacroName, rawMacroName } = await import('../../macros/shared/macroName.js');

test('the file name of the url is the macro name', () => {
  assert.equal(detectMacroName('Fallback', 'file:///macros/My_Macro-2.js'), 'My_Macro-2');
  assert.equal(detectMacroName('Fallback', 'https://device/macros/Room.Control.mjs?x=1#y'), 'Room.Control');
  assert.equal(detectMacroName('Fallback', 'file:///macros/My%20Macro.js'), 'Fallback');
});

test('the fallback is used for names the storage must not get', () => {
  assert.equal(detectMacroName('Fallback', 'file:///macros/__proto__.js'), 'Fallback');
  assert.equal(detectMacroName('Fallback', 'file:///macros/constructor.js'), 'Fallback');
  assert.equal(detectMacroName('Fallback', 'file:///macros/' + 'a'.repeat(65) + '.js'), 'Fallback');
  assert.equal(detectMacroName('Fallback', 'file:///macros/.js'), 'Fallback');
  assert.equal(detectMacroName('Fallback', 'file:///macros/%E0%A4%A.js'), 'Fallback');
  assert.equal(detectMacroName('Fallback', ''), 'Fallback');
});

test('without a url the file of the module itself is used', () => {
  assert.equal(detectMacroName('Fallback'), 'macroName');
});

test('rawMacroName keeps a name that is no storage key; without a URL there is none', () => {
  assert.equal(rawMacroName('file:///macros/Macro%20Manager.js?v=1'), 'Macro Manager');
  assert.equal(detectMacroName('Macro_Manager', 'file:///macros/Macro%20Manager.js'), 'Macro_Manager');
  assert.equal(rawMacroName('file:///macros/%E0%A4%A.js'), undefined);
  assert.equal(rawMacroName(''), undefined);
});
