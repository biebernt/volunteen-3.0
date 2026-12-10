const db = require('../db');
const { nowLocal } = require('./util');

const QUEST_SELECT = `
  SELECT q.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon, c.color AS category_color,
    p.name AS partner_name, p.logo_path AS partner_logo,
    (SELECT COUNT(*) FROM registrations r WHERE r.quest_id=q.id AND r.status IN ('approved','attended','completed')) AS taken,
    (SELECT COUNT(*) FROM registrations r WHERE r.quest_id=q.id AND r.status='waitlisted') AS waitlisted
  FROM quests q
  LEFT JOIN categories c ON c.id=q.category_id
  LEFT JOIN partners p ON p.id=q.partner_id`;

function decorate(q) {
  if (!q) return q;
  q.spotsLeft = Math.max(0, q.capacity - q.taken);
  q.isFull = q.spotsLeft <= 0;
  return q;
}

// Public/member explorer: published quests only. Filters are whitelisted & parameterised.
function listQuests(f = {}, { userId = null, includePast = false } = {}) {
  const where = ["q.status='published'"];
  const params = [];
  const now = nowLocal();
  if (!includePast) { where.push('q.start_at > ?'); params.push(now); }
  if (f.category) { where.push('c.slug = ?'); params.push(String(f.category)); }
  if (f.difficulty && ['easy', 'medium', 'hard'].includes(f.difficulty)) { where.push('q.difficulty = ?'); params.push(f.difficulty); }
  if (f.type && ['field', 'event', 'workshop', 'campaign', 'ongoing'].includes(f.type)) { where.push('q.activity_type = ?'); params.push(f.type); }
  if (f.format && ['in_person', 'virtual', 'hybrid'].includes(f.format)) { where.push('q.format = ?'); params.push(f.format); }
  if (f.location) { where.push('q.location LIKE ?'); params.push(`%${String(f.location).slice(0, 60)}%`); }
  if (f.q) { where.push('(q.title LIKE ? OR q.summary LIKE ?)'); params.push(`%${String(f.q).slice(0, 60)}%`, `%${String(f.q).slice(0, 60)}%`); }
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) { where.push('substr(q.start_at,1,10) >= ?'); params.push(f.from); }
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) { where.push('substr(q.start_at,1,10) <= ?'); params.push(f.to); }
  let having = '';
  if (f.availability === 'open') having = 'WHERE x.taken < x.capacity';
  if (f.availability === 'waitlist') having = 'WHERE x.taken >= x.capacity';
  const sql = `SELECT x.* ${userId ? ", (SELECT status FROM registrations r WHERE r.quest_id=x.id AND r.user_id=?) AS my_status" : ''}
    FROM (${QUEST_SELECT} WHERE ${where.join(' AND ')}) x ${having} ORDER BY x.featured DESC, x.start_at ASC LIMIT 120`;
  const all = userId ? [userId, ...params] : params;
  return db.get().prepare(sql).all(...all).map(decorate);
}

function getQuest(id) {
  return decorate(db.get().prepare(`${QUEST_SELECT} WHERE q.id=?`).get(id));
}

// Real, aggregate-only numbers for public pages.
function publicImpact() {
  const d = db.get();
  return d.prepare(`SELECT
    (SELECT COALESCE(SUM(verified_hours),0) FROM registrations WHERE status='completed') hours,
    (SELECT COUNT(*) FROM registrations WHERE status='completed') completions,
    (SELECT COUNT(DISTINCT user_id) FROM registrations WHERE status='completed') volunteers,
    (SELECT COUNT(DISTINCT quest_id) FROM registrations WHERE status='completed') quests_done,
    (SELECT COUNT(*) FROM partners WHERE status='active') partners`).get();
}

module.exports = { QUEST_SELECT, decorate, listQuests, getQuest, publicImpact };
