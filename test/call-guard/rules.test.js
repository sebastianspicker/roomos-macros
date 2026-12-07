import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAddress, parseEntry, isAllowed, isEmergency, addressKind, hostForAlert } from '../../macros/call-guard/rules.js';

const list = (...entries) => entries.map((entry) => {
  const parsed = parseEntry(entry);
  assert.equal(parsed.problem, undefined, entry);
  return parsed;
});

test('parseAddress strips the scheme, the parameters, the headers and the port, and lower-cases', () => {
  assert.deepEqual(parseAddress('sip:Alice@Host.Example:5060;transport=tcp'), { user: 'alice', host: 'host.example', number: '' });
  assert.deepEqual(parseAddress('<sip:bob@x.example>'.slice(1)), { user: 'bob', host: 'x.example', number: '' });
  assert.deepEqual(parseAddress('sip:bob@x.example>;tag=1'), { user: 'bob', host: 'x.example', number: '' });
  assert.deepEqual(parseAddress('h323:carol@gw.example'), { user: 'carol', host: 'gw.example', number: '' });
  assert.deepEqual(parseAddress('tel:+49 341-3355;phone-context=x'), { user: '', host: '', number: '+493413355' });
  assert.deepEqual(parseAddress('(0341) 33-55'), { user: '', host: '', number: '03413355' });
  assert.deepEqual(parseAddress('Zoomcrc.com'), { user: '', host: 'zoomcrc.com', number: '' });
  assert.deepEqual(parseAddress('Zoomcrc.com:5060'), { user: '', host: 'zoomcrc.com', number: '' });
  assert.deepEqual(parseAddress('1.2.3.4'), { user: '', host: '1.2.3.4', number: '' });
  assert.equal(parseAddress(undefined).bad, 'host');
});

test('addresses that are not clear have nothing to compare and a reason', () => {
  assert.equal(parseAddress('a@@b').bad, 'multiple-at');
  assert.equal(parseAddress('a@evil.com@allowed.com').bad, 'multiple-at');
  assert.equal(parseAddress('x@allowed.com;maddr=evil.com').bad, 'maddr');
  assert.equal(parseAddress('sip:x@allowed.com;transport=tcp;MADDR = evil.com').bad, 'maddr');
  assert.equal(parseAddress('SIPS:bob@x.example?subject=hi').bad, 'header');
  assert.equal(parseAddress('sip:a@allowed.com;m%61ddr=1.2.3.4').bad, 'maddr');
  assert.equal(parseAddress('a@bad host').bad, 'host');
  assert.equal(parseAddress('a@[2001:db8::1]:5060').bad, 'host');
  assert.equal(parseAddress('2001:db8::1').bad, 'host');
  assert.equal(parseAddress('[::1]').bad, 'host');
  assert.equal(parseAddress('11/2').bad, 'host');
  assert.deepEqual(parseAddress('mailto:x@allowed.com'), { user: '', host: '', number: '', bad: 'scheme', scheme: 'mailto' });
});

test('a domain entry matches the host and its subdomains, a leading dot only the subdomains', () => {
  const entries = list('zoomcrc.com', '.uni.example');
  for (const address of ['user@zoomcrc.com', 'sip:user@x.zoomcrc.com', 'USER@A.B.ZOOMCRC.COM:5061', 'sips:u@zoomcrc.com;transport=tls', 'zoomcrc.com',
    'u@a.uni.example']) {
    assert.equal(isAllowed(entries, address), true, address);
  }
  for (const address of ['user@evil-zoomcrc.com', 'user@zoomcrc.com.evil.example', 'user@uni.example', 'user@notuni.example', 'user@example.com', '', 'zoomcrc']) {
    assert.equal(isAllowed(entries, address), false, address);
  }
});

test('must block: tricks with @, parameters, schemes, look-alike characters and IP literals', () => {
  const entries = list('allowed.com', '1234', 'prefix:49', '10.1.1.10', 'zoomcrc.com');
  for (const address of [
    'sip:a@evil.com;x=@allowed.com',
    'a@evil.com@allowed.com',
    'x@allowed.com;maddr=evil.com',
    'sip:x@allowed.com;transport=tcp;maddr=1.2.3.4',
    '1.2.3.4',
    '49.1.2.3',
    '10.11.1.0',
    'user@49.1.2.3',
    // eslint-disable-next-line no-script-url -- the string is the hostile input that the test expects to be refused, it is never run
    'javascript:allowed.com',
    'mailto:x@allowed.com',
    'http://allowed.com',
    'sip:x@allowed.comKevil.example',
    'x@zoomcrc.comK',
    'x@zoomcrc.cöm',
    'x@[::1]',
    '[2001:db8::1]',
    'x@evil.com?h=@allowed.com',
    'x@evil.com>@allowed.com',
    'zoomcrc.com;a@evil.com',
    'sip:zoomcrc.com?a@evil.com',
    'zoomcrc.com>a@evil.com',
    '+49341;x@evil.com',
    'a@zoomcrc.com;x@evil.com',
    'sip:a@zoomcrc.com?x@evil.com',
    'x@evil.com;y@zoomcrc.com',
    'sip:a@zoomcrc.com;m%61ddr=1.2.3.4',
    'sip:a@zoomcrc.com?Route=%3Csip:evil.com;lr%3E'
  ]) {
    assert.equal(isAllowed(entries, address), false, address);
  }
  //the same address without the trick is allowed
  assert.equal(isAllowed(entries, 'sip:a@allowed.com;transport=tcp'), true);
  assert.equal(isAllowed(entries, 'sips:u@zoomcrc.com;transport=tls'), true);
  assert.equal(isAllowed(entries, '10.1.1.10'), true);
  assert.equal(isAllowed(entries, 'x@10.1.1.10:5060'), true);
});

test('an IPv4 entry matches that address only, a number is never an IP address', () => {
  assert.deepEqual(parseEntry('10.1.1.10'), { kind: 'domain', value: '10.1.1.10', subdomainsOnly: false, exact: true });
  assert.ok(parseEntry('.10.1.1.10').problem);
  const entries = list('10.1.1.10');
  assert.equal(isAllowed(entries, 'x@1.10.1.1.10'), false);
  assert.equal(isAllowed(entries, '10.1.1.100'), false);
  assert.equal(isAllowed(list('1234'), '1.2.3.4'), false);
  assert.equal(isAllowed(list('prefix:49'), '49.1.2.3'), false);
  assert.equal(isAllowed(list('112'), '1.1.2'), false);
});

test('a SIP address is judged by its host only: a number entry does not match user@host', () => {
  const entries = list('+493413355', 'prefix:+49341');
  assert.equal(isAllowed(entries, '+493413355@evil.example'), false);
  assert.equal(isAllowed(entries, 'sip:+49341999@evil.example'), false);
});

test('number entries compare digits and a leading plus only; dots and slashes are no noise', () => {
  const entries = list('+49 341 3355', 'prefix:+4930');
  assert.equal(isAllowed(entries, '+493413355'), true);
  assert.equal(isAllowed(entries, 'tel:+49-341-3355'), true);
  assert.equal(isAllowed(entries, '(+49) 341 3355'), true, 'brackets are noise');
  assert.equal(isAllowed(entries, '+49.341.3355'), false);
  assert.equal(isAllowed(entries, '+49/341/3355'), false);
  assert.equal(isAllowed(entries, '+4934133555'), false);
  assert.equal(isAllowed(entries, '493413355'), false);
  assert.equal(isAllowed(entries, '+49301234'), true);
  assert.equal(isAllowed(entries, '+4931234'), false);
  assert.equal(isAllowed(entries, 'zoomcrc.com'), false);
});

test('an emergency call is a bare number that equals an entry exactly', () => {
  const entries = list('112', '110');
  for (const address of ['112', 'tel:112', ' 112 ', 'sip:112', '1 1 2', '(110)']) {
    assert.equal(isEmergency(entries, address), true, address);
  }
  for (const address of ['1.1.2', '11/2', '112@evil.example', 'sip:112@evil.example', '1121', '+112', '112.example.com', '112;maddr=evil.com', '112;a@evil.com', '112?a@evil.com', 'tel:112;x@evil.com', 'foo:112', 'tel:112;phone-context=evil.com', '112;x', '']) {
    assert.equal(isEmergency(entries, address), false, address);
  }
  assert.equal(isEmergency(list('prefix:11'), '112'), false, 'a prefix is no emergency entry');
});

test('a prefix needs at least two digits and an empty address is never allowed', () => {
  assert.ok(parseEntry('prefix:+').problem);
  assert.ok(parseEntry('prefix:4').problem);
  assert.equal(parseEntry('prefix:+49').problem, undefined);
  assert.equal(isAllowed(list('prefix:+49'), ''), false);
  assert.equal(isAllowed([], '+4912'), false);
});

test('entries that are not valid are reported: no dot, not ASCII, not a domain', () => {
  for (const bad of ['', '  ', 'not a domain', 'a@b.example', 'sip:x.example', 'exa mple.com', '-bad-.example', 5, null, {}, 'x'.repeat(101),
    'com', 'localhost', '.com', 'münchen.example', 'zoomcrc.cöm', 'Keep.example', '.1.2.3.4', '+49.341']) {
    assert.ok(parseEntry(bad).problem, JSON.stringify(bad));
  }
  assert.deepEqual(parseEntry('  ZoomCRC.com '), { kind: 'domain', value: 'zoomcrc.com', subdomainsOnly: false, exact: false });
  assert.deepEqual(parseEntry('.Uni.example'), { kind: 'domain', value: 'uni.example', subdomainsOnly: true, exact: false });
  assert.deepEqual(parseEntry('xn--mnchen-3ya.example'), { kind: 'domain', value: 'xn--mnchen-3ya.example', subdomainsOnly: false, exact: false });
  assert.deepEqual(parseEntry('112'), { kind: 'number', value: '112' });
  assert.deepEqual(parseEntry('0049 (341) 33'), { kind: 'number', value: '004934133' });
});

test('addressKind names the kind of a destination and nothing of the address', () => {
  assert.equal(addressKind('+4915112345678'), 'number');
  assert.equal(addressKind('sip:secretperson@evil.example:5060'), 'SIP URI');
  assert.equal(addressKind('zoomcrc.com'), 'SIP URI');
  assert.equal(addressKind('sip:a@b.example@c.example'), 'other');
  assert.equal(addressKind(''), 'other');
});

test('hostForAlert gives the host of a SIP address only', () => {
  assert.equal(hostForAlert('sip:a@Evil.example:5060'), 'evil.example');
  assert.equal(hostForAlert('+4915112345678'), '');
  assert.equal(hostForAlert('evil.example'), '');
});
