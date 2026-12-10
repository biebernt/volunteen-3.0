const config = require('./config');
const db = require('./db');
db.open();
const { createApp } = require('./app');
const { pruneSessions } = require('./lib/session');

const app = createApp();
pruneSessions();
setInterval(pruneSessions, 60 * 60 * 1000).unref();

app.listen(config.port, () => {
  console.log(`VOLUNTEEN running on http://localhost:${config.port} (${config.env})`);
  const admins = db.get().prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get().n;
  if (!admins) console.log('No admin yet. Create one with:  npm run create-admin');
});
