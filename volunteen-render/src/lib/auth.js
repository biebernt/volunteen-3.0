const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../db');

const ROUNDS = 12;
const hashPassword = (pw) => bcrypt.hash(pw, ROUNDS);
const verifyPassword = (pw, hash) => bcrypt.compare(pw, hash);
// Constant-ish time for unknown emails so login timing doesn't reveal accounts.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-' + crypto.randomBytes(8).toString('hex'), 10);

function loadUser(req, res, next) {
  req.user = null;
  const id = req.session.userId;
  if (id) {
    const u = db.get().prepare('SELECT * FROM users WHERE id=?').get(id);
    if (u && u.status === 'active') req.user = u;
    else req.regenerateSession();
  }
  res.locals.user = req.user;
  res.locals.isStaff = !!req.user && ['admin', 'supervisor'].includes(req.user.role);
  res.locals.isAdmin = !!req.user && req.user.role === 'admin';
  if (req.user) {
    res.locals.unread = db.get().prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL').get(req.user.id).n;
  }
  next();
}

function requireAuth(req, res, next) {
  if (req.user) return next();
  if (req.method === 'GET') req.session.returnTo = req.originalUrl;
  req.session.flash = { type: 'info', msg: 'Log in to continue your Quest.' };
  return res.redirect('/login');
}

// Server-side role gate. Used on whole routers, so no admin endpoint is reachable by URL alone.
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return requireAuth(req, res, next);
    if (roles.includes(req.user.role)) return next();
    res.status(403);
    return res.render('error', { title: 'Restricted area', code: 403, message: 'This zone is for the VOLUNTEEN HQ team only.' });
  };
}

module.exports = { hashPassword, verifyPassword, DUMMY_HASH, loadUser, requireAuth, requireRole };
