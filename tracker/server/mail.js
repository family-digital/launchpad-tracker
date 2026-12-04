// Mail, through SMTP (any SMTP server in production, the tests' stand-in
// otherwise). One module for it: invites and emailed sign-in links send
// through `send`. A message is plain text; its link is never logged.
import nodemailer from 'nodemailer';

/** A mailer for `mail` (config's `{ url, from }`), or null when this Tracker sends no mail. */
export function createMailer(mail) {
  if (!mail) return null;
  const transport = nodemailer.createTransport(mail.url);
  return {
    /** Sends `{ to, subject, text }`; rejects with the transport's error when it doesn't go. */
    send: ({ to, subject, text }) => transport.sendMail({ from: mail.from, to, subject, text }),
    close: () => transport.close(),
  };
}
