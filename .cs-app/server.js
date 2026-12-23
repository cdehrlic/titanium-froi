// CompShield private claims app: /login, /claims and /api/cs/*, served on comp-shield.com only.
// Lives in a dot-folder, which express.static in index.js is set to ignore.
//
// Railway variables (the app stays switched off until all three are set):
//   CS_DATABASE_URL    Postgres used only for CompShield claims
//   CS_LOGIN_EMAIL     the login email
//   CS_LOGIN_PASSWORD  at least 14 characters
// Optional:
//   ANTHROPIC_API_KEY  turns on claim summaries;  CS_MODEL  picks the model
//   CS_RESET_2FA=1     clears the authenticator on start (lost phone); remove it afterwards
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const COLS = ['claims', 'tasks', 'notes', 'time', 'settings', 'contacts'];
const COOKIE = '__Host-cs_session';
const HOURS = 12;
// Authenticator step paused 2026-12-22 at the owner's request (his app would not accept the code).
// To restore it: set TWO_FACTOR back to true and clear cs_auth once (CS_RESET_2FA=1 for one deploy) so he enrolls fresh.
const TWO_FACTOR = false;
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

// ---- TOTP (RFC 6238, SHA-1, 6 digits, 30 seconds) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const newSecret = () => Array.from(crypto.randomBytes(32), b => B32[b & 31]).join('');
function unb32(s) {
  let bits = 0, v = 0; const out = [];
  for (const c of s) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { bits -= 8; out.push((v >> bits) & 255); v &= (1 << bits) - 1; } }
  return Buffer.from(out);
}
function totp(secret, step) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unb32(secret)).update(c).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
function matchStep(secret, code, last) {
  const now = Math.floor(Date.now() / 30000);
  for (const s of [now, now - 1, now + 1]) if (s > last && same(totp(secret, s), code)) return s;
  return 0;
}

module.exports = function csApp(isCSHost) {
  const r = express.Router();
  const env = process.env;
  const email = (env.CS_LOGIN_EMAIL || '').trim().toLowerCase(), pass = env.CS_LOGIN_PASSWORD || '';
  const configured = !!(env.CS_DATABASE_URL && email && pass.length >= 14);
  if (pass && pass.length < 14) console.error('CompShield claims: CS_LOGIN_PASSWORD must be at least 14 characters. Login is off.');

  let pool = null, ready = null;
  const init = async () => {
    const { Pool } = require('pg');
    pool = pool || new Pool({ connectionString: env.CS_DATABASE_URL, max: 5 });
    pool.removeAllListeners('error'); pool.on('error', e => console.error('CompShield claims db:', e.message));
    await pool.query(`
      CREATE TABLE IF NOT EXISTS cs_docs(col text, id text, data jsonb NOT NULL, updated_at timestamptz DEFAULT now(), PRIMARY KEY(col,id));
      CREATE TABLE IF NOT EXISTS cs_files(id text PRIMARY KEY, claim_id text NOT NULL, name text NOT NULL, size int NOT NULL, data bytea NOT NULL, created_at timestamptz DEFAULT now());
      ALTER TABLE cs_files ADD COLUMN IF NOT EXISTS folder text DEFAULT '';
      CREATE TABLE IF NOT EXISTS cs_sessions(hash bytea PRIMARY KEY, expires timestamptz NOT NULL);
      CREATE TABLE IF NOT EXISTS cs_auth(k text PRIMARY KEY, secret text NOT NULL, confirmed boolean DEFAULT false, last_step bigint DEFAULT 0);
      CREATE TABLE IF NOT EXISTS cs_audit(at timestamptz DEFAULT now(), ip text, action text, detail text);`);
    if (env.CS_RESET_2FA === '1') { await pool.query('DELETE FROM cs_auth'); await pool.query('DELETE FROM cs_sessions'); }
  };
  const db = () => (ready = ready || init().catch(e => { ready = null; throw e; }));
  if (configured) db().then(() => console.log('CompShield claims: ready')).catch(e => console.error('CompShield claims db:', e.message));
  const audit = (req, action, detail) => pool.query('INSERT INTO cs_audit(ip,action,detail) VALUES($1,$2,$3)', [req.ip, action, detail || '']).catch(() => {});

  const mine = ['/login', '/claims', '/cs-login.js', '/cs-claims.js'];
  r.use((req, res, next) => {
    const hit = mine.includes(req.path) || req.path.startsWith('/api/cs/');
    if (!hit) return next('router');
    if (!isCSHost(req)) return res.status(404).send('Not found');
    res.set({
      'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
    });
    next();
  });
  const page = f => (req, res) => res.sendFile(f, { root: __dirname, dotfiles: 'allow', cacheControl: false });
  const wrap = f => (req, res, next) => Promise.resolve(f(req, res, next)).catch(e => {
    console.error('CompShield claims:', e.message);
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  const token = req => ((req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '=')) || '').slice(COOKIE.length + 1);
  const signedIn = async req => {
    const t = token(req); if (!configured || !t) return false;
    await db();
    return (await pool.query('SELECT 1 FROM cs_sessions WHERE hash=$1 AND expires>now()', [sha(t)])).rowCount === 1;
  };

  r.get('/cs-login.js', page('login.js'));
  r.get('/cs-claims.js', page('claims.js'));
  r.get('/login', wrap(async (req, res) => {
    if (await signedIn(req).catch(() => false)) return res.redirect(302, '/claims');
    page('login.html')(req, res);
  }));
  r.get('/claims', wrap(async (req, res) => {
    if (!(await signedIn(req).catch(() => false))) return res.redirect(302, '/login');
    page('claims.html')(req, res);
  }));

  // Every change must carry this header, which another site cannot send without CORS permission.
  r.use('/api/cs', (req, res, next) => req.method === 'GET' || req.get('X-CS') === '1' ? next() : res.status(403).json({ error: 'Refused.' }));

  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, message: { error: 'Too many attempts. Try again in 15 minutes.' } });
  r.post('/api/cs/login', limiter, wrap(async (req, res) => {
    if (!configured) return res.status(503).json({ error: 'The login has not been set up yet.' });
    await db();
    const b = req.body || {}, code = String(b.code || '').replace(/\s/g, '');
    const okE = same(String(b.email || '').trim().toLowerCase(), email), okP = same(b.password || '', pass);
    if (!okE || !okP) { audit(req, 'login failed'); return res.status(401).json({ error: 'Email or password is wrong.' }); }
    if (!TWO_FACTOR) {
      const t = crypto.randomBytes(32).toString('base64url');
      await pool.query('DELETE FROM cs_sessions WHERE expires<now()');
      await pool.query(`INSERT INTO cs_sessions VALUES($1, now() + interval '${HOURS} hours')`, [sha(t)]);
      audit(req, 'login');
      res.cookie(COOKIE, t, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: HOURS * 3600e3 });
      return res.json({ ok: true });
    }
    await pool.query("INSERT INTO cs_auth(k,secret) VALUES('owner',$1) ON CONFLICT DO NOTHING", [newSecret()]);
    const a = (await pool.query("SELECT * FROM cs_auth WHERE k='owner'")).rows[0];
    if (!code) {
      if (a.confirmed) return res.status(202).json({ step: 'code' });
      return res.status(202).json({ step: 'enroll', secret: a.secret, uri: `otpauth://totp/CompShield:${encodeURIComponent(email)}?secret=${a.secret}&issuer=CompShield` });
    }
    const step = matchStep(a.secret, code, Number(a.last_step));
    const used = step && (await pool.query("UPDATE cs_auth SET confirmed=true,last_step=$1 WHERE k='owner' AND last_step<$1", [step])).rowCount;
    if (!used) { audit(req, 'code failed'); return res.status(401).json({ error: 'That code did not work. Wait for the next one and try again.' }); }
    const t = crypto.randomBytes(32).toString('base64url');
    await pool.query('DELETE FROM cs_sessions WHERE expires<now()');
    await pool.query(`INSERT INTO cs_sessions VALUES($1, now() + interval '${HOURS} hours')`, [sha(t)]);
    audit(req, 'login');
    res.cookie(COOKIE, t, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: HOURS * 3600e3 });
    res.json({ ok: true });
  }));

  r.use('/api/cs', wrap(async (req, res, next) => (await signedIn(req)) ? next() : res.status(401).json({ error: 'Please log in again.' })));
  r.post('/api/cs/logout', wrap(async (req, res) => {
    await pool.query('DELETE FROM cs_sessions WHERE hash=$1', [sha(token(req))]);
    res.clearCookie(COOKIE, { secure: true, path: '/' }); res.json({ ok: true });
  }));
  r.get('/api/cs/state', wrap(async (req, res) => {
    const out = { files: [], ai: !!env.ANTHROPIC_API_KEY }; COLS.forEach(c => out[c] = {});
    (await pool.query('SELECT col,id,data FROM cs_docs')).rows.forEach(d => { if (out[d.col]) out[d.col][d.id] = d.data; });
    out.files = (await pool.query('SELECT id,claim_id AS "claimId",name,size,created_at AS "createdAt",folder FROM cs_files ORDER BY created_at DESC')).rows;
    res.json(out);
  }));
  const okId = s => /^[A-Za-z0-9_-]{1,64}$/.test(s);
  r.put('/api/cs/doc/:col/:id', wrap(async (req, res) => {
    const { col, id } = req.params, { data, merge } = req.body || {};
    if (!COLS.includes(col) || !okId(id) || !data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'That entry could not be saved.' });
    const j = JSON.stringify(data);
    if (merge) {
      const q = await pool.query('UPDATE cs_docs SET data=data||$3::jsonb,updated_at=now() WHERE col=$1 AND id=$2', [col, id, j]);
      if (!q.rowCount) return res.status(404).json({ error: 'That entry no longer exists.' });
    } else await pool.query('INSERT INTO cs_docs(col,id,data) VALUES($1,$2,$3) ON CONFLICT(col,id) DO UPDATE SET data=$3,updated_at=now()', [col, id, j]);
    audit(req, 'save', col + '/' + id); res.json({ ok: true });
  }));
  r.delete('/api/cs/doc/:col/:id', wrap(async (req, res) => {
    const { col, id } = req.params;
    if (!COLS.includes(col) || col === 'settings') return res.status(400).json({ error: 'That entry cannot be deleted.' });
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      if (col === 'claims') {
        await c.query("DELETE FROM cs_docs WHERE col IN ('tasks','notes','time','contacts') AND data->>'claimId'=$1", [id]);
        await c.query('DELETE FROM cs_files WHERE claim_id=$1', [id]);
      }
      await c.query('DELETE FROM cs_docs WHERE col=$1 AND id=$2', [col, id]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    audit(req, 'delete', col + '/' + id); res.json({ ok: true });
  }));

  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } }).single('file');
  r.post('/api/cs/files/:claim', (req, res, next) => up(req, res, e => e ? res.status(400).json({ error: e.code === 'LIMIT_FILE_SIZE' ? 'Files can be up to 25 MB.' : 'The upload failed.' }) : next()), wrap(async (req, res) => {
    const id = crypto.randomUUID();
    if (!req.file) return res.status(400).json({ error: 'Choose a file first.' });
    if (!(await pool.query("SELECT 1 FROM cs_docs WHERE col='claims' AND id=$1", [req.params.claim])).rowCount) return res.status(404).json({ error: 'That claim no longer exists.' });
    const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').replace(/[\u0000-\u001f\\/]/g, '_').slice(0, 200) || 'file';
    const folder = String((req.body && req.body.folder) || '').replace(/[\u0000-\u001f\\/]/g, '_').slice(0, 80);
    await pool.query('INSERT INTO cs_files(id,claim_id,name,size,data,folder) VALUES($1,$2,$3,$4,$5,$6)', [id, req.params.claim, name, req.file.size, req.file.buffer, folder]);
    audit(req, 'upload', id); res.json({ ok: true });
  }));
  r.get('/api/cs/file/:id', wrap(async (req, res) => {
    const f = (await pool.query('SELECT name,data FROM cs_files WHERE id=$1', [req.params.id])).rows[0];
    if (!f) return res.status(404).send('Not found');
    audit(req, 'download', req.params.id);
    res.set('Content-Disposition', `attachment; filename="${f.name.replace(/[^\w. -]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`)
      .type('application/octet-stream').send(f.data);
  }));
  r.post('/api/cs/file/:id/folder', wrap(async (req, res) => {
    const folder = String((req.body || {}).folder || '').replace(/[\u0000-\u001f\\/]/g, '_').slice(0, 80);
    await pool.query('UPDATE cs_files SET folder=$1 WHERE id=$2', [folder, req.params.id]);
    res.json({ ok: true });
  }));
  r.delete('/api/cs/file/:id', wrap(async (req, res) => {
    await pool.query('DELETE FROM cs_files WHERE id=$1', [req.params.id]);
    audit(req, 'delete', 'file/' + req.params.id); res.json({ ok: true });
  }));

  r.post('/api/cs/ai', rateLimit({ windowMs: 60e3, max: 10, message: { error: 'Too many requests. Try again in a minute.' } }), wrap(async (req, res) => {
    const prompt = String((req.body || {}).prompt || '').slice(0, 200000);
    if (!env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Summaries are not turned on yet.' });
    if (!prompt) return res.status(400).json({ error: 'Nothing to ask.' });
    const a = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(120000),
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: env.CS_MODEL || 'claude-sonnet-5-6', max_tokens: 4000, messages: [{ role: 'user', content: prompt }] })
    });
    if (!a.ok) { console.error('CompShield claims AI status', a.status); return res.status(502).json({ error: 'The summary service did not answer. Try again shortly.' }); }
    const j = await a.json();
    res.json({ text: (j.content || []).filter(x => x.type === 'text').map(x => x.text).join('') });
  }));
  r.use('/api/cs', (req, res) => res.status(404).json({ error: 'Not found' }));
  return r;
};
