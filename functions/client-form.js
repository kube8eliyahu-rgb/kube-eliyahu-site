/* קבלת טופס פתיחת לקוח מהאתר ושליחתו למייל של קובה אליהו עם ה-PDF החתום מצורף.
   משתמש באותם משתני סביבה של הבוט: SMTP_USER / SMTP_PASS (ג'ימייל + App Password), ALERT_EMAIL_TO.
   בלי SMTP: נשלח דרך FormSubmit בלי קובץ מצורף (רק הפרטים). */
import { connect } from 'cloudflare:sockets';

const MAX = 8 * 1024 * 1024;
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const b64s = str => { const bytes = new TextEncoder().encode(str); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const b64b = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const wrap76 = s => s.replace(/.{1,76}/g, m => m + '\r\n');
const encWord = s => `=?UTF-8?B?${b64s(s)}?=`;
const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const clean = (s, n) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get('Origin') || '';
  if (origin && !/^https:\/\/([a-z0-9-]+\.)?(kubeeliyahu\.com|kube-eliyahu-site\.pages\.dev)$/.test(origin)) return json({ ok: false, error: 'origin' }, 403);
  let fd;
  try { fd = await request.formData(); } catch { return json({ ok: false, error: 'bad form' }, 400); }
  if (fd.get('website')) return json({ ok: true }); // honeypot
  const pdf = fd.get('pdf');
  const name = clean(fd.get('name'), 120) || 'לקוח';
  const route = clean(fd.get('route'), 40);
  const replyTo = clean(fd.get('email'), 120);
  const summary = String(fd.get('summary') || '').slice(0, 20000);
  if (!pdf || typeof pdf === 'string' || pdf.size < 1000 || pdf.size > MAX) return json({ ok: false, error: 'pdf' }, 400);
  const head = new Uint8Array(await pdf.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...head) !== '%PDF-') return json({ ok: false, error: 'pdf' }, 400);
  const subject = `טופס פתיחת לקוח – ${name}${route ? ' – ' + route : ''}`;
  try {
    if (env.SMTP_USER && env.SMTP_PASS) {
      await sendSmtp(env, buildMime(env, { subject, summary, replyTo, fname: `טופס פתיחת לקוח - ${name}.pdf`, pdfB64: b64b(await pdf.arrayBuffer()) }));
      return json({ ok: true, attached: true });
    }
    const to = env.ALERT_EMAIL_TO || 'kube8eliyahu@gmail.com';
    const res = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(to)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: 'https://kubeeliyahu.com', Referer: 'https://kubeeliyahu.com/contact.html' },
      body: JSON.stringify({ _subject: subject, _template: 'box', _captcha: 'false', 'פרטי הטופס': summary }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || String(j.success) !== 'true') throw new Error('FormSubmit ' + (j.message || res.status));
    return json({ ok: true, attached: false });
  } catch (e) {
    console.log('client-form mail failed', e.message);
    return json({ ok: false, error: 'mail' }, 502);
  }
}

function buildMime(env, m) {
  const to = env.ALERT_EMAIL_TO || 'kube8eliyahu@gmail.com';
  const boundary = 'kube-' + crypto.randomUUID();
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px"><p><b>התקבל טופס פתיחת לקוח חתום מהאתר.</b> הטופס המלא עם החתימה מצורף כ-PDF.</p><div style="white-space:pre-line;background:#fbf8e4;border:1px solid #dcd6b4;padding:12px;border-radius:6px">${esc(m.summary.replace(/\*/g, ''))}</div></div>`;
  const lines = [
    `From: ${encWord('טופס פתיחת לקוח – קובה אליהו')} <${env.SMTP_USER}>`,
    `To: <${to}>`,
  ];
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(m.replyTo)) lines.push(`Reply-To: <${m.replyTo}>`);
  lines.push(
    `Subject: ${encWord(m.subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@kubeeliyahu.com>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(b64s(html)),
    `--${boundary}`,
    `Content-Type: application/pdf; name="${encWord(m.fname)}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(m.fname)}`,
    '',
    wrap76(m.pdfB64),
    `--${boundary}--`,
    '',
  );
  return lines.join('\r\n');
}

async function sendSmtp(env, mime) {
  const host = env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(env.SMTP_PORT || 465);
  const tls = String(env.SMTP_TLS ?? 'on') !== 'off';
  const to = env.ALERT_EMAIL_TO || 'kube8eliyahu@gmail.com';
  const sock = connect({ hostname: host, port }, { secureTransport: tls ? 'on' : 'off', allowHalfOpen: false });
  const w = sock.writable.getWriter(), r = sock.readable.getReader();
  const enc = new TextEncoder(), dec = new TextDecoder();
  let buf = '';
  const readReply = async () => {
    for (;;) {
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) { const reply = lines.slice(0, i + 1); buf = lines.slice(i + 1).join('\r\n'); return { code: +lines[i].slice(0, 3), text: reply.join(' | ') }; }
      }
      const { value, done } = await r.read();
      if (done) throw new Error('SMTP closed');
      buf += dec.decode(value, { stream: true });
    }
  };
  const cmd = async (line, ok) => {
    if (line != null) await w.write(enc.encode(line + '\r\n'));
    const rep = await readReply();
    if (!ok.includes(rep.code)) throw new Error(`SMTP ${rep.code}: ${rep.text.slice(0, 200)}`);
    return rep;
  };
  try {
    await cmd(null, [220]);
    await cmd('EHLO kubeeliyahu.com', [250]);
    await cmd('AUTH LOGIN', [334]);
    await cmd(b64s(env.SMTP_USER), [334]);
    await cmd(b64s(env.SMTP_PASS.replace(/\s+/g, '')), [235]);
    await cmd(`MAIL FROM:<${env.SMTP_USER}>`, [250]);
    await cmd(`RCPT TO:<${to}>`, [250, 251]);
    await cmd('DATA', [354]);
    const data = mime.split('\r\n').map(l => (l.startsWith('.') ? '.' + l : l)).join('\r\n');
    await w.write(enc.encode(data + '\r\n.\r\n'));
    await cmd(null, [250]);
    await cmd('QUIT', [221]).catch(() => {});
  } finally {
    try { await w.close(); } catch {}
    try { sock.close(); } catch {}
  }
}

