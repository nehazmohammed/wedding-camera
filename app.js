import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

/* =====================================================================
   Setup
   ===================================================================== */
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo') || !SUPABASE_URL || !SUPABASE_ANON_KEY;
// In demo mode you can time-travel: ?now=2026-12-23T18:00:00%2B05:30
const DEMO_NOW = params.get('now') || '2026-12-21T18:00:00+05:30';
const now = () => (DEMO ? new Date(DEMO_NOW) : new Date());

const IST = 'Asia/Kolkata';
const FULL_MAX = 2048, FULL_Q = 0.82;   // what gets stored (≈ 400–900 KB)
const THUMB_MAX = 480, THUMB_Q = 0.72;  // grid previews (≈ 40–70 KB)
const MAX_PER_BATCH = 30;
const PAGE = 60;

const $ = (s, el = document) => el.querySelector(s);
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const fmtDay = d => new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
const fmtLong = d => new Intl.DateTimeFormat('en-GB', { timeZone: IST, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
const fmtReveal = d => {
  const day = fmtDay(d);
  const time = new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true }).format(d).replace(':00', '').replace(/\s?([ap])\.?m\.?/i, ' $1m').toLowerCase();
  return `${day} at ${time}`;
};
const fmtShort = d => new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' }).format(d);

const state = {
  api: null,
  events: [],
  eventId: null,          // event the guest is shooting for
  tab: null,              // album tab: an event id, or 'mine'
  gallery: { items: [], done: false, loading: false },
  name: store.get('dc_name') || '',
  mine: [],
  urls: new Map(),        // storage path -> signed/object URL
  pendingFiles: null,
};

/* =====================================================================
   Backend: Supabase
   ===================================================================== */
async function supabaseApi() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

  let { data: { session } } = await sb.auth.getSession();
  if (!session) {
    const { data, error } = await sb.auth.signInAnonymously();
    if (error) throw error;
    session = data.session;
  }
  const uid = session.user.id;
  const bucket = sb.storage.from('photos');
  const must = ({ data, error }) => { if (error) throw error; return data; };

  return {
    uid,
    async events() {
      return must(await sb.from('events').select('*').order('sort'));
    },
    async upload({ eventId, name, full, thumb }) {
      const id = crypto.randomUUID();
      const base = `${eventId}/${uid}/${id}`;
      const row = {
        id, event_id: eventId, uploader_id: uid, uploader_name: name,
        path: `${base}.jpg`, thumb_path: `${base}_t.jpg`, width: full.w, height: full.h,
      };
      // Row first: the storage rules only accept files that belong to a registered photo.
      const photo = must(await sb.from('photos').insert(row).select().single());
      try {
        must(await bucket.upload(row.thumb_path, thumb.blob, { contentType: 'image/jpeg', cacheControl: '31536000' }));
        must(await bucket.upload(row.path, full.blob, { contentType: 'image/jpeg', cacheControl: '31536000' }));
      } catch (err) {
        await bucket.remove([row.path, row.thumb_path]).catch(() => {});
        await sb.from('photos').delete().eq('id', id);
        throw err;
      }
      return photo;
    },
    async mine() {
      return must(await sb.from('photos').select('*').eq('uploader_id', uid).order('created_at', { ascending: false }));
    },
    async developed(eventId, offset) {
      return must(await sb.from('photos').select('*')
        .eq('event_id', eventId).eq('status', 'approved')
        .order('created_at', { ascending: true })
        .range(offset, offset + PAGE - 1));
    },
    async remove(photo) {
      // Files first (reading/deleting files needs the row to still exist), then the row.
      must(await bucket.remove([photo.path, photo.thumb_path]));
      must(await sb.from('photos').delete().eq('id', photo.id));
    },
    async urls(paths) {
      const data = must(await bucket.createSignedUrls(paths, 60 * 60 * 6));
      return new Map(data.filter(d => d.signedUrl).map(d => [d.path, d.signedUrl]));
    },
    async downloadUrl(photo) {
      const data = must(await bucket.createSignedUrl(photo.path, 60 * 10, { download: `nehaz-ashna-${photo.event_id}-${photo.id.slice(0, 8)}.jpg` }));
      return data.signedUrl;
    },
  };
}

/* =====================================================================
   Backend: demo (in-memory, sample photos) — used until config.js is filled
   ===================================================================== */
function demoApi() {
  const uid = 'demo-guest';
  const events = [
    { id: 'sanchak', name: 'Haldi & Sanchak', name_ur: 'سانچق', venue: 'Crown Banjara Banquet', event_date: '2026-12-19', uploads_open_at: '2026-12-19T00:00:00+05:30', reveal_at: '2026-12-19T18:00:00+05:30', sort: 1 },
    { id: 'nikah', name: 'Nikah', name_ur: 'نکاح', venue: 'Metro Convention', event_date: '2026-12-21', uploads_open_at: '2026-12-21T00:00:00+05:30', reveal_at: '2026-12-21T18:00:00+05:30', sort: 2 },
    { id: 'walima', name: 'Walima', name_ur: 'ولیمہ', venue: 'Metro Convention', event_date: '2026-12-23', uploads_open_at: '2026-12-23T00:00:00+05:30', reveal_at: '2026-12-23T18:00:00+05:30', sort: 3 },
  ];
  const blobs = new Map();
  const photos = [];
  const palettes = [['#e9b872', '#7a1f3d'], ['#f2d0a4', '#b0843f'], ['#c76d7e', '#2d1b2e'], ['#f6e3c5', '#9c4f2e'], ['#a9c5b4', '#3c4f45'], ['#e4a3a3', '#5a1f33']];
  const names = ['Ayesha', 'Imran Mamu', 'Sana', 'Farhan', 'Zoya Khala', 'Rehan'];
  const sample = (i, label) => new Promise(res => {
    const c = document.createElement('canvas'); c.width = 600; c.height = 600;
    const g = c.getContext('2d'); const [a, b] = palettes[i % palettes.length];
    const gr = g.createLinearGradient(0, 0, 600, 600); gr.addColorStop(0, a); gr.addColorStop(1, b);
    g.fillStyle = gr; g.fillRect(0, 0, 600, 600);
    for (let k = 0; k < 7; k++) {
      g.beginPath(); g.fillStyle = `rgba(255,255,255,${0.06 + (k % 3) * 0.05})`;
      g.arc((i * 97 + k * 131) % 600, (i * 53 + k * 89) % 600, 40 + ((i + k) * 37) % 140, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,.85)'; g.font = '600 44px Georgia'; g.fillText(label, 36, 560);
    c.toBlob(res, 'image/jpeg', 0.8);
  });
  const seeded = (async () => {
    const plan = [['sanchak', 9], ['nikah', 6]];
    let n = 0;
    for (const [ev, count] of plan) for (let i = 0; i < count; i++, n++) {
      const blob = await sample(n, ev[0].toUpperCase() + ev.slice(1));
      const p = { id: `seed-${n}`, event_id: ev, uploader_id: `g${n}`, uploader_name: names[n % names.length], path: `${ev}/seed/${n}.jpg`, thumb_path: `${ev}/seed/${n}_t.jpg`, status: 'approved', created_at: new Date(Date.parse(events.find(e => e.id === ev).uploads_open_at) + n * 6e5).toISOString() };
      blobs.set(p.path, blob); blobs.set(p.thumb_path, blob); photos.push(p);
    }
  })();
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const visible = p => p.uploader_id === uid || (p.status === 'approved' && now() >= new Date(events.find(e => e.id === p.event_id).reveal_at));
  return {
    uid,
    async events() { await seeded; return events; },
    async upload({ eventId, name, full, thumb }) {
      await wait(500 + Math.random() * 700);
      const id = crypto.randomUUID();
      const p = { id, event_id: eventId, uploader_id: uid, uploader_name: name, path: `${eventId}/${uid}/${id}.jpg`, thumb_path: `${eventId}/${uid}/${id}_t.jpg`, status: 'pending', created_at: new Date().toISOString() };
      blobs.set(p.path, full.blob); blobs.set(p.thumb_path, thumb.blob); photos.push(p);
      return { ...p };
    },
    async mine() { return photos.filter(p => p.uploader_id === uid).reverse().map(p => ({ ...p })); },
    async developed(eventId, offset) {
      await wait(200);
      return photos.filter(p => p.event_id === eventId && p.status === 'approved' && visible(p)).slice(offset, offset + PAGE);
    },
    async remove(photo) { await wait(300); const i = photos.findIndex(p => p.id === photo.id); if (i >= 0) photos.splice(i, 1); },
    async urls(paths) { return new Map(paths.filter(p => blobs.has(p)).map(p => [p, URL.createObjectURL(blobs.get(p))])); },
    async downloadUrl(photo) { return URL.createObjectURL(blobs.get(photo.path)); },
  };
}

/* =====================================================================
   Image processing (runs on the guest's phone, before upload)
   ===================================================================== */
async function decode(blob) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.decoding = 'async'; img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}
async function resize(blob, max, quality) {
  const src = await decode(blob);
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const scale = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, w, h);
  src.close?.();
  const out = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Could not process photo'))), 'image/jpeg', quality));
  c.width = c.height = 0; // free memory on iOS
  return { blob: out, w, h };
}

/* =====================================================================
   Helpers
   ===================================================================== */
const ev = id => state.events.find(e => e.id === id);
const isOpen = e => now() >= e.opens;
const isRevealed = e => now() >= e.reveal;

function toast(msg, ms = 2800) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function until(d) {
  let s = Math.max(0, Math.round((d - now()) / 1000));
  const days = Math.floor(s / 86400); s -= days * 86400;
  const hrs = Math.floor(s / 3600); s -= hrs * 3600;
  const mins = Math.floor(s / 60);
  if (days) return `${days}d ${hrs}h`;
  if (hrs) return `${hrs}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}
async function ensureUrls(paths) {
  const missing = [...new Set(paths.filter(p => p && !state.urls.has(p)))];
  for (let i = 0; i < missing.length; i += 100) {
    const got = await state.api.urls(missing.slice(i, i + 100));
    got.forEach((u, p) => state.urls.set(p, u));
  }
}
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

/* =====================================================================
   Screens (home ↔ album) via the URL hash: #album or #album-<tab>
   ===================================================================== */
function route() {
  const h = location.hash.replace('#', '');
  const album = h === 'album' || h.startsWith('album-');
  const tab = h.startsWith('album-') ? h.slice(6) : null;
  $('#home').hidden = album;
  $('#album').hidden = !album;
  if (album) {
    const valid = tab === 'mine' || ev(tab);
    showTab(valid ? tab : state.tab, false);
  }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
const onAlbum = () => !$('#album').hidden;

/* =====================================================================
   Home
   ===================================================================== */
function pickDefaultEvent() {
  const wanted = ev(params.get('e'));
  const open = state.events.filter(isOpen);
  state.eventId = wanted ? wanted.id : (open.at(-1) || state.events[0]).id;
  const revealed = state.events.filter(isRevealed);
  state.tab = (revealed.at(-1) || ev(state.eventId)).id;
}

function renderEventTabs() {
  const nav = $('#eventTabs'); nav.replaceChildren();
  for (const e of state.events) {
    nav.append(el('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(e.id === state.eventId),
      onclick: () => { state.eventId = e.id; renderEventTabs(); renderCamera(); },
    }, el('span', { class: 's-name', text: e.name }), el('span', { class: 's-date', text: fmtShort(e.opens) })));
  }
}

function renderCamera() {
  const e = ev(state.eventId);
  const n = state.mine.filter(p => p.event_id === e.id).length;
  const open = isOpen(e);
  $('#coverDate').textContent = `${e.name}, ${fmtLong(e.opens)}`;
  document.querySelectorAll('[data-upload]').forEach(b => b.classList.toggle('is-closed', !open));
  $('#shootInput').disabled = $('#pickInput').disabled = !open;
  renderFab();

  const status = $('#cameraStatus');
  status.replaceChildren();
  if (!open) status.append(`Uploads for the ${e.name} open on ${fmtDay(e.opens)}.`);
  else if (isRevealed(e)) status.append(el('strong', { text: n ? `You've added ${n} ${n === 1 ? 'photo' : 'photos'}.` : `The ${e.name} album is open.` }), ' Photos appear for everyone as soon as Nehaz & Ashna approve them.');
  else if (n) status.append(el('strong', { text: `You've added ${n} ${n === 1 ? 'photo' : 'photos'}.` }), ` Everyone sees the album on ${fmtReveal(e.reveal)}.`);
  else status.append(`Everyone sees the ${e.name} album on ${fmtReveal(e.reveal)}.`);

  $('#shootingAs').hidden = !state.name;
  $('#shootingName').textContent = state.name;
}

/* =====================================================================
   Album
   ===================================================================== */
function renderAlbumTabs() {
  const nav = $('#galleryTabs'); nav.replaceChildren();
  const tabs = [...state.events.map(e => [e.id, e.name]), ['mine', 'My photos']];
  for (const [id, label] of tabs) {
    nav.append(el('button', {
      type: 'button', class: 'tab', role: 'tab', 'aria-selected': String(id === state.tab),
      onclick: () => showTab(id),
    }, label));
  }
}

function showTab(tab, push = true) {
  state.tab = tab;
  if (push) { try { history.replaceState(null, '', `#album-${tab}`); } catch { /* sandboxed */ } }
  renderAlbumTabs();
  renderFab();
  if (tab === 'mine') renderMine(); else loadGallery(true);
}

function shot(photo, list, index, { pending } = {}) {
  const img = el('img', { alt: `Photo by ${photo.uploader_name}`, loading: 'lazy', decoding: 'async' });
  const u = state.urls.get(photo.thumb_path);
  if (u) img.src = u;
  if (photo.width && photo.height) { img.width = photo.width; img.height = photo.height; }
  return el('button', { type: 'button', class: 'shot', onclick: () => openViewer(list, index) },
    img, el('span', { class: 'who', text: pending ? 'Waiting for approval' : photo.uploader_name }));
}

function setCount(text) { $('#albumCount').textContent = text; }

async function renderMine() {
  if (!onAlbum() || state.tab !== 'mine') return;
  $('#album').classList.remove('is-dark');
  const body = $('#galleryBody');
  const n = state.mine.length;
  setCount(n ? `${n} ${n === 1 ? 'photo' : 'photos'} by you. Only you can see these.` : '');
  if (!n) {
    body.replaceChildren(el('div', { class: 'empty' },
      el('h3', { text: 'No photos yet' }),
      el('p', { text: 'Tap "Add photos" to upload. Your photos show up here straight away.' })));
    return;
  }
  await ensureUrls(state.mine.map(p => p.thumb_path));
  if (state.tab !== 'mine') return;
  const grid = el('div', { class: 'masonry' });
  state.mine.forEach((p, i) => grid.append(shot(p, state.mine, i, { pending: p.status !== 'approved' })));
  body.replaceChildren(grid);
}

async function loadGallery(reset = true) {
  const g = state.gallery;
  const id = state.tab;
  if (id === 'mine' || !ev(id)) return;
  if (reset) { g.items = []; g.done = false; g.loading = false; }
  if (g.loading) return;
  g.loading = true;
  try {
    const rows = await state.api.developed(id, g.items.length);
    if (id !== state.tab) return;
    g.items.push(...rows);
    g.done = rows.length < PAGE;
    await ensureUrls(rows.map(p => p.thumb_path));
  } catch (err) {
    console.error(err); toast("Couldn't load photos. Check your connection and reload the page.");
  } finally { g.loading = false; }
  if (id === state.tab) renderGallery();
}

function countdown(target) {
  const ms = Math.max(0, target - now());
  const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5), m = Math.ceil(ms / 6e4);
  if (d >= 1) return [d, d === 1 ? 'day' : 'days'];
  if (h >= 1) return [h, h === 1 ? 'hour' : 'hours'];
  return [Math.max(1, m), m === 1 ? 'minute' : 'minutes'];
}

async function renderGallery() {
  if (!onAlbum() || state.tab === 'mine') return;
  const body = $('#galleryBody');
  const e = ev(state.tab);
  const g = state.gallery;
  const dark = !g.items.length && !isRevealed(e);
  $('#album').classList.toggle('is-dark', dark);

  if (dark) {
    setCount(`Opens ${fmtReveal(e.reveal)}`);
    const mineHere = state.mine.filter(p => p.event_id === e.id).slice(0, 3);
    await ensureUrls(mineHere.map(p => p.thumb_path));
    const [num, unit] = countdown(e.reveal);
    body.replaceChildren(el('div', { class: 'reveal' },
      hourglass(),
      el('p', { class: 'reveal-label', text: 'Photos reveal in' }),
      el('p', { class: 'reveal-num', text: String(num).padStart(2, '0') }),
      el('p', { class: 'reveal-unit', text: unit }),
      mineHere.length ? el('div', { class: 'fan', 'aria-hidden': 'true' },
        mineHere.map(p => el('img', { src: state.urls.get(p.thumb_path) || '', alt: '' }))) : null,
      el('p', { class: 'reveal-note', text: mineHere.length
        ? `Your ${e.name} photos are waiting with everyone else's. The album opens on ${fmtReveal(e.reveal)}.`
        : `The ${e.name} album opens on ${fmtReveal(e.reveal)}, once Nehaz & Ashna have picked their favourites.` })));
    return;
  }
  if (!g.items.length) {
    setCount('0 photos');
    body.replaceChildren(el('div', { class: 'empty' },
      el('h3', { text: 'Coming soon' }),
      el('p', { text: `Nehaz & Ashna are still picking the ${e.name} photos. Check back soon.` })));
    return;
  }
  setCount(`${g.items.length}${g.done ? '' : '+'} photos`);
  const grid = el('div', { class: 'masonry' });
  g.items.forEach((p, i) => grid.append(shot(p, g.items, i)));
  const kids = [grid];
  if (!g.done) kids.push(el('div', { class: 'more' }, el('button', { type: 'button', class: 'btn btn-outline', text: 'Show more photos', onclick: () => loadGallery(false) })));
  body.replaceChildren(...kids);
}

function hourglass() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9');
  svg.append(path);
  return svg;
}

/* =====================================================================
   Uploading
   ===================================================================== */
const queue = [];
let active = 0;
let batch = [];

// In the album, "Add photos" adds to the event tab being viewed.
const fabEvent = () => ev(state.tab) || ev(state.eventId);

function renderFab() {
  const e = fabEvent(); if (!e) return;
  $('#fabLabel').textContent = `Add to ${e.name}`;
  $('.fab').classList.toggle('is-closed', !isOpen(e));
  $('#pickInput2').disabled = !isOpen(e);
}

function handleFiles(fileList, target) {
  const files = [...fileList].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name));
  if (!files.length) return;
  if (!state.name) { state.pendingFiles = files; state.pendingTarget = target; openNameDialog(); return; }
  const e = target || ev(state.eventId);
  if (!isOpen(e)) { toast(`Uploads for the ${e.name} open on ${fmtDay(e.opens)}.`); return; }
  if (files.length > MAX_PER_BATCH) toast(`Uploading the first ${MAX_PER_BATCH}. Add the rest after.`);
  if (onAlbum()) location.hash = '#'; // show progress on the home screen
  for (const f of files.slice(0, MAX_PER_BATCH)) queue.push({ file: f, eventId: e.id, li: uploadRow() });
  pump();
}

function uploadRow() {
  const li = el('li', { class: 'upload' },
    el('span', { class: 'u-thumb' }),
    el('div', {}, el('span', { class: 'u-label', text: 'Waiting…' }), el('div', { class: 'u-bar' }, el('i'))));
  $('#uploads').append(li);
  return li;
}
function setRow(li, label, pct, cls) {
  li.querySelector('.u-label').textContent = label;
  li.querySelector('.u-bar i').style.width = `${pct}%`;
  if (cls) li.classList.add(cls);
}

function pump() {
  while (active < 2 && queue.length) {
    const item = queue.shift(); active++;
    processItem(item).finally(() => {
      active--; pump();
      if (!active && !queue.length && batch.length) { showPile(batch); batch = []; }
    });
  }
}

async function processItem({ file, eventId, li }) {
  try {
    setRow(li, 'Getting it ready…', 15);
    const full = await resize(file, FULL_MAX, FULL_Q);
    const thumb = await resize(full.blob, THUMB_MAX, THUMB_Q);
    const preview = URL.createObjectURL(thumb.blob);
    li.querySelector('.u-thumb').style.backgroundImage = `url("${preview}")`;
    setRow(li, 'Uploading…', 55);
    const photo = await state.api.upload({ eventId, name: state.name, full, thumb });
    state.urls.set(photo.thumb_path, preview);
    state.mine.unshift(photo);
    batch.push(photo);
    setRow(li, 'Uploaded', 100, 'done');
    renderCamera();
    setTimeout(() => li.remove(), 1200);
  } catch (err) {
    console.error(err);
    setRow(li, "Didn't upload. Tap to try again", 100, 'error');
    li.addEventListener('click', () => {
      li.classList.remove('error');
      queue.push({ file, eventId, li }); pump();
    }, { once: true });
  }
}

function showPile(photos) {
  const d = $('#stackDialog');
  const e = ev(photos[0].event_id);
  const pile = $('#pile'); pile.replaceChildren();
  photos.slice(-4).forEach((p, i, arr) => {
    const img = el('img', { src: state.urls.get(p.thumb_path) || '', alt: '' });
    img.style.setProperty('--r', `${[-7, 5, -3, 2][i % 4]}deg`);
    img.style.animationDelay = `${i * 0.18}s`;
    pile.append(img);
    if (i === arr.length - 1) img.alt = `Your latest photo`;
  });
  const n = photos.length;
  $('#stackTitle').textContent = n === 1 ? 'Photo added' : `${n} photos added`;
  $('#stackText').textContent = isRevealed(e)
    ? `Everyone will see them in the ${e.name} album as soon as Nehaz & Ashna approve them.`
    : `Everyone sees the ${e.name} album on ${fmtReveal(e.reveal)}. Until then, only you can see them.`;
  if (!d.open) d.showModal();
}
$('#stackDone').addEventListener('click', () => $('#stackDialog').close());
$('#stackMine').addEventListener('click', () => { $('#stackDialog').close(); state.tab = 'mine'; location.hash = '#album-mine'; });

/* =====================================================================
   Name dialog
   ===================================================================== */
function openNameDialog() {
  $('#nameInput').value = state.name;
  $('#nameDialog').showModal();
  setTimeout(() => $('#nameInput').focus(), 50);
}
$('#nameForm').addEventListener('submit', e => {
  const v = $('#nameInput').value.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!v) { e.preventDefault(); return; }
  state.name = v; store.set('dc_name', v);
  renderCamera();
  if (state.pendingFiles) { const f = state.pendingFiles, t = state.pendingTarget; state.pendingFiles = null; state.pendingTarget = null; setTimeout(() => handleFiles(f, t), 0); }
});
$('#nameDialog').addEventListener('cancel', () => { state.pendingFiles = null; });
$('#changeName').addEventListener('click', openNameDialog);

/* =====================================================================
   Viewer + delete
   ===================================================================== */
const viewer = { list: [], index: 0 };

async function openViewer(list, index) {
  viewer.list = list; viewer.index = index;
  const d = $('#viewer');
  if (!d.open) d.showModal();
  await showViewerPhoto();
}
async function showViewerPhoto() {
  const p = viewer.list[viewer.index];
  if (!p) { $('#viewer').close(); return; }
  const img = $('#viewerImg');
  img.src = state.urls.get(p.thumb_path) || '';
  img.alt = `Photo by ${p.uploader_name}`;
  $('#viewerCaption').replaceChildren(el('strong', { text: p.uploader_name }), ` at the ${ev(p.event_id).name}`);
  $('#viewerPrev').hidden = viewer.index === 0;
  $('#viewerNext').hidden = viewer.index >= viewer.list.length - 1;
  $('#viewerDelete').hidden = p.uploader_id !== state.api.uid;
  $('#viewerSave').removeAttribute('href');
  try {
    await ensureUrls([p.path]);
    if (viewer.list[viewer.index] === p) img.src = state.urls.get(p.path);
    const href = await state.api.downloadUrl(p);
    if (viewer.list[viewer.index] === p) $('#viewerSave').href = href;
  } catch (err) { console.error(err); }
}
function step(d) {
  const n = viewer.index + d;
  if (n < 0 || n >= viewer.list.length) return;
  viewer.index = n; showViewerPhoto();
}
$('#viewerPrev').addEventListener('click', () => step(-1));
$('#viewerNext').addEventListener('click', () => step(1));
$('#viewerClose').addEventListener('click', () => $('#viewer').close());
$('#viewer').addEventListener('keydown', e => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
let touchX = null;
$('#viewer').addEventListener('touchstart', e => { touchX = e.touches[0].clientX; }, { passive: true });
$('#viewer').addEventListener('touchend', e => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX; touchX = null;
  if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
});

$('#viewerDelete').addEventListener('click', () => {
  const c = $('#confirmDialog');
  c.returnValue = '';
  c.showModal();
});
$('#confirmDialog').addEventListener('close', async () => {
  if ($('#confirmDialog').returnValue !== 'delete') return;
  const p = viewer.list[viewer.index];
  if (!p) return;
  const btn = $('#viewerDelete'); btn.disabled = true;
  try {
    await state.api.remove(p);
    state.mine = state.mine.filter(x => x.id !== p.id);
    state.gallery.items = state.gallery.items.filter(x => x.id !== p.id);
    $('#viewer').close();
    renderCamera(); renderMine(); renderGallery();
    toast('Photo deleted');
  } catch (err) {
    console.error(err); toast("Couldn't delete the photo. Check your connection and try again.");
  } finally { btn.disabled = false; }
});

/* =====================================================================
   Boot
   ===================================================================== */
document.querySelectorAll('[data-upload]').forEach(b => b.addEventListener('click', () => {
  const e = b.classList.contains('fab') ? fabEvent() : ev(state.eventId);
  if (e && !isOpen(e)) toast(`Uploads for the ${e.name} open on ${fmtDay(e.opens)}.`);
}));
$('#shootInput').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
$('#pickInput').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
$('#pickInput2').addEventListener('change', e => { handleFiles(e.target.files, fabEvent()); e.target.value = ''; });

async function boot() {
  $('#demoNote').hidden = !DEMO;
  // Optional cover photo: hide it quietly if cover.jpg isn't uploaded.
  document.querySelectorAll('.cover-img').forEach(img => {
    if (img.complete && !img.naturalWidth) img.remove();
    else img.addEventListener('error', () => img.remove());
  });
  try {
    state.api = DEMO ? demoApi() : await supabaseApi();
    state.events = (await state.api.events()).map(e => ({ ...e, opens: new Date(e.uploads_open_at), reveal: new Date(e.reveal_at) }));
  } catch (err) {
    console.error(err);
    const detail = (err && (err.message || err.error_description || err.code)) || String(err);
    $('.panel').replaceChildren(el('div', { class: 'fatal' },
      el('p', { text: "The photo album couldn't load. Check your connection and reload the page." }),
      el('p', { class: 'fatal-detail', text: `Details: ${detail}` })));
    return;
  }
  pickDefaultEvent();
  renderEventTabs();
  renderCamera();
  try { state.mine = await state.api.mine(); } catch (err) { console.error(err); }
  renderCamera();
  route();

  // Keep countdowns fresh; reload the album when an event is revealed.
  let lastRevealed = state.events.filter(isRevealed).length;
  setInterval(() => {
    renderCamera();
    const r = state.events.filter(isRevealed).length;
    if (r !== lastRevealed) { lastRevealed = r; if (onAlbum()) showTab(state.tab, false); }
    else if (onAlbum() && state.tab !== 'mine' && !state.gallery.items.length) renderGallery();
  }, 30000);
}
boot();
