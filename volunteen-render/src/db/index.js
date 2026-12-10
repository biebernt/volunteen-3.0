const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('../config');

let db;

function open(file = config.dbFile) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  seedReferenceData(db);
  return db;
}

function get() {
  if (!db) open();
  return db;
}

// Reference data the platform needs to run (NOT demo data): categories, badge rules,
// default editable content and settings. Inserted only if missing, never overwritten.
function seedReferenceData(d) {
  const cats = [
    ['environment', 'Environment', 'leaf', '#22C55E', 'Clean-ups, reforestation, recycling and climate action.'],
    ['animals', 'Animals', 'paw', '#F59E0B', 'Shelters, wildlife care and responsible pet ownership.'],
    ['community', 'Community', 'people', '#14B8A6', 'Neighbourhood support, food drives and local projects.'],
    ['culture', 'Culture', 'mask', '#A855F7', 'Heritage, arts, festivals and libraries.'],
    ['education', 'Education', 'book', '#3B82F6', 'Tutoring, reading clubs and digital skills.'],
    ['health', 'Health and Wellbeing', 'heart', '#F0157A', 'Wellbeing campaigns, sport and healthy habits.'],
  ];
  const insCat = d.prepare('INSERT OR IGNORE INTO categories (slug,name,icon,color,description) VALUES (?,?,?,?,?)');
  cats.forEach((c) => insCat.run(...c));

  const catId = (slug) => d.prepare('SELECT id FROM categories WHERE slug=?').get(slug)?.id ?? null;
  const badges = [
    ['first-quest', 'First Quest', 'Completed your very first validated Quest.', 'flag', '#FFC21A', 'quests_completed', 1, null],
    ['explorer', 'Explorer', 'Completed 3 different Quests.', 'compass', '#14B8A6', 'quests_completed', 3, null],
    ['regular', 'Regular', 'Completed 5 Quests. The community counts on you.', 'star', '#3B82F6', 'quests_completed', 5, null],
    ['all-rounder', 'All-Rounder', 'Completed Quests in 3 different causes.', 'prism', '#A855F7', 'distinct_categories', 3, null],
    ['comeback', 'Comeback', 'Came back for a second Quest after your first one.', 'repeat', '#22C55E', 'returning', 2, null],
    ['green-hand', 'Green Hand', 'Completed an Environment Quest.', 'leaf', '#22C55E', 'category_completed', 1, catId('environment')],
    ['paw-pal', 'Paw Pal', 'Completed an Animals Quest.', 'paw', '#F59E0B', 'category_completed', 1, catId('animals')],
    ['neighbour', 'Good Neighbour', 'Completed a Community Quest.', 'people', '#14B8A6', 'category_completed', 1, catId('community')],
    ['culture-keeper', 'Culture Keeper', 'Completed a Culture Quest.', 'mask', '#A855F7', 'category_completed', 1, catId('culture')],
    ['mentor-spark', 'Mentor Spark', 'Completed an Education Quest.', 'book', '#3B82F6', 'category_completed', 1, catId('education')],
    ['wellbeing-ally', 'Wellbeing Ally', 'Completed a Health and Wellbeing Quest.', 'heart', '#F0157A', 'category_completed', 1, catId('health')],
    ['quest-leader', 'Quest Leader', 'Helped the team organize a Quest.', 'shield', '#FFC21A', 'organizer', 1, null],
    ['game-master', 'Game Master', 'Led your own Quest with support from the team.', 'crown', '#F0157A', 'leader', 1, null],
    ['team-player', 'Team Player', 'Recognized by HQ for outstanding collaboration.', 'hands', '#14B8A6', 'manual', 1, null],
    ['safety-first', 'Safety First', 'Recognized by HQ for responsible, safe conduct.', 'cross', '#22C55E', 'manual', 1, null],
    ['spark', 'Spark', 'Recognized by HQ for positive energy and initiative.', 'bolt', '#FFC21A', 'manual', 1, null],
  ];
  const insB = d.prepare(`INSERT OR IGNORE INTO badges (slug,name,description,icon,color,criteria_type,criteria_value,category_id) VALUES (?,?,?,?,?,?,?,?)`);
  badges.forEach((b) => insB.run(...b));

  const content = {
    hero_title: 'Your free time deserves a side quest.',
    hero_subtitle: 'VOLUNTEEN connects young people with real volunteering missions — Quests — in their community. Discover one, team up, make an impact and level up.',
    mission: 'Make volunteering accessible, attractive and meaningful for young people, so they can discover opportunities, develop skills, meet people and create positive change.',
    vision: 'A generation that sees volunteering not as an obligation, but as one of the best plans of the week.',
    values: 'Impact first|Safety and care|Belonging|Curiosity|Responsibility|Fun with purpose',
    difference: 'We are youth-led. We turn volunteering into Quests with clear briefings, supervised activities and recognition that values responsibility and teamwork — not just hours.',
    contact_email: '',
    contact_location: '',
    social_instagram: '',
    social_tiktok: '',
    social_linkedin: '',
    announcement: '',
  };
  const insC = d.prepare('INSERT OR IGNORE INTO site_content (key,value) VALUES (?,?)');
  Object.entries(content).forEach(([k, v]) => insC.run(k, v));

  const settings = { max_active_registrations: '3', min_member_age: '13', adult_age: '18' };
  const insS = d.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)');
  Object.entries(settings).forEach(([k, v]) => insS.run(k, v));
}

function setting(key) {
  return get().prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
}

function content() {
  const rows = get().prepare('SELECT key,value FROM site_content').all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

module.exports = { open, get, setting, content };
