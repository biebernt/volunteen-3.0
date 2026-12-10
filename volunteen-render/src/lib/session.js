// Minimal, dependency-free session middleware backed by the SQLite `sessions` table.
// Cookie holds only a random, HMAC-signed session id; all data lives server-side.
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');

const COOKIE = 'vt_sid';
const maxAgeMs = config.sessionDays * 24 * 60 * 60 * 1000;

const sign = (sid) => sid + '.' + crypto.createHmac('sha256', config.sessionSecret).update(sid).digest('base64url');
function unsign(value) {
  if (!value || typeof value !== 'string') return null;
  const i = value.lastIndexOf('.');
  if (i < 1) return null;
  const sid = value.slice(0, i);
  const expected = Buffer.from(sign(sid));
  const given = Buffer.from(value);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? sid : null;
}

function setCookie(res, sid) {
  res.cookie(COOKIE, sign(sid), {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: maxAgeMs,
    path: '/',
  });
}

function sessionMiddleware(req, res, next) {
  const d = db.get();
  let sid = unsign(req.cookies?.[COOKIE]);
  let data = {};
  if (sid) {
    const row = d.prepare('SELECT data, expires_at FROM sessions WHERE sid=?').get(sid);
    if (row && row.expires_at > Date.now()) data = JSON.parse(row.data);
    else if (row) d.prepare('DELETE FROM sessions WHERE sid=?').run(sid);
  }
  if (!sid) {
    sid = crypto.randomBytes(32).toString('base64url');
    setCookie(res, sid);
  }
  const original = JSON.stringify(data);
  req.session = data;
  req.sessionId = sid;

  // New id after login/logout to prevent session fixation.
  req.regenerateSession = () => {
    d.prepare('DELETE FROM sessions WHERE sid=?').run(req.sessionId);
    req.sessionId = crypto.randomBytes(32).toString('base64url');
    req.session = {};
    setCookie(res, req.sessionId);
  };
  req.destroySession = () => {
    d.prepare('DELETE FROM sessions WHERE sid=?').run(req.sessionId);
    req.session = {};
    res.clearCookie(COOKIE, { path: '/' });
    req.sessionDestroyed = true;
  };

  const persist = () => {
    if (req.sessionDestroyed) return;
    const json = JSON.stringify(req.session || {});
    if (json === '{}' && original === '{}') return;
    d.prepare(`INSERT INTO sessions (sid,data,expires_at) VALUES (?,?,?)
      ON CONFLICT(sid) DO UPDATE SET data=excluded.data, expires_at=excluded.expires_at`)
      .run(req.sessionId, json, Date.now() + maxAgeMs);
  };
  // Persist before the response body is flushed so redirects see fresh data.
  const end = res.end;
  res.end = function (...args) {
    try { persist(); } catch (e) { console.error('session persist failed', e); }
    return end.apply(this, args);
  };
  next();
}

function pruneSessions() {
  db.get().prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

module.exports = { sessionMiddleware, pruneSessions };
