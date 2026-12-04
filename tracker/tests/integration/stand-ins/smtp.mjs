// A stand-in for an SMTP server (SES's SMTP endpoint), speaking the protocol on
// a local port, so the Tracker's real mailer (nodemailer, `server/mail.js`)
// sends to it unchanged, and keeping every message it is given. Node's own
// modules only.
//
//   const smtp = await smtpStandIn();
//   // config: { url: smtp.url, from: 'Tracker <tracker@example.com>' }
//   smtp.messages;  // [{ from, to: [...], subject, text, auth }, …]
//   await smtp.next((m) => m.to.includes('kate@client.example'));  // waits for one
//   smtp.refuse = true;  // the next message is refused (a mail that doesn't go)
//   await smtp.close();
import { createServer } from 'node:net';

/** A body as the sender wrote it: quoted-printable or base64 undone, as its header says. */
function decoded(headers, body) {
  const encoding = /^content-transfer-encoding:\s*(\S+)/im.exec(headers)?.[1]?.toLowerCase();
  if (encoding === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (encoding !== 'quoted-printable') return body;
  const bytes = [];
  const soft = body.replace(/=\r?\n/g, '');
  for (let i = 0; i < soft.length; i += 1) {
    if (soft[i] === '=' && /^[0-9A-F]{2}$/i.test(soft.slice(i + 1, i + 3))) {
      bytes.push(parseInt(soft.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...Buffer.from(soft[i], 'utf8'));
  }
  return Buffer.from(bytes).toString('utf8');
}

/** A header's value, its RFC 2047 encoded words (`=?UTF-8?Q?…?=`) read. */
function header(headers, name) {
  const unfolded = headers.replace(/\r?\n[ \t]+/g, ' ');
  const raw = new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(unfolded)?.[1] ?? '';
  return raw.replace(/=\?utf-8\?([qb])\?([^?]*)\?=\s*/gi, (_, kind, text) =>
    kind.toLowerCase() === 'b' ? Buffer.from(text, 'base64').toString('utf8') : decoded('Content-Transfer-Encoding: quoted-printable', text.replace(/_/g, ' ')),
  );
}

export async function smtpStandIn({ host = '127.0.0.1' } = {}) {
  const standIn = { url: '', port: 0, messages: [], refuse: false, waiting: [], close: null };

  const keep = (message) => {
    standIn.messages.push(message);
    for (const w of [...standIn.waiting]) {
      if (w.match(message)) {
        standIn.waiting.splice(standIn.waiting.indexOf(w), 1);
        w.resolve(message);
      }
    }
  };

  /** The next message `match` takes (one kept already, or the next to come), within `ms`. */
  standIn.next = (match = () => true, ms = 10_000) => {
    const had = standIn.messages.find(match);
    if (had) return Promise.resolve(had);
    return new Promise((resolve, reject) => {
      const w = { match, resolve };
      standIn.waiting.push(w);
      setTimeout(() => {
        standIn.waiting.splice(standIn.waiting.indexOf(w), 1);
        reject(new Error('no such message came'));
      }, ms).unref();
    });
  };

  const server = createServer((socket) => {
    let buffer = '';
    let mail = { from: null, to: [], auth: null };
    let mode = 'command';
    let loginUser = null;
    const say = (line) => socket.write(`${line}\r\n`);
    say('220 stand-in ESMTP');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (true) {
        if (mode === 'data') {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          const raw = buffer.slice(0, end).replace(/\r\n\.\./g, '\r\n.');
          buffer = buffer.slice(end + 5);
          mode = 'command';
          const split = raw.indexOf('\r\n\r\n');
          const headers = raw.slice(0, split);
          if (standIn.refuse) {
            standIn.refuse = false;
            say('554 Message rejected');
          } else {
            keep({ ...mail, subject: header(headers, 'Subject'), headerFrom: header(headers, 'From'), text: decoded(headers, raw.slice(split + 4)) });
            say('250 OK queued');
          }
          mail = { from: null, to: [], auth: mail.auth };
          continue;
        }
        const at = buffer.indexOf('\r\n');
        if (at < 0) return;
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        if (mode === 'login-user') {
          loginUser = Buffer.from(line, 'base64').toString('utf8');
          mode = 'login-pass';
          say('334 UGFzc3dvcmQ6');
          continue;
        }
        if (mode === 'login-pass') {
          mail.auth = { user: loginUser, pass: Buffer.from(line, 'base64').toString('utf8') };
          mode = 'command';
          say('235 Authentication successful');
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO') socket.write('250-stand-in\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
        else if (verb === 'HELO') say('250 stand-in');
        else if (/^AUTH PLAIN /i.test(line)) {
          const [, user, pass] = Buffer.from(line.slice(11), 'base64').toString('utf8').split('\u0000');
          mail.auth = { user, pass };
          say('235 Authentication successful');
        } else if (/^AUTH LOGIN/i.test(line)) {
          mode = 'login-user';
          say('334 VXNlcm5hbWU6');
        } else if (verb === 'MAIL') {
          mail.from = /<([^>]*)>/.exec(line)?.[1] ?? null;
          say('250 OK');
        } else if (verb === 'RCPT') {
          mail.to.push(/<([^>]*)>/.exec(line)?.[1] ?? '');
          say('250 OK');
        } else if (verb === 'DATA') {
          mode = 'data';
          say('354 End data with <CR><LF>.<CR><LF>');
        } else if (verb === 'RSET') {
          mail = { from: null, to: [], auth: mail.auth };
          say('250 OK');
        } else if (verb === 'NOOP') say('250 OK');
        else if (verb === 'QUIT') {
          say('221 Bye');
          socket.end();
          return;
        } else say('502 Command not implemented');
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, host, resolve));
  standIn.port = server.address().port;
  standIn.url = `smtp://stand-in:secret@${host}:${standIn.port}`;
  standIn.close = () => new Promise((resolve) => server.close(resolve));
  return standIn;
}
