// Registration workflow: member sign-up/cancel, HQ review, attendance and validation.
// All rules are enforced here (server-side) inside transactions, so the UI can't bypass them.
const db = require('../db');
const { nowLocal, shiftLocal, ageFrom } = require('./util');
const { notify, audit } = require('./notify');
const gamification = require('./gamification');

const ACTIVE = ['pending', 'approved', 'waitlisted'];
const HOLDS_SPOT = ['approved', 'attended', 'completed'];

class RuleError extends Error {}

function spotsTaken(questId) {
  return db.get().prepare(`SELECT COUNT(*) n FROM registrations WHERE quest_id=? AND status IN ('approved','attended','completed')`).get(questId).n;
}

function questWithSpots(questId) {
  const q = db.get().prepare('SELECT * FROM quests WHERE id=?').get(questId);
  if (!q) return null;
  q.taken = spotsTaken(questId);
  q.spotsLeft = Math.max(0, q.capacity - q.taken);
  return q;
}

// Returns null when the member may register, or a human-readable reason why not.
function eligibility(user, q, now = nowLocal()) {
  const d = db.get();
  if (!user) return 'Log in to register.';
  if (q.status !== 'published') return 'This Quest is not open for registration.';
  if (q.start_at <= now) return 'This Quest has already started.';
  const age = ageFrom(user.birthdate);
  if (age !== null && age < q.min_age) return `This Quest is for ages ${q.min_age}+.`;
  const adultAge = Number(db.setting('adult_age') || 18);
  if (q.requires_guardian_consent && age !== null && age < adultAge && user.guardian_consent !== 'verified') {
    return 'Your guardian consent must be verified by HQ before joining this Quest.';
  }
  const existing = d.prepare('SELECT status FROM registrations WHERE quest_id=? AND user_id=?').get(q.id, user.id);
  if (existing && existing.status !== 'cancelled') return 'You already have a registration for this Quest.';
  const max = Number(db.setting('max_active_registrations') || 3);
  const active = d.prepare(`SELECT COUNT(*) n FROM registrations r JOIN quests q ON q.id=r.quest_id
    WHERE r.user_id=? AND r.status IN ('pending','approved','waitlisted') AND q.end_at > ?`).get(user.id, now).n;
  if (active >= max) return `You can hold up to ${max} upcoming Quests at a time. Complete or cancel one first — rest matters too.`;
  const clash = d.prepare(`SELECT q.title FROM registrations r JOIN quests q ON q.id=r.quest_id
    WHERE r.user_id=? AND r.status IN ('pending','approved','waitlisted') AND q.id != ?
      AND q.start_at < ? AND q.end_at > ?`).get(user.id, q.id, q.end_at, q.start_at);
  if (clash) return `This overlaps with "${clash.title}".`;
  return null;
}

function register(user, questId, motivation = '') {
  const d = db.get();
  return d.transaction(() => {
    const q = questWithSpots(questId);
    if (!q) throw new RuleError('Quest not found.');
    const why = eligibility(user, q);
    if (why) throw new RuleError(why);
    let status;
    if (q.spotsLeft <= 0) status = 'waitlisted';
    else status = q.requires_approval ? 'pending' : 'approved';
    const existing = d.prepare('SELECT id FROM registrations WHERE quest_id=? AND user_id=?').get(q.id, user.id);
    if (existing) {
      d.prepare(`UPDATE registrations SET status=?, motivation=?, cancelled_at=NULL, quest_role='participant',
        created_at=datetime('now'), updated_at=datetime('now') WHERE id=?`).run(status, motivation, existing.id);
    } else {
      d.prepare('INSERT INTO registrations (quest_id,user_id,status,motivation) VALUES (?,?,?,?)').run(q.id, user.id, status, motivation);
    }
    const msg = { approved: "You're in! See the briefing for what to bring.", pending: 'Your application is with HQ for review.', waitlisted: 'The Quest is full — you are on the waiting list.' }[status];
    notify(user.id, 'registration', `${q.title}: ${status === 'approved' ? 'confirmed' : status}`, msg, `/quests/${q.id}`);
    audit(user.id, 'registration.create', 'quest', q.id, { status }, user.id);
    return status;
  })();
}

function cancelDeadline(q) {
  return shiftLocal(q.start_at, -q.cancel_deadline_hours);
}

function canCancel(reg, q, now = nowLocal()) {
  if (!ACTIVE.includes(reg.status)) return false;
  if (q.start_at <= now) return false;
  if (reg.status === 'approved' && now > cancelDeadline(q)) return false;
  return true;
}

function promoteWaitlist(questId) {
  const d = db.get();
  const q = questWithSpots(questId);
  if (!q || q.status !== 'published' || q.start_at <= nowLocal()) return;
  let free = q.spotsLeft;
  const waiting = d.prepare(`SELECT * FROM registrations WHERE quest_id=? AND status='waitlisted' ORDER BY created_at, id`).all(questId);
  for (const r of waiting) {
    if (free <= 0) break;
    const next = q.requires_approval ? 'pending' : 'approved';
    d.prepare("UPDATE registrations SET status=?, updated_at=datetime('now') WHERE id=?").run(next, r.id);
    notify(r.user_id, 'registration', `A spot opened in ${q.title}`, next === 'approved' ? "You moved off the waiting list — you're in!" : 'You moved off the waiting list; HQ will review your application.', `/quests/${q.id}`);
    if (next === 'approved') free--;
  }
}

function cancel(user, questId) {
  const d = db.get();
  return d.transaction(() => {
    const q = d.prepare('SELECT * FROM quests WHERE id=?').get(questId);
    const reg = q && d.prepare('SELECT * FROM registrations WHERE quest_id=? AND user_id=?').get(questId, user.id);
    if (!reg) throw new RuleError('No registration found.');
    if (!canCancel(reg, q)) {
      throw new RuleError(reg.status === 'approved' && q.start_at > nowLocal()
        ? `Cancellations close ${q.cancel_deadline_hours}h before the Quest starts. Contact HQ if something came up.`
        : 'This registration can no longer be cancelled.');
    }
    d.prepare("UPDATE registrations SET status='cancelled', cancelled_at=datetime('now'), updated_at=datetime('now') WHERE id=?").run(reg.id);
    audit(user.id, 'registration.cancel', 'quest', q.id, { from: reg.status }, user.id);
    if (reg.status === 'approved') promoteWaitlist(q.id);
  })();
}

// ---- HQ actions --------------------------------------------------------------
const TRANSITIONS = {
  approve: ['pending', 'waitlisted', 'rejected'],
  reject: ['pending', 'waitlisted', 'approved'],
  waitlist: ['pending', 'approved'],
  attend: ['approved', 'no_show'],
  no_show: ['approved', 'attended'],
  validate: ['attended', 'approved'],
  unvalidate: ['completed'],
};

function staffAction(staff, regId, action, opts = {}) {
  const d = db.get();
  const result = d.transaction(() => {
    const reg = d.prepare('SELECT * FROM registrations WHERE id=?').get(regId);
    if (!reg) throw new RuleError('Registration not found.');
    const q = questWithSpots(reg.quest_id);
    if (!TRANSITIONS[action]) throw new RuleError('Unknown action.');
    if (!TRANSITIONS[action].includes(reg.status)) throw new RuleError(`Cannot ${action.replace('_', ' ')} a registration that is ${reg.status}.`);
    const now = nowLocal();
    const set = (status, extra = '') => d.prepare(`UPDATE registrations SET status=?, updated_at=datetime('now') ${extra} WHERE id=?`);
    let notice = null;
    switch (action) {
      case 'approve':
        if (q.spotsLeft <= 0) throw new RuleError('Quest is full. Increase capacity or free a spot first.');
        set('approved').run('approved', reg.id);
        notice = [`${q.title}: you're in!`, 'HQ approved your registration. Check the briefing before the day.'];
        break;
      case 'reject':
        set('rejected', ', admin_note=?').run('rejected', opts.note || reg.admin_note, reg.id);
        notice = [`${q.title}: registration not approved`, opts.note || 'HQ could not confirm your spot this time. Explore other Quests!'];
        if (reg.status === 'approved') promoteWaitlist(q.id);
        break;
      case 'waitlist':
        set('waitlisted').run('waitlisted', reg.id);
        notice = [`${q.title}: moved to waiting list`, 'We will let you know if a spot opens.'];
        break;
      case 'attend':
        if (q.start_at > now) throw new RuleError('Attendance can be marked once the Quest has started.');
        set('attended', ", attended_at=datetime('now')").run('attended', reg.id);
        break;
      case 'no_show':
        if (q.start_at > now) throw new RuleError('Attendance can be marked once the Quest has started.');
        set('no_show', ', attended_at=NULL').run('no_show', reg.id);
        break;
      case 'validate': {
        if (q.start_at > now) throw new RuleError('A Quest can only be validated after it starts.');
        const hours = Number(opts.hours);
        if (!Number.isFinite(hours) || hours <= 0 || hours > 24) throw new RuleError('Verified hours must be between 0.25 and 24.');
        const role = ['participant', 'organizer', 'leader'].includes(opts.role) ? opts.role : reg.quest_role;
        d.prepare(`UPDATE registrations SET status='completed', verified_hours=?, quest_role=?, verified_by=?, verified_at=datetime('now'),
          attended_at=COALESCE(attended_at, datetime('now')), admin_note=?, updated_at=datetime('now') WHERE id=?`)
          .run(Math.round(hours * 4) / 4, role, staff.id, opts.note ?? reg.admin_note, reg.id);
        notice = [`Quest complete: ${q.title}`, `HQ verified ${Math.round(hours * 4) / 4}h of impact. GG!`];
        break;
      }
      case 'unvalidate':
        d.prepare(`UPDATE registrations SET status='attended', verified_hours=NULL, verified_by=NULL, verified_at=NULL, updated_at=datetime('now') WHERE id=?`).run(reg.id);
        break;
    }
    if (notice) notify(reg.user_id, 'registration', notice[0], notice[1], action === 'validate' ? '/quest-log' : `/quests/${q.id}`);
    audit(staff.id, `registration.${action}`, 'registration', reg.id, { quest_id: q.id, ...opts }, reg.user_id);
    return reg;
  })();
  if (['validate', 'unvalidate'].includes(action)) gamification.evaluate(result.user_id, result.quest_id);
  return result;
}

module.exports = { RuleError, ACTIVE, HOLDS_SPOT, spotsTaken, questWithSpots, eligibility, register, cancel, canCancel, cancelDeadline, promoteWaitlist, staffAction };
