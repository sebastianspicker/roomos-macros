//A small tolerant XML reader and writer helpers for the putxml answers of a device
const MAX_XML_DEPTH = 100;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(text) {
  return text.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));/g, (whole, dec, hex, name) => {
    if (name) {
      return ENTITIES[name];
    }
    const code = dec !== undefined ? Number(dec) : parseInt(hex, 16);
    return code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
  });
}

//& < > cover the markup and make ']]>' safe (it becomes ']]&gt;'); a CR is written as a character reference because an XML
//parser would otherwise turn CRLF into LF and the content would no longer match its hash
export function escapeXml(text) {
  const value = String(text);
  //eslint-disable-next-line no-control-regex
  if (!value.isWellFormed() || /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(value)) {
    throw new Error('the content has characters that XML cannot carry (control characters or broken surrogates)');
  }
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
}

//Small tolerant reader: elements, attributes, text (entities decoded), CDATA, comments and declarations are skipped.
//An element is { name, attrs, children } where a child is an element or a string
export function parseXml(text) {
  const rootNode = { name: '#root', attrs: {}, children: [] };
  const stack = [rootNode];
  const tag = /<([^\s/>!?][^\s/>]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
  const attribute = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    const top = stack[stack.length - 1];
    if (lt === -1) {
      top.children.push(decodeXml(text.slice(i)));
      break;
    }
    if (lt > i) {
      top.children.push(decodeXml(text.slice(i, lt)));
    }
    if (text.startsWith('<!--', lt)) {
      i = skipTo(text, '-->', lt + 4);
    } else if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      if (end === -1) {
        throw new Error('malformed XML answer');
      }
      top.children.push(text.slice(lt + 9, end));
      i = end + 3;
    } else if (text.startsWith('<?', lt)) {
      i = skipTo(text, '?>', lt + 2);
    } else if (text.startsWith('<!', lt)) {
      i = skipTo(text, '>', lt + 2);
    } else if (text.startsWith('</', lt)) {
      const end = text.indexOf('>', lt);
      if (end === -1 || stack.length === 1 || text.slice(lt + 2, end).trim() !== top.name) {
        throw new Error('malformed XML answer');
      }
      stack.pop();
      i = end + 1;
    } else {
      tag.lastIndex = lt;
      const match = tag.exec(text);
      if (!match) {
        throw new Error('malformed XML answer');
      }
      const attrs = {};
      for (const [, key, double, single] of match[2].matchAll(attribute)) {
        attrs[key] = decodeXml(double ?? single);
      }
      const node = { name: match[1], attrs, children: [] };
      top.children.push(node);
      if (match[3] !== '/') {
        if (stack.length > MAX_XML_DEPTH) {
          throw new Error('the XML answer is nested too deeply');
        }
        stack.push(node);
      }
      i = tag.lastIndex;
    }
  }
  if (stack.length !== 1) {
    throw new Error('malformed XML answer');
  }
  return rootNode;
}

function skipTo(text, end, from) {
  const at = text.indexOf(end, from);
  if (at === -1) {
    throw new Error('malformed XML answer');
  }
  return at + end.length;
}

export const textOf = node => (node ? node.children.filter(child => typeof child === 'string').join('') : '');
export const childOf = (node, name) => node.children.find(child => typeof child !== 'string' && child.name === name);

//In document order; iterative, so a deep tree cannot overflow the stack
export function descendants(node, name, found = []) {
  const todo = [...node.children].reverse();
  while (todo.length) {
    const child = todo.pop();
    if (typeof child !== 'string') {
      if (name === undefined || child.name === name) {
        found.push(child);
      }
      for (let i = child.children.length - 1; i >= 0; i--) {
        todo.push(child.children[i]);
      }
    }
  }
  return found;
}
