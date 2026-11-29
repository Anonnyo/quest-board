/* Quest Board — plain JS, no build step.
 *
 * Data flow:
 *   tasks.json  ──(fetch on load, merge by id + rev)──►  state  ◄──► localStorage
 *   Export / Import move the whole state as a JSON file between devices.
 */
(() => {
  'use strict';

  // ---------- Config ----------
  const STORE_KEY = 'questboard.v1';
  const MAX_LEGENDARY = 2;
  const CATS = {
    main:   { label: 'Main Quests',       short: 'Main Quest', icon: 'i-blade' },
    side:   { label: 'Side Quests',       short: 'Side Quest', icon: 'i-star4' },
    daily:  { label: 'Dailies',           short: 'Daily',      icon: 'i-crescent' },
    people: { label: 'People to Contact', short: 'Contact',    icon: 'i-person' },
  };
  const CAT_ORDER = ['main', 'side', 'daily', 'people'];
  const PRIO = {
    high:   { label: 'High',   rank: 3, xp: 50 },
    medium: { label: 'Medium', rank: 2, xp: 30 },
    low:    { label: 'Low',    rank: 1, xp: 15 },
  };
  const RANKS = [
    [1, 'Wanderer'], [3, 'Seeker'], [5, 'Blade-Bearer'], [8, 'Desert Ronin'],
    [12, 'Crescent Knight'], [17, 'Star-Sworn'], [25, 'Living Legend'],
  ];
  const EMPTY_TEXT = {
    main: 'No main quest. Every warrior needs a road.',
    side: 'No side quests right now.',
    daily: 'No daily rituals set.',
    people: 'No one on the list. Who is worth reaching out to?',
  };

  // Used only if tasks.json can't be fetched (e.g. opening index.html straight from disk).
  const FALLBACK_QUESTS = [
    { id: 'rafat-course-next-module', title: "Finish next module of Rafat Bhai's course", why: 'Every module finished is a skill sharpened. Keep the blade moving.', category: 'main', priority: 'high', legendary: true },
    { id: 'aged-care-sql-project', title: 'Aged-care SQL data project', why: 'A real portfolio project that proves I can turn messy data into answers.', category: 'main', priority: 'high', legendary: true },
    { id: 'fix-linkedin-profile', title: 'Fix LinkedIn profile', why: "The first thing recruiters see. Make it say who I'm becoming.", category: 'side', priority: 'medium' },
    { id: 'daily-github-commit', title: 'Make at least one small GitHub commit', why: 'Small daily swings build the green wall.', category: 'daily', priority: 'medium' },
    { id: 'daily-meals-protein', title: 'Two proper meals + protein shake', why: 'A warrior runs on fuel. No skipping.', category: 'daily', priority: 'high' },
  ];

  // ---------- Helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const newId = () => 'q-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmtDate = (k) => {
    const [y, m, d] = String(k || '').split('-').map(Number);
    if (!y) return '—';
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  };

  // ---------- State ----------
  let state = null;
  let filter = 'all';
  const openIds = new Set();

  function normalizeQuest(q) {
    return {
      id: String(q.id || newId()),
      title: String(q.title || 'Untitled quest').slice(0, 140),
      why: String(q.why || '').slice(0, 280),
      notes: String(q.notes || '').slice(0, 2000),
      category: CATS[q.category] ? q.category : 'side',
      priority: PRIO[q.priority] ? q.priority : 'medium',
      legendary: !!q.legendary,
      xp: Number(q.xp) > 0 ? Math.round(Number(q.xp)) : null,
      done: !!q.done,
      doneOn: q.doneOn || null,
      awarded: Number(q.awarded) || 0,
      created: q.created || dayKey(),
      rev: Number(q.rev) > 0 ? Number(q.rev) : 1,
    };
  }

  function normalizeState(s = {}) {
    return {
      quests: Array.isArray(s.quests) ? s.quests.filter(Boolean).map(normalizeQuest) : [],
      xp: Math.max(0, Math.round(Number(s.xp) || 0)),
      log: Array.isArray(s.log)
        ? s.log.filter((e) => e && e.id && e.date).map((e) => ({ id: String(e.id), date: String(e.date), xp: Number(e.xp) || 0 }))
        : [],
      deleted: Array.isArray(s.deleted) ? s.deleted.map(String) : [],
      fileUpdated: s.fileUpdated || null,
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalizeState(JSON.parse(raw));
    } catch (e) { /* storage blocked or corrupt */ }
    return null;
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  // Merge quests from tasks.json (or an imported quest list) into local state.
  //  - new id            → added
  //  - same id, higher rev → content fields updated (your completion progress is kept)
  //  - "removed": true with higher rev → removed
  //  - ids you deleted locally are never re-added
  function mergeQuests(list) {
    const res = { added: 0, updated: 0, removed: 0 };
    for (const raw of list || []) {
      if (!raw || !raw.id) continue;
      const id = String(raw.id);
      const idx = state.quests.findIndex((q) => q.id === id);
      const rev = Number(raw.rev) > 0 ? Number(raw.rev) : 1;
      if (raw.removed) {
        if (idx >= 0 && rev > state.quests[idx].rev) { state.quests.splice(idx, 1); res.removed++; }
        continue;
      }
      if (state.deleted.includes(id)) continue;
      const sq = normalizeQuest(raw);
      if (idx < 0) {
        state.quests.push(sq);
        res.added++;
      } else if (rev > state.quests[idx].rev) {
        const lq = state.quests[idx];
        for (const k of ['title', 'why', 'notes', 'category', 'priority', 'legendary', 'xp']) lq[k] = sq[k];
        lq.rev = rev;
        if ('done' in raw) lq.done = !!raw.done;
        res.updated++;
      }
    }
    return res;
  }

  async function syncFromFile(manual = false) {
    const status = $('#sync-status');
    try {
      const r = await fetch('tasks.json?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      const res = mergeQuests(data.quests);
      state.fileUpdated = data.updated || state.fileUpdated;
      save();
      status.textContent = `tasks.json synced${data.updated ? ' · updated ' + fmtDate(data.updated) : ''}`;
      const n = res.added + res.updated + res.removed;
      if (n || manual) {
        render();
        const parts = [];
        if (res.added) parts.push(`${res.added} new`);
        if (res.updated) parts.push(`${res.updated} updated`);
        if (res.removed) parts.push(`${res.removed} removed`);
        toast(parts.length ? `Quest log: ${parts.join(', ')}` : 'Quest log is up to date');
      }
      return true;
    } catch (e) {
      status.textContent = 'tasks.json not reachable · using saved board';
      if (manual) toast('Could not reach tasks.json');
      return false;
    }
  }

  // ---------- XP / level / streak ----------
  const xpForNext = (lvl) => 100 + (lvl - 1) * 50;
  function levelInfo(xp) {
    let lvl = 1, rem = xp;
    while (rem >= xpForNext(lvl)) { rem -= xpForNext(lvl); lvl++; }
    return { lvl, cur: rem, need: xpForNext(lvl) };
  }
  const rankFor = (lvl) => RANKS.filter((r) => lvl >= r[0]).pop()[1];
  const questXp = (q) => Math.round((q.xp || PRIO[q.priority].xp) * (q.legendary ? 3 : 1));
  const isDone = (q) => (q.category === 'daily' ? q.doneOn === dayKey() : q.done);

  function streak() {
    const days = new Set(state.log.map((e) => e.date));
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1); // today not done yet: streak still alive from yesterday
    let n = 0;
    while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  function updateHud(animate = false) {
    const info = levelInfo(state.xp);
    $('#level').textContent = info.lvl;
    $('#rank').textContent = rankFor(info.lvl);
    $('#xp-cur').textContent = info.cur;
    $('#xp-need').textContent = info.need;
    $('#xp-fill').style.width = (info.cur / info.need) * 100 + '%';
    const s = streak();
    $('#streak').textContent = s;
    $('.streak').classList.toggle('lit', s > 0);
    const today = dayKey();
    $('#today-count').textContent = state.log.filter((e) => e.date === today).length;
    if (animate) {
      const bar = $('#xp-bar');
      bar.classList.remove('pulse'); void bar.offsetWidth; bar.classList.add('pulse');
    }
  }

  // ---------- Rendering ----------
  function sortQuests(list) {
    return list.slice().sort((a, b) =>
      (b.legendary - a.legendary) ||
      (isDone(a) - isDone(b)) ||
      (PRIO[b.priority].rank - PRIO[a.priority].rank) ||
      String(a.created).localeCompare(String(b.created)));
  }

  function cardHtml(q, i) {
    const done = isDone(q);
    const open = openIds.has(q.id);
    const c = CATS[q.category];
    const p = PRIO[q.priority];
    const times = state.log.filter((e) => e.id === q.id).length;
    return `
<article class="card-wrap${q.legendary ? ' is-legendary' : ''}${done ? ' is-done' : ''}${open ? ' is-open' : ''}" data-id="${esc(q.id)}" style="--i:${i}" tabindex="0" aria-expanded="${open}">
  <div class="card"><div class="card-inner">
    ${q.legendary ? '<span class="shine"></span><svg class="orn orn-bl"><use href="#i-star8"/></svg><svg class="orn orn-br"><use href="#i-star8"/></svg>' : '<span class="corner"></span>'}
    <div class="card-head">
      <button type="button" class="complete-btn" data-action="complete" aria-label="${done ? 'Mark as not done' : 'Complete quest'}" title="${done ? 'Mark as not done' : 'Complete quest'}"><svg><use href="#i-check"/></svg></button>
      <div class="card-body">
        <div class="card-meta">
          <span class="cat-tag cat-${q.category}"><svg><use href="#${c.icon}"/></svg>${c.short}</span>
          <span class="prio prio-${q.priority}" title="${p.label} priority" aria-label="${p.label} priority"><i></i><i></i><i></i></span>
          ${q.legendary ? '<span class="legend-tag">Legendary</span>' : ''}
        </div>
        <h3 class="card-title">${esc(q.title)}</h3>
        ${q.why ? `<p class="card-why">${esc(q.why)}</p>` : ''}
      </div>
      <span class="xp-chip">${done ? (q.category === 'daily' ? 'Done today' : 'Conquered') : '+' + questXp(q) + ' XP'}</span>
    </div>
    <div class="card-details"><div class="details-inner"><div class="details-content">
      ${q.notes ? `<p class="notes">${esc(q.notes)}</p>` : ''}
      <dl class="facts">
        <div><dt>Reward</dt><dd>${questXp(q)} XP</dd></div>
        <div><dt>Priority</dt><dd>${p.label}</dd></div>
        <div><dt>${times ? 'Completed' : 'Added'}</dt><dd>${times ? times + (times === 1 ? ' time' : ' times') : fmtDate(q.created)}</dd></div>
      </dl>
      <div class="card-actions">
        <button type="button" class="btn btn-sm" data-action="edit">Edit</button>
        <button type="button" class="btn btn-sm btn-danger" data-action="delete">Delete</button>
        <button type="button" class="btn btn-sm btn-gold" data-action="complete">${done ? 'Undo' : 'Complete'}</button>
      </div>
    </div></div></div>
  </div></div>
</article>`;
  }

  function secHead(icon, title, count) {
    return `<header class="sec-head"><svg class="sec-icon"><use href="#${icon}"/></svg><h2>${title}</h2><span class="sec-count">${count}</span><span class="hilt"></span><span class="blade-line"></span></header>`;
  }

  function render({ intro = false } = {}) {
    const board = $('#board');
    const active = state.quests.filter((q) => q.category === 'daily' || !q.done);
    const conquered = state.quests.filter((q) => q.category !== 'daily' && q.done);
    let html = '';
    let i = 0;

    for (const cat of CAT_ORDER) {
      if (filter !== 'all' && filter !== cat) continue;
      const list = sortQuests(active.filter((q) => q.category === cat));
      const count = cat === 'daily'
        ? `${list.filter(isDone).length}/${list.length} today`
        : `${list.length} active`;
      html += `<section class="quest-section" data-cat="${cat}">${secHead(CATS[cat].icon, CATS[cat].label, count)}`;
      if (list.length) {
        html += `<div class="grid">${list.map((q) => cardHtml(q, i++)).join('')}</div>`;
      } else {
        html += `<div class="empty"><span>${EMPTY_TEXT[cat]}</span><button type="button" class="btn btn-sm" data-add="${cat}">+ Add</button></div>`;
      }
      html += '</section>';
    }

    const shownConquered = conquered.filter((q) => filter === 'all' || q.category === filter);
    if (shownConquered.length) {
      const wasOpen = $('#board .conquered')?.open;
      html += `<details class="quest-section conquered"${wasOpen ? ' open' : ''}><summary>${secHead('i-star8', 'Conquered', shownConquered.length + ' done')}</summary>
        <div class="grid">${shownConquered.map((q) => cardHtml(q, i++)).join('')}</div></details>`;
    }

    board.innerHTML = html;

    // filter counts
    document.querySelectorAll('#filters button').forEach((b) => {
      const f = b.dataset.filter;
      const n = f === 'all' ? active.length : active.filter((q) => q.category === f).length;
      b.innerHTML = `${b.dataset.label || (b.dataset.label = b.textContent.trim())}<span class="count">${n}</span>`;
    });

    if (intro && !reduceMotion) {
      board.classList.add('intro');
      setTimeout(() => board.classList.remove('intro'), 120 + i * 70 + 900);
    }
  }

  // ---------- Effects ----------
  const fx = { c: $('#fx'), ctx: null, parts: [], running: false, dpr: 1 };
  fx.ctx = fx.c.getContext('2d');
  function sizeFx() {
    fx.dpr = Math.min(window.devicePixelRatio || 1, 2);
    fx.c.width = innerWidth * fx.dpr;
    fx.c.height = innerHeight * fx.dpr;
    fx.ctx.setTransform(fx.dpr, 0, 0, fx.dpr, 0, 0);
  }
  function burst(x, y, n = 80, power = 1) {
    const colors = ['#ffdc93', '#e8b84a', '#fff4d6', '#3fd6f0', '#a6f1ff'];
    if (reduceMotion) n = Math.round(n / 5);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (1.5 + Math.random() * 7.5) * power;
      fx.parts.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 1.8,
        life: 1,
        decay: 0.011 + Math.random() * 0.02,
        size: 0.8 + Math.random() * 2.4,
        color: colors[(Math.random() * colors.length) | 0],
        spark: Math.random() < 0.45,
      });
    }
    if (!fx.running) { fx.running = true; requestAnimationFrame(fxLoop); }
  }
  function fxLoop() {
    const ctx = fx.ctx;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.globalCompositeOperation = 'lighter';
    fx.parts = fx.parts.filter((p) => p.life > 0);
    for (const p of fx.parts) {
      p.vx *= 0.955;
      p.vy = p.vy * 0.955 + 0.11;
      p.x += p.vx;
      p.y += p.vy;
      p.life -= p.decay;
      ctx.globalAlpha = Math.max(0, p.life);
      if (p.spark) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size * 0.7;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 3.2, p.y - p.vy * 3.2);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha *= 0.25;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (fx.parts.length) requestAnimationFrame(fxLoop);
    else { fx.running = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  }
  function ring(x, y, cls = '') {
    const el = document.createElement('div');
    el.className = 'burst-ring ' + cls;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    document.body.appendChild(el);
    el.addEventListener('animationend', () => el.remove());
    setTimeout(() => el.remove(), 1500);
  }
  function flyXp(x, y, gain) {
    const f = document.createElement('div');
    f.className = 'xp-float';
    f.textContent = `+${gain} XP`;
    f.style.left = x + 'px';
    f.style.top = y + 'px';
    document.body.appendChild(f);
    const t = $('#xp-bar').getBoundingClientRect();
    const tx = t.left + t.width * 0.6;
    const ty = t.top + t.height / 2;
    const dx = tx - x, dy = ty - y;
    if (reduceMotion || !f.animate) {
      return new Promise((r) => setTimeout(() => { f.remove(); r(); }, 600));
    }
    const anim = f.animate([
      { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 },
      { transform: 'translate(-50%, -170%) scale(1.3)', opacity: 1, offset: 0.22 },
      { transform: 'translate(-50%, -200%) scale(1.15)', opacity: 1, offset: 0.48 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.35)`, opacity: 0.15 },
    ], { duration: 1500, easing: 'cubic-bezier(.55,0,.35,1)' });
    return anim.finished.then(() => f.remove(), () => f.remove());
  }
  function levelUp(lvl) {
    const el = $('#levelup');
    el.innerHTML = `<div class="band"><small>Level up</small><strong class="glow">Level ${lvl}</strong><span>${esc(rankFor(lvl))}</span></div>`;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    const badge = $('.level-badge');
    badge.classList.remove('bump'); void badge.offsetWidth; badge.classList.add('bump');
    burst(innerWidth / 2, innerHeight / 2, 160, 1.6);
    ring(innerWidth / 2, innerHeight / 2);
    setTimeout(() => ring(innerWidth / 2, innerHeight / 2, 'diamond'), 120);
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- Actions ----------
  const findQuest = (id) => state.quests.find((q) => q.id === id);

  function toggleComplete(id, wrap) {
    const q = findQuest(id);
    if (!q) return;
    const today = dayKey();

    if (isDone(q)) { // undo
      let idx = -1;
      for (let k = state.log.length - 1; k >= 0; k--) {
        const e = state.log[k];
        if (e.id === id && (q.category !== 'daily' || e.date === today)) { idx = k; break; }
      }
      let back = q.awarded || questXp(q);
      if (idx >= 0) { back = state.log[idx].xp; state.log.splice(idx, 1); }
      state.xp = Math.max(0, state.xp - back);
      q.done = false; q.doneOn = null; q.awarded = 0;
      save(); render(); updateHud();
      toast(`Quest reopened · −${back} XP`);
      return;
    }

    const gain = questXp(q);
    const before = levelInfo(state.xp).lvl;
    state.xp += gain;
    q.awarded = gain;
    q.doneOn = today;
    if (q.category !== 'daily') q.done = true;
    state.log.push({ id, date: today, xp: gain });
    if (state.log.length > 5000) state.log.splice(0, state.log.length - 5000);
    save();
    const after = levelInfo(state.xp).lvl;

    // the show
    const r = wrap.getBoundingClientRect();
    const btn = wrap.querySelector('.complete-btn').getBoundingClientRect();
    const cx = btn.left + btn.width / 2, cy = btn.top + btn.height / 2;
    wrap.classList.add('completing');
    burst(cx, cy, q.legendary ? 170 : 90, q.legendary ? 1.4 : 1);
    burst(r.left + r.width / 2, r.top + r.height / 2, q.legendary ? 60 : 25, 0.7);
    ring(cx, cy);
    if (q.legendary) setTimeout(() => ring(cx, cy, 'diamond'), 140);
    wrap.classList.add('is-done');

    flyXp(r.left + r.width / 2, r.top + 10, gain).then(() => {
      updateHud(true);
      if (after > before) levelUp(after);
    });

    setTimeout(() => {
      if (q.category !== 'daily') {
        wrap.classList.add('leaving');
        setTimeout(() => render(), 420);
      } else {
        render();
      }
    }, reduceMotion ? 50 : 850);
  }

  function removeQuest(id) {
    const q = findQuest(id);
    if (!q) return;
    if (!confirm(`Delete "${q.title}"?\n\nThis removes it from this device. XP you earned stays.`)) return;
    state.quests = state.quests.filter((x) => x.id !== id);
    if (!state.deleted.includes(id)) state.deleted.push(id);
    openIds.delete(id);
    save(); render();
    toast('Quest deleted');
  }

  // ---------- Dialog ----------
  const dlg = $('#quest-dialog');
  const form = $('#quest-form');
  let editingId = null;

  function openDialog(q = null, presetCat = null) {
    editingId = q ? q.id : null;
    $('#dlg-title').textContent = q ? 'Edit Quest' : 'New Quest';
    form.reset();
    form.title.value = q?.title || '';
    form.why.value = q?.why || '';
    form.notes.value = q?.notes || '';
    form.category.value = q?.category || presetCat || (filter !== 'all' ? filter : 'main');
    form.priority.value = q?.priority || 'medium';
    form.legendary.checked = !!q?.legendary;
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    setTimeout(() => form.title.focus(), 50);
  }
  function closeDialog() {
    if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = form.title.value.trim();
    if (!title) { form.title.focus(); return; }
    const legendary = form.legendary.checked;
    if (legendary) {
      const others = state.quests.filter((q) => q.legendary && !isDone(q) && q.id !== editingId).length;
      if (others >= MAX_LEGENDARY) {
        toast(`Only ${MAX_LEGENDARY} legendary quests at a time. Finish or demote one first.`);
        return;
      }
    }
    const data = {
      title,
      why: form.why.value.trim(),
      notes: form.notes.value.trim(),
      category: form.category.value,
      priority: form.priority.value,
      legendary,
    };
    let id = editingId;
    if (editingId) {
      const q = findQuest(editingId);
      if (q) Object.assign(q, data);
      toast('Quest updated');
    } else {
      const q = normalizeQuest({ ...data, id: newId(), created: dayKey() });
      state.quests.push(q);
      id = q.id;
      toast('New quest accepted');
    }
    save();
    closeDialog();
    if (filter !== 'all' && filter !== data.category) setFilter('all'); else render();
    const el = document.querySelector(`.card-wrap[data-id="${CSS.escape(id)}"]`);
    if (el) {
      el.classList.add('is-new');
      el.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  });
  $('#dlg-cancel').addEventListener('click', closeDialog);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(); });

  // ---------- Export / Import ----------
  function exportJson() {
    const out = {
      app: 'quest-board',
      version: 1,
      exportedAt: new Date().toISOString(),
      ...state,
    };
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `quest-board-${dayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('Board exported');
  }

  function importJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let data;
      try { data = JSON.parse(reader.result); } catch (e) { toast('That file is not valid JSON'); return; }
      if (!data || !Array.isArray(data.quests)) { toast('No quests found in that file'); return; }
      if (data.app === 'quest-board' && 'xp' in data) {
        // full board export → replace everything
        if (!confirm(`Replace this board with the imported one?\n\n${data.quests.length} quests, ${data.xp} XP` +
          (data.exportedAt ? `\nExported ${new Date(data.exportedAt).toLocaleString()}` : ''))) return;
        state = normalizeState(data);
        save(); render({ intro: true }); updateHud(true);
        toast('Board imported');
      } else {
        // plain quest list (e.g. a tasks.json) → merge
        const res = mergeQuests(data.quests);
        save(); render(); updateHud();
        toast(`Merged: ${res.added} new, ${res.updated} updated`);
      }
    };
    reader.readAsText(file);
  }

  // ---------- Events ----------
  function setFilter(f) {
    filter = f;
    document.querySelectorAll('#filters button').forEach((b) => b.classList.toggle('is-active', b.dataset.filter === f));
    render({ intro: true });
  }

  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-filter]');
    if (b) setFilter(b.dataset.filter);
  });

  $('#board').addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]');
    if (add) { openDialog(null, add.dataset.add); return; }
    const wrap = e.target.closest('.card-wrap');
    if (!wrap) return;
    const id = wrap.dataset.id;
    const act = e.target.closest('[data-action]');
    if (act) {
      e.stopPropagation();
      const a = act.dataset.action;
      if (a === 'complete') toggleComplete(id, wrap);
      else if (a === 'edit') openDialog(findQuest(id));
      else if (a === 'delete') removeQuest(id);
      return;
    }
    toggleOpen(wrap);
  });
  $('#board').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('card-wrap')) {
      e.preventDefault();
      toggleOpen(e.target);
    }
  });
  function toggleOpen(wrap) {
    const id = wrap.dataset.id;
    const open = !openIds.has(id);
    if (open) openIds.add(id); else openIds.delete(id);
    wrap.classList.toggle('is-open', open);
    wrap.setAttribute('aria-expanded', open);
  }

  $('#btn-add').addEventListener('click', () => openDialog());
  $('#btn-export').addEventListener('click', exportJson);
  $('#btn-import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) importJson(f);
    e.target.value = '';
  });
  $('#btn-sync').addEventListener('click', () => syncFromFile(true).then(updateHud));

  // Dailies reset at midnight / when you come back to the tab on a new day.
  let lastDay = dayKey();
  function checkDayRollover() {
    if (dayKey() !== lastDay) { lastDay = dayKey(); render(); updateHud(); }
  }
  setInterval(checkDayRollover, 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { checkDayRollover(); syncFromFile(); }
  });

  // ---------- Starfield ----------
  function starfield() {
    const c = $('#starfield');
    const ctx = c.getContext('2d');
    let w = 0, h = 0, stars = [], meteor = null, nextMeteor = performance.now() + 6000;

    function resize() {
      const nw = innerWidth, nh = innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // mobile URL bar show/hide only changes height a little — don't regenerate stars for that
      const regen = Math.abs(nw - w) > 40 || Math.abs(nh - h) > 160 || !stars.length;
      w = nw; h = nh;
      c.width = w * dpr; c.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (regen) {
        const n = Math.min(460, Math.round((w * h) / 2800));
        stars = Array.from({ length: n }, () => {
          const roll = Math.random();
          return {
            x: Math.random() * w,
            y: Math.random() * h,
            z: Math.random() ** 1.6,
            tw: Math.random() * Math.PI * 2,
            ts: 0.4 + Math.random() * 1.6,
            col: roll < 0.06 ? '#f3d28a' : roll < 0.14 ? '#a6efff' : '#ffffff',
          };
        });
      }
      if (reduceMotion) draw(performance.now(), 0);
    }

    function draw(t, dt) {
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        const sp = (0.003 + s.z * 0.016) * dt;
        s.x -= sp;
        s.y += sp * 0.22;
        if (s.x < -3) { s.x = w + 3; s.y = Math.random() * h; }
        if (s.y > h + 3) { s.y = -3; }
        const a = (0.25 + s.z * 0.75) * (0.6 + 0.4 * Math.sin(t * 0.001 * s.ts + s.tw));
        const r = 0.35 + s.z * 1.25;
        ctx.globalAlpha = a;
        ctx.fillStyle = s.col;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
        if (s.z > 0.85) { // little cross-glint on the brightest stars
          ctx.globalAlpha = a * 0.35;
          ctx.fillRect(s.x - r * 3, s.y - 0.25, r * 6, 0.5);
          ctx.fillRect(s.x - 0.25, s.y - r * 3, 0.5, r * 6);
        }
      }
      // occasional shooting star
      if (!reduceMotion) {
        if (!meteor && t > nextMeteor) {
          meteor = { x: Math.random() * w * 0.8 + w * 0.2, y: Math.random() * h * 0.4, vx: -(6 + Math.random() * 4), vy: 2.2 + Math.random() * 1.5, life: 1 };
        }
        if (meteor) {
          meteor.x += meteor.vx * (dt / 16);
          meteor.y += meteor.vy * (dt / 16);
          meteor.life -= 0.018 * (dt / 16);
          const g = ctx.createLinearGradient(meteor.x, meteor.y, meteor.x - meteor.vx * 12, meteor.y - meteor.vy * 12);
          g.addColorStop(0, 'rgba(255,240,210,0.9)');
          g.addColorStop(1, 'rgba(255,240,210,0)');
          ctx.globalAlpha = Math.max(0, meteor.life);
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(meteor.x, meteor.y);
          ctx.lineTo(meteor.x - meteor.vx * 12, meteor.y - meteor.vy * 12);
          ctx.stroke();
          if (meteor.life <= 0 || meteor.x < -100 || meteor.y > h + 100) {
            meteor = null;
            nextMeteor = t + 9000 + Math.random() * 14000;
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    let last = performance.now();
    function frame(t) {
      const dt = Math.min(50, t - last);
      last = t;
      draw(t, dt);
      requestAnimationFrame(frame);
    }
    window.addEventListener('resize', resize);
    resize();
    if (!reduceMotion) requestAnimationFrame(frame);
  }

  // ---------- Boot ----------
  async function boot() {
    sizeFx();
    window.addEventListener('resize', sizeFx);
    starfield();

    state = load();
    const firstRun = !state;
    if (firstRun) state = normalizeState({});
    const ok = await syncFromFile();
    if (firstRun && !ok) { mergeQuests(FALLBACK_QUESTS); save(); }
    render({ intro: true });
    updateHud();
  }
  boot();
})();
