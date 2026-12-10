// VOLUNTEEN HQ. Mounted behind requireRole('admin','supervisor') in app.js.
// Supervisors: overview, read-only members/quests, registration & attendance management, analytics.
// Admins: everything.
const express = require('express');
const db = require('../db');
const { requireRole } = require('../lib/auth');
const { validate } = require('../lib/validation');
const regs = require('../lib/registrations');
const gam = require('../lib/gamification');
const stats = require('../lib/stats');
const upload = require('../lib/upload');
const { QUEST_SELECT, decorate, getQuest } = require('../lib/queries');
const { notify, audit } = require('../lib/notify');
const { nowLocal, ageFrom, hoursBetween } = require('../lib/util');
const { ICONS } = require('../lib/pixel');
const { questLog } = require('./member');

const router = express.Router();
const adminOnly = requireRole('admin');
const d = () => db.get();

router.use((req, res, next) => { res.locals.hq = true; res.locals.counts = stats.overview(); next(); });

const ruleError = (fn) => (req, res, next) => {
  try { return fn(req, res, next); } catch (e) {
    if (e instanceof regs.RuleError) { req.flash('error', e.message); return res.redirect(req.get('referer')?.includes('/hq') ? req.get('referer') : '/hq'); }
    return next(e);
  }
};

// ---- Overview ---------------------------------------------------------------
router.get('/', (req, res) => {
  const now = nowLocal();
  const upcoming = d().prepare(`${QUEST_SELECT} WHERE q.status='published' AND q.start_at > ? ORDER BY q.start_at LIMIT 6`).all(now).map(decorate);
  const toValidate = d().prepare(`${QUEST_SELECT} WHERE q.status!='cancelled' AND q.start_at <= ? AND EXISTS (SELECT 1 FROM registrations r WHERE r.quest_id=q.id AND r.status IN ('approved','attended')) ORDER BY q.start_at DESC LIMIT 6`).all(now).map(decorate);
  const activity = d().prepare(`SELECT a.*, u.first_name, u.last_name, s.first_name s_first, s.last_name s_last FROM activity_log a
    LEFT JOIN users u ON u.id=a.actor_id LEFT JOIN users s ON s.id=a.subject_user_id
    WHERE a.action NOT LIKE 'auth.%' ORDER BY a.id DESC LIMIT 10`).all();
  res.render('hq/overview', { title: 'HQ Overview', o: res.locals.counts, monthly: stats.monthly(6), cats: stats.byCategory(), retention: stats.retention(), upcoming, toValidate, activity });
});

// ---- Members ----------------------------------------------------------------
router.get('/members', (req, res) => {
  const f = { q: req.query.q || '', role: req.query.role || '', status: req.query.status || '', consent: req.query.consent || '', level: req.query.level || '' };
  const where = ['1=1']; const p = [];
  if (f.q) { where.push('(u.first_name LIKE ? OR u.last_name LIKE ? OR u.email LIKE ? OR u.username LIKE ?)'); p.push(...Array(4).fill(`%${f.q.slice(0, 60)}%`)); }
  if (['member', 'supervisor', 'admin'].includes(f.role)) { where.push('u.role=?'); p.push(f.role); }
  if (['active', 'suspended'].includes(f.status)) { where.push('u.status=?'); p.push(f.status); }
  if (['pending', 'verified', 'rejected', 'not_required'].includes(f.consent)) { where.push('u.guardian_consent=?'); p.push(f.consent); }
  if (/^[0-5]$/.test(f.level)) { where.push('u.level=?'); p.push(Number(f.level)); }
  const members = d().prepare(`SELECT u.*, (SELECT COUNT(*) FROM registrations r WHERE r.user_id=u.id AND r.status='completed') completed,
      (SELECT COALESCE(SUM(verified_hours),0) FROM registrations r WHERE r.user_id=u.id AND r.status='completed') hours
    FROM users u WHERE ${where.join(' AND ')} ORDER BY u.created_at DESC LIMIT 300`).all(...p);
  res.render('hq/members', { title: 'Members', members, f });
});

router.get('/members/:id', (req, res, next) => {
  const m = d().prepare('SELECT * FROM users WHERE id=?').get(Number(req.params.id));
  if (!m) return next();
  const s = gam.statsFor(m.id);
  const badges = d().prepare('SELECT b.*, ub.awarded_at, ub.awarded_by, ub.note, a.first_name awarder FROM user_badges ub JOIN badges b ON b.id=ub.badge_id LEFT JOIN users a ON a.id=ub.awarded_by WHERE ub.user_id=? ORDER BY ub.awarded_at DESC').all(m.id);
  const manual = d().prepare("SELECT * FROM badges WHERE criteria_type='manual' AND active=1 AND id NOT IN (SELECT badge_id FROM user_badges WHERE user_id=?)").all(m.id);
  res.render('hq/member', { title: `${m.first_name} ${m.last_name}`, m, s, level: gam.levelFor(s), log: questLog(m.id), badges, manual, age: ageFrom(m.birthdate) });
});

router.post('/members/:id/status', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  const status = req.body.status === 'suspended' ? 'suspended' : 'active';
  if (id === req.user.id) { req.flash('error', "You can't suspend your own account."); return res.redirect(`/hq/members/${id}`); }
  d().prepare('UPDATE users SET status=? WHERE id=?').run(status, id);
  if (status === 'suspended') d().prepare("DELETE FROM sessions WHERE json_extract(data,'$.userId') = ?").run(id);
  audit(req.user.id, `member.${status}`, 'user', id, {}, id);
  req.flash('success', `Account ${status === 'active' ? 'reactivated' : 'suspended'}.`);
  res.redirect(`/hq/members/${id}`);
});

router.post('/members/:id/role', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  const role = ['member', 'supervisor', 'admin'].includes(req.body.role) ? req.body.role : 'member';
  if (id === req.user.id) { req.flash('error', "You can't change your own role."); return res.redirect(`/hq/members/${id}`); }
  const target = d().prepare('SELECT birthdate FROM users WHERE id=?').get(id);
  if (role !== 'member' && (ageFrom(target?.birthdate) ?? 0) < 18) { req.flash('error', 'Staff roles are limited to adults (18+).'); return res.redirect(`/hq/members/${id}`); }
  d().prepare('UPDATE users SET role=? WHERE id=?').run(role, id);
  audit(req.user.id, 'member.role', 'user', id, { role }, id);
  req.flash('success', `Role set to ${role}.`);
  res.redirect(`/hq/members/${id}`);
});

router.post('/members/:id/consent', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  const value = ['verified', 'rejected', 'pending'].includes(req.body.consent) ? req.body.consent : 'pending';
  d().prepare("UPDATE users SET guardian_consent=?, guardian_consent_at=datetime('now'), guardian_consent_by=? WHERE id=? AND guardian_consent!='not_required'").run(value, req.user.id, id);
  if (value === 'verified') notify(id, 'consent', 'Guardian consent verified', 'You can now join supervised Quests. Have fun and stay safe!', '/quests');
  audit(req.user.id, 'member.consent', 'user', id, { value, method: String(req.body.method || '').slice(0, 120) }, id);
  req.flash('success', `Guardian consent marked as ${value}.`);
  res.redirect(`/hq/members/${id}`);
});

router.post('/members/:id/badges', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  const badge = d().prepare("SELECT * FROM badges WHERE id=? AND criteria_type='manual'").get(Number(req.body.badge_id));
  if (badge) {
    const r = d().prepare('INSERT OR IGNORE INTO user_badges (user_id,badge_id,awarded_by,note) VALUES (?,?,?,?)').run(id, badge.id, req.user.id, String(req.body.note || '').slice(0, 200));
    if (r.changes) {
      notify(id, 'badge', `Achievement unlocked: ${badge.name}`, req.body.note ? `HQ says: ${String(req.body.note).slice(0, 200)}` : badge.description, '/achievements');
      audit(req.user.id, 'badge.award', 'badge', badge.id, {}, id);
      req.flash('success', `${badge.name} awarded.`);
    }
  }
  res.redirect(`/hq/members/${id}`);
});

router.post('/members/:id/badges/:bid/revoke', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  d().prepare('DELETE FROM user_badges WHERE user_id=? AND badge_id=? AND awarded_by IS NOT NULL').run(id, Number(req.params.bid));
  audit(req.user.id, 'badge.revoke', 'badge', Number(req.params.bid), {}, id);
  res.redirect(`/hq/members/${id}`);
});

// ---- Quests -----------------------------------------------------------------
router.get('/quests', (req, res) => {
  const status = ['draft', 'published', 'cancelled', 'closed'].includes(req.query.status) ? req.query.status : '';
  const when = req.query.when || '';
  const where = ['1=1']; const p = [];
  if (status) { where.push('q.status=?'); p.push(status); }
  if (when === 'upcoming') { where.push('q.start_at > ?'); p.push(nowLocal()); }
  if (when === 'past') { where.push('q.start_at <= ?'); p.push(nowLocal()); }
  const quests = d().prepare(`SELECT x.*, (SELECT COUNT(*) FROM registrations r WHERE r.quest_id=x.id AND r.status='pending') pending
    FROM (${QUEST_SELECT} WHERE ${where.join(' AND ')}) x ORDER BY x.start_at DESC`).all(...p).map(decorate);
  res.render('hq/quests', { title: 'Quests', quests, status, when });
});

const partnersList = () => d().prepare("SELECT id,name,status FROM partners WHERE status!='ended' ORDER BY name").all();
const QUEST_DEFAULTS = {
  format: 'in_person', activity_type: 'field', difficulty: 'easy', planned_hours: 3, capacity: 15, min_age: 13,
  requires_guardian_consent: 1, requires_approval: 0, cancel_deadline_hours: 24,
  supervision_info: 'At least one VOLUNTEEN adult coordinator plus partner staff on site; minimum 1 adult per 8 volunteers.',
};
const renderForm = (res, q, errors = {}, status = 200) => res.status(status).render('hq/quest-form', { title: q.id ? 'Edit Quest' : 'New Quest', q, errors, partners: partnersList() });

router.get('/quests/new', adminOnly, (req, res) => renderForm(res, { ...QUEST_DEFAULTS }));

router.get('/quests/:id/edit', adminOnly, (req, res, next) => {
  const q = d().prepare('SELECT * FROM quests WHERE id=?').get(Number(req.params.id));
  if (!q) return next();
  renderForm(res, q);
});

function saveQuest(req, res, existing) {
  // Normalise the submit button value (a repeated field would arrive as an array).
  const action = [].concat(req.body.action || '')[0];
  const r = validate('quest', req.body);
  const errors = r.errors || {};
  if (req.uploadError) errors.cover = req.uploadError;
  const v = r.data || r.values;
  if (r.data) {
    if (!d().prepare('SELECT 1 FROM categories WHERE id=?').get(r.data.category_id)) errors.category_id = 'Choose a category.';
    if (r.data.partner_id && !d().prepare('SELECT 1 FROM partners WHERE id=?').get(r.data.partner_id)) errors.partner_id = 'Unknown partner.';
    if (hoursBetween(r.data.start_at, r.data.end_at) > 24 * 14) errors.end_at = 'A Quest can last at most 14 days.';
    const publishing = action === 'publish' || (existing && existing.status === 'published' && action !== 'draft');
    if (publishing && r.data.start_at <= nowLocal() && (!existing || existing.start_at !== r.data.start_at)) errors.start_at = 'A published Quest must start in the future.';
    if (existing) {
      const taken = regs.spotsTaken(existing.id);
      if (r.data.capacity < taken) errors.capacity = `${taken} volunteers already hold spots. Capacity can't go below that.`;
    }
  }
  const cover = !Object.keys(errors).length ? upload.acceptedPath(req) : (req.file && upload.removeUpload('/uploads/' + req.file.filename), null);
  if (req.uploadError && !errors.cover) errors.cover = req.uploadError;
  if (Object.keys(errors).length) return renderForm(res, { ...(existing || {}), ...v, id: existing?.id }, errors, 422);

  const q = r.data;
  let status = existing ? existing.status : 'draft';
  if (action === 'publish') status = 'published';
  if (action === 'draft') status = 'draft';
  let coverPath = existing ? existing.cover_path : null;
  if (cover) { upload.removeUpload(coverPath); coverPath = cover; } else if (q.remove_cover) { upload.removeUpload(coverPath); coverPath = null; }
  const cols = ['title', 'summary', 'description', 'objectives', 'tasks', 'requirements', 'what_to_bring', 'safety_info', 'supervision_info', 'category_id', 'partner_id', 'location', 'format', 'activity_type', 'start_at', 'end_at', 'planned_hours', 'capacity', 'difficulty', 'min_age', 'requires_approval', 'requires_guardian_consent', 'cancel_deadline_hours', 'featured'];
  const vals = cols.map((c) => (typeof q[c] === 'boolean' ? Number(q[c]) : q[c]));
  let id;
  if (existing) {
    d().prepare(`UPDATE quests SET ${cols.map((c) => `${c}=?`).join(',')}, status=?, cover_path=?, updated_at=datetime('now') WHERE id=?`).run(...vals, status, coverPath, existing.id);
    id = existing.id;
    if (q.capacity > existing.capacity) regs.promoteWaitlist(id);
    // Tell registered volunteers when logistics change.
    if (existing.status === 'published' && (existing.start_at !== q.start_at || existing.location !== q.location)) {
      d().prepare("SELECT user_id FROM registrations WHERE quest_id=? AND status IN ('pending','approved','waitlisted')").all(id)
        .forEach((r2) => notify(r2.user_id, 'quest', `Update: ${q.title}`, 'The date, time or location changed. Check the briefing.', `/quests/${id}`));
    }
    audit(req.user.id, 'quest.update', 'quest', id, { status });
  } else {
    const info = d().prepare(`INSERT INTO quests (${cols.join(',')}, status, cover_path, created_by) VALUES (${cols.map(() => '?').join(',')},?,?,?)`).run(...vals, status, coverPath, req.user.id);
    id = Number(info.lastInsertRowid);
    audit(req.user.id, 'quest.create', 'quest', id, { status });
  }
  req.flash('success', status === 'published' ? 'Quest saved and published. It is live in the Quest Explorer.' : 'Quest saved as draft.');
  res.redirect(`/hq/quests/${id}/registrations`);
}

router.post('/quests', adminOnly, upload.single('cover'), (req, res) => saveQuest(req, res, null));
router.post('/quests/:id', adminOnly, upload.single('cover'), (req, res, next) => {
  const existing = d().prepare('SELECT * FROM quests WHERE id=?').get(Number(req.params.id));
  if (!existing) return next();
  saveQuest(req, res, existing);
});

router.post('/quests/:id/status', adminOnly, (req, res, next) => {
  const q = d().prepare('SELECT * FROM quests WHERE id=?').get(Number(req.params.id));
  if (!q) return next();
  const to = req.body.status;
  if (!['draft', 'published', 'cancelled', 'closed'].includes(to)) return res.redirect(`/hq/quests/${q.id}/registrations`);
  if (to === 'published' && q.start_at <= nowLocal()) { req.flash('error', 'Move the start date to the future before publishing.'); return res.redirect(`/hq/quests/${q.id}/registrations`); }
  d().prepare("UPDATE quests SET status=?, updated_at=datetime('now') WHERE id=?").run(to, q.id);
  if (to === 'cancelled') {
    const affected = d().prepare("SELECT user_id FROM registrations WHERE quest_id=? AND status IN ('pending','approved','waitlisted')").all(q.id);
    d().prepare("UPDATE registrations SET status='cancelled', cancelled_at=datetime('now'), admin_note='Quest cancelled by HQ', updated_at=datetime('now') WHERE quest_id=? AND status IN ('pending','approved','waitlisted')").run(q.id);
    affected.forEach((r) => notify(r.user_id, 'quest', `Cancelled: ${q.title}`, 'HQ had to cancel this Quest. Sorry! Check the Explorer for other missions.', '/quests'));
  }
  audit(req.user.id, `quest.${to}`, 'quest', q.id);
  req.flash('success', { draft: 'Quest unpublished (back to draft).', published: 'Quest published.', cancelled: 'Quest cancelled and volunteers notified.', closed: 'Quest closed to new registrations.' }[to]);
  res.redirect(`/hq/quests/${q.id}/registrations`);
});

router.post('/quests/:id/duplicate', adminOnly, (req, res, next) => {
  const q = d().prepare('SELECT * FROM quests WHERE id=?').get(Number(req.params.id));
  if (!q) return next();
  const { id, created_at, updated_at, is_demo, ...rest } = q;
  rest.title = `${q.title} (copy)`; rest.status = 'draft'; rest.featured = 0; rest.created_by = req.user.id;
  const cols = Object.keys(rest);
  const info = d().prepare(`INSERT INTO quests (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => rest[c]));
  req.flash('success', 'Draft copy created — update the dates and publish.');
  res.redirect(`/hq/quests/${info.lastInsertRowid}/edit`);
});

router.post('/quests/:id/delete', adminOnly, (req, res, next) => {
  const q = d().prepare('SELECT * FROM quests WHERE id=?').get(Number(req.params.id));
  if (!q) return next();
  const completed = d().prepare("SELECT COUNT(*) n FROM registrations WHERE quest_id=? AND status='completed'").get(q.id).n;
  if (completed) { req.flash('error', `This Quest has ${completed} validated completions that belong to members' history. Close it instead of deleting.`); return res.redirect(`/hq/quests/${q.id}/registrations`); }
  const affected = d().prepare("SELECT user_id FROM registrations WHERE quest_id=? AND status IN ('pending','approved','waitlisted')").all(q.id);
  affected.forEach((r) => notify(r.user_id, 'quest', `Removed: ${q.title}`, 'This Quest was removed by HQ and your registration was cancelled.', '/quests'));
  d().prepare('DELETE FROM quests WHERE id=?').run(q.id);
  upload.removeUpload(q.cover_path);
  audit(req.user.id, 'quest.delete', 'quest', q.id, { title: q.title });
  req.flash('success', 'Quest deleted.');
  res.redirect('/hq/quests');
});

// ---- Registrations ----------------------------------------------------------
router.get('/quests/:id/registrations', (req, res, next) => {
  const q = getQuest(Number(req.params.id));
  if (!q) return next();
  const rows = d().prepare(`SELECT r.*, u.first_name, u.last_name, u.username, u.email, u.birthdate, u.guardian_consent, u.guardian_name, u.guardian_email, u.guardian_phone, u.level,
      v.first_name verifier FROM registrations r JOIN users u ON u.id=r.user_id LEFT JOIN users v ON v.id=r.verified_by
    WHERE r.quest_id=? ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'attended' THEN 2 WHEN 'waitlisted' THEN 3 WHEN 'completed' THEN 4 ELSE 5 END, r.created_at`).all(q.id);
  const started = q.start_at <= nowLocal();
  res.render('hq/registrations', { title: `Roster · ${q.title}`, q, rows, started });
});

router.get('/quests/:id/registrations.csv', (req, res, next) => {
  const q = d().prepare('SELECT * FROM quests WHERE id=?').get(Number(req.params.id));
  if (!q) return next();
  const rows = d().prepare(`SELECT u.first_name, u.last_name, u.username, u.email, u.birthdate, u.guardian_name, u.guardian_phone, u.guardian_consent, r.status, r.quest_role, r.verified_hours, r.created_at
    FROM registrations r JOIN users u ON u.id=r.user_id WHERE r.quest_id=? ORDER BY u.last_name`).all(q.id);
  audit(req.user.id, 'roster.export', 'quest', q.id);
  sendCsv(res, `roster-quest-${q.id}.csv`, rows);
});

router.post('/registrations/:id/:action', ruleError((req, res) => {
  const reg = regs.staffAction(req.user, Number(req.params.id), req.params.action, { hours: req.body.hours, role: req.body.role, note: req.body.note ? String(req.body.note).slice(0, 300) : undefined });
  req.flash('success', { approve: 'Registration approved.', reject: 'Registration rejected.', waitlist: 'Moved to waiting list.', attend: 'Attendance confirmed.', no_show: 'Marked as no-show.', validate: 'Participation validated — achievements updated.', unvalidate: 'Validation undone.' }[req.params.action]);
  const back = req.get('referer') || '';
  res.redirect(/\/hq\/registrations(\?|$)/.test(new URL(back, 'http://x').pathname + '') ? '/hq/registrations' : `/hq/quests/${reg.quest_id}/registrations`);
}));

router.post('/quests/:id/validate-attended', ruleError((req, res) => {
  const q = d().prepare('SELECT * FROM quests WHERE id=?').get(Number(req.params.id));
  const list = d().prepare("SELECT id FROM registrations WHERE quest_id=? AND status='attended'").all(q.id);
  list.forEach((r) => regs.staffAction(req.user, r.id, 'validate', { hours: q.planned_hours }));
  req.flash('success', `${list.length} attended volunteer(s) validated with ${q.planned_hours}h each.`);
  res.redirect(`/hq/quests/${q.id}/registrations`);
}));

router.get('/registrations', (req, res) => {
  const rows = d().prepare(`SELECT r.*, u.first_name, u.last_name, u.username, u.birthdate, u.guardian_consent, q.title, q.start_at, q.capacity,
      (SELECT COUNT(*) FROM registrations x WHERE x.quest_id=q.id AND x.status IN ('approved','attended','completed')) taken
    FROM registrations r JOIN users u ON u.id=r.user_id JOIN quests q ON q.id=r.quest_id
    WHERE r.status IN ('pending','waitlisted') AND q.start_at > ? ORDER BY q.start_at, r.created_at`).all(nowLocal());
  res.render('hq/queue', { title: 'Applications', rows });
});

// ---- Partners ---------------------------------------------------------------
router.get('/partners', (req, res) => {
  const partners = d().prepare(`SELECT p.*, (SELECT COUNT(*) FROM quests q WHERE q.partner_id=p.id) quests,
      (SELECT COUNT(*) FROM quests q WHERE q.partner_id=p.id AND q.status='published' AND q.start_at > ?) live
    FROM partners p ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'prospect' THEN 1 ELSE 2 END, p.name`).all(nowLocal());
  res.render('hq/partners', { title: 'Partners', partners });
});
const renderPartner = (res, p, errors = {}, status = 200) => {
  const quests = p.id ? d().prepare('SELECT id,title,status,start_at FROM quests WHERE partner_id=? ORDER BY start_at DESC').all(p.id) : [];
  res.status(status).render('hq/partner-form', { title: p.id ? p.name : 'New Partner', p, errors, quests });
};
router.get('/partners/new', adminOnly, (req, res) => renderPartner(res, { status: 'active' }));
router.get('/partners/:id', (req, res, next) => {
  const p = d().prepare('SELECT * FROM partners WHERE id=?').get(Number(req.params.id));
  if (!p) return next();
  renderPartner(res, p);
});
function savePartner(req, res, existing) {
  const r = validate('partner', req.body);
  const errors = r.errors || {};
  if (req.uploadError) errors.logo = req.uploadError;
  if (Object.keys(errors).length) { if (req.file) upload.removeUpload('/uploads/' + req.file.filename); return renderPartner(res, { ...(existing || {}), ...r.values, id: existing?.id }, errors, 422); }
  const logo = upload.acceptedPath(req);
  if (req.uploadError) return renderPartner(res, { ...(existing || {}), ...req.body, id: existing?.id }, { logo: req.uploadError }, 422);
  const p = r.data;
  let logoPath = existing ? existing.logo_path : null;
  if (logo) { upload.removeUpload(logoPath); logoPath = logo; } else if (p.remove_logo) { upload.removeUpload(logoPath); logoPath = null; }
  const vals = [p.name, p.description, p.contact_name, p.contact_email, p.contact_phone, p.website, p.location, p.status, logoPath];
  let id = existing?.id;
  if (existing) d().prepare('UPDATE partners SET name=?,description=?,contact_name=?,contact_email=?,contact_phone=?,website=?,location=?,status=?,logo_path=? WHERE id=?').run(...vals, id);
  else id = Number(d().prepare('INSERT INTO partners (name,description,contact_name,contact_email,contact_phone,website,location,status,logo_path) VALUES (?,?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid);
  audit(req.user.id, existing ? 'partner.update' : 'partner.create', 'partner', id);
  req.flash('success', 'Partner saved.');
  res.redirect('/hq/partners');
}
router.post('/partners', adminOnly, upload.single('logo'), (req, res) => savePartner(req, res, null));
router.post('/partners/:id', adminOnly, upload.single('logo'), (req, res, next) => {
  const p = d().prepare('SELECT * FROM partners WHERE id=?').get(Number(req.params.id));
  if (!p) return next();
  savePartner(req, res, p);
});
router.post('/partners/:id/delete', adminOnly, (req, res) => {
  const p = d().prepare('SELECT * FROM partners WHERE id=?').get(Number(req.params.id));
  if (p) { d().prepare('DELETE FROM partners WHERE id=?').run(p.id); upload.removeUpload(p.logo_path); audit(req.user.id, 'partner.delete', 'partner', p.id, { name: p.name }); }
  req.flash('success', 'Partner removed. Its Quests were kept without a partner.');
  res.redirect('/hq/partners');
});

// ---- Badges & levels --------------------------------------------------------
router.get('/badges', (req, res) => {
  const badges = d().prepare('SELECT b.*, c.name category_name, (SELECT COUNT(*) FROM user_badges ub WHERE ub.badge_id=b.id) holders FROM badges b LEFT JOIN categories c ON c.id=b.category_id ORDER BY b.id').all();
  res.render('hq/badges', { title: 'Achievements & Levels', badges, levelCounts: stats.levels() });
});
const renderBadge = (res, b, errors = {}, status = 200) => res.status(status).render('hq/badge-form', { title: b.id ? 'Edit Badge' : 'New Badge', b, errors, iconNames: Object.keys(ICONS) });
router.get('/badges/new', adminOnly, (req, res) => renderBadge(res, { icon: 'star', color: '#FFC21A', criteria_type: 'manual', criteria_value: 1, active: 1 }));
router.get('/badges/:id/edit', adminOnly, (req, res, next) => {
  const b = d().prepare('SELECT * FROM badges WHERE id=?').get(Number(req.params.id));
  if (!b) return next();
  renderBadge(res, b);
});
function saveBadge(req, res, existing) {
  const r = validate('badge', req.body);
  const errors = r.errors || {};
  if (r.data && !ICONS[r.data.icon]) errors.icon = 'Choose an icon.';
  if (r.data && r.data.criteria_type === 'category_completed' && !r.data.category_id) errors.category_id = 'Choose the category for this rule.';
  if (Object.keys(errors).length) return renderBadge(res, { ...(existing || {}), ...r.values, id: existing?.id }, errors, 422);
  const b = r.data;
  const vals = [b.name, b.description, b.icon, b.color, b.criteria_type, b.criteria_value, b.criteria_type === 'category_completed' ? b.category_id : null, Number(b.active)];
  if (existing) d().prepare('UPDATE badges SET name=?,description=?,icon=?,color=?,criteria_type=?,criteria_value=?,category_id=?,active=? WHERE id=?').run(...vals, existing.id);
  else {
    const slug = b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36);
    d().prepare('INSERT INTO badges (name,description,icon,color,criteria_type,criteria_value,category_id,active,slug) VALUES (?,?,?,?,?,?,?,?,?)').run(...vals, slug);
  }
  // Re-evaluate members so auto rules apply retroactively.
  if (b.criteria_type !== 'manual') d().prepare("SELECT DISTINCT user_id FROM registrations WHERE status='completed'").all().forEach((u) => gam.evaluate(u.user_id));
  audit(req.user.id, existing ? 'badge.update' : 'badge.create', 'badge', existing?.id || null, { name: b.name });
  req.flash('success', 'Badge saved.');
  res.redirect('/hq/badges');
}
router.post('/badges', adminOnly, (req, res) => saveBadge(req, res, null));
router.post('/badges/:id', adminOnly, (req, res, next) => {
  const b = d().prepare('SELECT * FROM badges WHERE id=?').get(Number(req.params.id));
  if (!b) return next();
  saveBadge(req, res, b);
});

// ---- Analytics & reports ----------------------------------------------------
router.get('/analytics', (req, res) => {
  res.render('hq/analytics', { title: 'Impact & Analytics', o: res.locals.counts, monthly: stats.monthly(12), cats: stats.byCategory(), retention: stats.retention(), partners: stats.partners(), levelCounts: stats.levels() });
});

function sendCsv(res, filename, rows) {
  const esc = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = rows.length ? Object.keys(rows[0]) : ['no_data'];
  const body = [head.join(','), ...rows.map((r) => head.map((h) => esc(r[h])).join(','))].join('\n');
  res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="${filename}"`).send(body);
}

router.get('/reports/:name.csv', (req, res, next) => {
  const reports = {
    monthly: () => stats.monthly(24).map(({ key, completions, hours, volunteers, registrations, signups }) => ({ month: key, completions, verified_hours: hours, unique_volunteers: volunteers, registrations, new_members: signups })),
    categories: () => stats.byCategory().map(({ name, quests, registrations, completions, hours }) => ({ cause: name, quests, registrations, completions, verified_hours: hours })),
    partners: () => stats.partners().map(({ name, status, quests, completions, hours }) => ({ partner: name, status, quests, completions, verified_hours: hours })),
    completions: () => d().prepare(`SELECT q.title quest, substr(q.start_at,1,10) date, c.name cause, p.name partner, u.first_name, u.last_name, r.quest_role role, r.verified_hours, v.first_name verified_by, r.verified_at
      FROM registrations r JOIN quests q ON q.id=r.quest_id JOIN users u ON u.id=r.user_id LEFT JOIN categories c ON c.id=q.category_id LEFT JOIN partners p ON p.id=q.partner_id LEFT JOIN users v ON v.id=r.verified_by
      WHERE r.status='completed' ORDER BY q.start_at DESC`).all(),
  };
  if (!reports[req.params.name]) return next();
  audit(req.user.id, 'report.export', 'report', null, { name: req.params.name });
  sendCsv(res, `volunteen-${req.params.name}-${nowLocal().slice(0, 10)}.csv`, reports[req.params.name]());
});

// ---- Content, settings, demo data, activity --------------------------------
router.get('/content', adminOnly, (req, res) => {
  const settings = Object.fromEntries(d().prepare('SELECT key,value FROM settings').all().map((r) => [r.key, r.value]));
  const demo = d().prepare('SELECT (SELECT COUNT(*) FROM users WHERE is_demo=1) users, (SELECT COUNT(*) FROM quests WHERE is_demo=1) quests, (SELECT COUNT(*) FROM partners WHERE is_demo=1) partners').get();
  res.render('hq/content', { title: 'Site Content & Settings', settings, demo, errors: {} });
});

const CONTENT_LIMITS = { hero_title: 120, hero_subtitle: 400, mission: 800, vision: 800, values: 400, difference: 800, contact_email: 160, contact_location: 160, social_instagram: 200, social_tiktok: 200, social_linkedin: 200, announcement: 240 };
router.post('/content', adminOnly, (req, res) => {
  const errors = {};
  for (const [k, max] of Object.entries(CONTENT_LIMITS)) {
    const v = String(req.body[k] ?? '').trim();
    if (v.length > max) errors[k] = `Max ${max} characters.`;
    if (k.startsWith('social_') && v && !/^https:\/\//.test(v)) errors[k] = 'Use a full https:// link.';
    if (k === 'contact_email' && v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) errors[k] = 'Enter a valid email.';
  }
  if (['hero_title', 'mission'].some((k) => !String(req.body[k] || '').trim())) errors.hero_title = errors.hero_title || 'Hero title and mission are required.';
  const max = Number(req.body.max_active_registrations);
  if (!Number.isInteger(max) || max < 1 || max > 10) errors.max_active_registrations = 'Choose between 1 and 10.';
  if (Object.keys(errors).length) {
    req.flash('error', Object.values(errors)[0]);
    return res.redirect('/hq/content');
  }
  const up = d().prepare("INSERT INTO site_content (key,value,updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at");
  d().transaction(() => {
    Object.keys(CONTENT_LIMITS).forEach((k) => up.run(k, String(req.body[k] ?? '').trim()));
    d().prepare("UPDATE settings SET value=? WHERE key='max_active_registrations'").run(String(max));
  })();
  audit(req.user.id, 'content.update', 'content');
  req.flash('success', 'Site content saved.');
  res.redirect('/hq/content');
});

router.post('/demo/remove', adminOnly, (req, res) => {
  d().transaction(() => {
    d().prepare('DELETE FROM quests WHERE is_demo=1').run();
    d().prepare('DELETE FROM partners WHERE is_demo=1').run();
    d().prepare('DELETE FROM users WHERE is_demo=1').run();
  })();
  d().prepare("SELECT id FROM users").all().forEach((u) => gam.evaluate(u.id));
  audit(req.user.id, 'demo.remove', 'system');
  req.flash('success', 'All sample data removed. Only real records remain.');
  res.redirect('/hq/content');
});

router.get('/activity', (req, res) => {
  const items = d().prepare(`SELECT a.*, u.first_name, u.last_name, s.first_name s_first, s.last_name s_last FROM activity_log a
    LEFT JOIN users u ON u.id=a.actor_id LEFT JOIN users s ON s.id=a.subject_user_id ORDER BY a.id DESC LIMIT 200`).all();
  res.render('hq/activity', { title: 'Activity Log', items });
});

module.exports = router;
