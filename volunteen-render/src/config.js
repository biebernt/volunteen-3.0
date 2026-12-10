require('dotenv').config({ quiet: true });
const path = require('path');

const root = path.join(__dirname, '..');
const env = process.env.NODE_ENV || 'development';

if (env === 'production' && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
  throw new Error('SESSION_SECRET must be set (32+ chars) in production.');
}

module.exports = {
  env,
  isProd: env === 'production',
  port: Number(process.env.PORT || 3000),
  root,
  dbFile: process.env.DATABASE_FILE ? path.resolve(root, process.env.DATABASE_FILE) : path.join(root, 'data', 'volunteen.db'),
  uploadDir: process.env.UPLOAD_DIR ? path.resolve(root, process.env.UPLOAD_DIR) : path.join(root, 'uploads'),
  sessionSecret: process.env.SESSION_SECRET || 'dev-only-insecure-secret-change-me-please-123',
  sessionDays: Number(process.env.SESSION_DAYS || 7),
  trustProxy: process.env.TRUST_PROXY === '1',
  timezone: process.env.APP_TIMEZONE || 'America/Panama',
};
