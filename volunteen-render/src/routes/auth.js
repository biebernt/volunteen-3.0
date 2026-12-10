const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { validate } = require('../lib/validation');
const { hashPassword, verifyPassword, DUMMY_HASH } = require('../lib/auth');
const { audit, notify } = require('../lib/notify');
const { ageFrom } = require('../lib/util');

const router = express.Router();
const isTest = process.env.NODE_ENV === 'test';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: isTest ? 1000 : 10, standardHeaders: true, legacyHeaders: false,
  handler: (req, res) => res.status(429).render('auth/login', { title: 'Log in', errors: { _: 'Too many attempts. Wait 15 minutes and try again.' }, values: {} }),
});
const signupLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: isTest ? 1000 : 20, standardHeaders: true, legacyHeaders: false });

const guestOnly = (req, res, next) => (req.user ? res.redirect(landingFor(req.user)) : next());
const landingFor = (u) => (['admin', 'supervisor'].includes(u.role) ? '/hq' : '/dashboard');

router.get('/login', guestOnly, (req, res) => res.render('auth/login', { title: 'Log in', errors: {}, values: {} }));

router.post('/login', guestOnly, loginLimiter, async (req, res) => {
  const { data } = validate('login', req.body);
  const fail = () => res.status(401).render('auth/login', { title: 'Log in', errors: { _: 'Email or password is incorrect.' }, values: { email: req.body.email } });
  if (!data) return fail();
  const user = db.get().prepare('SELECT * FROM users WHERE email=?').get(data.email);
  const ok = await verifyPassword(data.password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) return fail();
  if (user.status !== 'active') {
    return res.status(403).render('auth/login', { title: 'Log in', errors: { _: 'This account is suspended. Contact VOLUNTEEN HQ.' }, values: {} });
  }
  const returnTo = req.session.returnTo;
  req.regenerateSession();
  req.session.userId = user.id;
  db.get().prepare("UPDATE users SET last_login_at=datetime('now') WHERE id=?").run(user.id);
  audit(user.id, 'auth.login', 'user', user.id, {}, user.id);
  const safeReturn = returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : null;
  res.redirect(safeReturn || landingFor(user));
});

router.get('/join', guestOnly, (req, res) => res.render('auth/join', { title: 'Join the Community', errors: {}, values: {} }));

router.post('/join', guestOnly, signupLimiter, async (req, res) => {
  const d = db.get();
  const r = validate('signup', req.body);
  const errors = r.errors || {};
  const v = r.data || r.values;
  const minAge = Number(db.setting('min_member_age') || 13);
  const adultAge = Number(db.setting('adult_age') || 18);
  const age = r.data ? ageFrom(r.data.birthdate) : null;
  if (r.data) {
    if (age === null || age < 0 || age > 110) errors.birthdate = 'Enter a valid birth date.';
    else if (age < minAge) errors.birthdate = `VOLUNTEEN members must be at least ${minAge} years old.`;
    if (age !== null && age < adultAge) {
      if (!r.data.guardian_name) errors.guardian_name = 'Members under 18 need a parent or guardian.';
      if (!r.data.guardian_email) errors.guardian_email = 'A guardian email is required for members under 18.';
      if (r.data.guardian_email && r.data.guardian_email === r.data.email) errors.guardian_email = 'Guardian email must be different from yours.';
    }
    if (d.prepare('SELECT 1 FROM users WHERE email=?').get(r.data.email)) errors.email = 'An account with this email already exists.';
    if (d.prepare('SELECT 1 FROM users WHERE username=?').get(r.data.username)) errors.username = 'That username is taken.';
  }
  if (Object.keys(errors).length) {
    const { password, password_confirm, ...safe } = v; // never echo passwords
    return res.status(422).render('auth/join', { title: 'Join the Community', errors, values: safe });
  }
  const minor = age < adultAge;
  const hash = await hashPassword(r.data.password);
  const info = d.prepare(`INSERT INTO users (email,password_hash,first_name,last_name,username,birthdate,location_general,
      guardian_name,guardian_email,guardian_phone,guardian_consent,terms_accepted_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`).run(
    r.data.email, hash, r.data.first_name, r.data.last_name, r.data.username, r.data.birthdate, r.data.location_general,
    minor ? r.data.guardian_name : null, minor ? r.data.guardian_email : null, minor ? r.data.guardian_phone : null,
    minor ? 'pending' : 'not_required',
  );
  const id = Number(info.lastInsertRowid);
  notify(id, 'welcome', 'Welcome to VOLUNTEEN!', minor
    ? 'Your account is ready. HQ will contact your guardian to verify consent before you join supervised Quests.'
    : 'Your account is ready. Explore Quests and pick your first side quest.', '/quests');
  audit(id, 'auth.signup', 'user', id, { minor }, id);
  req.regenerateSession();
  req.session.userId = id;
  req.session.flash = { type: 'success', msg: `Welcome aboard, ${r.data.first_name}! Your adventure starts now.` };
  res.redirect('/dashboard');
});

router.post('/logout', (req, res) => {
  if (req.user) audit(req.user.id, 'auth.logout', 'user', req.user.id, {}, req.user.id);
  req.destroySession();
  res.redirect('/');
});

module.exports = router;
