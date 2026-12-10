const express = require('express');
const db = require('../db');
const { requireAuth, verifyPassword, hashPassword } = require('../lib/auth');
const { validate } = require('../lib/validation');
const regs = require('../lib/registrations');
const gam = require('../lib/gamification');
const { listQuests } = require('../lib/queries');
const { nowLocal, parseJSON, ageFrom } = require('../lib/util');
const upload = require('../lib/upload');
const { audit } = require('../lib/notify');

const router = express.Router();

const LOG_SELECT = `SELECT r.*, q.title, q.start_at, q.end_at, q.location, q.planned_hours, q.cover_path, q.cancel_deadline_hours, q.status quest_status,
    c.name category_name, c.icon category_icon, c.color category_color, p.name partner_name
  FROM registrations r JOIN quests q ON q.id=r.quest_id
  LEFT JOIN categories c ON c.id=q.category_id LEFT JOIN partners p ON p.id=q.partner_id
  WHERE r.user_id=?`;

function questLog(userId) {
  const now = nowLocal();
  const rows = db.get().prepare(`${LOG_SELECT} ORDER BY q.start_at DESC`).all(userId);
  const badgesByQuest = db.get().prepare('SELECT ub.quest_id, b.name, b.icon, b.color FROM user_badges ub JOIN badges b ON b.id=ub.badge_id WHERE ub.user_id=? AND ub.quest_id IS NOT NULL').all(userId);
  const log = { upcoming: [], progress: [], completed: [], closed: [] };
  for (const r of rows) {
    r.badges = badgesByQuest.filter((b) => b.quest_id === r.quest_id);
    if (r.status === 'completed') log.completed.push(r);
    else if (['cancelled', 'rejected', 'no_show'].includes(r.status) || (r.quest_status === 'cancelled')) log.closed.push(r);
    else if (r.status === 'attended' || (r.status === 'approved' && r.start_at <= now)) log.progress.push(r);
    else if (['pending', 'waitlisted'].includes(r.status) && r.start_at <= now) log.closed.push({ ...r, status: 'expired' });
    else log.upcoming.push(r);
  }
  log.upcoming.reverse();
  return log;
}

router.use(['/dashboard', '/quest-log', '/achievements', '/profile', '/notifications', '/account'], requireAuth);

router.get('/dashboard', (req, res) => {
  const u = req.user;
  const stats = gam.statsFor(u.id);
  const level = gam.levelFor(stats);
  const log = questLog(u.id);
  const prefs = parseJSON(u.preferred_categories, []);
  const age = ageFrom(u.birthdate);
  const recommended = listQuests({}, { userId: u.id })
    .filter((q) => !q.my_status || q.my_status === 'cancelled')
    .filter((q) => age === null || age >= q.min_age)
    .sort((a, b) => (prefs.includes(b.category_id) - prefs.includes(a.category_id)) || (a.isFull - b.isFull))
    .slice(0, 3);
  const badgeCount = db.get().prepare('SELECT COUNT(*) n FROM user_badges WHERE user_id=?').get(u.id).n;
  const recent = db.get().prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 6').all(u.id);
  const celebrate = db.get().prepare(`SELECT * FROM notifications WHERE user_id=? AND read_at IS NULL AND kind IN ('level','badge') ORDER BY id DESC LIMIT 1`).get(u.id);
  res.render('member/dashboard', {
    title: 'Dashboard', stats, level, progress: gam.progressFor(stats, level), log, recommended, badgeCount, recent, celebrate,
    maxActive: Number(db.setting('max_active_registrations') || 3),
  });
});

router.post('/quests/:id/register', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  try {
    const status = regs.register(req.user, id, String(req.body.motivation || '').slice(0, 500));
    req.flash('success', { approved: "Registration confirmed — you're in!", pending: 'Application sent. HQ will review it soon.', waitlisted: "The Quest is full, so you're on the waiting list." }[status]);
  } catch (e) {
    if (!(e instanceof regs.RuleError)) throw e;
    req.flash('error', e.message);
  }
  res.redirect(`/quests/${id}`);
});

router.post('/quests/:id/cancel', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  try {
    regs.cancel(req.user, id);
    req.flash('info', 'Registration cancelled. Thanks for letting the team know.');
  } catch (e) {
    if (!(e instanceof regs.RuleError)) throw e;
    req.flash('error', e.message);
  }
  res.redirect(req.body.back === 'log' ? '/quest-log' : `/quests/${id}`);
});

router.get('/quest-log', (req, res) => {
  const stats = gam.statsFor(req.user.id);
  res.render('member/quest-log', { title: 'Quest Log', log: questLog(req.user.id), stats, canCancel: regs.canCancel });
});

router.get('/achievements', (req, res) => {
  const d = db.get();
  const stats = gam.statsFor(req.user.id);
  const level = gam.levelFor(stats);
  const badges = d.prepare(`SELECT b.*, ub.awarded_at, ub.note, q.title quest_title FROM badges b
    LEFT JOIN user_badges ub ON ub.badge_id=b.id AND ub.user_id=? LEFT JOIN quests q ON q.id=ub.quest_id
    WHERE b.active=1 OR ub.id IS NOT NULL ORDER BY (ub.id IS NULL), b.id`).all(req.user.id);
  const byCat = d.prepare(`SELECT c.name, c.color, c.icon, COUNT(r.id) n FROM categories c
    LEFT JOIN quests q ON q.category_id=c.id LEFT JOIN registrations r ON r.quest_id=q.id AND r.user_id=? AND r.status='completed'
    GROUP BY c.id ORDER BY c.id`).all(req.user.id);
  // Mark achievement notifications as seen once the gallery is opened.
  d.prepare("UPDATE notifications SET read_at=datetime('now') WHERE user_id=? AND kind IN ('badge','level') AND read_at IS NULL").run(req.user.id);
  res.render('member/achievements', { title: 'Achievements', stats, level, progress: gam.progressFor(stats, level), badges, byCat });
});

router.get('/notifications', (req, res) => {
  const items = db.get().prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.user.id);
  res.render('member/notifications', { title: 'Notifications', items });
});
router.post('/notifications/read', requireAuth, (req, res) => {
  db.get().prepare("UPDATE notifications SET read_at=datetime('now') WHERE user_id=? AND read_at IS NULL").run(req.user.id);
  res.redirect('/notifications');
});

// ---- Profile & account ------------------------------------------------------
function renderProfile(res, req, extra = {}) {
  const stats = gam.statsFor(req.user.id);
  const badges = db.get().prepare('SELECT b.* FROM user_badges ub JOIN badges b ON b.id=ub.badge_id WHERE ub.user_id=? ORDER BY ub.awarded_at DESC').all(req.user.id);
  const completed = db.get().prepare(`${LOG_SELECT} AND r.status='completed' ORDER BY q.start_at DESC LIMIT 6`).all(req.user.id);
  res.render('member/profile', {
    title: 'My Profile', stats, level: gam.levelFor(stats), badges, completed,
    prefs: parseJSON(req.user.preferred_categories, []), errors: {}, values: req.user, pwErrors: {}, ...extra,
  });
}

router.get('/profile', (req, res) => renderProfile(res, req));

router.post('/profile', (req, res) => {
  const r = validate('profile', req.body);
  const errors = r.errors || {};
  if (r.data && db.get().prepare('SELECT 1 FROM users WHERE username=? AND id!=?').get(r.data.username, req.user.id)) errors.username = 'That username is taken.';
  if (Object.keys(errors).length) {
    res.status(422);
    return renderProfile(res, req, { errors, values: { ...req.user, ...req.body }, prefs: [].concat(req.body.preferred_categories || []).map(Number) });
  }
  const validCats = new Set(db.get().prepare('SELECT id FROM categories').all().map((c) => c.id));
  const prefs = r.data.preferred_categories.filter((id) => validCats.has(id));
  db.get().prepare(`UPDATE users SET first_name=?, last_name=?, username=?, bio=?, interests=?, location_general=?, preferred_categories=? WHERE id=?`)
    .run(r.data.first_name, r.data.last_name, r.data.username, r.data.bio, r.data.interests, r.data.location_general, JSON.stringify(prefs), req.user.id);
  req.flash('success', 'Profile saved.');
  res.redirect('/profile');
});

router.post('/profile/avatar', requireAuth, upload.single('avatar'), (req, res) => {
  const p = upload.acceptedPath(req);
  if (req.uploadError || !p) {
    req.flash('error', req.uploadError || 'Choose an image to upload.');
    return res.redirect('/profile');
  }
  upload.removeUpload(req.user.avatar_path);
  db.get().prepare('UPDATE users SET avatar_path=? WHERE id=?').run(p, req.user.id);
  req.flash('success', 'Profile picture updated.');
  res.redirect('/profile');
});

router.post('/profile/avatar/remove', requireAuth, (req, res) => {
  upload.removeUpload(req.user.avatar_path);
  db.get().prepare('UPDATE users SET avatar_path=NULL WHERE id=?').run(req.user.id);
  res.redirect('/profile');
});

router.post('/account/password', async (req, res) => {
  const r = validate('password', req.body);
  const pwErrors = r.errors || {};
  if (r.data && !(await verifyPassword(r.data.current_password, req.user.password_hash))) pwErrors.current_password = 'Current password is incorrect.';
  if (Object.keys(pwErrors).length) { res.status(422); return renderProfile(res, req, { pwErrors }); }
  db.get().prepare('UPDATE users SET password_hash=? WHERE id=?').run(await hashPassword(r.data.new_password), req.user.id);
  // Invalidate every other session for this user.
  db.get().prepare("DELETE FROM sessions WHERE sid != ? AND json_extract(data,'$.userId') = ?").run(req.sessionId, req.user.id);
  audit(req.user.id, 'auth.password_change', 'user', req.user.id, {}, req.user.id);
  req.flash('success', 'Password updated. Other devices were signed out.');
  res.redirect('/profile#security');
});

router.post('/account/delete', async (req, res) => {
  if (req.user.role !== 'member') { req.flash('error', 'Staff accounts must be removed by another admin.'); return res.redirect('/profile#security'); }
  if (req.body.confirm !== 'DELETE' || !(await verifyPassword(String(req.body.password || ''), req.user.password_hash))) {
    req.flash('error', 'To delete your account type DELETE and enter your password.');
    return res.redirect('/profile#security');
  }
  upload.removeUpload(req.user.avatar_path);
  db.get().prepare('DELETE FROM users WHERE id=?').run(req.user.id);
  req.destroySession();
  res.redirect('/?deleted=1');
});

module.exports = router;
module.exports.questLog = questLog;
