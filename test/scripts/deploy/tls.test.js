//Real TLS against a local server on 127.0.0.1 with a certificate made by the openssl CLI (the tests are skipped without it)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { main } from '../../../scripts/deploy.js';
import { createHttpsTransport } from '../../../scripts/deploy/transport.js';
import { makeTempDir, removeTempDir } from '../../support/tmp.js';
import { capture, distIsCurrent, PASSWORD_MARKER, USER_MARKER } from './fake-device.js';

const hasOpenssl = spawnSync('openssl', ['version']).status === 0;
const bidi = String.fromCharCode(0x202e);
const zeroWidth = String.fromCharCode(0x200b);
const ANSWER = '<Command><MacroGetResult status="OK"></MacroGetResult></Command>';

async function withServer(fn) {
  const dir = makeTempDir('deploy');
  let server;
  try {
    const generated = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'key.pem'),
      '-out', path.join(dir, 'cert.pem'), '-days', '2', '-subj', '/CN=deploy-test-cn', '-addext', 'subjectAltName=IP:127.0.0.1'], { encoding: 'utf8' });
    if (generated.status !== 0) {
      return false;
    }
    const cert = await readFile(path.join(dir, 'cert.pem'), 'utf8');
    const state = { bytes: 0, connections: 0, requests: [] };
    server = https.createServer({ key: await readFile(path.join(dir, 'key.pem')), cert }, (request, response) => {
      const chunks = [];
      request.on('data', chunk => chunks.push(chunk));
      request.on('end', () => {
        state.requests.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
        const body = state.requests.at(-1).body;
        if (body.includes('BIG')) {
          response.setHeader('Content-Type', 'text/xml');
          response.end(Buffer.alloc(17 * 1024 * 1024, 'x'));
          return;
        }
        if (body.includes('ABORT')) {
          //Headers and a part of the body, then the connection dies
          response.setHeader('Content-Length', '1000');
          response.write('<Command>');
          setTimeout(() => request.socket.destroy(), 50);
          return;
        }
        response.setHeader('Content-Type', 'text/xml');
        response.end(ANSWER);
      });
    });
    server.on('secureConnection', socket => {
      state.connections++;
      socket.on('data', chunk => {
        state.bytes += chunk.length;
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    await fn({ dir, port: server.address().port, fingerprint: new X509Certificate(cert).fingerprint256, certFile: path.join(dir, 'cert.pem'), state });
    return true;
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    removeTempDir(dir);
  }
}

const transportFor = (port, extra) => createHttpsTransport({ host: '127.0.0.1', port, user: USER_MARKER, password: PASSWORD_MARKER, timeoutMs: 5000, ...extra });

test('a wrong fingerprint is an error and the server receives no HTTP byte', { skip: !hasOpenssl && 'openssl is not installed' }, async t => {
  const ran = await withServer(async ({ port, state }) => {
    const transport = transportFor(port, { fingerprint: 'ab'.repeat(32) });
    await assert.rejects(() => transport.send('<Command/>'), error => {
      assert.match(error.message, /does not match --fingerprint/);
      assert.ok(!error.message.includes(PASSWORD_MARKER));
      return true;
    });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(state.bytes, 0);
    assert.equal(state.requests.length, 0);
  });
  if (!ran) {
    t.skip('this openssl cannot make the test certificate');
  }
});

test('the right fingerprint (any case, with colons) lets the request through with its Authorization header', { skip: !hasOpenssl && 'openssl is not installed' }, async t => {
  const ran = await withServer(async ({ port, fingerprint, state }) => {
    const { normalizeFingerprint } = await import('../../../scripts/deploy/args.js');
    const transport = transportFor(port, { fingerprint: normalizeFingerprint(fingerprint.toLowerCase()) });
    const answer = await transport.send('<Command><Macros><Macro><Get/></Macro></Macros></Command>');
    assert.equal(answer, ANSWER);
    assert.equal(state.requests.length, 1);
    assert.equal(state.connections, 1, 'the request uses the connection whose pin matched');
    const [request] = state.requests;
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/putxml');
    assert.equal(request.headers['content-type'], 'text/xml');
    assert.equal(request.headers.authorization, `Basic ${Buffer.from(`${USER_MARKER}:${PASSWORD_MARKER}`).toString('base64')}`);
    assert.equal(request.body, '<Command><Macros><Macro><Get/></Macro></Macros></Command>');
  });
  if (!ran) {
    t.skip('this openssl cannot make the test certificate');
  }
});

test('without a pin the certificate must validate: self-signed fails, --ca makes it work', { skip: !hasOpenssl && 'openssl is not installed' }, async t => {
  const ran = await withServer(async ({ port, certFile, state }) => {
    await assert.rejects(() => transportFor(port).send('<Command/>'), error => {
      assert.ok(!error.message.includes(PASSWORD_MARKER));
      return true;
    });
    assert.equal(state.requests.length, 0);
    assert.equal(await transportFor(port, { ca: certFile }).send('<Command/>'), ANSWER);
    assert.equal(state.requests.length, 1);
  });
  if (!ran) {
    t.skip('this openssl cannot make the test certificate');
  }
});

test('--print-fingerprint prints fingerprint and CN and sends nothing', { skip: !hasOpenssl && 'openssl is not installed' }, async t => {
  const ran = await withServer(async ({ port, fingerprint, state }) => {
    const io = capture();
    const code = await main(['--host', `127.0.0.1:${port}`, '--print-fingerprint'], { env: {}, stdin: { isTTY: false }, stdout: io.stdout, stderr: io.stderr, verifyDist: distIsCurrent });
    assert.equal(code, 0, io.err());
    assert.match(io.out(), new RegExp(`SHA-256 fingerprint: ${fingerprint}`));
    assert.match(io.out(), /Subject CN: deploy-test-cn/);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(state.bytes, 0);
    assert.equal(state.requests.length, 0);
  });
  if (!ran) {
    t.skip('this openssl cannot make the test certificate');
  }
});

test('--print-fingerprint shows the common name as one clean line', async () => {
  const io = capture();
  const code = await main(['--host', 'x', '--print-fingerprint'], {
    env: { ROOMOS_USER: USER_MARKER, ROOMOS_PASSWORD: PASSWORD_MARKER }, stdout: io.stdout, stderr: io.stderr,
    readCertificate: async () => ({ fingerprint: 'AA:BB', commonName: `room${bidi}\n55${zeroWidth}` })
  });
  assert.equal(code, 0);
  assert.match(io.out(), /Subject CN: room 55\n/);
  assert.ok(!io.out().includes(bidi) && !io.out().includes(zeroWidth));
});

test('a dry run over the pinned connection reads the macro list and writes nothing', { skip: !hasOpenssl && 'openssl is not installed' }, async t => {
  const ran = await withServer(async ({ port, fingerprint, state }) => {
    const io = capture();
    const code = await main(['--host', `127.0.0.1:${port}`, '--fingerprint', fingerprint, '--only', 'Soft_Mute'], {
      env: { ROOMOS_USER: USER_MARKER, ROOMOS_PASSWORD: PASSWORD_MARKER }, stdin: { isTTY: false }, stdout: io.stdout, stderr: io.stderr, verifyDist: distIsCurrent
    });
    assert.equal(code, 0, io.err());
    assert.match(io.out(), /create\s+Soft_Mute/);
    assert.equal(state.requests.length, 1);
    assert.ok(state.requests[0].body.includes('<Get>'));
    assert.ok(!io.all().includes(PASSWORD_MARKER));
  });
  if (!ran) {
    t.skip('this openssl cannot make the test certificate');
  }
});

test('answers over 16 MB are an error; a connection that dies after the headers rejects and leaves no timer behind', { skip: !hasOpenssl && 'openssl is not installed' }, async t => {
  const ran = await withServer(async ({ port, certFile }) => {
    const transport = transportFor(port, { ca: certFile, timeoutMs: 20000 });
    await assert.rejects(() => transport.send('<Command>BIG</Command>'), /too large/);
    const timers = () => process.getActiveResourcesInfo().filter(name => name === 'Timeout').length;
    const before = timers();
    await assert.rejects(() => transport.send('<Command>ABORT</Command>'), /closed before the answer was complete|aborted|socket hang up|ECONNRESET/);
    assert.ok(timers() <= before, 'the deadline timer of the failed request is cleared');
  });
  if (!ran) {
    t.skip('this openssl cannot make the test certificate');
  }
});
