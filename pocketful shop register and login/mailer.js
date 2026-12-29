// Sends the password reset email through Gmail.
const nodemailer = require('nodemailer');
const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// Returns null until the Gmail details in .env are filled in.
function createMailer({ user, password }) {
  if (!user || !password) return null;
  const gmail = nodemailer.createTransport({
    service: 'gmail',
    auth: { user, pass: password.replace(/\s/g, '') }
  });
  return ({ to, name, link }) => gmail.sendMail({
    from: { name: 'Pocketful', address: user },
    to: { name: '', address: to },
    subject: 'Reset your Pocketful password',
    text: `Hi ${name},\n\nUse this link to choose a new password:\n${link}\n\nIt works once and expires in 1 hour. If you didn't ask for this, you can ignore this email.\n\nPocketful`,
    html: `<div style="font:16px/1.6 Arial,sans-serif;color:#2b1233;max-width:480px;margin:auto">
<p style="background:#ffc62e;padding:16px 24px;border-radius:12px;font-size:22px;font-weight:bold">Pocketful</p>
<p>Hi ${esc(name)},</p><p>Use this button to choose a new password.</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#d81b4c;color:#fff;padding:12px 22px;border-radius:10px;font-weight:bold;text-decoration:none">Choose a new password</a></p>
<p>It works once and expires in 1 hour. If you didn't ask for this, you can ignore this email.</p></div>`
  });
}

module.exports = { createMailer };
