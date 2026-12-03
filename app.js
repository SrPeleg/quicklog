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
const TYPES = ['desktop', 'laptop', 'monitor', 'projector', 'board', 'printer', 'tablet', 'network', 'other'];
const MAKERS = ['Dell', 'HP', 'Lenovo', 'Acer', 'Asus', 'Apple', 'Microsoft', 'Samsung', 'LG', 'Epson', 'BenQ', 'Optoma', 'ViewSonic', 'Promethean', 'Canon', 'Brother', 'Cisco', 'Ubiquiti'];
const LISTS = { maker: 'dl-maker', model: 'dl-model', owner: 'dl-owner', dept: 'dl-dept' };
const CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';
const KEY = 'quicklog.v2';

// ---------- state: localStorage always, the viewer's private db when available ----------
const S = { lang: '', recs: {}, gone: {}, recent: {} };
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
['recs', 'gone', 'recent'].forEach(k => { if (!S[k] || typeof S[k] !== 'object') S[k] = {}; });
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
  const scan = pfx === 'i-' && SCAN.has(k) ? '<button type="button" class="scan" data-scan="' + k + '" aria-label="' + esc(l.scanTitle + ': ' + l.f[k]) + '">' + CAM + '</button>' : '';
  const opts = k === 'type' ? TYPES.map(t => l.types[t]) : STICK.has(k) ? [l.yes, l.no] : null;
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
  const box = t.closest('form') || t.closest('.card') || document, all = [...box.querySelectorAll('[data-k]')], next = all[all.indexOf(t) + 1];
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
    + esc(countTxt(r.items.length)) + '</span></li>').join('') : '<li class="empty">' + esc(l.emptyRecs) + '</li>';
  if (!$('n-date').value) $('n-date').value = today();
}
const itemTitle = it => {
  const mk = it.maker && it.model && it.model.toLowerCase().startsWith(it.maker.toLowerCase()) ? '' : it.maker;
  return [it.type, [mk, it.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
};
function renderRec(r) {
  const l = L();
  ['name'].concat(REC).forEach(k => { const el = $('r-' + k); if (document.activeElement !== el) el.value = r[k] || ''; });
  $('itemn').textContent = r.items.length ? countTxt(r.items.length) : '';
  $('items').innerHTML = r.items.length ? r.items.map((it, i) => '<li class="it"><span class="no">' + (i + 1) + '</span><button type="button" data-edit="' + it.id + '"><b>'
    + esc(itemTitle(it) || fmt(l.itemN, { n: i + 1 })) + '</b><span class="sn' + (it.serial ? '' : ' warn') + '"><bdi>' + esc(it.serial || l.noSerial) + '</bdi></span></button>'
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
$('delRec').addEventListener('click', () => {
  const r = cur(); if (!r) return;
  delete S.recs[r.id]; S.gone[r.id] = Date.now(); persist(r.id); go('');
  toast(L().recDeleted, () => { delete S.gone[r.id]; touch(r); S.recs[r.id] = r; persist(r.id); go('#rec-' + r.id); });
});

// ---------- item editor ----------
const ed = $('ed');
let edRec = null, edItem = null, edStart = '';
function openEditor(rid, iid, preset) {
  const r = S.recs[rid]; if (!r) return;
  const l = L(), i = r.items.findIndex(x => x.id === iid), it = i >= 0 ? r.items[i] : null;
  edRec = rid; edItem = it ? it.id : null;
  $('ed-h').textContent = it ? fmt(l.itemN, { n: i + 1 }) : l.newItem + ' · ' + fmt(l.itemN, { n: r.items.length + 1 });
  $('ed-ctx').textContent = [r.name, locLine(r)].filter(Boolean).join(' · ');
  ITEM.forEach(k => { $('i-' + k).value = (it ? it[k] : preset && preset[k]) || ''; });
  $('ed-del').hidden = !it;
  $('ed-save').textContent = it ? l.save : l.saveDone; // a new item saves, then opens the WhatsApp message
  itemInput();
  edStart = JSON.stringify(readItem());
  if (!ed.open) ed.showModal();
  ed.querySelector('.db').scrollTop = 0; ed.scrollTop = 0;
}
function readItem() {
  const o = {}; ITEM.forEach(k => { o[k] = $('i-' + k).value.trim(); });
  o.serial = o.serial.toUpperCase(); o.pn = o.pn.toUpperCase();
  return o;
}
function itemInput() {
  syncChips();
  const r = S.recs[edRec], s = $('i-serial').value.trim().toUpperCase(), note = $('dupnote');
  const j = r && s ? r.items.findIndex(x => x.id !== edItem && x.serial === s) : -1;
  note.hidden = j < 0; if (j >= 0) note.textContent = fmt(L().dup, { n: j + 1 });
}
$('i-grid').addEventListener('input', itemInput);
$('i-grid').addEventListener('click', e => {
  const c = e.target.closest('.chip[data-set]'); if (!c) return;
  const el = $('i-' + c.dataset.set);
  el.value = el.value.trim() === c.dataset.v ? '' : c.dataset.v;
  itemInput();
});
// quiet: the editor was closed with X or Esc. Keep what was typed, and offer Undo instead of losing it.
function saveItem(next, quiet) {
  const r = S.recs[edRec]; if (!r) { ed.close(); return false; }
  const v = readItem();
  if (!ITEM.some(k => v[k])) { if (quiet) ed.close(); else toast(L().needSome); return false; }
  let it = r.items.find(x => x.id === edItem);
  const prev = it ? Object.assign({}, it) : null;
  if (it) Object.assign(it, v); else { it = Object.assign({ id: 'i' + uid() }, v); r.items.push(it); }
  remember(v); touch(r); persist(r.id); renderAll();
  const id = it.id;
  toast(fmt(L().saved, { n: r.items.length }), quiet ? () => {
    const i = r.items.findIndex(x => x.id === id); if (i < 0) return;
    if (prev) Object.assign(r.items[i], prev); else r.items.splice(i, 1);
    touch(r); persist(r.id); renderAll();
  } : null);
  if (next) openEditor(r.id, null, $('ed-keep').checked ? lastSimilar(r) : null); else ed.close();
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
  out.push(l.msgItems + ': ' + r.items.length);
  r.items.forEach((it, i) => {
    out.push('', '*' + (i + 1) + '. ' + (itemTitle(it) || fmt(l.itemN, { n: i + 1 })) + '*');
    ['serial', 'pn', 'warranty', 'owner', 'stUser', 'stBranch', 'stClass', 'notes'].forEach(k => { if (it[k]) out.push(l.f[k] + ': ' + it[k].replace(/\n+/g, ' / ')); });
  });
  return out.join('\n');
}
const cell = v => String(v || '').replace(/[\t\r\n]+/g, ' ');
const buildXl = r => r.items.map(it => XL.map(k => cell(REC.includes(k) ? (k === 'date' ? fmtDate(r.date) : r[k]) : it[k])).join('\t')).join('\n');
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
  $('sd-sub').textContent = (r.name || l.unnamed) + ' · ' + countTxt(r.items.length);
  $('sd-msg').textContent = msg;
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
  toast((await copyText(buildXl(r))) ? fmt(L().copiedXl, { n: r.items.length }) : L().manual);
});

// ---------- toast ----------
let tt = 0;
function toast(text, undo) {
  const t = $('toast');
  t.innerHTML = '<span>' + esc(text) + '</span>' + (undo ? '<button type="button">' + esc(L().undo) + '</button>' : '');
  if (undo) t.querySelector('button').addEventListener('click', () => { undo(); t.classList.remove('on'); });
  t.classList.toggle('up', !!document.querySelector('dialog[open]')); // over an open sheet: at the top, clear of its buttons
  if (t.showPopover) { try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch (e) {} } // top layer, so a sheet can't hide it
  t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), undo ? 6000 : 2800);
}

// ---------- language ----------
function applyLang() {
  const l = L(), root = document.documentElement;
  root.lang = lang; root.dir = lang === 'he' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-t]').forEach(el => { if (l[el.dataset.t] != null) el.textContent = l[el.dataset.t]; });
  document.querySelectorAll('[data-tp]').forEach(el => { el.placeholder = l.ph[el.dataset.tp] || ''; });
  document.querySelectorAll('.lang button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  buildGrid('n-grid', 'n-', REC); buildGrid('r-grid', 'r-', REC); buildGrid('i-grid', 'i-', ITEM);
  S.lang = lang; saveLocal(); renderAll();
  document.dispatchEvent(new Event('ql-lang'));
}
document.querySelectorAll('.lang button').forEach(b => b.addEventListener('click', () => { lang = b.dataset.lang; applyLang(); }));

// ---------- for scan.js ----------
window.QL = {
  L, esc, fmt, toast, SCAN, ITEM, CAPS, MAKERS,
  label: k => L().f[k],
  get: k => { const el = $('i-' + k); return el ? el.value.trim() : ''; },
  set: (k, v) => { const el = $('i-' + k); if (el) { el.value = v; itemInput(); } }
};

renderLists();
applyLang();

// ---------- Home Screen app: opens without signal (sw.js), and asks the phone to keep its records ----------
// Not inside Claude: there the page runs in a frame that can't have its own offline copy.
if ('serviceWorker' in navigator && window.self === window.top && !(window.claude && window.claude.use)) {
  addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
if (HOME_APP && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
