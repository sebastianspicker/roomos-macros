// The XML reader and writer of the deploy script (scripts/deploy/xml.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeXml, parseXml, descendants } from '../../../scripts/deploy/xml.js';

test('XML reader: elements, attributes, entities, CDATA, comments', () => {
  const tree = parseXml(`<?xml version="1.0"?><!-- c --><Command><R status='OK' n="a&quot;b"><T>a &lt; b &#x1F600; &#65; <![CDATA[<raw>&amp;]]></T><E/></R></Command>`);
  const r = parseXml('<a x="1"><b>t&amp;</b><c/></a>');
  assert.equal(r.children[0].attrs.x, '1');
  const command = tree.children.find(node => node.name === 'Command');
  assert.equal(command.children[0].attrs.n, 'a"b');
  assert.equal(command.children[0].children[0].children.join(''), 'a < b \u{1F600} A <raw>&amp;');
  assert.throws(() => parseXml('<a><b></a>'));
  assert.throws(() => escapeXml('a\u0000b'));
});

test('XML limits: nesting depth is capped and descendants() does not recurse', () => {
  assert.throws(() => parseXml('<a>'.repeat(101) + '</a>'.repeat(101)), /nested too deeply/);
  assert.doesNotThrow(() => parseXml('<a>'.repeat(90) + '</a>'.repeat(90)));
  let node = { name: 'leaf', attrs: {}, children: [] };
  for (let i = 0; i < 100000; i++) {
    node = { name: 'n', attrs: {}, children: [node] };
  }
  assert.equal(descendants(node, 'leaf').length, 1);
  const tree = parseXml('<r><a><b/></a><c/></r>');
  assert.deepEqual(descendants(tree).map(n => n.name), ['r', 'a', 'b', 'c'], 'document order');
});
