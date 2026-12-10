// End-to-end tests of the VOLUNTEEN operating model against an in-memory database.
// Run: npm test
process.env.NODE_ENV = 'test';
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const db = require('../src/db');
const { hashPassword } = require('../src/lib/auth');
const { nowLocal, shiftLocal } = require('../src/lib/util');

db.open(':memory:');
const { createApp } = require('../src/app');
const app = createApp();
const d = db.get();

const PW = 'TestPassword123';
const yearsAgo = (n) => `${new Date().getFullYear() - n}-01-01`;

async function agent() { return request.agent(app); }
async function csrfFrom(a, path) {
  const res = await a.get(path);
  const m = res.text.match(/name="_csrf" value="([^"]+)"/) || res.text.match(/_csrf=([^"&]+)/);
  assert.ok(m, `no csrf token on ${path} (status ${res.status})`);
  return decodeURIComponent(m[1]);
}
async function login(email, password = PW) {
  const a = await agent();
  const _csrf = await csrfFrom(a, '/login');
  const r = await a.post('/login').type('form').send({ _csrf, email, password });
  assert.equal(r.status, 302, `login ${email}`);
  return a;
}
async function post(a, path, body = {}, from = '/dashboard') {
  const _csrf = await csrfFrom(a, from);
  return a.post(path).type('form').send({ _csrf, ...body });
}
async function signup(fields) {
  const a = await agent();
  const _csrf = await csrfFrom(a, '/join');
  const r = await a.post('/join').type('form').send({ _csrf, password: PW, password_confirm: PW, accept_terms: 'on', location_general: '', ...fields });
  return { a, r };
}
const userByEmail = (e) => d.prepare('SELECT * FROM users WHERE email=?').get(e);

let admin; let supervisor;
before(async () => {
  const h = await hashPassword(PW);
  const ins = d.prepare(`INSERT INTO users (email,password_hash,role,first_name,last_name,username,birthdate,guardian_consent) VALUES (?,?,?,?,?,?,?,'not_required')`);
  ins.run('admin@test.org', h, 'admin', 'Ada', 'Admin', 'ada', yearsAgo(30));
  ins.run('sup@test.org', h, 'supervisor', 'Sam', 'Super', 'sam', yearsAgo(28));
  admin = await login('admin@test.org');
  supervisor = await login('sup@test.org');
});

function questBody(over = {}) {
  return {
    title: 'River Clean-up', summary: 'Clean the river banks with the crew.', description: 'A supervised river clean-up with partner staff and HQ coordinators.',
    objectives: 'Remove waste', tasks: 'Collect\nSort', requirements: '', what_to_bring: 'Water', safety_info: 'Stay with your group at all times.', supervision_info: 'Two adult coordinators on site.',
    category_id: '1', partner_id: '', location: 'Riverside park', format: 'in_person', activity_type: 'field',
    start_at: shiftLocal(nowLocal(), 72), end_at: shiftLocal(nowLocal(), 75), planned_hours: '3', capacity: '2', difficulty: 'easy', min_age: '13',
    requires_guardian_consent: 'on', cancel_deadline_hours: '24', action: 'publish', ...over,
  };
}
async function createQuest(over = {}) {
  const _csrf = await csrfFrom(admin, '/hq/quests/new');
  const req = admin.post(`/hq/quests?_csrf=${encodeURIComponent(_csrf)}`);
  for (const [k, v] of Object.entries(questBody(over))) req.field(k, v);
  const r = await req;
  assert.equal(r.status, 302, 'quest create redirect: ' + r.text.slice(0, 300));
  return Number(r.headers.location.match(/quests\/(\d+)/)[1]);
}
const regOf = (qid, email) => d.prepare('SELECT r.* FROM registrations r JOIN users u ON u.id=r.user_id WHERE r.quest_id=? AND u.email=?').get(qid, email);
const startQuestNow = (qid) => d.prepare('UPDATE quests SET start_at=?, end_at=? WHERE id=?').run(shiftLocal(nowLocal(), -2), shiftLocal(nowLocal(), 1), qid);

// ---------------------------------------------------------------------------
test('public pages render and show only real (zero) impact', async () => {
  for (const p of ['/', '/quests', '/community', '/about', '/terms', '/privacy', '/safeguarding', '/login', '/join']) {
    const r = await request(app).get(p);
    assert.equal(r.status, 200, p);
  }
  const home = await request(app).get('/');
  assert.match(home.text, /Our impact counter starts with you/);
});

test('sign-up validates input server-side and hashes passwords', async () => {
  const { r } = await signup({ first_name: '', last_name: 'X', username: 'a', email: 'bad', birthdate: yearsAgo(20) });
  assert.equal(r.status, 422);
  assert.match(r.text, /Please fix the highlighted fields/);
  const young = await signup({ first_name: 'Kid', last_name: 'Too', username: 'kidtoo', email: 'kid@test.org', birthdate: yearsAgo(10) });
  assert.equal(young.r.status, 422);
  assert.match(young.r.text, /at least 13/);
  const ok = await signup({ first_name: 'Ana', last_name: 'Adult', username: 'ana_a', email: 'ana@test.org', birthdate: yearsAgo(20) });
  assert.equal(ok.r.status, 302);
  const u = userByEmail('ana@test.org');
  assert.ok(u.password_hash.startsWith('$2'));
  assert.notEqual(u.password_hash, PW);
  assert.equal(u.guardian_consent, 'not_required');
});

test('minors must give guardian details and start with consent pending', async () => {
  const noGuardian = await signup({ first_name: 'Leo', last_name: 'Teen', username: 'leo_t', email: 'leo@test.org', birthdate: yearsAgo(15) });
  assert.equal(noGuardian.r.status, 422);
  const ok = await signup({ first_name: 'Leo', last_name: 'Teen', username: 'leo_t', email: 'leo@test.org', birthdate: yearsAgo(15), guardian_name: 'Pat Teen', guardian_email: 'pat@test.org' });
  assert.equal(ok.r.status, 302);
  assert.equal(userByEmail('leo@test.org').guardian_consent, 'pending');
});

test('role-based access: members and guests can never reach HQ by URL', async () => {
  const member = await login('ana@test.org');
  for (const p of ['/hq', '/hq/members', '/hq/quests/new', '/hq/analytics', '/hq/content', '/hq/reports/completions.csv']) {
    assert.equal((await member.get(p)).status, 403, p);
  }
  const forged = await post(member, '/hq/quests', questBody());
  assert.equal(forged.status, 403);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM quests').get().n, 0);
  const guest = await request(app).get('/hq/members');
  assert.equal(guest.status, 302);
  assert.equal(guest.headers.location, '/login');
  // Supervisors run operations but cannot use admin-only tools.
  assert.equal((await supervisor.get('/hq')).status, 200);
  assert.equal((await supervisor.get('/hq/content')).status, 403);
  assert.equal((await supervisor.get('/hq/quests/new')).status, 403);
});

test('state-changing requests without a CSRF token are rejected', async () => {
  const member = await login('ana@test.org');
  const r = await member.post('/profile').type('form').send({ first_name: 'Hacked', last_name: 'X', username: 'ana_a' });
  assert.equal(r.status, 403);
  assert.equal(userByEmail('ana@test.org').first_name, 'Ana');
});

test('full Quest lifecycle: create → publish → register → attend → validate → achievements → Quest Log', async () => {
  const qid = await createQuest();
  const q = d.prepare('SELECT * FROM quests WHERE id=?').get(qid);
  assert.equal(q.status, 'published');

  // Members discover it
  const explorer = await request(app).get('/quests');
  assert.match(explorer.text, /River Clean-up/);

  // Adult registers → confirmed instantly
  const ana = await login('ana@test.org');
  let r = await post(ana, `/quests/${qid}/register`, {}, `/quests/${qid}`);
  assert.equal(r.status, 302);
  assert.equal(regOf(qid, 'ana@test.org').status, 'approved');

  // Duplicate registration is blocked
  r = await post(ana, `/quests/${qid}/register`, {}, `/quests/${qid}`);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM registrations WHERE quest_id=?').get(qid).n, 1);

  // Minor without verified consent is blocked
  const leo = await login('leo@test.org');
  await post(leo, `/quests/${qid}/register`, {}, `/quests/${qid}`);
  assert.equal(regOf(qid, 'leo@test.org'), undefined);
  const detail = await leo.get(`/quests/${qid}`);
  assert.match(detail.text, /guardian consent must be verified/i);

  // HQ verifies consent → minor can register (takes the last spot)
  const leoId = userByEmail('leo@test.org').id;
  await post(admin, `/hq/members/${leoId}/consent`, { consent: 'verified', method: 'Signed form' }, `/hq/members/${leoId}`);
  assert.equal(userByEmail('leo@test.org').guardian_consent, 'verified');
  await post(leo, `/quests/${qid}/register`, {}, `/quests/${qid}`);
  assert.equal(regOf(qid, 'leo@test.org').status, 'approved');

  // Quest is now full → next member is waitlisted, not over capacity
  const { a: mia } = await signup({ first_name: 'Mia', last_name: 'Late', username: 'mia_l', email: 'mia@test.org', birthdate: yearsAgo(19) });
  await post(mia, `/quests/${qid}/register`, {}, `/quests/${qid}`);
  assert.equal(regOf(qid, 'mia@test.org').status, 'waitlisted');
  assert.equal(d.prepare("SELECT COUNT(*) n FROM registrations WHERE quest_id=? AND status='approved'").get(qid).n, 2);

  // Leo cancels → Mia is promoted from the waiting list
  await post(leo, `/quests/${qid}/cancel`, {}, `/quests/${qid}`);
  assert.equal(regOf(qid, 'leo@test.org').status, 'cancelled');
  assert.equal(regOf(qid, 'mia@test.org').status, 'approved');

  // Attendance/validation are refused before the Quest starts
  const anaReg = regOf(qid, 'ana@test.org');
  await post(admin, `/hq/registrations/${anaReg.id}/validate`, { hours: '3' }, `/hq/quests/${qid}/registrations`);
  assert.equal(regOf(qid, 'ana@test.org').status, 'approved');

  // Time passes: the Quest happens
  startQuestNow(qid);
  // Members can't cancel once it started
  await post(ana, `/quests/${qid}/cancel`, {}, `/quests/${qid}`);
  assert.equal(regOf(qid, 'ana@test.org').status, 'approved');

  // Supervisor marks attendance; Mia was a no-show
  await post(supervisor, `/hq/registrations/${anaReg.id}/attend`, {}, `/hq/quests/${qid}/registrations`);
  assert.equal(regOf(qid, 'ana@test.org').status, 'attended');
  await post(supervisor, `/hq/registrations/${regOf(qid, 'mia@test.org').id}/no_show`, {}, `/hq/quests/${qid}/registrations`);
  assert.equal(regOf(qid, 'mia@test.org').status, 'no_show');

  // Attended alone does NOT count toward achievements
  assert.equal(userByEmail('ana@test.org').level, 0);

  // HQ validates hours → completion, badge, level, notification
  await post(supervisor, `/hq/registrations/${anaReg.id}/validate`, { hours: '2.5', role: 'participant' }, `/hq/quests/${qid}/registrations`);
  const done = regOf(qid, 'ana@test.org');
  assert.equal(done.status, 'completed');
  assert.equal(done.verified_hours, 2.5);
  const anaU = userByEmail('ana@test.org');
  assert.equal(anaU.level, 1); // Rookie
  const badges = d.prepare('SELECT b.slug FROM user_badges ub JOIN badges b ON b.id=ub.badge_id WHERE ub.user_id=?').all(anaU.id).map((b) => b.slug);
  assert.ok(badges.includes('first-quest'));
  assert.ok(badges.includes('green-hand')); // Environment category
  assert.ok(d.prepare("SELECT 1 FROM notifications WHERE user_id=? AND kind='level'").get(anaU.id));

  // It appears in the member's Quest Log, dashboard and public impact
  const log = await ana.get('/quest-log');
  assert.match(log.text, /River Clean-up/);
  assert.match(log.text, /2\.5h/);
  const dash = await ana.get('/dashboard');
  assert.match(dash.text, /Rookie/);
  const home = await request(app).get('/');
  assert.match(home.text, /Verified hours/);

  // Undoing a validation recalculates progression
  await post(admin, `/hq/registrations/${done.id}/unvalidate`, {}, `/hq/quests/${qid}/registrations`);
  assert.equal(userByEmail('ana@test.org').level, 0);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM user_badges WHERE user_id=?').get(anaU.id).n, 0);
});

test('approval-required Quests go to the review queue', async () => {
  const qid = await createQuest({ title: 'Tutoring Club', requires_approval: 'on', capacity: '5', category_id: '5' });
  const ana = await login('ana@test.org');
  await post(ana, `/quests/${qid}/register`, { motivation: 'I love teaching' }, `/quests/${qid}`);
  const reg = regOf(qid, 'ana@test.org');
  assert.equal(reg.status, 'pending');
  const queue = await admin.get('/hq/registrations');
  assert.match(queue.text, /I love teaching/);
  await post(admin, `/hq/registrations/${reg.id}/approve`, {}, '/hq/registrations');
  assert.equal(regOf(qid, 'ana@test.org').status, 'approved');
});

test('drafts are hidden from members; admins can unpublish and delete', async () => {
  const qid = await createQuest({ title: 'Secret Draft', action: 'draft' });
  assert.equal((await request(app).get(`/quests/${qid}`)).status, 404);
  assert.doesNotMatch((await request(app).get('/quests')).text, /Secret Draft/);
  assert.equal((await admin.get(`/quests/${qid}`)).status, 200); // HQ preview
  await post(admin, `/hq/quests/${qid}/delete`, {}, `/hq/quests/${qid}/registrations`);
  assert.equal(d.prepare('SELECT 1 FROM quests WHERE id=?').get(qid), undefined);
});

test('suspended members are signed out and cannot log in', async () => {
  const mia = await login('mia@test.org');
  const id = userByEmail('mia@test.org').id;
  await post(admin, `/hq/members/${id}/status`, { status: 'suspended' }, `/hq/members/${id}`);
  const r = await mia.get('/dashboard');
  assert.equal(r.status, 302);
  const a = await agent();
  const _csrf = await csrfFrom(a, '/login');
  const l = await a.post('/login').type('form').send({ _csrf, email: 'mia@test.org', password: PW });
  assert.equal(l.status, 403);
});

test('HQ analytics are computed from records and reports export as CSV', async () => {
  const page = await admin.get('/hq/analytics');
  assert.equal(page.status, 200);
  assert.match(page.text, /Member retention/);
  const csv = await admin.get('/hq/reports/categories.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.text, /^cause,quests,registrations,completions,verified_hours/);
});

test('publishing still works if the submit button value arrives twice (browser regression)', async () => {
  const _csrf = await csrfFrom(admin, '/hq/quests/new');
  const req = admin.post(`/hq/quests?_csrf=${encodeURIComponent(_csrf)}`);
  for (const [k, v] of Object.entries(questBody({ title: 'Double Action Quest' }))) req.field(k, v);
  req.field('action', 'publish'); // repeated field → array on the server
  const r = await req;
  assert.equal(r.status, 302);
  const qid = Number(r.headers.location.match(/quests\/(\d+)/)[1]);
  assert.equal(d.prepare('SELECT status FROM quests WHERE id=?').get(qid).status, 'published');
});
