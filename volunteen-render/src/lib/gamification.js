// Progression is computed ONLY from registrations an admin/supervisor has validated
// (status = 'completed'). Nothing here rewards raw hours, so members aren't nudged to overdo it.
const db = require('../db');
const { notify } = require('./notify');

const LEVELS = [
  { n: 0, key: 'new', name: 'New Player', rule: 'Joined the community', icon: 'sprout' },
  { n: 1, key: 'rookie', name: 'Rookie', rule: 'Complete your first Quest', icon: 'flag' },
  { n: 2, key: 'explorer', name: 'Explorer', rule: 'Complete 3 different Quests', icon: 'compass' },
  { n: 3, key: 'regular', name: 'Regular', rule: 'Complete 5 Quests', icon: 'star' },
  { n: 4, key: 'quest-leader', name: 'Quest Leader', rule: 'Help the team organize a Quest', icon: 'shield' },
  { n: 5, key: 'game-master', name: 'Game Master', rule: 'Lead your own Quest with support from the team', icon: 'crown' },
];

function statsFor(userId) {
  const d = db.get();
  const s = d.prepare(`SELECT COUNT(*) completed, COALESCE(SUM(r.verified_hours),0) hours,
      COUNT(DISTINCT q.category_id) categories,
      SUM(CASE WHEN r.quest_role IN ('organizer','leader') THEN 1 ELSE 0 END) organized,
      SUM(CASE WHEN r.quest_role = 'leader' THEN 1 ELSE 0 END) led
    FROM registrations r JOIN quests q ON q.id=r.quest_id
    WHERE r.user_id=? AND r.status='completed'`).get(userId);
  const byCat = d.prepare(`SELECT q.category_id, COUNT(*) n FROM registrations r JOIN quests q ON q.id=r.quest_id
    WHERE r.user_id=? AND r.status='completed' GROUP BY q.category_id`).all(userId);
  return { completed: s.completed, hours: Math.round(s.hours * 10) / 10, categories: s.categories, organized: s.organized || 0, led: s.led || 0, byCat: Object.fromEntries(byCat.map((r) => [r.category_id, r.n])) };
}

function levelFor(s) {
  let lvl = 0;
  if (s.completed >= 1) lvl = 1;
  if (s.completed >= 3) lvl = 2;
  if (s.completed >= 5) lvl = 3;
  if (s.organized >= 1) lvl = Math.max(lvl, 4);
  if (s.led >= 1) lvl = 5;
  return lvl;
}

function progressFor(s, level) {
  const cur = LEVELS[level];
  const next = LEVELS[level + 1] || null;
  if (!next) return { cur, next: null, pct: 100, label: 'Max level reached — legend status.' };
  if (next.n <= 3) {
    const target = [0, 1, 3, 5][next.n];
    const base = [0, 0, 1, 3][next.n];
    const pct = Math.min(100, Math.round(((s.completed - base) / (target - base)) * 100));
    return { cur, next, pct: Math.max(0, pct), label: `${s.completed} / ${target} Quests completed` };
  }
  if (next.n === 4) return { cur, next, pct: s.completed >= 5 ? 50 : 25, label: 'Ask HQ about helping organize an upcoming Quest.' };
  return { cur, next, pct: 50, label: 'Pitch your own Quest idea to HQ — the team will support you.' };
}

function qualifies(badge, s) {
  switch (badge.criteria_type) {
    case 'quests_completed': return s.completed >= badge.criteria_value;
    case 'distinct_categories': return s.categories >= badge.criteria_value;
    case 'category_completed': return (s.byCat[badge.category_id] || 0) >= badge.criteria_value;
    case 'organizer': return s.organized >= badge.criteria_value;
    case 'leader': return s.led >= badge.criteria_value;
    case 'returning': return s.completed >= badge.criteria_value;
    default: return false; // manual badges are awarded by HQ only
  }
}

// Re-evaluate a member after any validation change. Awards new auto badges, revokes auto
// badges that no longer apply (e.g. a validation was undone), updates cached level.
function evaluate(userId, questId = null) {
  const d = db.get();
  const s = statsFor(userId);
  const user = d.prepare('SELECT level FROM users WHERE id=?').get(userId);
  const badges = d.prepare("SELECT * FROM badges WHERE active=1 AND criteria_type!='manual'").all();
  const owned = new Set(d.prepare('SELECT badge_id FROM user_badges WHERE user_id=?').all(userId).map((r) => r.badge_id));
  const earned = [];
  const tx = d.transaction(() => {
    for (const b of badges) {
      const ok = qualifies(b, s);
      if (ok && !owned.has(b.id)) {
        d.prepare('INSERT OR IGNORE INTO user_badges (user_id,badge_id,quest_id) VALUES (?,?,?)').run(userId, b.id, questId);
        earned.push(b);
        notify(userId, 'badge', `Achievement unlocked: ${b.name}`, b.description, '/achievements');
      } else if (!ok && owned.has(b.id)) {
        d.prepare('DELETE FROM user_badges WHERE user_id=? AND badge_id=? AND awarded_by IS NULL').run(userId, b.id);
      }
    }
    const lvl = levelFor(s);
    if (lvl !== user.level) {
      d.prepare('UPDATE users SET level=? WHERE id=?').run(lvl, userId);
      if (lvl > user.level) notify(userId, 'level', `Level up! You are now ${LEVELS[lvl].name}`, LEVELS[lvl].rule, '/achievements');
    }
  });
  tx();
  return { earned, stats: s, level: levelFor(s) };
}

module.exports = { LEVELS, statsFor, levelFor, progressFor, evaluate };
