//The HTTPS transport of the xAPI: TLS with CA validation or a pinned fingerprint, one POST /putxml per request.
//The only module (besides the build check of scripts/deploy.js) that uses the network
import { readFile } from 'node:fs/promises';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import { DEFAULT_TIMEOUT_MS, normalizeFingerprint } from './args.js';
import { MAX_ANSWER_BYTES } from './device.js';

//verify must be given: false only where the certificate is compared with a pin or just read (--print-fingerprint)
export function connectTls({ host, port, ca, verify, timeoutMs }) {
  if (typeof verify !== 'boolean') {
    throw new TypeError('connectTls needs an explicit verify');
  }
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host, port, ca, rejectUnauthorized: verify, servername: net.isIP(host) ? undefined : host
    });
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('the connection timed out')));
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      socket.setTimeout(0);
      socket.removeListener('error', reject);
      resolve(socket);
    });
  });
}

//The certificate of the device without sending anything
export async function readCertificate({ host, port, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const socket = await connectTls({ host, port, verify: false, timeoutMs });
  const certificate = socket.getPeerCertificate();
  socket.destroy();
  return { fingerprint: String(certificate.fingerprint256 ?? ''), commonName: String(certificate.subject?.CN ?? '') };
}

async function systemAndExtraCa(extraFile) {
  const ca = [...tls.getCACertificates('default')];
  try {
    ca.push(...tls.getCACertificates('system'));
  } catch {
    //Node without system certificates: the bundled ones remain
  }
  return extraFile === undefined ? ca : [...ca, await readFile(extraFile, 'utf8')];
}

//Credentials are used only for the Authorization header; no error message contains them
export function createHttpsTransport({ host, port, user, password, ca, fingerprint, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const authorization = `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
  let caList;
  return {
    async send(xml, { timeoutMs: limit = timeoutMs } = {}) {
      const body = Buffer.from(xml, 'utf8');
      const options = {
        host, port, method: 'POST', path: '/putxml', timeout: limit,
        servername: net.isIP(host) ? undefined : host,
        headers: { 'Content-Type': 'text/xml', 'Content-Length': body.length, Authorization: authorization, Connection: 'close' }
      };
      if (fingerprint === undefined) {
        options.agent = false;
        options.rejectUnauthorized = true;
        caList ??= systemAndExtraCa(ca);
        options.ca = await caList;
      } else {
        //The pin is checked before the first HTTP byte: only a socket that matched is handed to the request
        const socket = await connectTls({ host, port, verify: false, timeoutMs: limit });
        const presented = normalizeFingerprint(socket.getPeerCertificate().fingerprint256 ?? '');
        if (presented !== fingerprint) {
          socket.destroy();
          throw new Error(`the certificate of the device does not match --fingerprint (it presents ${presented ?? 'none'}); nothing was sent`);
        }
        //No agent: with an agent the request would open its own connection and ignore the socket that matched
        options.createConnection = () => socket;
      }
      return new Promise((resolve, reject) => {
        //Declared first because settle() uses it; the timer starts once the request exists
        // eslint-disable-next-line prefer-const -- assigned below, after the request it destroys has been created
        let deadline;
        //Every way out clears the timer
        const settle = (action, value) => {
          clearTimeout(deadline);
          action(value);
        };
        const request = https.request(options, response => {
          const chunks = [];
          let size = 0;
          response.on('data', chunk => {
            size += chunk.length;
            if (size > MAX_ANSWER_BYTES) {
              chunks.length = 0;
              settle(reject, new Error('the answer of the device is too large'));
              request.destroy();
            } else {
              chunks.push(chunk);
            }
          });
          response.on('end', () => {
            if (response.statusCode < 200 || response.statusCode > 299) {
              settle(reject, new Error(response.statusCode === 401 || response.statusCode === 403
                ? `the device refused the user (HTTP ${response.statusCode}); the user needs an admin or integrator role`
                : `the device answered HTTP ${response.statusCode}`));
            } else {
              settle(resolve, Buffer.concat(chunks).toString('utf8'));
            }
          });
          response.on('error', error => settle(reject, error));
          response.on('close', () => settle(reject, new Error('the connection closed before the answer was complete')));
        });
        deadline = setTimeout(() => request.destroy(new Error('the request timed out')), limit);
        request.on('timeout', () => request.destroy(new Error('the request timed out')));
        request.on('error', error => settle(reject, error));
        request.on('close', () => clearTimeout(deadline));
        request.end(body);
      });
    }
  };
}
