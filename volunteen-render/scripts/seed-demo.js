#!/usr/bin/env node
// SAMPLE DATA for development and demos only.
// Every row created here has is_demo = 1, shows a "sample" label in HQ, and can be wiped
// from HQ → Site content → "Remove all sample data" (or `npm run seed:demo -- --remove`).
// It never touches real (is_demo = 0) records.
const db = require('../src/db');
const { hashPassword } = require('../src/lib/auth');
const gam = require('../src/lib/gamification');
const { nowLocal, shiftLocal } = require('../src/lib/util');

const DEMO_PASSWORD = 'Volunteen2026';

function removeDemo(d) {
  d.transaction(() => {
    d.prepare('DELETE FROM quests WHERE is_demo=1').run();
    d.prepare('DELETE FROM partners WHERE is_demo=1').run();
    d.prepare('DELETE FROM users WHERE is_demo=1').run();
  })();
  d.prepare('SELECT id FROM users').all().forEach((u) => gam.evaluate(u.id));
}

(async () => {
  db.open();
  const d = db.get();
  if (process.argv.includes('--remove')) { removeDemo(d); console.log('✔ Sample data removed.'); return; }
  if (d.prepare('SELECT COUNT(*) n FROM users WHERE is_demo=1').get().n) {
    console.log('Sample data already present. Run with --remove first to recreate it.');
    return;
  }

  const now = nowLocal();
  const today = now.slice(0, 10);
  const yearsAgo = (y, md = '-03-15') => `${Number(today.slice(0, 4)) - y}${md}`;
  // Local "YYYY-MM-DDTHH:MM" N days from now at a given hour
  const day = (n, hh = 9) => shiftLocal(`${today}T${String(hh).padStart(2, '0')}:00`, n * 24);
  const utc = (local) => local.replace('T', ' ') + ':00';
  const cat = (slug) => d.prepare('SELECT id FROM categories WHERE slug=?').get(slug).id;
  const hash = await hashPassword(DEMO_PASSWORD);

  d.transaction(() => {
    // ---- Partners
    const insP = d.prepare(`INSERT INTO partners (name,description,contact_name,contact_email,location,status,is_demo) VALUES (?,?,?,?,?,?,1)`);
    const pMangrove = Number(insP.run('Manglar Vivo Collective', 'Community group restoring urban mangroves and coastline (sample partner).', 'Coordinator', 'hello@example.org', 'Panama City', 'active').lastInsertRowid);
    const pShelter = Number(insP.run('Happy Paws Shelter', 'Rescue shelter for cats and dogs looking for homes (sample partner).', 'Volunteer lead', 'paws@example.org', 'Panama City', 'active').lastInsertRowid);
    const pLibrary = Number(insP.run('Casco Community Library', 'Neighbourhood library running reading clubs and cultural events (sample partner).', 'Librarian', 'library@example.org', 'Casco Viejo', 'active').lastInsertRowid);
    insP.run('Green Schools Network', 'Prospective partner for school garden projects (sample partner).', '', '', 'Panama City', 'prospect');

    // ---- Users
    const insU = d.prepare(`INSERT INTO users (email,password_hash,role,first_name,last_name,username,birthdate,location_general,bio,interests,preferred_categories,
        guardian_name,guardian_email,guardian_consent,guardian_consent_at,terms_accepted_at,created_at,is_demo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'),?,1)`);
    const user = (o) => Number(insU.run(o.email, hash, o.role || 'member', o.first, o.last, o.username, o.birthdate, o.loc || 'Panama City', o.bio || '', o.interests || '',
      JSON.stringify(o.prefs || []), o.gname || null, o.gemail || null, o.consent || 'not_required', o.consent === 'verified' ? utc(day(-120)) : null, utc(day(-(o.joined || 150), 12))).lastInsertRowid);

    const sup = user({ email: 'supervisor.demo@example.org', role: 'supervisor', first: 'Daniela', last: 'Ríos', username: 'dani_sup', birthdate: yearsAgo(27), joined: 200 });
    const m = {
      sofia: user({ email: 'sofia.demo@example.org', first: 'Sofía', last: 'Méndez', username: 'sofi.m', birthdate: yearsAgo(16), gname: 'Laura Méndez', gemail: 'laura.parent@example.org', consent: 'verified', bio: 'Ocean lover. Trying every cause at least once.', interests: 'surfing, photography', prefs: [cat('environment'), cat('animals')], joined: 160 }),
      mateo: user({ email: 'mateo.demo@example.org', first: 'Mateo', last: 'Castillo', username: 'mateo_c', birthdate: yearsAgo(19), interests: 'football, coding', prefs: [cat('education'), cat('community')], joined: 150 }),
      valen: user({ email: 'valentina.demo@example.org', first: 'Valentina', last: 'Ortega', username: 'valen', birthdate: yearsAgo(17), gname: 'Carlos Ortega', gemail: 'carlos.parent@example.org', consent: 'verified', prefs: [cat('culture'), cat('education')], joined: 140 }),
      diego: user({ email: 'diego.demo@example.org', first: 'Diego', last: 'Herrera', username: 'diegoh', birthdate: yearsAgo(20), prefs: [cat('health'), cat('community')], joined: 120 }),
      lucia: user({ email: 'lucia.demo@example.org', first: 'Lucía', last: 'Vargas', username: 'lu.vargas', birthdate: yearsAgo(15), gname: 'Ana Vargas', gemail: 'ana.parent@example.org', consent: 'verified', prefs: [cat('animals')], joined: 90 }),
      andres: user({ email: 'andres.demo@example.org', first: 'Andrés', last: 'Pinto', username: 'andres_p', birthdate: yearsAgo(18, '-01-02'), prefs: [cat('environment')], joined: 60 }),
      camila: user({ email: 'camila.demo@example.org', first: 'Camila', last: 'Reyes', username: 'cami', birthdate: yearsAgo(14), gname: 'José Reyes', gemail: 'jose.parent@example.org', consent: 'pending', prefs: [cat('culture')], joined: 6 }),
      tomas: user({ email: 'tomas.demo@example.org', first: 'Tomás', last: 'León', username: 'tomasl', birthdate: yearsAgo(22), prefs: [], joined: 25 }),
    };

    // ---- Quests
    const insQ = d.prepare(`INSERT INTO quests (title,summary,description,objectives,tasks,requirements,what_to_bring,safety_info,supervision_info,category_id,partner_id,location,format,activity_type,
        start_at,end_at,planned_hours,capacity,difficulty,min_age,requires_approval,requires_guardian_consent,cancel_deadline_hours,status,featured,created_by,created_at,is_demo)
      VALUES (@title,@summary,@description,@objectives,@tasks,@requirements,@bring,@safety,@supervision,@cat,@partner,@location,@format,@type,@start,@end,@hours,@cap,@diff,@min_age,@approval,1,24,@status,@featured,@by,@created,1)`);
    const SUP = 'VOLUNTEEN adult coordinator plus partner staff on site; at least 1 adult per 8 volunteers.';
    const quest = (o) => Number(insQ.run({
      objectives: '', tasks: '', requirements: '', bring: '', format: 'in_person', type: 'field', hours: 3, cap: 15, diff: 'easy', min_age: 13, approval: 0, status: 'published', featured: 0, partner: null,
      supervision: SUP, by: sup, created: utc(shiftLocal(o.start, -24 * 20)),
      safety: 'Meet the coordinator at the meeting point; do not leave the group.\nWear closed shoes and sunscreen; water breaks every 45 minutes.\nFirst-aid kit and trained adult on site.', ...o,
      end: o.end || shiftLocal(o.start, (o.hours || 3) * 1), // placeholder replaced below
    }).lastInsertRowid);
    const mk = (o) => quest({ ...o, end: shiftLocal(o.start, o.hours || 3) });

    // Past, completed Quests (validated history)
    const past1 = mk({ title: 'Costa del Este Mangrove Clean-up', summary: 'Pull plastic out of the mangroves and log what we find for a citizen-science survey.', description: 'Our first big field Quest. Teams of four work a 200 m stretch of mangrove edge collecting and classifying waste.', objectives: 'Remove 150 kg of waste\nLog waste types for the survey', tasks: 'Collect and bag waste\nSort recyclables\nRecord data on tally sheets', bring: 'Water bottle\nHat\nOld clothes', cat: cat('environment'), partner: pMangrove, location: 'Costa del Este waterfront', start: day(-118, 8), hours: 3, cap: 20, diff: 'medium' });
    const past2 = mk({ title: 'Shelter Saturday: Walk & Socialize', summary: 'Walk dogs, socialize shy cats and help the shelter team with feeding.', description: 'Animals waiting for adoption need daily attention. You will rotate between walking, socializing and cleaning stations.', tasks: 'Dog walks in pairs\nCat socialization room\nFeeding and cleaning', cat: cat('animals'), partner: pShelter, location: 'Happy Paws Shelter, Juan Díaz', start: day(-90, 9), hours: 3, cap: 12 });
    const past3 = mk({ title: 'Reading Buddies at the Library', summary: 'Read aloud with kids aged 6–9 and run a mini book-craft session.', description: 'Pair up with young readers for story time and help with a bookmark-making craft.', cat: cat('education'), partner: pLibrary, location: 'Casco Community Library', start: day(-62, 15), hours: 2, cap: 10, type: 'workshop' });
    const past4 = mk({ title: 'Heritage Mural Restoration', summary: 'Help a local artist restore a community mural celebrating neighbourhood history.', description: 'Prep walls, mix paints and fill in sections under the guidance of the mural artist.', cat: cat('culture'), partner: pLibrary, location: 'Calle 9, Casco Viejo', start: day(-35, 9), hours: 4, cap: 12, diff: 'medium', type: 'event' });
    const past5 = mk({ title: 'Community Food Drive Sorting', summary: 'Sort and pack donated food into family boxes for the neighbourhood pantry.', description: 'Fast, fun teamwork in a warehouse setting. Music included.', cat: cat('community'), location: 'San Francisco community hall', start: day(-14, 9), hours: 3, cap: 16 });
    // Past Quest still awaiting attendance/validation by HQ
    const past6 = mk({ title: 'Wellness Walk & Healthy Snacks Stand', summary: 'Run a water and fruit stand for a 5K community wellness walk.', description: 'Hand out water and fruit, cheer on walkers and help pack down afterwards.', cat: cat('health'), location: 'Cinta Costera, Panama City', start: day(-2, 7), hours: 3, cap: 10 });

    // Upcoming, published Quests
    const f1 = mk({ title: 'Beach Rescue: Playa Veracruz', summary: 'A full beach clean-up with data logging and a sunset debrief.', description: 'We partner with Manglar Vivo to clean a 1 km stretch of Playa Veracruz. Expect sand, sun and great company. Transport leaves from Albrook.', objectives: 'Clean 1 km of beach\nRecord top 10 waste items', tasks: 'Collect waste in teams\nLog items in the survey app\nSort recyclables', requirements: 'Comfortable walking on sand for 3 hours', bring: 'Reusable water bottle\nSunscreen and hat\nClosed shoes', cat: cat('environment'), partner: pMangrove, location: 'Meet at Albrook Mall bus stop', start: day(9, 7), hours: 4, cap: 24, diff: 'medium', featured: 1 });
    const f2 = mk({ title: 'Kitten Care Morning', summary: 'Help the shelter care for a new litter of foster kittens.', description: 'Small group, calm environment. Feeding, cleaning and gentle socialization.', cat: cat('animals'), partner: pShelter, location: 'Happy Paws Shelter, Juan Díaz', start: day(5, 9), hours: 2, cap: 3, featured: 1 });
    const f3 = mk({ title: 'Digital Skills Café for Seniors', summary: 'Teach older neighbours to video-call family and spot online scams.', description: 'One-to-one help with phones and tablets. Patience is your superpower.', requirements: 'Comfortable explaining basic smartphone use\nShort application: tell us why you want to join', cat: cat('education'), partner: pLibrary, location: 'Casco Community Library', start: day(12, 14), hours: 2, cap: 8, type: 'workshop', approval: 1, featured: 1 });
    mk({ title: 'Festival of Lights Volunteer Crew', summary: 'Welcome visitors, guide families and help run craft tables at the festival.', description: 'A big community night with lanterns, music and food stalls.', cat: cat('culture'), location: 'Plaza de la Independencia', start: day(19, 17), hours: 4, cap: 30, type: 'event' });
    mk({ title: 'Neighbourhood Garden Build', summary: 'Build raised beds and plant a herb garden for a community centre.', description: 'Hands-on carpentry-lite and planting. Gloves and tools provided.', cat: cat('community'), location: 'El Chorrillo community centre', start: day(26, 8), hours: 4, cap: 14, diff: 'hard' });
    mk({ title: 'Mindful Movement Workshop Helpers', summary: 'Set up and support a free youth yoga and wellbeing session.', description: 'Help with check-in, mats and a wellbeing pledge wall.', cat: cat('health'), location: 'Parque Omar, Panama City', start: day(33, 9), hours: 2, cap: 10, type: 'workshop', format: 'hybrid' });
    // Draft (HQ only)
    mk({ title: 'Turtle Nesting Night Watch', summary: 'Night-time nest monitoring with marine biologists (draft — logistics pending).', description: 'Draft Quest — still confirming transport and supervision ratios.', cat: cat('environment'), partner: pMangrove, location: 'Isla Cañas (TBC)', start: day(45, 19), hours: 5, cap: 8, diff: 'hard', min_age: 16, status: 'draft' });

    // ---- Registrations
    const insR = d.prepare(`INSERT INTO registrations (quest_id,user_id,status,quest_role,verified_hours,verified_by,verified_at,attended_at,motivation,created_at,updated_at,is_demo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`);
    const qStart = (id) => d.prepare('SELECT start_at, planned_hours FROM quests WHERE id=?').get(id);
    const reg = (qid, uid, status, role = 'participant', motivation = '') => {
      const q = qStart(qid);
      const created = utc(shiftLocal(q.start_at, -24 * 6));
      const done = status === 'completed';
      const after = utc(shiftLocal(q.start_at, q.planned_hours + 2));
      insR.run(qid, uid, status, role, done ? q.planned_hours : null, done ? sup : null, done ? after : null, ['completed', 'attended'].includes(status) ? after : null, motivation, created, done ? after : created);
    };
    // Sofía: 5 completed in 5 causes → Regular + All-Rounder
    [past1, past2, past3, past4, past5].forEach((q) => reg(q, m.sofia, 'completed'));
    // Mateo: 3 completed, organizer on one → Quest Leader
    reg(past1, m.mateo, 'completed'); reg(past3, m.mateo, 'completed', 'organizer'); reg(past5, m.mateo, 'completed');
    // Valentina: 2 completed → Rookie + Comeback
    reg(past3, m.valen, 'completed'); reg(past4, m.valen, 'completed');
    // Diego: 1 completed, 1 no-show
    reg(past2, m.diego, 'no_show'); reg(past5, m.diego, 'completed');
    // Lucía: 1 completed
    reg(past2, m.lucia, 'completed');
    // Andrés: completed 1, cancelled 1
    reg(past1, m.andres, 'completed'); reg(past4, m.andres, 'cancelled');
    // Past Quest awaiting HQ validation
    reg(past6, m.diego, 'approved'); reg(past6, m.tomas, 'attended'); reg(past6, m.andres, 'approved');
    // Upcoming
    reg(f1, m.sofia, 'approved'); reg(f1, m.mateo, 'approved'); reg(f1, m.lucia, 'approved'); reg(f1, m.tomas, 'approved');
    reg(f2, m.lucia, 'approved'); reg(f2, m.sofia, 'approved'); reg(f2, m.valen, 'approved'); reg(f2, m.diego, 'waitlisted');
    reg(f3, m.mateo, 'pending', 'participant', 'My grandma just got a smartphone and I taught her WhatsApp — I would love to help others too.');
    reg(f3, m.tomas, 'pending', 'participant', 'Studying computer science, happy to be patient and explain things.');

    // Audit trail entries so the activity feed isn't empty
    const insA = d.prepare("INSERT INTO activity_log (actor_id,subject_user_id,action,entity,entity_id,meta,created_at) VALUES (?,?,?,?,?,?,?)");
    insA.run(sup, null, 'quest.create', 'quest', f1, JSON.stringify({ status: 'published' }), utc(day(-10, 10)));
    insA.run(sup, m.sofia, 'registration.validate', 'registration', null, JSON.stringify({ quest_id: past5, hours: 3 }), utc(day(-14, 14)));
  })();

  d.prepare('SELECT id FROM users WHERE is_demo=1').all().forEach((u) => gam.evaluate(u.id));
  // Mark the backfilled achievement notifications as read so demo logins aren't flooded.
  d.prepare("UPDATE notifications SET read_at=datetime('now') WHERE user_id IN (SELECT id FROM users WHERE is_demo=1)").run();

  console.log('✔ Sample data created (flagged is_demo=1).');
  console.log(`  Demo password for all sample accounts: ${DEMO_PASSWORD}`);
  console.log('  Supervisor: supervisor.demo@example.org');
  console.log('  Members:    sofia.demo@example.org (16, Regular), mateo.demo@example.org (Quest Leader), camila.demo@example.org (14, consent pending)');
  console.log('  Remove any time: HQ → Site content → "Remove all sample data", or npm run seed:demo -- --remove');
})().catch((e) => { console.error(e); process.exit(1); });
