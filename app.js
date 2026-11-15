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
const fmtShort = d => new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' }).format(d);

const state = {
  api: null,
  events: [],
  eventId: null,          // event the guest is shooting for
  galleryId: null,        // event shown in "Developed"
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
    { id: 'sanchak', name: 'Sanchak', name_ur: 'سانچق', venue: 'Crown Banjara Banquet', event_date: '2026-12-19', uploads_open_at: '2026-12-19T00:00:00+05:30', reveal_at: '2026-12-21T00:00:00+05:30', sort: 1 },
    { id: 'nikah', name: 'Nikah', name_ur: 'نکاح', venue: 'Metro Convention', event_date: '2026-12-21', uploads_open_at: '2026-12-21T00:00:00+05:30', reveal_at: '2026-12-23T00:00:00+05:30', sort: 2 },
    { id: 'walima', name: 'Walima', name_ur: 'ولیمہ', venue: 'Metro Convention', event_date: '2026-12-23', uploads_open_at: '2026-12-23T00:00:00+05:30', reveal_at: '2026-12-24T00:00:00+05:30', sort: 3 },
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
   Rendering
   ===================================================================== */
function pickDefaultEvent() {
  const wanted = ev(params.get('e'));
  const open = state.events.filter(isOpen);
  state.eventId = (wanted && isOpen(wanted)) ? wanted.id : (open.at(-1) || state.events[0]).id;
  if (wanted && !isOpen(wanted)) state.eventId = wanted.id; // show "opens on…" for that event
  const revealed = state.events.filter(isRevealed);
  state.galleryId = (revealed.at(-1) || state.events[0]).id;
}

function renderEventTabs() {
  const nav = $('#eventTabs'); nav.replaceChildren();
  for (const e of state.events) {
    nav.append(el('button', {
      type: 'button', class: 'event-tab', 'aria-pressed': String(e.id === state.eventId),
      onclick: () => { state.eventId = e.id; renderEventTabs(); renderCamera(); },
    }, el('span', { class: 't-name', text: e.name }), el('span', { class: 't-date', text: fmtShort(e.opens) })));
  }
}

function renderCamera() {
  const e = ev(state.eventId);
  const mineHere = state.mine.filter(p => p.event_id === e.id);
  $('#counterDigits').textContent = String(mineHere.length).padStart(2, '0');
  $('#camLabelMeta').textContent = `${e.name} · ${fmtShort(e.opens)}`;
  const status = $('#cameraStatus');
  const open = isOpen(e);
  for (const id of ['#shootLabel', '#pickLabel']) $(id).classList.toggle('is-disabled', !open);
  $('#shootInput').disabled = $('#pickInput').disabled = !open;

  if (!open) {
    status.innerHTML = '';
    status.append('The ', el('strong', { text: e.name }), ` camera opens on ${fmtDay(e.opens)} — in ${until(e.opens)}.`);
  } else if (isRevealed(e)) {
    status.innerHTML = '';
    status.append(el('strong', { text: `${e.name} photos have developed.` }), ' You can still add more — they appear once approved.');
  } else if (mineHere.length) {
    status.innerHTML = '';
    status.append(el('strong', { text: `${mineHere.length} ${mineHere.length === 1 ? 'photo' : 'photos'} developing.` }), ` Everyone sees them on ${fmtDay(e.reveal)}.`);
  } else {
    status.textContent = `${e.name} at ${e.venue}. Photos develop on ${fmtDay(e.reveal)}.`;
  }

  const hasName = !!state.name;
  $('#shootingAs').hidden = !hasName;
  $('#shootingName').textContent = state.name;
}

function tile(photo, list, index, { chip } = {}) {
  const img = el('img', { alt: `Photo by ${photo.uploader_name}`, loading: 'lazy', decoding: 'async' });
  const u = state.urls.get(photo.thumb_path);
  if (u) img.src = u;
  return el('button', { type: 'button', class: 'tile', onclick: () => openViewer(list, index) },
    img, chip ? el('span', { class: 'chip', text: chip }) : null);
}

async function renderMine() {
  const body = $('#mineBody');
  if (!state.mine.length) {
    body.replaceChildren(el('div', { class: 'empty' }, el('p', { text: 'Your photos will appear here as soon as you take them.' })));
    return;
  }
  await ensureUrls(state.mine.map(p => p.thumb_path));
  const grid = el('div', { class: 'grid' });
  state.mine.forEach((p, i) => {
    const e = ev(p.event_id);
    grid.append(tile(p, state.mine, i, { chip: isRevealed(e) ? e.name : 'Developing' }));
  });
  body.replaceChildren(grid);
}

function renderGalleryTabs() {
  const nav = $('#galleryTabs'); nav.replaceChildren();
  for (const e of state.events) {
    nav.append(el('button', {
      type: 'button', class: 'mini-tab', 'aria-pressed': String(e.id === state.galleryId),
      onclick: () => { if (state.galleryId !== e.id) { state.galleryId = e.id; renderGalleryTabs(); loadGallery(true); } },
    }, e.name, isRevealed(e) ? null : el('span', { class: 'lock', 'aria-label': 'locked', text: '🔒' })));
  }
}

async function loadGallery(reset = true) {
  const g = state.gallery;
  if (g.loading) return;
  if (reset) { g.items = []; g.done = false; }
  g.loading = true;
  const id = state.galleryId;
  try {
    const rows = await state.api.developed(id, g.items.length);
    if (id !== state.galleryId) return;
    g.items.push(...rows);
    g.done = rows.length < PAGE;
    await ensureUrls(rows.map(p => p.thumb_path));
  } catch (err) {
    console.error(err); toast('Could not load photos. Pull to refresh and try again.');
  } finally { g.loading = false; }
  renderGallery();
}

function renderGallery() {
  const body = $('#galleryBody');
  const e = ev(state.galleryId);
  const g = state.gallery;
  if (!g.items.length) {
    if (!isRevealed(e)) {
      body.replaceChildren(el('div', { class: 'locked' },
        el('div', { class: 'film', 'aria-hidden': 'true', text: '🎞️' }),
        el('p', { class: 'big', text: `${e.name} photos are developing` }),
        el('p', { text: `They'll be ready on ${fmtDay(e.reveal)}. Come back then!` }),
        el('p', { class: 'count', text: `Ready in ${until(e.reveal)}` })));
    } else {
      body.replaceChildren(el('div', { class: 'empty' }, el('p', { text: `No ${e.name} photos here yet — Nehaz & Ashna are still choosing. Check back soon.` })));
    }
    return;
  }
  const grid = el('div', { class: 'grid' });
  g.items.forEach((p, i) => grid.append(tile(p, g.items, i)));
  const kids = [grid];
  if (!g.done) kids.push(el('div', { class: 'more' }, el('button', { type: 'button', class: 'btn btn-ghost', text: 'Show more', onclick: () => loadGallery(false) })));
  body.replaceChildren(...kids);
}

/* =====================================================================
   Uploading
   ===================================================================== */
const queue = [];
let active = 0;

function handleFiles(fileList) {
  const files = [...fileList].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name));
  if (!files.length) return;
  if (!state.name) { state.pendingFiles = files; openNameDialog(); return; }
  const e = ev(state.eventId);
  if (!isOpen(e)) { toast(`The ${e.name} camera isn't open yet.`); return; }
  if (files.length > MAX_PER_BATCH) toast(`Uploading the first ${MAX_PER_BATCH} — add the rest after.`);
  const cam = $('.camera'); cam.classList.add('flash'); setTimeout(() => cam.classList.remove('flash'), 180);
  for (const f of files.slice(0, MAX_PER_BATCH)) {
    const item = { file: f, eventId: e.id, li: uploadRow() };
    queue.push(item);
  }
  pump();
}

function uploadRow() {
  const li = el('li', { class: 'upload' },
    el('span', { class: 'u-thumb' }),
    el('div', {}, el('div', { class: 'u-text' }, el('span', { class: 'u-label', text: 'Waiting…' }), el('span', { class: 'u-pct' })),
      el('div', { class: 'u-bar' }, el('i'))));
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
    processItem(item).finally(() => { active--; pump(); });
  }
}

async function processItem({ file, eventId, li }) {
  try {
    setRow(li, 'Preparing…', 15);
    const full = await resize(file, FULL_MAX, FULL_Q);
    const thumb = await resize(full.blob, THUMB_MAX, THUMB_Q);
    const preview = URL.createObjectURL(thumb.blob);
    li.querySelector('.u-thumb').style.backgroundImage = `url("${preview}")`;
    setRow(li, 'Uploading…', 55);
    const photo = await state.api.upload({ eventId, name: state.name, full, thumb });
    state.urls.set(photo.thumb_path, preview);
    state.mine.unshift(photo);
    setRow(li, 'Saved ✓', 100, 'done');
    renderCamera(); renderMine();
    setTimeout(() => li.remove(), 2500);
  } catch (err) {
    console.error(err);
    setRow(li, 'Upload failed — tap to retry', 100, 'error');
    li.style.cursor = 'pointer';
    li.addEventListener('click', () => {
      li.classList.remove('error'); li.style.cursor = '';
      queue.push({ file, eventId, li }); pump();
    }, { once: true });
  }
}

/* =====================================================================
   Name dialog
   ===================================================================== */
function openNameDialog() {
  const d = $('#nameDialog');
  $('#nameInput').value = state.name;
  d.showModal();
  setTimeout(() => $('#nameInput').focus(), 50);
}
$('#nameForm').addEventListener('submit', ev => {
  const v = $('#nameInput').value.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!v) { ev.preventDefault(); return; }
  state.name = v; store.set('dc_name', v);
  renderCamera();
  if (state.pendingFiles) { const f = state.pendingFiles; state.pendingFiles = null; setTimeout(() => handleFiles(f), 0); }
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
  const cap = $('#viewerCaption'); cap.replaceChildren(el('strong', { text: p.uploader_name }), ` · ${ev(p.event_id).name}`);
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
    console.error(err); toast('Could not delete. Please try again.');
  } finally { btn.disabled = false; }
});

/* =====================================================================
   Boot
   ===================================================================== */
$('#shootInput').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
$('#pickInput').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });

async function boot() {
  $('#demoNote').hidden = !DEMO;
  try {
    state.api = DEMO ? demoApi() : await supabaseApi();
    state.events = (await state.api.events()).map(e => ({ ...e, opens: new Date(e.uploads_open_at), reveal: new Date(e.reveal_at) }));
  } catch (err) {
    console.error(err);
    const detail = (err && (err.message || err.error_description || err.code)) || String(err);
    $('main').replaceChildren(el('div', { class: 'fatal' },
      el('p', { text: 'The camera could not start. Please check your connection and reload.' }),
      el('p', { class: 'fatal-detail', text: `Details: ${detail}` })));
    return;
  }
  pickDefaultEvent();
  renderEventTabs();
  renderCamera();
  renderGalleryTabs();
  try { state.mine = await state.api.mine(); } catch (err) { console.error(err); }
  renderCamera();
  await renderMine();
  await loadGallery(true);

  // Keep countdowns fresh; re-check the gallery when an event develops.
  let lastRevealed = state.events.filter(isRevealed).length;
  setInterval(() => {
    renderCamera();
    const r = state.events.filter(isRevealed).length;
    if (r !== lastRevealed) { lastRevealed = r; renderGalleryTabs(); renderMine(); loadGallery(true); }
    else if (!state.gallery.items.length) renderGallery();
  }, 30000);
}
boot();
