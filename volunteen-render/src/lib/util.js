const config = require('../config');

// Quests use local wall-clock times ("YYYY-MM-DDTHH:MM") in the organization's timezone.
function nowLocal(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function shiftLocal(local, hours) {
  const d = new Date(local + ':00Z');
  d.setTime(d.getTime() + hours * 3600 * 1000);
  return d.toISOString().slice(0, 16);
}

function hoursBetween(a, b) {
  return (new Date(b + ':00Z') - new Date(a + ':00Z')) / 3600000;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function fmtDate(local) {
  if (!local) return '';
  const d = new Date(local.slice(0, 10) + 'T00:00:00Z');
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}
function fmtShortDate(local) {
  if (!local) return '';
  const d = new Date(local.slice(0, 10) + 'T00:00:00Z');
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}
function fmtTime(local) {
  if (!local || local.length < 16) return '';
  let h = Number(local.slice(11, 13));
  const m = local.slice(14, 16);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}
// SQLite datetime('now') values are UTC "YYYY-MM-DD HH:MM:SS"
function fmtStamp(utc) {
  if (!utc) return '';
  const local = nowLocal(new Date(utc.replace(' ', 'T') + 'Z'));
  return `${fmtShortDate(local)}, ${fmtTime(local)}`;
}
function timeAgo(utc) {
  if (!utc) return '';
  const s = Math.floor((Date.now() - new Date(utc.replace(' ', 'T') + 'Z').getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return fmtStamp(utc);
}

function ageFrom(birthdate, today = nowLocal().slice(0, 10)) {
  if (!birthdate) return null;
  const [by, bm, bd] = birthdate.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age--;
  return age;
}

function slugify(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

function parseJSON(s, fallback) {
  try { return JSON.parse(s); } catch { return fallback; }
}

function lines(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);
}

module.exports = { nowLocal, shiftLocal, hoursBetween, fmtDate, fmtShortDate, fmtTime, fmtStamp, timeAgo, ageFrom, slugify, parseJSON, lines };
