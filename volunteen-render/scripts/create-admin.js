#!/usr/bin/env node
// Create (or promote) a VOLUNTEEN HQ administrator.
//
//   npm run create-admin -- --email ana@volunteen.org --first Ana --last Pérez --username ana --birthdate 1998-04-02
//
// The password is read from ADMIN_PASSWORD, or asked for interactively (input hidden).
// If the email already exists, that account is promoted to admin (password unchanged
// unless ADMIN_PASSWORD is set).
const readline = require('readline');
const db = require('../src/db');
const { hashPassword } = require('../src/lib/auth');
const { ageFrom } = require('../src/lib/util');

function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) out[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
  return out;
}

function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); else rl.output.write('*'); };
    }
    rl.question(q, (v) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(v.trim()); });
  });
}

(async () => {
  db.open();
  const d = db.get();
  const a = args();
  const email = String(a.email || await ask('Email: ')).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Invalid email');
  const existing = d.prepare('SELECT * FROM users WHERE email=?').get(email);

  let password = process.env.ADMIN_PASSWORD || '';
  if (!existing && !password) {
    password = await ask('Password (10+ chars, letter + number): ', true);
  }
  if (password) {
    const ok = password.length >= 10 && /[A-Za-z]/.test(password) && /\d/.test(password);
    if (!ok) { console.error('Password must be 10+ characters and include a letter and a number.'); process.exit(1); }
  }

  if (existing) {
    if ((ageFrom(existing.birthdate) ?? 0) < 18) { console.error('Admins must be adults (18+).'); process.exit(1); }
    d.prepare("UPDATE users SET role='admin', status='active' WHERE id=?").run(existing.id);
    if (password) d.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await hashPassword(password), existing.id);
    console.log(`✔ ${email} is now an admin.`);
    return;
  }

  const first = a.first || await ask('First name: ');
  const last = a.last || await ask('Last name: ');
  const username = String(a.username || await ask('Username (3–20, a-z 0-9 _ .): ')).toLowerCase();
  const birthdate = a.birthdate || await ask('Date of birth (YYYY-MM-DD): ');
  if (!/^[a-z0-9_.]{3,20}$/.test(username)) { console.error('Invalid username.'); process.exit(1); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthdate) || (ageFrom(birthdate) ?? 0) < 18) { console.error('A valid birth date for an adult (18+) is required.'); process.exit(1); }
  if (d.prepare('SELECT 1 FROM users WHERE username=?').get(username)) { console.error('Username taken.'); process.exit(1); }

  d.prepare(`INSERT INTO users (email,password_hash,role,first_name,last_name,username,birthdate,guardian_consent,terms_accepted_at)
    VALUES (?,?,'admin',?,?,?,?,'not_required',datetime('now'))`).run(email, await hashPassword(password), first, last, username, birthdate);
  console.log(`✔ Admin created: ${email}. Log in at /login — you'll land in VOLUNTEEN HQ.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
