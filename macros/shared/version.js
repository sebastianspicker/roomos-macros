//The version of a macro, read from its banner. Pure (no xapi), so the deploy script in Node uses it too.
//Only text that is a version (1 to 3 digits, three parts) is ever returned: nothing else of the content can leak
const HEAD_CHARS = 2000;
const VERSION_REGEX = /^\d{1,3}-\d{1,3}-\d{1,3}$/;
//Line 2 of a bundle of this collection: "<Name> <a-b-c>"
const BANNER_LINE = /^[A-Za-z][A-Za-z0-9_]*[ \t]+(\d{1,3}-\d{1,3}-\d{1,3})[ \t]*$/;
//" * Version: 2-5-0" in the header of USB_Mode_Version_2
const HEADER_LINE = /^[ \t*]*Version:[ \t]*(\d{1,3}-\d{1,3}-\d{1,3})[ \t]*$/;

//ASSUMPTION, to verify on a device: the content that Macros Macro Get returns is the text of the macro as it was saved, so the banner
//is still line 2 (bundles of this collection) or inside the first comment block (USB_Mode_Version_2)
//Resolves the version text ('1-0-0') or undefined
export function parseVersion(content) {
  if (typeof content !== 'string') {
    return undefined;
  }
  //A leading BOM and blank space are ignored; lines end with LF, CRLF or CR
  const lines = content.slice(0, HEAD_CHARS).replace(/^\uFEFF/, '').replace(/^\s+/, '').split(/\r\n|\r|\n/);
  //Both forms are inside a comment that starts on line 1
  if (!lines[0].startsWith('/*')) {
    return undefined;
  }
  const banner = lines.length > 1 ? BANNER_LINE.exec(lines[1]) : null;
  if (banner) {
    return banner[1];
  }
  //Otherwise the first comment block only, up to its end
  for (const line of lines) {
    const found = HEADER_LINE.exec(line);
    if (found) {
      return found[1];
    }
    if (line.includes('*/')) {
      break;
    }
  }
  return undefined;
}

//-1, 0 or 1, numeric per part ('1-10-0' is newer than '1-9-0'); undefined when one of them is not a version
export function compareVersions(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !VERSION_REGEX.test(a) || !VERSION_REGEX.test(b)) {
    return undefined;
  }
  const x = a.split('-').map(Number);
  const y = b.split('-').map(Number);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) {
      return x[i] < y[i] ? -1 : 1;
    }
  }
  return 0;
}
