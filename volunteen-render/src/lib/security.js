const crypto = require('crypto');

// Synchronizer-token CSRF protection for every state-changing request.
function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  res.locals.csrfToken = req.session.csrf;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // Multipart (file upload) forms carry the token in the query string, because the body
  // is only parsed later by multer. Every other request must carry it in the body/header.
  const sent = (req.is('multipart/form-data') ? req.query._csrf : (req.body && req.body._csrf)) || req.get('x-csrf-token') || '';
  const a = Buffer.from(String(sent));
  const b = Buffer.from(req.session.csrf);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  res.status(403);
  return res.render('error', { title: 'Session expired', code: 403, message: 'Your form expired. Go back, refresh the page and try again.' });
}

function flash(req, res, next) {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  req.flash = (type, msg) => { req.session.flash = { type, msg }; };
  next();
}

module.exports = { csrf, flash };
