// HQ metrics — every number is computed from database records at request time.
const db = require('../db');
const { nowLocal } = require('./util');

function overview() {
  const d = db.get();
  const now = nowLocal();
  return d.prepare(`SELECT
    (SELECT COUNT(*) FROM users WHERE role='member') members,
    (SELECT COUNT(DISTINCT r.user_id) FROM registrations r JOIN users u ON u.id=r.user_id
       WHERE u.role='member' AND r.status IN ('pending','approved','waitlisted','attended','completed') AND r.updated_at >= datetime('now','-90 days')) active_members,
    (SELECT COUNT(*) FROM quests WHERE status='published') published,
    (SELECT COUNT(DISTINCT quest_id) FROM registrations WHERE status='completed') quests_completed,
    (SELECT COUNT(*) FROM registrations WHERE status='completed') completions,
    (SELECT COUNT(*) FROM quests WHERE status='published' AND start_at > @now) upcoming,
    (SELECT COALESCE(SUM(verified_hours),0) FROM registrations WHERE status='completed') hours,
    (SELECT COUNT(*) FROM partners WHERE status='active') partners,
    (SELECT COUNT(DISTINCT category_id) FROM quests WHERE status='published' AND end_at > @now) active_causes,
    (SELECT COUNT(*) FROM registrations WHERE status='pending') pending,
    (SELECT COUNT(*) FROM users WHERE guardian_consent='pending') consents_pending,
    (SELECT COUNT(*) FROM registrations r JOIN quests q ON q.id=r.quest_id WHERE r.status IN ('approved','attended') AND q.start_at <= @now AND q.status != 'cancelled') to_validate,
    (SELECT COUNT(*) FROM quests WHERE status='draft') drafts`).get({ now });
}

function monthly(months = 12) {
  const d = db.get();
  const rows = d.prepare(`SELECT substr(q.start_at,1,7) m, COUNT(*) completions, COALESCE(SUM(r.verified_hours),0) hours, COUNT(DISTINCT r.user_id) volunteers
    FROM registrations r JOIN quests q ON q.id=r.quest_id WHERE r.status='completed' GROUP BY m`).all();
  const regs = d.prepare(`SELECT substr(created_at,1,7) m, COUNT(*) n FROM registrations GROUP BY m`).all();
  const signups = d.prepare(`SELECT substr(created_at,1,7) m, COUNT(*) n FROM users WHERE role='member' GROUP BY m`).all();
  const out = [];
  const [y, mo] = nowLocal().slice(0, 7).split('-').map(Number);
  for (let i = months - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, mo - 1 - i, 1));
    const key = dt.toISOString().slice(0, 7);
    const r = rows.find((x) => x.m === key) || {};
    out.push({
      key,
      label: dt.toLocaleString('en', { month: 'short', timeZone: 'UTC' }) + (dt.getUTCMonth() === 0 ? ` '${String(dt.getUTCFullYear()).slice(2)}` : ''),
      completions: r.completions || 0, hours: Math.round((r.hours || 0) * 10) / 10, volunteers: r.volunteers || 0,
      registrations: regs.find((x) => x.m === key)?.n || 0, signups: signups.find((x) => x.m === key)?.n || 0,
    });
  }
  return out;
}

function byCategory() {
  return db.get().prepare(`SELECT c.name, c.color, c.icon,
      COUNT(DISTINCT q.id) quests,
      SUM(CASE WHEN r.status IN ('pending','approved','waitlisted','attended','completed') THEN 1 ELSE 0 END) registrations,
      SUM(CASE WHEN r.status='completed' THEN 1 ELSE 0 END) completions,
      COALESCE(SUM(CASE WHEN r.status='completed' THEN r.verified_hours END),0) hours
    FROM categories c LEFT JOIN quests q ON q.category_id=c.id AND q.status!='draft' LEFT JOIN registrations r ON r.quest_id=q.id
    GROUP BY c.id ORDER BY registrations DESC, c.id`).all();
}

function retention() {
  const d = db.get();
  const dist = d.prepare(`SELECT n, COUNT(*) members FROM (
      SELECT user_id, COUNT(*) n FROM registrations WHERE status='completed' GROUP BY user_id) GROUP BY n`).all();
  const bucket = { '1': 0, '2': 0, '3–4': 0, '5+': 0 };
  let once = 0; let returning = 0;
  for (const r of dist) {
    if (r.n === 1) bucket['1'] += r.members; else if (r.n === 2) bucket['2'] += r.members;
    else if (r.n <= 4) bucket['3–4'] += r.members; else bucket['5+'] += r.members;
    if (r.n >= 1) once += r.members;
    if (r.n >= 2) returning += r.members;
  }
  const regStatus = d.prepare(`SELECT status, COUNT(*) n FROM registrations GROUP BY status`).all();
  const attendedish = d.prepare(`SELECT
      SUM(CASE WHEN status IN ('attended','completed') THEN 1 ELSE 0 END) showed,
      SUM(CASE WHEN status='no_show' THEN 1 ELSE 0 END) no_show FROM registrations`).get();
  const totalMarked = (attendedish.showed || 0) + (attendedish.no_show || 0);
  return {
    volunteers: once, returning,
    rate: once ? Math.round((returning / once) * 1000) / 10 : null,
    distribution: bucket,
    regStatus: Object.fromEntries(regStatus.map((r) => [r.status, r.n])),
    attendanceRate: totalMarked ? Math.round(((attendedish.showed || 0) / totalMarked) * 1000) / 10 : null,
  };
}

function partners() {
  return db.get().prepare(`SELECT p.id, p.name, p.status, COUNT(DISTINCT q.id) quests,
      SUM(CASE WHEN r.status='completed' THEN 1 ELSE 0 END) completions,
      COALESCE(SUM(CASE WHEN r.status='completed' THEN r.verified_hours END),0) hours
    FROM partners p LEFT JOIN quests q ON q.partner_id=p.id LEFT JOIN registrations r ON r.quest_id=q.id
    GROUP BY p.id ORDER BY hours DESC, quests DESC`).all();
}

function levels() {
  return db.get().prepare(`SELECT level, COUNT(*) n FROM users WHERE role='member' GROUP BY level`).all();
}

module.exports = { overview, monthly, byCategory, retention, partners, levels };
