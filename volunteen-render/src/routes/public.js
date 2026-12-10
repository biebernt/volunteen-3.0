const express = require('express');
const db = require('../db');
const { listQuests, getQuest, publicImpact } = require('../lib/queries');
const { eligibility, canCancel, cancelDeadline } = require('../lib/registrations');
const { lines } = require('../lib/util');

const router = express.Router();

router.get('/', (req, res) => {
  const featured = listQuests({}, { userId: req.user?.id }).sort((a, b) => b.featured - a.featured).slice(0, 3);
  const badges = db.get().prepare('SELECT * FROM badges WHERE active=1 ORDER BY id LIMIT 8').all();
  res.render('public/home', { title: 'VOLUNTEEN — Your free time deserves a side quest', featured, impact: publicImpact(), badges });
});

router.get('/quests', (req, res) => {
  const f = {
    q: req.query.q || '', category: req.query.category || '', difficulty: req.query.difficulty || '',
    type: req.query.type || '', format: req.query.format || '', location: req.query.location || '',
    from: req.query.from || '', to: req.query.to || '', availability: req.query.availability || '',
  };
  const quests = listQuests(f, { userId: req.user?.id });
  res.render('public/quests', { title: 'Quest Explorer', quests, f });
});

router.get('/quests/:id', (req, res, next) => {
  const q = getQuest(Number(req.params.id));
  // Drafts are invisible to members; HQ can preview them.
  if (!q || (q.status === 'draft' && !res.locals.isStaff)) return next();
  let reg = null;
  if (req.user) reg = db.get().prepare('SELECT * FROM registrations WHERE quest_id=? AND user_id=?').get(q.id, req.user.id) || null;
  const blocker = req.user && (!reg || reg.status === 'cancelled') ? eligibility(req.user, { ...q }) : null;
  res.render('public/quest', {
    title: q.title, q, reg, blocker, lines,
    cancellable: reg ? canCancel(reg, q) : false,
    deadline: cancelDeadline(q),
  });
});

router.get('/community', (req, res) => {
  const badges = db.get().prepare('SELECT b.*, c.name category_name FROM badges b LEFT JOIN categories c ON c.id=b.category_id WHERE b.active=1 ORDER BY b.id').all();
  res.render('public/community', { title: 'Community & Levels', badges, impact: publicImpact() });
});

router.get('/about', (req, res) => res.render('public/about', { title: 'About VOLUNTEEN' }));
router.get('/terms', (req, res) => res.render('public/policy', { title: 'Terms of Use', doc: 'terms' }));
router.get('/privacy', (req, res) => res.render('public/policy', { title: 'Privacy Policy', doc: 'privacy' }));
router.get('/safeguarding', (req, res) => res.render('public/policy', { title: 'Participation & Safeguarding Policy', doc: 'safeguarding' }));

module.exports = router;
