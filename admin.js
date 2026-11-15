import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

/* =====================================================================
   Photo approvals for Nehaz & Ashna
   ===================================================================== */
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo') || !SUPABASE_URL || !SUPABASE_ANON_KEY;
const IST = 'Asia/Kolkata';
const PAGE = 100;

const $ = s => document.querySelector(s);
const fmtWhen = d => new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(d));
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const STATUS = { pending: 'To review', approved: 'Approved', rejected: 'Rejected' };

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach(k => k != null && n.append(k));
  return n;
}
function toast(msg, ms = 2800) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function confirmBox({ title, text, ok }) {
  return new Promise(resolve => {
    const d = $('#confirm');
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    $('#confirmOk').textContent = ok;
    d.returnValue = '';
    d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
    d.showModal();
  });
}

/* =====================================================================
   Backend: Supabase
   ===================================================================== */
async function supabaseApi() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  // Separate storage key so this login never replaces a guest session on the same phone.
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { storageKey: 'nehaz-ashna-admin', persistSession: true } });
  const bucket = sb.storage.from('photos');
  const must = ({ data, error }) => { if (error) throw error; return data; };
  let email = null;
  let uid = null;

  async function checkAdmin() {
    const ok = must(await sb.rpc('is_admin'));
    if (!ok) { await sb.auth.signOut(); throw new Error("This account isn't on the admin list. Check the emails in the admins table in Supabase."); }
  }

  return {
    get email() { return email; },
    async restore() {
      const { data: { session } } = await sb.auth.getSession();
      if (!session || session.user.is_anonymous) return false;
      email = session.user.email; uid = session.user.id;
      try { await checkAdmin(); return true; } catch { return false; }
    },
    async signIn(e, p) {
      const { user } = must(await sb.auth.signInWithPassword({ email: e, password: p }));
      await checkAdmin();
      email = e; uid = user.id;
    },
    async signOut() { await sb.auth.signOut(); },
    async events() { return must(await sb.from('events').select('*').order('sort')); },
    async counts() {
      const out = {};
      for (let from = 0; ; from += 1000) {
        const rows = must(await sb.from('photos').select('event_id,status').range(from, from + 999));
        for (const r of rows) { out[r.event_id] ??= { pending: 0, approved: 0, rejected: 0 }; out[r.event_id][r.status]++; }
        if (rows.length < 1000) return out;
      }
    },
    async list(eventId, status, offset, limit = PAGE) {
      return must(await sb.from('photos').select('*').eq('event_id', eventId).eq('status', status)
        .order('created_at', { ascending: status === 'pending' }).range(offset, offset + limit - 1));
    },
    async setStatus(ids, status) {
      const patch = status === 'pending'
        ? { status, reviewed_by: null, reviewed_at: null }
        : { status, reviewed_by: email, reviewed_at: new Date().toISOString() };
      must(await sb.from('photos').update(patch).in('id', ids));
    },
    async approveAllPending(eventId) {
      const rows = must(await sb.from('photos')
        .update({ status: 'approved', reviewed_by: email, reviewed_at: new Date().toISOString() })
        .eq('event_id', eventId).eq('status', 'pending').select('id'));
      return rows.length;
    },
    async upload({ eventId, name, full, thumb }) {
      const id = crypto.randomUUID();
      const base = `${eventId}/${uid}/${id}`;
      const row = {
        id, event_id: eventId, uploader_id: uid, uploader_name: name,
        path: `${base}.jpg`, thumb_path: `${base}_t.jpg`, width: full.w, height: full.h,
        status: 'approved', reviewed_by: email, reviewed_at: new Date().toISOString(),
      };
      must(await sb.from('photos').insert(row));
      try {
        must(await bucket.upload(row.thumb_path, thumb.blob, { contentType: 'image/jpeg', cacheControl: '31536000' }));
        must(await bucket.upload(row.path, full.blob, { contentType: 'image/jpeg', cacheControl: '31536000' }));
      } catch (err) {
        await bucket.remove([row.path, row.thumb_path]).catch(() => {});
        await sb.from('photos').delete().eq('id', id);
        throw err;
      }
      return row;
    },
    async remove(photo) {
      await bucket.remove([photo.path, photo.thumb_path]);
      must(await sb.from('photos').delete().eq('id', photo.id));
    },
    async urls(paths) {
      const data = must(await bucket.createSignedUrls(paths, 60 * 60 * 6));
      return new Map(data.filter(d => d.signedUrl).map(d => [d.path, d.signedUrl]));
    },
    async blob(path) {
      const blob = must(await bucket.download(path));
      return blob;
    },
  };
}

/* =====================================================================
   Backend: demo (sample photos, nothing saved)
   ===================================================================== */
function demoApi() {
  const events = [
    { id: 'sanchak', name: 'Sanchak', sort: 1 },
    { id: 'nikah', name: 'Nikah', sort: 2 },
    { id: 'walima', name: 'Walima', sort: 3 },
  ];
  const names = ['Ayesha', 'Imran Mamu', 'Sana', 'Farhan', 'Zoya Khala', 'Rehan', 'Mariam', 'Yusuf'];
  const palettes = [['#e9b872', '#7a1f3d'], ['#f2d0a4', '#b0843f'], ['#c76d7e', '#2d1b2e'], ['#f6e3c5', '#9c4f2e'], ['#a9c5b4', '#3c4f45'], ['#e4a3a3', '#5a1f33'], ['#b9c8e8', '#2b3a63']];
  const blobs = new Map();
  const photos = [];
  let email = null;
  const draw = (i, label, w, h) => new Promise(res => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); const [a, b] = palettes[i % palettes.length];
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, a); gr.addColorStop(1, b);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 8; k++) {
      g.beginPath(); g.fillStyle = `rgba(255,255,255,${0.06 + (k % 3) * 0.05})`;
      g.arc((i * 97 + k * 131) % w, (i * 53 + k * 89) % h, 40 + ((i + k) * 37) % 140, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,.9)'; g.font = '600 40px Georgia'; g.fillText(label, 30, h - 36);
    c.toBlob(res, 'image/jpeg', 0.82);
  });
  const ready = (async () => {
    const plan = { sanchak: [7, 9, 1], nikah: [6, 0, 0], walima: [3, 0, 0] }; // pending, approved, rejected
    let n = 0;
    for (const [ev, counts] of Object.entries(plan)) {
      for (const [si, status] of ['pending', 'approved', 'rejected'].entries()) {
        for (let k = 0; k < counts[si]; k++, n++) {
          const portrait = n % 3 === 0;
          const blob = await draw(n, `${ev[0].toUpperCase()}${ev.slice(1)} #${n + 1}`, portrait ? 600 : 800, portrait ? 800 : 600);
          const p = { id: `p${n}`, event_id: ev, uploader_name: names[n % names.length], path: `${ev}/x/${n}.jpg`, thumb_path: `${ev}/x/${n}_t.jpg`, status, created_at: new Date(Date.UTC(2026, 11, 19 + (ev === 'nikah' ? 2 : ev === 'walima' ? 4 : 0), 13, n * 3)).toISOString() };
          blobs.set(p.path, blob); blobs.set(p.thumb_path, blob); photos.push(p);
        }
      }
    }
  })();
  const wait = ms => new Promise(r => setTimeout(r, ms));
  return {
    get email() { return email; },
    async restore() { return false; },
    async signIn(e) { await ready; await wait(300); email = e || 'demo@example.com'; },
    async signOut() { email = null; },
    async events() { await ready; return events; },
    async counts() {
      const out = {};
      for (const p of photos) { out[p.event_id] ??= { pending: 0, approved: 0, rejected: 0 }; out[p.event_id][p.status]++; }
      return out;
    },
    async list(eventId, status, offset, limit = PAGE) {
      await wait(150);
      const rows = photos.filter(p => p.event_id === eventId && p.status === status)
        .sort((a, b) => (status === 'pending' ? 1 : -1) * a.created_at.localeCompare(b.created_at));
      return rows.slice(offset, offset + limit).map(p => ({ ...p }));
    },
    async setStatus(ids, status) { await wait(120); photos.forEach(p => { if (ids.includes(p.id)) p.status = status; }); },
    async approveAllPending(eventId) {
      await wait(300); let n = 0;
      photos.forEach(p => { if (p.event_id === eventId && p.status === 'pending') { p.status = 'approved'; n++; } });
      return n;
    },
    async upload({ eventId, name, full, thumb }) {
      await wait(400);
      const id = `u${Date.now()}${Math.random().toString(16).slice(2, 6)}`;
      const p = { id, event_id: eventId, uploader_name: name, path: `${eventId}/admin/${id}.jpg`, thumb_path: `${eventId}/admin/${id}_t.jpg`, status: 'approved', created_at: new Date().toISOString() };
      blobs.set(p.path, full.blob); blobs.set(p.thumb_path, thumb.blob); photos.push(p);
      return { ...p };
    },
    async remove(photo) { await wait(200); const i = photos.findIndex(p => p.id === photo.id); if (i >= 0) photos.splice(i, 1); },
    async urls(paths) { return new Map(paths.filter(p => blobs.has(p)).map(p => [p, URL.createObjectURL(blobs.get(p))])); },
    async blob(path) { return blobs.get(path); },
  };
}

/* =====================================================================
   State
   ===================================================================== */
const state = {
  api: null,
  events: [],
  eventId: null,
  status: 'pending',
  counts: {},
  items: [],
  done: false,
  urls: new Map(),
  last: null,        // last decision, for undo: { photo, status }
  busy: false,
  view: (() => { try { return localStorage.getItem('admin_view') || 'swipe'; } catch { return 'swipe'; } })(),
};
const ev = id => state.events.find(e => e.id === id);
const count = (eventId, status) => state.counts[eventId]?.[status] || 0;

async function ensureUrls(paths) {
  const missing = [...new Set(paths.filter(p => p && !state.urls.has(p)))];
  for (let i = 0; i < missing.length; i += 100) {
    const got = await state.api.urls(missing.slice(i, i + 100));
    got.forEach((u, p) => state.urls.set(p, u));
  }
}

/* =====================================================================
   Sign in
   ===================================================================== */
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#loginBtn'); btn.disabled = true; btn.textContent = 'Signing in…';
  $('#loginError').textContent = '';
  try {
    await state.api.signIn($('#loginEmail').value.trim(), $('#loginPassword').value);
    await startApp();
  } catch (err) {
    console.error(err);
    const msg = /invalid login/i.test(err.message || '') ? "That email and password don't match. Try again." : (err.message || 'Sign in failed.');
    $('#loginError').textContent = msg;
  } finally { btn.disabled = false; btn.textContent = 'Sign in'; }
});
$('#signOut').addEventListener('click', async () => {
  await state.api.signOut();
  $('#app').hidden = true; $('#login').hidden = false;
});

/* =====================================================================
   Tabs
   ===================================================================== */
function renderTabs() {
  const nav = $('#eventTabs'); nav.replaceChildren();
  for (const e of state.events) {
    const n = count(e.id, 'pending');
    nav.append(el('button', {
      type: 'button', class: 'ev-tab', role: 'tab', 'aria-selected': String(e.id === state.eventId),
      onclick: () => { state.eventId = e.id; state.last = null; renderTabs(); load(); },
    }, e.name, n ? el('span', { class: 'badge', 'aria-label': `${n} to review`, text: String(n) }) : null));
  }
  const f = $('#statusTabs'); f.replaceChildren();
  for (const s of ['pending', 'approved', 'rejected']) {
    f.append(el('button', {
      type: 'button', class: 'filter', 'aria-pressed': String(s === state.status),
      onclick: () => { state.status = s; renderTabs(); load(); },
    }, `${STATUS[s]} (${count(state.eventId, s)})`));
  }
}

async function refreshCounts() {
  try { state.counts = await state.api.counts(); } catch (err) { console.error(err); }
  renderTabs();
}

/* =====================================================================
   Loading a view
   ===================================================================== */
async function load(more = false) {
  if (!more) { state.items = []; state.done = false; }
  const { eventId, status } = state;
  try {
    const rows = await state.api.list(eventId, status, state.items.length);
    if (eventId !== state.eventId || status !== state.status) return;
    state.items.push(...rows);
    state.done = rows.length < PAGE;
    await ensureUrls(rows.flatMap(p => [p.thumb_path, status === 'pending' ? p.path : null]));
  } catch (err) {
    console.error(err); toast("Couldn't load photos. Check your connection and try again.");
  }
  render();
}

function render() {
  const pending = state.status === 'pending';
  const has = state.items.length > 0;
  const grid = pending && state.view === 'grid';
  $('#viewToggle').hidden = !pending || !has;
  document.querySelectorAll('#viewToggle button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  $('#review').hidden = !pending || grid || !has;
  $('#list').hidden = pending ? !(grid && has) : false;
  $('#done').hidden = !(pending && !has);
  if (pending && !has) {
    const a = count(state.eventId, 'approved');
    $('#doneText').textContent = `No ${ev(state.eventId).name} photos are waiting. ${a ? `${plural(a, 'photo')} approved so far.` : ''}`;
  } else if (grid || !pending) renderList();
  else renderCard();
}

document.querySelectorAll('#viewToggle button').forEach(b => b.addEventListener('click', () => {
  state.view = b.dataset.view;
  try { localStorage.setItem('admin_view', state.view); } catch { /* ignore */ }
  render();
}));

/* =====================================================================
   Review card + swiping
   ===================================================================== */
function renderCard() {
  const p = state.items[0];
  const card = $('#card');
  card.className = 'card'; card.style.transform = ''; card.style.opacity = '';
  card.querySelectorAll('.stamp').forEach(s => { s.style.opacity = 0; });
  const img = $('#cardImg');
  const src = state.urls.get(p.path) || state.urls.get(p.thumb_path);
  $('#cardMissing').hidden = !!src;
  img.hidden = !src;
  if (src) img.src = src;
  img.alt = `Photo by ${p.uploader_name}`;
  $('#cardMeta').replaceChildren(el('strong', { text: p.uploader_name }), `, ${fmtWhen(p.created_at)}`);
  const left = count(state.eventId, 'pending');
  $('#progress').textContent = `${plural(left, 'photo')} to review`;
  $('#undoBtn').disabled = !state.last;
  $('#approveAllBtn').textContent = `Approve all ${left} waiting`;
  $('#approveAllBtn').hidden = left < 2;
  // Preload the next one
  const next = state.items[1];
  if (next && state.urls.get(next.path)) { const i = new Image(); i.src = state.urls.get(next.path); }
  if (state.items.length < 5 && !state.done) load(true);
}
$('#cardImg').addEventListener('error', () => { $('#cardImg').hidden = true; $('#cardMissing').hidden = false; });

async function decide(status) {
  if (state.busy || !state.items.length) return;
  state.busy = true;
  const p = state.items[0];
  const card = $('#card');
  const dir = status === 'approved' ? 1 : -1;
  card.classList.add('fly');
  card.querySelector(dir > 0 ? '.stamp-yes' : '.stamp-no').style.opacity = 1;
  card.style.transform = `translateX(${dir * 140}%) rotate(${dir * 18}deg)`;
  card.style.opacity = 0;
  try {
    await Promise.all([state.api.setStatus([p.id], status), new Promise(r => setTimeout(r, 300))]);
    state.items.shift();
    state.last = { photo: p, status };
    state.counts[p.event_id].pending--;
    state.counts[p.event_id][status]++;
    renderTabs();
    render();
  } catch (err) {
    console.error(err); toast("Couldn't save that. Check your connection and try again.");
    renderCard();
  } finally { state.busy = false; }
}

async function decideQuick(p, status, tile) {
  tile?.classList.add('leaving');
  try {
    await state.api.setStatus([p.id], status);
    state.counts[p.event_id].pending--;
    state.counts[p.event_id][status]++;
    state.items = state.items.filter(x => x.id !== p.id);
    state.last = { photo: p, status };
    renderTabs(); render();
    toast(status === 'approved' ? 'Approved' : 'Rejected');
  } catch (err) {
    console.error(err); tile?.classList.remove('leaving');
    toast("Couldn't save that. Check your connection and try again.");
  }
}

async function undo() {
  const l = state.last;
  if (!l || state.busy) return;
  state.busy = true;
  try {
    await state.api.setStatus([l.photo.id], 'pending');
    state.counts[l.photo.event_id][l.status]--;
    state.counts[l.photo.event_id].pending++;
    state.last = null;
    if (l.photo.event_id === state.eventId && state.status === 'pending') state.items.unshift(l.photo);
    renderTabs(); render();
    toast(`Moved back to "To review"`);
  } catch (err) {
    console.error(err); toast("Couldn't undo. Check your connection and try again.");
  } finally { state.busy = false; }
}

$('#approveBtn').addEventListener('click', () => decide('approved'));
$('#rejectBtn').addEventListener('click', () => decide('rejected'));
$('#undoBtn').addEventListener('click', undo);
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || $('#review').hidden || e.target.closest('input')) return;
  if (e.key === 'ArrowRight') decide('approved');
  else if (e.key === 'ArrowLeft') decide('rejected');
  else if (e.key.toLowerCase() === 'z' || e.key === 'Backspace') undo();
});

(() => {
  const card = $('#card');
  let x0 = null, dx = 0, id = null;
  card.addEventListener('pointerdown', e => {
    if (state.busy) return;
    x0 = e.clientX; dx = 0; id = e.pointerId;
    card.setPointerCapture(id); card.classList.add('dragging'); card.classList.remove('back');
  });
  card.addEventListener('pointermove', e => {
    if (x0 == null || e.pointerId !== id) return;
    dx = e.clientX - x0;
    card.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
    card.querySelector('.stamp-yes').style.opacity = Math.max(0, Math.min(1, dx / 110));
    card.querySelector('.stamp-no').style.opacity = Math.max(0, Math.min(1, -dx / 110));
  });
  const end = () => {
    if (x0 == null) return;
    x0 = null; card.classList.remove('dragging');
    if (dx > 110) decide('approved');
    else if (dx < -110) decide('rejected');
    else {
      card.classList.add('back'); card.style.transform = '';
      card.querySelectorAll('.stamp').forEach(s => { s.style.opacity = 0; });
    }
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
})();

$('#approveAllBtn').addEventListener('click', async () => {
  const e = ev(state.eventId); const n = count(e.id, 'pending');
  const ok = await confirmBox({
    title: `Approve all ${n}?`,
    text: `Every ${e.name} photo waiting for review will be approved and shown to guests (once the album is revealed).`,
    ok: 'Approve all',
  });
  if (!ok) return;
  try {
    const done = await state.api.approveAllPending(e.id);
    state.last = null;
    toast(`${plural(done, 'photo')} approved`);
    await refreshCounts(); load();
  } catch (err) { console.error(err); toast("Couldn't approve them. Check your connection and try again."); }
});

/* =====================================================================
   Approved / rejected lists
   ===================================================================== */
const ICON_YES = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
const ICON_NO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

function renderList() {
  const status = state.status;
  const tools = $('#listTools'); tools.replaceChildren();
  if (status === 'pending') {
    const n = count(state.eventId, 'pending');
    tools.append(el('span', { class: 'zip-status', text: 'Tap ✓ or ✕ on a photo, or tap the photo to see it bigger.' }));
    if (n > 1) tools.append(el('button', { type: 'button', class: 'btn btn-outline', text: `Approve all ${n}`, onclick: () => $('#approveAllBtn').click() }));
    if (state.last) tools.append(el('button', { type: 'button', class: 'btn btn-outline', text: 'Undo last', onclick: undo }));
  } else if (status === 'approved' && count(state.eventId, 'approved')) {
    tools.append(el('button', { type: 'button', class: 'btn btn-dark', id: 'zipBtn', text: `Download all ${count(state.eventId, 'approved')} (zip)`, onclick: downloadZip }),
      el('span', { class: 'zip-status', id: 'zipStatus' }));
  }
  const grid = $('#grid'); grid.replaceChildren();
  if (!state.items.length) {
    grid.replaceChildren(el('p', { class: 'empty-list', text: status === 'approved' ? 'No approved photos yet.' : 'No rejected photos.' }));
    grid.style.display = 'block';
  } else {
    grid.style.display = '';
    state.items.forEach((p, i) => {
      const img = el('img', { alt: `Photo by ${p.uploader_name}`, loading: 'lazy' });
      const u = state.urls.get(p.thumb_path); if (u) img.src = u;
      const thumb = el('button', { type: 'button', class: 'thumb', 'aria-label': `Open photo by ${p.uploader_name}`, onclick: () => openDetail(i) }, img, el('span', { text: p.uploader_name }));
      if (status !== 'pending') { grid.append(thumb); return; }
      const tile = el('div', { class: 'tile' }, thumb);
      const no = el('button', { type: 'button', class: 'q-no', 'aria-label': `Reject photo by ${p.uploader_name}`, onclick: () => decideQuick(p, 'rejected', tile) });
      const yes = el('button', { type: 'button', class: 'q-yes', 'aria-label': `Approve photo by ${p.uploader_name}`, onclick: () => decideQuick(p, 'approved', tile) });
      no.innerHTML = ICON_NO; yes.innerHTML = ICON_YES;
      tile.append(el('div', { class: 'quick' }, no, yes));
      grid.append(tile);
    });
  }
  $('#more').replaceChildren(state.done ? '' : el('button', { type: 'button', class: 'btn btn-outline', text: 'Show more', onclick: () => load(true) }));
}

let detailIndex = -1;
async function openDetail(i) {
  detailIndex = i;
  const p = state.items[i];
  const img = $('#detailImg');
  img.src = state.urls.get(p.thumb_path) || '';
  $('#detailMeta').textContent = `${p.uploader_name}, ${fmtWhen(p.created_at)}`;
  const pending = state.status === 'pending';
  $('#detailMove').textContent = pending ? 'Approve' : state.status === 'approved' ? 'Move to rejected' : 'Approve instead';
  $('#detailReject').hidden = !pending;
  $('#detailDelete').hidden = pending;
  $('#detail').showModal();
  await ensureUrls([p.path]);
  if (detailIndex === i && state.urls.get(p.path)) img.src = state.urls.get(p.path);
}
$('#detailClose').addEventListener('click', () => $('#detail').close());
$('#detailReject').addEventListener('click', () => {
  const p = state.items[detailIndex]; if (!p) return;
  $('#detail').close(); decideQuick(p, 'rejected');
});
$('#detailMove').addEventListener('click', async () => {
  const p = state.items[detailIndex]; if (!p) return;
  if (state.status === 'pending') { $('#detail').close(); decideQuick(p, 'approved'); return; }
  const to = state.status === 'approved' ? 'rejected' : 'approved';
  try {
    await state.api.setStatus([p.id], to);
    state.counts[p.event_id][state.status]--; state.counts[p.event_id][to]++;
    state.items.splice(detailIndex, 1);
    $('#detail').close(); renderTabs(); render();
    toast(to === 'approved' ? 'Photo approved' : 'Photo rejected');
  } catch (err) { console.error(err); toast("Couldn't save that. Check your connection and try again."); }
});
$('#detailDelete').addEventListener('click', async () => {
  const p = state.items[detailIndex]; if (!p) return;
  $('#detail').close();
  const ok = await confirmBox({ title: 'Delete this photo?', text: "It's removed for good, including from the guest who took it.", ok: 'Delete' });
  if (!ok) return;
  try {
    await state.api.remove(p);
    state.counts[p.event_id][p.status]--;
    state.items = state.items.filter(x => x.id !== p.id);
    renderTabs(); render(); toast('Photo deleted');
  } catch (err) { console.error(err); toast("Couldn't delete it. Check your connection and try again."); }
});

/* =====================================================================
   Download approved photos as a zip
   ===================================================================== */
async function downloadZip() {
  if (!window.JSZip) { toast('The zip tool is still loading. Try again in a moment.'); return; }
  const e = ev(state.eventId);
  const btn = $('#zipBtn'), status = $('#zipStatus');
  btn.disabled = true;
  try {
    // Collect every approved photo for this event
    const all = [];
    for (;;) {
      const rows = await state.api.list(e.id, 'approved', all.length, 500);
      all.push(...rows);
      if (rows.length < 500) break;
    }
    const zip = new window.JSZip();
    const safe = s => s.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '-') || 'guest';
    let done = 0;
    const queue = all.map((p, i) => async () => {
      const blob = await state.api.blob(p.path);
      zip.file(`${String(i + 1).padStart(4, '0')}-${safe(p.uploader_name)}.jpg`, blob);
      status.textContent = `Fetching photos: ${++done} of ${all.length}`;
    });
    const workers = Array.from({ length: 4 }, async () => { while (queue.length) await queue.shift()(); });
    await Promise.all(workers);
    status.textContent = 'Making the zip…';
    const out = await zip.generateAsync({ type: 'blob', compression: 'STORE' }, m => { status.textContent = `Making the zip: ${Math.round(m.percent)}%`; });
    const a = el('a', { href: URL.createObjectURL(out), download: `Nehaz-Ashna-${e.name}-photos.zip` });
    document.body.append(a); a.click(); a.remove();
    status.textContent = `Downloaded ${plural(all.length, 'photo')}.`;
  } catch (err) {
    console.error(err); status.textContent = ''; toast("Couldn't make the zip. Check your connection and try again.");
  } finally { btn.disabled = false; }
}

/* =====================================================================
   Add photos (from Nehaz & Ashna, approved straight away)
   ===================================================================== */
async function decode(blob) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(blob);
  try { const img = new Image(); img.src = url; await img.decode(); return img; }
  finally { URL.revokeObjectURL(url); }
}
async function resize(blob, max, quality) {
  const src = await decode(blob);
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const scale = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, w, h); src.close?.();
  const out = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Could not process photo'))), 'image/jpeg', quality));
  c.width = c.height = 0;
  return { blob: out, w, h };
}

const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

function openAdd() {
  const sel = $('#addEvent'); sel.replaceChildren();
  for (const e of state.events) sel.append(el('option', { value: e.id, text: e.name }));
  sel.value = state.eventId;
  $('#addName').value = store.get('admin_upload_name') || 'Nehaz & Ashna';
  $('#addList').replaceChildren();
  $('#addSummary').textContent = '';
  $('#addPickLabel').classList.remove('is-busy');
  $('#addDialog').showModal();
}
$('#addBtn').addEventListener('click', openAdd);
$('#addClose').addEventListener('click', () => { if (!addState.active) $('#addDialog').close(); else toast('Wait for the uploads to finish.'); });
$('#addDialog').addEventListener('cancel', e => { if (addState.active) { e.preventDefault(); toast('Wait for the uploads to finish.'); } });

const addState = { queue: [], active: 0, ok: 0, failed: 0, eventId: null };

$('#addInput').addEventListener('change', e => {
  const files = [...e.target.files].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name));
  e.target.value = '';
  if (!files.length) return;
  const name = $('#addName').value.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!name) { toast('Add a name to show with these photos.'); $('#addName').focus(); return; }
  store.set('admin_upload_name', name);
  const eventId = $('#addEvent').value;
  if (!addState.active) { addState.ok = 0; addState.failed = 0; }
  addState.eventId = eventId;
  for (const f of files) {
    const li = el('li', { class: 'add-item' }, el('span', { class: 'a-thumb' }), el('span', { class: 'a-text', text: f.name }), el('span', { class: 'a-state', text: 'Waiting' }));
    $('#addList').append(li);
    addState.queue.push({ file: f, li, eventId, name });
  }
  $('#addPickLabel').classList.add('is-busy');
  addSummary();
  pumpAdd();
});

function addSummary() {
  const left = addState.queue.length + addState.active;
  const bits = [];
  if (addState.ok) bits.push(`${plural(addState.ok, 'photo')} added`);
  if (addState.failed) bits.push(`${addState.failed} didn't upload`);
  if (left) bits.push(`${left} to go`);
  $('#addSummary').textContent = bits.join(', ');
}

function pumpAdd() {
  while (addState.active < 2 && addState.queue.length) {
    const item = addState.queue.shift(); addState.active++;
    addOne(item).finally(() => {
      addState.active--; addSummary(); pumpAdd();
      if (!addState.active && !addState.queue.length) addFinished();
    });
  }
}

async function addOne({ file, li, eventId, name }) {
  const st = li.querySelector('.a-state');
  try {
    st.textContent = 'Preparing';
    const full = await resize(file, 2560, 0.85);
    const thumb = await resize(full.blob, 480, 0.72);
    const preview = URL.createObjectURL(thumb.blob);
    li.querySelector('.a-thumb').style.backgroundImage = `url("${preview}")`;
    st.textContent = 'Uploading';
    const p = await state.api.upload({ eventId, name, full, thumb });
    state.urls.set(p.thumb_path, preview);
    state.counts[eventId] ??= { pending: 0, approved: 0, rejected: 0 };
    state.counts[eventId].approved++;
    addState.ok++;
    st.textContent = 'Added ✓'; li.classList.add('ok');
  } catch (err) {
    console.error(err);
    addState.failed++;
    st.textContent = "Didn't upload"; li.classList.add('bad');
  }
}

function addFinished() {
  $('#addPickLabel').classList.remove('is-busy');
  renderTabs();
  if (addState.ok) {
    toast(`${plural(addState.ok, 'photo')} added to the ${ev(addState.eventId).name} album`);
    if (state.eventId === addState.eventId && state.status === 'approved') load();
  }
}
$('#addView').addEventListener('click', () => {
  if (addState.active) { toast('Wait for the uploads to finish.'); return; }
  $('#addDialog').close();
  state.eventId = $('#addEvent').value; state.status = 'approved'; state.last = null;
  renderTabs(); load();
});

/* =====================================================================
   Start
   ===================================================================== */
async function startApp() {
  $('#login').hidden = true; $('#app').hidden = false;
  $('#whoami').textContent = DEMO ? 'Demo mode: sample photos, nothing is saved' : `Signed in as ${state.api.email}`;
  state.events = await state.api.events();
  await refreshCounts();
  // Start on the event with the most photos waiting
  if (!state.eventId) {
    state.eventId = [...state.events].sort((a, b) => count(b.id, 'pending') - count(a.id, 'pending'))[0].id;
  }
  renderTabs();
  load();
}

async function boot() {
  try {
    state.api = DEMO ? demoApi() : await supabaseApi();
  } catch (err) {
    console.error(err);
    document.body.replaceChildren(el('p', { class: 'form-error', style: 'padding:40px 24px;text-align:center', text: `The approvals page couldn't load: ${err.message || err}` }));
    return;
  }
  $('#loginDemo').hidden = !DEMO;
  if (await state.api.restore()) startApp();
  else $('#login').hidden = false;
}
boot();
