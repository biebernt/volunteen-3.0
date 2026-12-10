// VOLUNTEEN client interactions (no inline scripts — CSP friendly)
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  // Mobile nav + HQ sidebar
  $$('[data-toggle]').forEach((btn) => btn.addEventListener('click', () => {
    const target = $(btn.dataset.toggle);
    if (!target) return;
    const open = target.classList.toggle('open');
    btn.setAttribute('aria-expanded', open);
  }));

  // Close <details> menus on outside click
  document.addEventListener('click', (e) => {
    $$('details.menu[open]').forEach((d) => { if (!d.contains(e.target)) d.removeAttribute('open'); });
  });

  // Confirm destructive actions
  $$('form[data-confirm]').forEach((f) => f.addEventListener('submit', (e) => {
    if (!window.confirm(f.dataset.confirm)) e.preventDefault();
  }));

  // Prevent double submits & show loading state
  $$('form').forEach((f) => f.addEventListener('submit', (e) => {
    if (e.defaultPrevented) return;
    const btn = e.submitter || $('button[type=submit]', f);
    if (btn && !btn.dataset.noLoading) {
      setTimeout(() => { btn.disabled = true; btn.dataset.label = btn.innerHTML; btn.innerHTML = '<span class="pixel">Loading…</span>'; }, 0);
    }
  }));
  // Note: the submitter is disabled in a setTimeout above, i.e. after the browser has already
  // captured its name/value into the form data, so buttons like name="action" still arrive.

  // Flash auto-dismiss
  const flash = $('.flash-wrap');
  if (flash) setTimeout(() => { flash.style.transition = 'opacity .5s'; flash.style.opacity = '0'; setTimeout(() => flash.remove(), 600); }, 6000);
  $$('[data-dismiss]').forEach((b) => b.addEventListener('click', () => b.closest(b.dataset.dismiss)?.remove()));

  // XP bars animate in
  requestAnimationFrame(() => $$('.xp > span[data-w]').forEach((s) => { s.style.width = s.dataset.w + '%'; }));

  // Tabs
  $$('[data-tabs]').forEach((wrap) => {
    const btns = $$('[data-tab]', wrap);
    const show = (id) => {
      btns.forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
      $$('.tab-panel', wrap.parentElement).forEach((p) => { p.hidden = p.id !== id; });
    };
    btns.forEach((b) => b.addEventListener('click', () => { show(b.dataset.tab); history.replaceState(null, '', '#' + b.dataset.tab); }));
    const initial = location.hash.slice(1);
    if (initial && btns.some((b) => b.dataset.tab === initial)) show(initial);
  });

  // Celebration
  function confetti() {
    const box = document.createElement('div'); box.className = 'confetti';
    const colors = ['#12C9AE', '#FF1F7E', '#FFC421', '#8B5CF6', '#3B82F6'];
    for (let i = 0; i < 90; i++) {
      const p = document.createElement('i');
      p.style.left = Math.random() * 100 + 'vw';
      p.style.background = colors[i % colors.length];
      p.style.animationDuration = 2 + Math.random() * 2.5 + 's';
      p.style.animationDelay = Math.random() * .6 + 's';
      box.appendChild(p);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 5500);
  }
  const cel = $('#celebrate');
  if (cel) {
    const key = 'vt-cel-' + cel.dataset.id;
    let seen = false;
    try { seen = sessionStorage.getItem(key) === '1'; } catch (e) { /* storage unavailable */ }
    if (!seen) {
      cel.hidden = false; confetti();
      try { sessionStorage.setItem(key, '1'); } catch (e) { /* ignore */ }
    }
    $$('[data-close-celebrate]').forEach((b) => b.addEventListener('click', () => { cel.hidden = true; }));
  }
  $$('[data-confetti]').forEach(() => confetti());

  // Image preview on file inputs
  $$('input[type=file][data-preview]').forEach((inp) => inp.addEventListener('change', () => {
    const img = $(inp.dataset.preview); const f = inp.files && inp.files[0];
    if (img && f) { img.src = URL.createObjectURL(f); img.hidden = false; }
  }));

  // Guardian fields appear for under-18 sign-ups
  const bd = $('#birthdate'); const gbox = $('#guardian-box');
  if (bd && gbox) {
    const update = () => {
      if (!bd.value) return;
      const b = new Date(bd.value + 'T00:00:00'); const t = new Date();
      let age = t.getFullYear() - b.getFullYear();
      if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) age--;
      gbox.hidden = !(age < 18);
    };
    bd.addEventListener('change', update); update();
  }

  // Auto-submit filter selects
  $$('form[data-autosubmit] select, form[data-autosubmit] input[type=date]').forEach((el) => el.addEventListener('change', () => el.form.requestSubmit()));

  // Charts (Chart.js loaded only on HQ analytics pages)
  if (window.Chart) {
    Chart.defaults.color = '#9AA3C9';
    Chart.defaults.font.family = "'Space Grotesk', system-ui, sans-serif";
    Chart.defaults.borderColor = 'rgba(160,175,255,.10)';
    $$('canvas[data-chart]').forEach((c) => {
      const cfg = JSON.parse(document.getElementById(c.dataset.chart).textContent);
      cfg.options = Object.assign({ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: cfg.legend !== false, labels: { boxWidth: 10, boxHeight: 10 } } } }, cfg.options || {});
      if (cfg.type === 'doughnut') cfg.options.cutout = '68%';
      if (cfg.type !== 'doughnut') cfg.options.scales = Object.assign({ y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: 'rgba(160,175,255,.08)' } }, x: { grid: { display: false } } }, cfg.options.scales || {});
      new Chart(c, cfg);
    });
  }
})();
