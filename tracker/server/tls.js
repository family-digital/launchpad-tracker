// The Tracker's own TLS listener, so the proxy in front of it (a cluster's ingress) reaches it over TLS rather than
// plain HTTP on the network between them. TLS 1.3 alone, and the hybrid post-quantum X25519MLKEM768 alone: a client
// that offers no hybrid is refused, never served classically. The certificate and key are files (a Secret that
// cert-manager renews, say), read again when the certificate's file changes: no restart, and a connection already
// open keeps the certificate it was given.
import { readFileSync, unwatchFile, watchFile } from 'node:fs';
import { createServer } from 'node:https';
import { log } from './log.js';

/** The one key exchange it agrees (OpenSSL's name), and the oldest TLS it speaks. */
export const TLS_GROUPS = 'X25519MLKEM768';
export const TLS_MIN_VERSION = 'TLSv1.3';
/** How often the certificate's file is looked at for a renewal (ms). */
export const TLS_WATCH_MS = 30_000;

/** The secure context's options: the files read now, and the version and group above. */
function contextOf({ certFile, keyFile }) {
  return { cert: readFileSync(certFile), key: readFileSync(keyFile), minVersion: TLS_MIN_VERSION, ecdhCurve: TLS_GROUPS };
}

/**
 * `app` served over TLS on `port` (`host`, every address when left out), `onListening` called once it is.
 * Answers `{ server, reload }`: `reload()` reads the files again, as a renewal does, and answers whether it could;
 * when it can't (a key that doesn't match, a file half there), the certificate before is still served.
 */
export function serveTls(app, { port, certFile, keyFile, host, watchMs = TLS_WATCH_MS }, onListening) {
  const server = createServer(contextOf({ certFile, keyFile }), app);
  const reload = () => {
    try {
      server.setSecureContext(contextOf({ certFile, keyFile }));
      log.info('tls certificate read again', { certFile });
      return true;
    } catch (err) {
      log.error('tls certificate not read again; the one before is still served', { certFile, err });
      return false;
    }
  };
  // A Secret's files change by a swap of the directory they're in, so the file's identity is compared, not only its time.
  const changed = (now, before) => now.mtimeMs !== before.mtimeMs || now.ino !== before.ino;
  watchFile(certFile, { interval: watchMs, persistent: false }, (now, before) => {
    if (changed(now, before)) reload();
  });
  server.on('close', () => unwatchFile(certFile));
  server.listen(port, host, onListening);
  return { server, reload };
}
