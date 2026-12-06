// QuickLog: records (one per class/room), items inside them, WhatsApp message out.
{
const T = window.QL_T;
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => (o[k] == null ? '' : o[k]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => ymd(new Date());
const fmtDate = s => { const p = (s || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : (s || ''); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clone = o => JSON.parse(JSON.stringify(o));

const REC = ['floor', 'dept', 'room', 'date'];
const ITEM = ['type', 'maker', 'model', 'serial', 'pn', 'warranty', 'owner', 'stUser', 'stBranch', 'stClass', 'notes'];
const XL = ['type', 'maker', 'model', 'serial', 'pn', 'warranty', 'floor', 'dept', 'room', 'owner', 'date', 'stUser', 'stBranch', 'stClass', 'notes'];
const WIDE = new Set(['type', 'serial', 'owner', 'stClass', 'notes']);
const SCAN = new Set(['model', 'serial', 'pn', 'warranty', 'stUser', 'stBranch', 'stClass']);
const CAPS = new Set(['serial', 'pn']);
const STICK = new Set(['stUser', 'stBranch', 'stClass']);
const SIMILAR = ['type', 'maker', 'model', 'pn', 'warranty', 'owner'];
const OMITTABLE = ['pn', 'warranty', 'owner', 'stUser', 'stBranch', 'stClass']; // a batch can leave these out
const TYPES = ['desktop', 'laptop', 'monitor', 'projector', 'board', 'printer', 'tablet', 'network', 'other'];
const MAKERS = ['Dell', 'HP', 'Lenovo', 'Acer', 'Asus', 'Apple', 'Microsoft', 'Samsung', 'LG', 'Epson', 'BenQ', 'Optoma', 'ViewSonic', 'Promethean', 'Canon', 'Brother', 'Cisco', 'Ubiquiti'];
const LISTS = { maker: 'dl-maker', model: 'dl-model', owner: 'dl-owner', dept: 'dl-dept' };
const CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
// The iPhone's Live Text mark: on an iPhone outside Claude the field buttons open the label sheet's Scan Text box, not the camera.
const LIVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M8 10h8M8 14h5"/></svg>';
const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';
const NOTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H10l-6 4z"/></svg>';
const COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/></svg>';
const KEY = 'quicklog.v2';

// A batch is an item with units: several identical items, the shared details once and a serial (and an optional note) for each.
const isBatch = it => !!it && Array.isArray(it.units);
const unitsOf = it => (isBatch(it) ? it.units : []);
const total = r => r.items.reduce((n, it) => n + Math.max(1, unitsOf(it).length), 0); // what the record counts: every unit

// ---------- state: localStorage always, the viewer's private db when available ----------
// carry: what "Save and add another" brings to the next item (the owner, the device details), kept between visits.
const S = { lang: '', recs: {}, gone: {}, recent: {}, carry: {} };
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
['recs', 'gone', 'recent', 'carry'].forEach(k => { if (!S[k] || typeof S[k] !== 'object') S[k] = {}; });
let lang = T[S.lang] ? S.lang : 'he';
const L = () => T[lang];
const saveLocal = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

let col = null, remoteErr = false;
const writing = {}, dirty = {}, timers = {}, retried = {};
function persist(id) {
  saveLocal();
  if (!col) return;
  clearTimeout(timers[id]);
  timers[id] = setTimeout(() => flush(id), 700);
}
async function flush(id) {
  if (!col) return;
  if (writing[id]) { dirty[id] = true; return; }
  writing[id] = true;
  try {
    const r = S.recs[id], ref = col.doc(id);
    if (r) { const body = clone(r); delete body._synced; await ref.set(body); if (S.recs[id]) S.recs[id]._synced = true; }
    else await ref.delete();
    remoteErr = false; retried[id] = 0; saveLocal();
  } catch (e) {
    remoteErr = true;
    if (e && e.code === 'unavailable' && !retried[id]) { retried[id] = 1; setTimeout(() => flush(id), 1200 + Math.random() * 1500); }
  }
  writing[id] = false; renderStore();
  if (dirty[id]) { dirty[id] = false; flush(id); }
}
function onRemote(snap) {
  let changed = false;
  const seen = new Set();
  snap.docs.forEach(d => {
    if (!/^r[a-z0-9]+$/.test(d.id)) return;
    seen.add(d.id);
    if (S.gone[d.id]) { persist(d.id); return; }
    const rem = d.data() || {}, loc = S.recs[d.id];
    if (!loc || (rem.updatedAt || 0) > (loc.updatedAt || 0)) {
      const r = clone(rem); r._synced = true;
      if (!Array.isArray(r.items)) r.items = [];
      S.recs[d.id] = r; changed = true;
    } else if (!loc._synced) loc._synced = true;
  });
  if (!snap.metadata.fromCache) {
    Object.keys(S.recs).forEach(id => {
      if (seen.has(id)) return;
      if (S.recs[id]._synced) { delete S.recs[id]; changed = true; }
      else persist(id);
    });
  }
  saveLocal();
  if (changed) renderAll();
}
(async () => {
  try {
    if (!window.claude || !window.claude.use) return renderStore();
    const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
    const me = user ? await user.id() : null;
    if (!db || !me) return renderStore();
    col = db.collection('data/users/' + me);
    renderStore();
    col.onSnapshot(s => { onRemote(s); renderStore(); }, () => { col = null; remoteErr = true; renderStore(); });
  } catch (e) { col = null; renderStore(); }
})();
function renderStore() { $('storeNote').textContent = col ? (remoteErr ? L().storeErr : L().storeDb) : L().storeLocal; }

const touch = r => { r.updatedAt = Date.now(); };
function remember(o) {
  ['maker', 'model', 'owner', 'dept'].forEach(k => {
    const v = o[k]; if (!v) return;
    S.recent[k] = [v].concat((S.recent[k] || []).filter(x => x !== v)).slice(0, 20);
  });
  renderLists();
}
function renderLists() {
  Object.keys(LISTS).forEach(k => {
    const vals = (S.recent[k] || []).concat(k === 'maker' ? MAKERS : []);
    $(LISTS[k]).innerHTML = [...new Set(vals)].map(v => '<option value="' + esc(v) + '">').join('');
  });
}

// ---------- fields ----------
function fieldHTML(pfx, k) {
  const l = L(), id = pfx + k, ph = STICK.has(k) ? l.ph.sticker : (l.ph[k] || '');
  const ctl = k === 'notes'
    ? '<textarea id="' + id + '" data-k="' + k + '" rows="2" dir="auto" placeholder="' + esc(ph) + '"></textarea>'
    : '<input id="' + id + '" data-k="' + k + '" type="' + (k === 'date' ? 'date' : 'text') + '" dir="auto"' + (LISTS[k] ? ' list="' + LISTS[k] + '"' : '')
      + (CAPS.has(k) ? ' class="caps" autocapitalize="characters" autocorrect="off" spellcheck="false"' : '') + ' placeholder="' + esc(ph) + '" enterkeyhint="next">';
  const scan = pfx === 'i-' && SCAN.has(k) ? '<button type="button" class="scan" data-scan="' + k + '" aria-label="' + esc(l.scanTitle + ': ' + l.f[k]) + '">' + (TXT_FIRST ? LIVE : CAM) + '</button>' : '';
  const opts = k === 'type' ? TYPES.map(t => l.types[t]) : STICK.has(k) ? [l.yes, l.no, l.na] : k === 'owner' ? [l.na] : null;
  const chips = pfx === 'i-' && opts ? '<div class="chips">' + opts.map(v => '<button type="button" class="chip" data-set="' + k + '" data-v="' + esc(v) + '" aria-pressed="false">' + esc(v) + '</button>').join('') + '</div>' : '';
  const dup = k === 'serial' && pfx === 'i-' ? '<p class="small" id="dupnote" style="color:var(--err)" hidden></p>' : '';
  return '<div class="fld' + (pfx === 'i-' && WIDE.has(k) ? ' full' : '') + '"><label for="' + id + '">' + esc(l.f[k]) + '</label><div class="ctl">' + ctl + scan + '</div>' + chips + dup + '</div>';
}
function buildGrid(gridId, pfx, keys) {
  const keep = {}; keys.forEach(k => { const el = $(pfx + k); if (el) keep[k] = el.value; });
  $(gridId).innerHTML = keys.map(k => fieldHTML(pfx, k)).join('');
  keys.forEach(k => { if (keep[k] != null) $(pfx + k).value = keep[k]; });
}
function syncChips() {
  document.querySelectorAll('#i-grid .chip').forEach(c => c.setAttribute('aria-pressed', String($('i-' + c.dataset.set).value.trim() === c.dataset.v)));
}
document.addEventListener('keydown', e => {
  const t = e.target;
  if (e.key !== 'Enter' || t.tagName !== 'INPUT' || !t.dataset.k) return;
  e.preventDefault();
  const box = t.closest('form') || t.closest('.card') || document, all = [...box.querySelectorAll('[data-k]')].filter(el => !el.closest('[hidden]')), next = all[all.indexOf(t) + 1];
  if (next) next.focus(); else t.blur();
});

// ---------- routing ----------
const curId = () => { const m = location.hash.match(/^#rec-(r[a-z0-9]+)$/); return m && S.recs[m[1]] ? m[1] : null; };
const cur = () => S.recs[curId()] || null;
const go = h => { if (location.hash !== h) location.hash = h; else renderAll(); };
window.addEventListener('hashchange', renderAll);
$('back').addEventListener('click', () => go(''));

function renderAll() {
  const r = cur();
  $('v-home').hidden = !!r; $('v-rec').hidden = !r; $('back').hidden = !r; $('bar').hidden = !r;
  if (r) renderRec(r); else renderHome();
  renderStore();
  if ($('sd').open) { if (r) openSend(); else $('sd').close(); } // an open message sheet shows the record as it is now (after an Undo or a sync)
}
function locLine(r) {
  const l = L();
  return ['floor', 'dept', 'room'].filter(k => r[k]).map(k => l.f[k] + ' ' + r[k]).concat(r.date ? [fmtDate(r.date)] : []).join(' · ');
}
const countTxt = n => n === 1 ? L().item1 : fmt(L().itemsN, { n });
function renderHome() {
  const l = L(), list = Object.values(S.recs).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  $('recn').textContent = list.length ? String(list.length) : '';
  $('reclist').innerHTML = list.length ? list.map(r => '<li class="rec"><button type="button" data-open="' + r.id + '"><b>' + esc(r.name || l.unnamed)
    + (r.sentAt ? '<span class="badge">' + esc(l.sent) + '</span>' : '') + '</b><span class="meta">' + esc(locLine(r)) + '</span></button><span class="n">'
    + esc(countTxt(total(r))) + '</span></li>').join('') : '<li class="empty">' + esc(l.emptyRecs) + '</li>';
  if (!$('n-date').value) $('n-date').value = today();
}
const itemTitle = it => {
  const mk = it.maker && it.model && it.model.toLowerCase().startsWith(it.maker.toLowerCase()) ? '' : it.maker;
  return [it.type, [mk, it.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
};
function renderRec(r) {
  const l = L();
  ['name'].concat(REC).forEach(k => { const el = $('r-' + k); if (document.activeElement !== el) el.value = r[k] || ''; });
  $('itemn').textContent = r.items.length ? countTxt(total(r)) : '';
  const sub = it => isBatch(it) ? (it.units.length ? fmt(l.batchOf, { n: it.units.length }) : l.batchEmpty) : (it.serial || l.noSerial);
  const ok = it => isBatch(it) ? it.units.length : it.serial;
  $('items').innerHTML = r.items.length ? r.items.map((it, i) => '<li class="it"><span class="no">' + (i + 1) + '</span><button type="button" data-edit="' + it.id + '"><b>'
    + esc(itemTitle(it) || fmt(l.itemN, { n: i + 1 })) + '</b><span class="sn' + (ok(it) ? '' : ' warn') + '"><bdi>' + esc(sub(it)) + '</bdi></span></button>'
    + '<button type="button" class="ib" data-del="' + it.id + '" aria-label="' + esc(l.del + ' ' + (i + 1)) + '">' + TRASH + '</button></li>').join('')
    : '<li class="empty">' + esc(l.noItems) + '</li>';
  $('addSim').disabled = !r.items.length;
}

// ---------- home: new record ----------
$('newrec').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('n-name').value.trim();
  if (!name) { toast(L().needName); $('n-name').focus(); return; }
  const r = { id: 'r' + uid(), name, items: [], createdAt: Date.now() };
  REC.forEach(k => { r[k] = $('n-' + k).value.trim(); });
  if (!r.date) r.date = today();
  touch(r); S.recs[r.id] = r; remember(r); persist(r.id);
  $('n-name').value = ''; $('n-room').value = '';
  go('#rec-' + r.id);
  openEditor(r.id, null, null);
});
$('reclist').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) go('#rec-' + b.dataset.open); });

// ---------- record view ----------
document.querySelectorAll('#r-name').forEach(el => el.addEventListener('input', recInput));
$('r-grid').addEventListener('input', recInput);
function recInput(e) {
  const r = cur(), k = e.target.id === 'r-name' ? 'name' : e.target.dataset.k; if (!r || !k) return;
  r[k] = e.target.value.trim(); touch(r); persist(r.id);
}
$('items').addEventListener('click', e => {
  const r = cur(); if (!r) return;
  const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
  if (ed) openEditor(r.id, ed.dataset.edit);
  if (del) {
    const i = r.items.findIndex(x => x.id === del.dataset.del); if (i < 0) return;
    const [gone] = r.items.splice(i, 1); touch(r); persist(r.id); renderRec(r);
    toast(L().itemDeleted, () => { r.items.splice(i, 0, gone); touch(r); persist(r.id); renderAll(); });
  }
});
const lastSimilar = r => { const last = r.items[r.items.length - 1]; if (!last) return null; const o = {}; SIMILAR.forEach(k => { o[k] = last[k] || ''; }); return o; };
$('add').addEventListener('click', () => { const r = cur(); if (r) openEditor(r.id, null, null); });
$('add2').addEventListener('click', () => { const r = cur(); if (r) openEditor(r.id, null, null); });
$('addSim').addEventListener('click', () => { const r = cur(); if (r) openEditor(r.id, null, lastSimilar(r)); });
$('addBatch').addEventListener('click', () => { const r = cur(); if (r) openEditor(r.id, null, null, true); });
$('delRec').addEventListener('click', () => {
  const r = cur(); if (!r) return;
  delete S.recs[r.id]; S.gone[r.id] = Date.now(); persist(r.id); go('');
  toast(L().recDeleted, () => { delete S.gone[r.id]; touch(r); S.recs[r.id] = r; persist(r.id); go('#rec-' + r.id); });
});

// ---------- item editor ----------
const ed = $('ed');
// The iPhone's own Scan Text reads a label straight into a field, no photo needed. The tip stays until it's hidden.
// tipScan, not the first tip's tipLive: that tip didn't say Scan Text is inside AutoFill, so this one shows even where it was hidden.
const IOS = /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Outside Claude nothing on the phone reads a photo well, so there the label sheet opens on its Scan Text box (scan.js).
const TXT_FIRST = IOS && !(window.claude && window.claude.use);
$('tip-live-x').addEventListener('click', () => { S.tipScan = 1; saveLocal(); $('tip-live').hidden = true; });
// edBatch: the sheet holds a batch. edUnits: its serials while editing. edOmit: fields left out of it. edRun: which opening of the sheet.
// edAuto: fields holding an automatic "Not relevant" (see pair).
let edRec = null, edItem = null, edStart = '', edBatch = false, edUnits = [], edOmit = new Set(), edRun = 0, edAuto = {};

// The owner and the class number sticker: a device has one or the other (a staff member's own laptop, or a classroom's).
// Filling in one marks the other "Not relevant", until that's typed over or a chip is tapped. Clearing the first takes it away again.
const PAIR = { owner: 'stClass', stClass: 'owner' };
const isNA = v => Object.values(T).some(t => t.na === v);
const real = (k, v) => !!v && !isNA(v) && !(k === 'stClass' && Object.values(T).some(t => t.no === v)); // "No class sticker" says nothing about an owner
const shown = k => { const el = $('i-' + k); return !!el && !el.closest('.fld').hidden; }; // a batch can leave either out
function mark(k) { // k's value decides whether the other field shows an automatic "Not relevant"
  const o = PAIR[k]; if (!o || !shown(o)) return;
  const el = $('i-' + o);
  if (real(k, shown(k) ? $('i-' + k).value.trim() : '')) { if (!el.value.trim() || edAuto[o]) { el.value = L().na; edAuto[o] = true; } }
  else if (edAuto[o]) { el.value = ''; delete edAuto[o]; }
}
const pair = k => { if (PAIR[k]) { delete edAuto[k]; mark(k); } }; // k was just set by hand
const edited = k => { pair(k); itemInput(); };
function autoNew() { // a new item's copied values: a copied "Not relevant" gives way like an automatic one, and an owner marks the class sticker
  edAuto = {};
  Object.keys(PAIR).forEach(k => { if (isNA($('i-' + k).value.trim())) edAuto[k] = true; });
  Object.keys(PAIR).forEach(mark);
}
// An automatic "Not relevant" gives way when its field is tapped to type in, and comes back if nothing is typed.
$('i-grid').addEventListener('focusin', e => { const k = e.target.dataset.k; if (edAuto[k] && isNA(e.target.value.trim())) { e.target.value = ''; syncChips(); } });
$('i-grid').addEventListener('focusout', e => { const k = e.target.dataset.k; if (edAuto[k] && !e.target.value.trim()) { e.target.value = L().na; syncChips(); } });

// What "Save and add another" brings to the next item: the owner, the device details, both or neither.
const DEV = ['type', 'maker', 'model', 'pn', 'warranty'];
function syncCarry() { ['owner', 'dev'].forEach(k => $('keep-' + k).setAttribute('aria-pressed', String(!!S.carry[k]))); }
['owner', 'dev'].forEach(k => $('keep-' + k).addEventListener('click', () => { S.carry[k] = S.carry[k] ? 0 : 1; saveLocal(); syncCarry(); }));
const carried = it => {
  const o = {};
  if (S.carry.dev) DEV.forEach(k => { o[k] = it[k] || ''; });
  if (S.carry.owner && real('owner', it.owner)) o.owner = it.owner; // a name, not "Not relevant"
  return o;
};
function openEditor(rid, iid, preset, asBatch) {
  const r = S.recs[rid]; if (!r) return;
  const l = L(), i = r.items.findIndex(x => x.id === iid), it = i >= 0 ? r.items[i] : null;
  edRec = rid; edItem = it ? it.id : null; edRun++;
  edBatch = it ? isBatch(it) : !!asBatch;
  edUnits = unitsOf(it).map(u => ({ serial: u.serial || '', note: u.note || '' }));
  edOmit = new Set(isBatch(it) ? it.omit || [] : []);
  $('ed-ctx').textContent = [r.name, locLine(r)].filter(Boolean).join(' · ');
  ITEM.forEach(k => { $('i-' + k).value = (it ? it[k] : preset && preset[k]) || ''; });
  $('u-next').value = '';
  $('ed-del').hidden = !it;
  $('tip-live').hidden = !IOS || !!S.tipScan;
  $('ed-save').textContent = it ? l.save : l.saveDone; // a new item saves, then opens the WhatsApp message
  syncMode();
  if (it) edAuto = {}; else autoNew(); // an item opened again shows what was saved
  itemInput();
  edStart = JSON.stringify(readItem());
  if (!ed.open) ed.showModal();
  ed.querySelector('.db').scrollTop = 0; ed.scrollTop = 0;
}
// One item or a batch: in a batch the serial field becomes the list of serials, and left-out fields are hidden.
function syncMode() {
  if (!edRec) return;
  const l = L(), r = S.recs[edRec], i = r ? r.items.findIndex(x => x.id === edItem) : -1, n = i >= 0 ? i + 1 : (r ? r.items.length + 1 : 1);
  $('ed-h').textContent = i >= 0 ? fmt(l.itemN, { n }) + (edBatch ? ' · ' + l.batch : '') : (edBatch ? l.newBatch : l.newItem) + ' · ' + fmt(l.itemN, { n });
  $('m-one').setAttribute('aria-pressed', String(!edBatch)); $('m-batch').setAttribute('aria-pressed', String(edBatch));
  ['b-top', 'b-units', 'ed-cam'].forEach(id => { $(id).hidden = !edBatch; });
  ['ed-keepl', 'ed-next'].forEach(id => { $(id).hidden = edBatch; });
  $('i-serial').closest('.fld').hidden = edBatch;
  $('b-omit').innerHTML = OMITTABLE.map(k => '<button type="button" class="chip omit" data-omit="' + k + '" aria-pressed="false">' + esc(l.f[k]) + '</button>').join('');
  syncOmit(); renderUnits(); syncLike();
}
function syncOmit() {
  OMITTABLE.forEach(k => { $('i-' + k).closest('.fld').hidden = edBatch && edOmit.has(k); });
  $('b-omit').querySelectorAll('[data-omit]').forEach(c => c.setAttribute('aria-pressed', String(edOmit.has(c.dataset.omit))));
}
// A new batch can start like the last one: type, maker, model, part number, warranty, owner and the fields left out.
function syncLike() {
  const lb = S.lastBatch, b = $('b-like');
  const show = !!(edBatch && !edItem && lb && SIMILAR.every(k => !$('i-' + k).value.trim()));
  b.hidden = !show;
  if (show) b.innerHTML = COPY + '<span>' + esc(fmt(L().likeLast, { t: itemTitle(lb) || lb.pn || '' })) + '</span>';
}
function setMode(batch) {
  if (batch === edBatch) return;
  if (batch) { // the serial typed so far becomes the batch's first
    const s = $('i-serial').value.trim().toUpperCase();
    edUnits = s ? [{ serial: s, note: '' }] : [];
    $('i-serial').value = '';
  } else {
    const us = readUnits();
    if (us.length > 1) { toast(L().noSplit); return; }
    $('i-serial').value = us[0] ? us[0].serial : '';
    if (us[0] && us[0].note) $('i-notes').value = [$('i-notes').value.trim(), us[0].note].filter(Boolean).join(' · ');
    edUnits = []; $('u-next').value = '';
  }
  edBatch = batch;
  syncMode(); itemInput();
}
$('m-one').addEventListener('click', () => setMode(false));
$('m-batch').addEventListener('click', () => setMode(true));
$('b-omit').addEventListener('click', e => {
  const c = e.target.closest('[data-omit]'); if (!c) return;
  const k = c.dataset.omit;
  if (edOmit.has(k)) edOmit.delete(k); else edOmit.add(k);
  syncOmit();
  if (PAIR[k]) { mark(k); mark(PAIR[k]); itemInput(); } // left out, it no longer marks the other one; back in, it does again
});
$('b-like').addEventListener('click', () => {
  const lb = S.lastBatch; if (!lb) return;
  SIMILAR.forEach(k => { $('i-' + k).value = lb[k] || ''; });
  edOmit = new Set(lb.omit || []);
  syncOmit(); autoNew(); itemInput();
});

// ---------- a batch's serials ----------
function renderUnits() {
  const l = L();
  $('u-list').innerHTML = edUnits.map((u, j) => {
    const open = u.open || u.note;
    return '<li class="unit" data-u="' + j + '"><span class="no">' + (j + 1) + '</span>'
      + '<input class="caps u-sn" value="' + esc(u.serial) + '" dir="auto" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="next" aria-label="' + esc(fmt(l.unitSerial, { n: j + 1 })) + '">'
      + '<button type="button" class="ib u-nb" aria-expanded="' + !!open + '" aria-label="' + esc(fmt(l.unitNoteA, { n: j + 1 })) + '">' + NOTE + '</button>'
      + '<button type="button" class="ib u-del" aria-label="' + esc(fmt(l.unitDel, { n: j + 1 })) + '">' + TRASH + '</button>'
      + (open ? '<input class="u-note" value="' + esc(u.note) + '" dir="auto" enterkeyhint="done" placeholder="' + esc(l.ph.unitNote) + '" aria-label="' + esc(fmt(l.unitNoteA, { n: j + 1 })) + '">' : '')
      + '</li>';
  }).join('');
  $('u-no').textContent = String(edUnits.length + 1);
  $('b-count').textContent = edUnits.length ? countTxt(edUnits.length) : '';
  markDups();
}
function markDups() { // the same serial twice in one batch: both are marked
  const ins = [...$('u-list').querySelectorAll('.u-sn')], vals = ins.map(x => x.value.trim().toUpperCase());
  ins.forEach((x, j) => { if (vals[j] && vals.indexOf(vals[j]) !== vals.lastIndexOf(vals[j])) x.setAttribute('aria-invalid', 'true'); else x.removeAttribute('aria-invalid'); });
}
// Which other item in this record already has the serial (as its own or in a batch), or -1.
const elsewhere = s => { const r = S.recs[edRec]; return r ? r.items.findIndex(x => x.id !== edItem && (x.serial === s || unitsOf(x).some(u => u.serial === s))) : -1; };
// Adds a serial to the batch. A repeat within the batch is refused; one logged in another item is added, with a warning.
function addUnit(raw) {
  const l = L(), s = String(raw || '').trim().toUpperCase();
  if (!s) return { ok: false, msg: '' };
  const j = edUnits.findIndex(u => u.serial.trim().toUpperCase() === s);
  if (j >= 0) return { ok: false, msg: fmt(l.unitDup, { n: j + 1 }) };
  edUnits.push({ serial: s, note: '' });
  if ($('u-next').value.trim().toUpperCase() === s) $('u-next').value = '';
  renderUnits();
  $('u-next').closest('.unit').scrollIntoView({ block: 'nearest' });
  const k = elsewhere(s);
  return { ok: true, warn: k >= 0, msg: fmt(l.unitAdded, { n: edUnits.length }) + (k >= 0 ? ' ' + fmt(l.dup, { n: k + 1 }) : '') };
}
// The serials as saved: in capitals, empty rows dropped, and the one still in the "next serial" box included.
function readUnits() {
  const out = edUnits.map(u => ({ serial: u.serial.trim().toUpperCase(), note: u.note.trim() })).filter(u => u.serial || u.note);
  const p = $('u-next').value.trim().toUpperCase();
  if (p && !out.some(u => u.serial === p)) out.push({ serial: p, note: '' });
  return out;
}
const typedUnit = () => { const a = addUnit($('u-next').value); if (a.msg && (!a.ok || a.warn)) toast(a.msg); };
$('u-add').addEventListener('click', typedUnit);
$('u-next').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); typedUnit(); } });
$('u-list').addEventListener('input', e => {
  const li = e.target.closest('[data-u]'), u = li && edUnits[+li.dataset.u]; if (!u) return;
  if (e.target.classList.contains('u-sn')) { u.serial = e.target.value; markDups(); } else if (e.target.classList.contains('u-note')) u.note = e.target.value;
});
$('u-list').addEventListener('keydown', e => {
  const t = e.target; if (e.key !== 'Enter' || t.tagName !== 'INPUT') return;
  e.preventDefault();
  if (!t.classList.contains('u-sn')) { t.blur(); return; }
  const nx = t.closest('[data-u]').nextElementSibling;
  (nx ? nx.querySelector('.u-sn') : $('u-next')).focus();
});
$('u-list').addEventListener('click', e => {
  const li = e.target.closest('[data-u]'), j = li ? +li.dataset.u : -1, u = edUnits[j]; if (!u) return;
  if (e.target.closest('.u-nb')) { // opens the unit's own note; an empty one closes again
    u.open = !(li.querySelector('.u-note') && !u.note.trim()); renderUnits();
    const n = u.open && $('u-list').children[j].querySelector('.u-note'); if (n) n.focus();
  } else if (e.target.closest('.u-del')) {
    const run = edRun, [gone] = edUnits.splice(j, 1); renderUnits();
    toast(L().unitRemoved, () => { if (run !== edRun || !ed.open) return; edUnits.splice(Math.min(j, edUnits.length), 0, gone); renderUnits(); });
  }
});

function readItem() {
  const o = {}; ITEM.forEach(k => { o[k] = $('i-' + k).value.trim(); });
  Object.keys(PAIR).forEach(k => { if (edAuto[k] && !o[k]) o[k] = L().na; }); // tapped into, nothing typed yet: still "Not relevant"
  o.serial = o.serial.toUpperCase(); o.pn = o.pn.toUpperCase();
  if (edBatch) {
    o.serial = '';
    OMITTABLE.forEach(k => { if (edOmit.has(k)) o[k] = ''; });
    o.units = readUnits(); o.omit = OMITTABLE.filter(k => edOmit.has(k));
  }
  return o;
}
function itemInput() {
  syncChips(); syncLike();
  const s = $('i-serial').value.trim().toUpperCase(), note = $('dupnote');
  const j = s ? elsewhere(s) : -1;
  note.hidden = j < 0; if (j >= 0) note.textContent = fmt(L().dup, { n: j + 1 });
}
$('i-grid').addEventListener('input', e => edited(e.target.dataset.k));
$('i-grid').addEventListener('click', e => {
  const c = e.target.closest('.chip[data-set]'); if (!c) return;
  const el = $('i-' + c.dataset.set);
  el.value = el.value.trim() === c.dataset.v ? '' : c.dataset.v;
  edited(c.dataset.set);
});
// quiet: the editor was closed with X or Esc. Keep what was typed, and offer Undo instead of losing it.
function saveItem(next, quiet) {
  const r = S.recs[edRec]; if (!r) { ed.close(); return false; }
  const v = readItem();
  if (!ITEM.some(k => v[k]) && !(v.units && v.units.length)) { if (quiet) ed.close(); else toast(L().needSome); return false; }
  const i = r.items.findIndex(x => x.id === edItem), prev = i >= 0 ? clone(r.items[i]) : null;
  const it = Object.assign({ id: prev ? prev.id : 'i' + uid() }, v); // a batch turned back into one item drops its units
  if (i >= 0) r.items[i] = it; else r.items.push(it);
  if (v.units && SIMILAR.some(k => v[k])) { S.lastBatch = { omit: v.omit }; SIMILAR.forEach(k => { S.lastBatch[k] = v[k]; }); }
  remember(v); touch(r); persist(r.id); renderAll();
  toast(fmt(L().saved, { n: countTxt(total(r)) }), quiet ? () => {
    const j = r.items.findIndex(x => x.id === it.id); if (j < 0) return;
    if (prev) r.items[j] = prev; else r.items.splice(j, 1);
    touch(r); persist(r.id); renderAll();
  } : null);
  if (next) openEditor(r.id, null, carried(it)); else ed.close();
  return true;
}
const closeEditor = () => { if (JSON.stringify(readItem()) === edStart) ed.close(); else saveItem(false, true); };
ed.addEventListener('cancel', e => { e.preventDefault(); closeEditor(); });
$('ed-save').addEventListener('click', () => { const isNew = !edItem; if (saveItem(false) && isNew) openSend(); });
$('ed-next').addEventListener('click', () => saveItem(true));
$('ed-del').addEventListener('click', () => {
  const r = S.recs[edRec]; if (!r) return;
  const i = r.items.findIndex(x => x.id === edItem); if (i < 0) return;
  const [gone] = r.items.splice(i, 1); touch(r); persist(r.id); ed.close(); renderAll();
  toast(L().itemDeleted, () => { r.items.splice(i, 0, gone); touch(r); persist(r.id); renderAll(); });
});
document.querySelectorAll('dialog [data-close]').forEach(b => b.addEventListener('click', () => { const d = b.closest('dialog'); if (d === ed) closeEditor(); else d.close(); }));
['sc', 'sd'].forEach(id => $(id).addEventListener('click', e => { if (e.target === $(id)) $(id).close(); }));

// ---------- message ----------
function buildMsg(r) {
  const l = L(), out = ['*' + l.msgHead + ' · ' + (r.name || l.unnamed) + '*'];
  const loc = ['floor', 'dept', 'room'].filter(k => r[k]).map(k => l.f[k] + ': ' + r[k]).join(' · ');
  if (loc) out.push(loc);
  if (r.date) out.push(l.f.date + ': ' + fmtDate(r.date));
  out.push(l.msgItems + ': ' + total(r));
  const line = s => String(s).replace(/\n+/g, ' / ');
  r.items.forEach((it, i) => {
    // A batch: its shared details once, then its serials as a numbered list. One serial reads as a single item.
    // The heading is the number and the type; manufacturer and model get a line each, like the other fields.
    const us = unitsOf(it), many = us.length > 1, v = Object.assign({}, it);
    if (us.length === 1) { v.serial = us[0].serial; v.notes = [it.notes, us[0].note].filter(Boolean).join(' · '); }
    out.push('', '*' + (i + 1) + '. ' + (it.type || l.item) + (many ? ' · ' + fmt(l.unitsN, { n: us.length }) : '') + '*');
    ['maker', 'model', 'serial', 'pn', 'warranty', 'owner', 'stUser', 'stBranch', 'stClass', 'notes'].forEach(k => { if (v[k]) out.push(l.f[k] + ': ' + line(v[k])); });
    if (many) { out.push(l.unitsH + ':'); us.forEach((u, j) => out.push((j + 1) + '. ' + (u.serial || l.noSerial) + (u.note ? ' – ' + line(u.note) : ''))); }
  });
  return out.join('\n');
}
const cell = v => String(v || '').replace(/[\t\r\n]+/g, ' ');
// One row per device: a batch gives a row for each serial, with the shared details repeated and its own note added.
const xlRow = (r, it, serial, notes) => XL.map(k => cell(REC.includes(k) ? (k === 'date' ? fmtDate(r.date) : r[k]) : k === 'serial' ? serial : k === 'notes' ? notes : it[k])).join('\t');
const buildXl = r => r.items.flatMap(it => unitsOf(it).length
  ? it.units.map(u => xlRow(r, it, u.serial, [it.notes, u.note].filter(Boolean).join(' · ')))
  : [xlRow(r, it, it.serial, it.notes)]).join('\n');
function copyText(text) {
  const legacy = () => {
    // Put it in the open sheet: behind a modal dialog the page is inert and nothing there can be selected.
    const open = document.querySelectorAll('dialog[open]'), host = open[open.length - 1] || document.body;
    const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
    host.appendChild(ta); ta.select(); ta.setSelectionRange(0, ta.value.length); // iOS needs the explicit range
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} ta.remove(); return ok;
  };
  return (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text).then(() => true, () => legacy()) : Promise.resolve(legacy()));
}
const markSent = r => { r.sentAt = Date.now(); touch(r); persist(r.id); };
// Opened from the iPhone Home Screen, a wa.me link would open inside the app's own browser view;
// WhatsApp's own link goes straight to WhatsApp, with the message ready to send to the group.
const HOME_APP = navigator.standalone === true;
if (HOME_APP) $('sd-wa').removeAttribute('target');
function openSend() {
  const r = cur(); if (!r) return;
  const l = L(), msg = buildMsg(r);
  $('sd-sub').textContent = (r.name || l.unnamed) + ' · ' + countTxt(total(r));
  if ($('sd-msg').textContent !== msg) $('sd-msg').textContent = msg; // unchanged: keep a selection made for copying by hand
  $('sd-note').textContent = l.waNote + (msg.length > 3500 ? ' ' + l.longMsg : '');
  $('sd-wa').href = (HOME_APP ? 'whatsapp://send?text=' : 'https://wa.me/?text=') + encodeURIComponent(msg);
  $('sd-xl').disabled = !r.items.length;
  if (!$('sd').open) $('sd').showModal();
}
$('send').addEventListener('click', openSend);
let ct = 0;
$('sd-copy').addEventListener('click', async () => {
  const r = cur(); if (!r) return;
  const ok = await copyText(buildMsg(r)), b = $('sd-copy');
  if (!ok) { const s = getSelection(), rg = document.createRange(); rg.selectNodeContents($('sd-msg')); s.removeAllRanges(); s.addRange(rg); toast(L().manual); return; }
  markSent(r); b.classList.add('done'); b.firstElementChild.textContent = L().copied;
  clearTimeout(ct); ct = setTimeout(() => { b.classList.remove('done'); b.firstElementChild.textContent = L().copy; }, 1800);
});
$('sd-wa').addEventListener('click', () => { const r = cur(); if (r) markSent(r); });
$('sd-xl').addEventListener('click', async () => {
  const r = cur(); if (!r) return;
  toast((await copyText(buildXl(r))) ? fmt(L().copiedXl, { n: total(r) }) : L().manual);
});

// ---------- toast ----------
// The toast goes inside the sheet on top, if one is open: an open sheet makes the rest of the page inert,
// and its Undo has to stay tappable.
function placeToast() {
  const t = $('toast'), open = document.querySelectorAll('dialog[open]'), host = open[open.length - 1] || document.body;
  if (t.parentNode !== host) host.appendChild(t); // moving it closes the popover; it opens again below
  t.classList.toggle('up', host !== document.body); // over a sheet: at the top, clear of its buttons
  if (t.showPopover) { try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch (e) {} } // top layer, so the sheet can't cover it
}
let tt = 0;
function toast(text, undo) {
  const t = $('toast');
  t.innerHTML = '<span>' + esc(text) + '</span>' + (undo ? '<button type="button">' + esc(L().undo) + '</button>' : '');
  if (undo) t.querySelector('button').addEventListener('click', () => { undo(); t.classList.remove('on'); });
  placeToast();
  t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), undo ? 6000 : 2800);
}
// A sheet that opens or closes while the toast is showing takes it, or hands it on to the sheet below or the page.
// (Dialogs have no open event that iOS fires, so watch the attribute.)
const refloat = new MutationObserver(() => { if ($('toast').classList.contains('on')) placeToast(); });
document.querySelectorAll('dialog').forEach(d => refloat.observe(d, { attributes: true, attributeFilter: ['open'] }));

// ---------- language ----------
function applyLang() {
  const l = L(), root = document.documentElement;
  root.lang = lang; root.dir = lang === 'he' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-t]').forEach(el => { if (l[el.dataset.t] != null) el.textContent = l[el.dataset.t]; });
  document.querySelectorAll('[data-tp]').forEach(el => { el.placeholder = l.ph[el.dataset.tp] || ''; });
  document.querySelectorAll('[data-ta]').forEach(el => { el.setAttribute('aria-label', l[el.dataset.ta] || ''); });
  const bold = s => esc(s).replace(/\*([^*]+)\*/g, '<b>$1</b>'); // *AutoFill*: the phone's own menu names, in bold
  const live = s => bold(s).replace('{icon}', '<span class="ico">' + LIVE + '</span>'); // the Live Text button, as the camera shows it
  $('tip-live-p').innerHTML = live(l.liveTip); $('sc-txth').innerHTML = live(l.txtHow);
  document.querySelectorAll('.lang button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  buildGrid('n-grid', 'n-', REC); buildGrid('r-grid', 'r-', REC); buildGrid('i-grid', 'i-', ITEM);
  syncMode(); // the item fields were rebuilt: hide a batch's serial and left-out fields again
  S.lang = lang; saveLocal(); renderAll();
  document.dispatchEvent(new Event('ql-lang'));
}
document.querySelectorAll('.lang button').forEach(b => b.addEventListener('click', () => { lang = b.dataset.lang; applyLang(); }));

// ---------- for scan.js ----------
// In a batch a serial read from a label goes into the batch's list; set() then returns what to tell the person.
window.QL = {
  L, esc, fmt, toast, SCAN, ITEM, CAPS, MAKERS,
  label: k => (edBatch && k === 'serial' ? fmt(L().unitSerial, { n: edUnits.length + 1 }) : L().f[k]),
  get: k => { const el = edBatch && k === 'serial' ? $('u-next') : $('i-' + k); return el ? el.value.trim() : ''; },
  set: (k, v) => {
    if (edBatch && k === 'serial') return addUnit(v).msg;
    const el = $('i-' + k); if (el) { el.value = v; edited(k); }
  },
  skip: k => edBatch && edOmit.has(k), // left out of this batch: not offered from a label
  run: () => edRun, // which opening of the item sheet: a label photo belongs to one item
  batch: () => edBatch,
  ios: IOS,
  txtFirst: TXT_FIRST
};
if (TXT_FIRST) document.querySelectorAll('#b-units .scan svg, #ed-cam svg').forEach(s => { s.outerHTML = LIVE; }); // a batch's next-serial buttons too

renderLists();
syncCarry();
applyLang();

// ---------- Home Screen app: opens without signal (sw.js), and asks the phone to keep its records ----------
// Not inside Claude: there the page runs in a frame that can't have its own offline copy.
if ('serviceWorker' in navigator && window.self === window.top && !(window.claude && window.claude.use)) {
  addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
if (HOME_APP && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
