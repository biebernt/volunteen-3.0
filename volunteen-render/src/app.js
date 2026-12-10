const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config');
const db = require('./db');
const { sessionMiddleware } = require('./lib/session');
const { csrf, flash } = require('./lib/security');
const { loadUser, requireRole } = require('./lib/auth');
const util = require('./lib/util');
const { pixelIcon } = require('./lib/pixel');
const { LEVELS } = require('./lib/gamification');

function createApp() {
  db.get();
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(config.root, 'views'));
  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.isProd ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  }));

  app.use('/static', express.static(path.join(config.root, 'public'), { maxAge: config.isProd ? '7d' : 0 }));
  app.use('/static/vendor/chart.js', express.static(path.join(config.root, 'node_modules/chart.js/dist')));
  app.use('/uploads', express.static(config.uploadDir, { maxAge: '7d', setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff') }));

  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(sessionMiddleware);
  app.use(flash);
  app.use(loadUser);

  app.use((req, res, next) => {
    Object.assign(res.locals, util, {
      icon: pixelIcon,
      LEVELS,
      path: req.path,
      site: db.content(),
      categories: db.get().prepare('SELECT * FROM categories WHERE active=1 ORDER BY id').all(),
      year: new Date().getFullYear(),
      hasDemo: !!db.get().prepare('SELECT 1 FROM users WHERE is_demo=1 UNION ALL SELECT 1 FROM quests WHERE is_demo=1 LIMIT 1').get(),
    });
    next();
  });

  // CSRF runs after template locals so its error page can render the full layout.
  app.use(csrf);

  app.use('/', require('./routes/public'));
  app.use('/', require('./routes/auth'));
  app.use('/', require('./routes/member'));
  // Entire HQ router is gated server-side; supervisors get a reduced set inside.
  app.use('/hq', requireRole('admin', 'supervisor'), require('./routes/hq'));

  app.use((req, res) => res.status(404).render('error', { title: 'Lost map', code: 404, message: "This area of the map doesn't exist (yet)." }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    const message = status === 500 ? 'Something broke on our side. The team has been notified in the logs.' : 'That request could not be processed.';
    // Errors thrown before template locals exist (e.g. malformed body) get a plain response.
    if (!res.locals.site) return res.status(status).type('text').send(message);
    res.status(status).render('error', { title: status === 500 ? 'Glitch' : 'Bad request', code: status, message });
  });
  return app;
}

module.exports = { createApp };
