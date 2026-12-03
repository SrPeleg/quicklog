// QuickLog scanner: one photo of a label fills several fields. Every value shows in the sheet first, to fix or move.
// In Claude, Claude reads the label (sample capability), plus native barcode reading where the browser has it.
// Anywhere else (GitHub Pages, the local server) the phone reads it itself: barcodes with BarcodeDetector or a
// WebAssembly polyfill, and text with Tesseract.js. Both load on first use, pinned and checked by integrity hash.
{
const Q = window.QL, $ = id => document.getElementById(id);
const cam = $('cam'), sc = $('sc'), ed = $('ed');
const LOCAL = !(window.claude && window.claude.use);
const BD = 'BarcodeDetector' in window;
const LIB = {
  ocr: ['https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js', 'sha384-2BQ3U3OdKOb0Uczxqr41I9UvZkzr4V9Hv8uSzMMZAlmhsFClvdZX5wi5fDCzG+tM'],
  bar: ['https://cdn.jsdelivr.net/npm/barcode-detector@3.2.4/dist/iife/polyfill.js', 'sha384-r9PxvVuN5iIz5zM9Wm4glRliPYRrhDrrLx43NbCypdQkeybvey7/AlFyVvPYXZ+X']
};
const MAP = { serial: 'serial', partNumber: 'pn', model: 'model', manufacturer: 'maker', warranty: 'warranty', type: 'type' };
const TYPE_KEYS = ['desktop', 'laptop', 'monitor', 'projector', 'board', 'printer', 'tablet', 'network', 'other'];
const ROWS = ['serial', 'model', 'pn', 'warranty', 'maker']; // what labels carry; type joins when Claude names one
let sample = null, canImg = false, denied = false, target = null, ctl = null, seq = 0;
// The photo: the camera's file (barcodes are read at full size), a smaller copy for text, and which opening of the item sheet it's for.
let orig = null, photo = null, url = '', keptRun = -1;
// What was read: barcodes, values found for fields, other texts. read: this photo has been read.
let codes = [], sugg = [], extra = [], read = false;
// The sheet: the values it will fill in, the rows the person changed, and the text waiting for its field.
let vals = {}, touched = {}, pick = null;
// Text selected in the photo by touch and hold (the iPhone's Live Text): the text, whether it's selected now, and when it stopped being.
let held = '', heldIn = false, heldOff = 0;

// In Claude the camera buttons show only when something can read the photo. Elsewhere the phone always can.
if (!LOCAL) (async () => {
  try {
    sample = await window.claude.use('sample');
    const lim = sample ? await sample.limits().catch(() => null) : null;
    canImg = !!(lim && lim.images);
    if (canImg && lim.images.mediaTypes && lim.images.mediaTypes.length) cam.accept = lim.images.mediaTypes.join(',');
  } catch (e) { sample = null; canImg = false; }
  document.body.classList.toggle('no-scan', !BD && !canImg);
})();

const prompt = f => 'You are reading a photo of a label or sticker on IT equipment (computer, monitor, projector, printer and so on) for an inventory count. '
  + 'The person is filling in the field "' + f + '".\nReply with only one JSON object and no other text, in this shape:\n'
  + '{"type":null,"manufacturer":null,"model":null,"serial":null,"partNumber":null,"warranty":null,"lines":[]}\n'
  + '- serial: the serial number (S/N, SN, Serial No., Service Tag). Never the part or product number.\n'
  + '- partNumber: P/N, PN, Part No., Product No., SKU, MTM or catalog number (Hebrew מק"ט).\n'
  + '- model: the model name or number as printed. manufacturer: the brand.\n'
  + '- type: one of desktop, laptop, monitor, projector, board, printer, tablet, network, other, or null if unclear.\n'
  + '- warranty: only if the label states warranty information.\n'
  + '- lines: up to 12 other short texts or codes on the label, each exactly as printed (Hebrew allowed), most prominent first.\n'
  + 'Copy every character exactly as printed. Do not guess hidden or blurry characters: use null when a value is not clearly legible.';

async function shrink(f) {
  try {
    const bmp = await createImageBitmap(f), k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))) || f;
  } catch (e) { return f; }
}

// ---------- readers on the phone (outside Claude) ----------
const loading = {};
function lib(name) { // one pinned script, loaded once
  return loading[name] || (loading[name] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = LIB[name][0]; s.integrity = LIB[name][1]; s.crossOrigin = 'anonymous';
    s.onload = res; s.onerror = () => { delete loading[name]; s.remove(); rej(new Error('load ' + name)); };
    document.head.appendChild(s);
  }));
}
async function bitmapFor(src) { // at most 16 million pixels, the most an iPhone canvas holds
  const bmp = await createImageBitmap(src), px = bmp.width * bmp.height;
  if (px <= 16e6) return bmp;
  const k = Math.sqrt(16e6 / px), c = document.createElement('canvas');
  c.width = Math.floor(bmp.width * k); c.height = Math.floor(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  return c;
}
async function readBarcodes(...srcs) { // the full-size photo first, where thin bars survive, then the smaller copy
  try {
    if (!('BarcodeDetector' in window)) { if (!LOCAL) return []; await lib('bar'); }
    const det = new window.BarcodeDetector();
    for (const src of srcs.filter(Boolean)) {
      let img = null;
      try {
        img = await bitmapFor(src);
        const found = [...new Set((await det.detect(img)).map(x => String(x.rawValue || '').trim()).filter(Boolean))].slice(0, 8);
        if (found.length) return found;
      } catch (e) {} finally { if (img && img.close) img.close(); }
    }
  } catch (e) {}
  return [];
}
let reader = null, onProg = null;
function textReader() {
  return reader || (reader = lib('ocr')
    .then(() => window.Tesseract.createWorker('eng', 1, { logger: m => { if (onProg) onProg(m); } }))
    .then(async w => { await w.setParameters({ tessedit_pageseg_mode: '11' }); return w; }) // sparse text: labels aren't paragraphs
    .catch(e => { reader = null; throw e; }));
}

// What the label calls each field. OCR often reads the slash in S/N as I, l, 1 or |.
const LBL = [
  ['serial', /(?:\bSERVICE\s*TAG\b(?:\s*\(\s*S\s*\/\s*N\s*\))?|\bSERIAL(?:\s*(?:NO|NUMBER|NUM)\b)?|\bSER\.?\s*NO\b|\b[S5]\s*[\/|Il1]\s*N\b|\bSN\b)\s*[.:#\-]*\s*([A-Z0-9][A-Z0-9\-]{3,30})/i],
  ['pn', /(?:\bD?P\s*[\/|Il1]\s*N\b|\bPN\b|\bPART\s*(?:NO|NUMBER)\b|\bPRODUCT\s*(?:NO|NUMBER|CODE)\b|\bPROD\.?\s*NO\b|\bMTM\b|\bSKU\b|\bMODEL\s*CODE\b)\s*[.:#\-]*\s*([A-Z0-9][A-Z0-9#\-\/.]{2,30})/i],
  ['model', /(?:\bMODEL\b(?!\s*CODE)(?:\s*(?:NO|NAME|NUMBER)\b)?|\bM\s*\/\s*N\b|\bMOD\.)\s*[.:#\-]*\s*([A-Z0-9][^\n]{1,40})/i]
];
const UNIT = /^\d+([.,]\d+)?(V|A|W|HZ|MA|MAH|KG|G|MM|CM|IN|%)$/;
const rank = s => (/[A-Z]/.test(s) ? 2 : 0) + (s.length >= 7 && s.length <= 14 ? 1 : 0);
const words = txt => [...new Set(txt.toUpperCase().split(/[\s,;:()[\]{}"'<>]+/).map(s => s.replace(/^[^A-Z0-9]+|[^A-Z0-9#]+$/g, '')))]
  .filter(s => s.length >= 5 && s.length <= 30 && /\d/.test(s) && /^[A-Z0-9][A-Z0-9#\-\/.]*$/.test(s) && !UNIT.test(s) && !/HZ|\d{2,3}V$/.test(s))
  .sort((a, b) => rank(b) - rank(a));
const norm = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
function fromText(text, t) {
  const out = [], txt = String(text || '').replace(/\r/g, '');
  const add = (k, v) => { if (v && !Q.skip(k) && !out.some(s => s.k === k)) out.push({ k, v }); };
  LBL.forEach(([k, re]) => {
    const m = txt.match(re); if (!m) return;
    let v = m[1].replace(/\s{2,}/g, ' ').replace(/[\s.:;,\-]+$/, '').trim();
    if (k !== 'model') { // a barcode is exact, while OCR mixes up 0/O, 1/I and 5/S
      v = v.toUpperCase(); const c = codes.find(x => norm(x) === norm(v)); if (c) v = c.toUpperCase();
    }
    if (v.length >= 3) add(k, v.slice(0, 120));
  });
  const mk = /hewlett/i.test(txt) ? 'HP' : Q.MAKERS.find(n => new RegExp('(^|[^A-Za-z0-9])' + n + '($|[^A-Za-z0-9])', n.length <= 2 ? '' : 'i').test(txt));
  if (mk) add('maker', mk);
  const w = words(txt);
  if (Q.CAPS.has(t)) add(t, (codes[0] || w[0] || '').toUpperCase()); // nothing labelled for this field: best guess
  const have = new Set(out.map(s => s.v).concat(codes));
  const lines = txt.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s.length >= 3 && s.length <= 40 && /[A-Za-z0-9]/.test(s));
  out.extra = [...new Set(w.concat(lines))].filter(v => !have.has(v)).slice(0, 12).map(v => ({ v }));
  return out;
}
async function runLocal(my) {
  const l = Q.L(), t = target;
  status(l.localReading, true);
  onProg = m => {
    if (my !== seq) return;
    status(Q.fmt(/recogn/i.test(m.status || '') ? l.localReadingP : l.localPrep, { p: Math.round((m.progress || 0) * 100) }), true);
  };
  const bc = readBarcodes(orig, photo);
  let text = null;
  try { text = (await (await textReader()).recognize(photo)).data.text || ''; } catch (e) { text = null; }
  const b = await bc;
  if (my !== seq) return;
  codes = b; const s = fromText(text, t);
  results(s, s.extra, text !== null);
  status(sugg.length || codes.length || extra.length ? l.found : text === null ? l.localFail : l.none, false);
}
function fromClaude(o) {
  const l = Q.L(), out = [];
  Object.keys(MAP).forEach(src => {
    let v = o && o[src]; if (v == null || typeof v === 'object') return;
    v = String(v).trim().slice(0, 120); if (!v) return;
    const k = MAP[src];
    if (Q.skip(k)) return; // left out of this batch
    if (k === 'type') { if (!TYPE_KEYS.includes(v)) return; v = l.types[v]; }
    if (k === 'serial' || k === 'pn') v = v.toUpperCase();
    out.push({ k, v });
  });
  const have = new Set(out.map(s => s.v));
  out.extra = (Array.isArray(o && o.lines) ? o.lines : []).map(x => String(x == null ? '' : x).trim().slice(0, 120)).filter(v => v && !have.has(v)).slice(0, 12).map(v => ({ v }));
  return out;
}

async function run(tier) {
  const l = Q.L(), my = ++seq;
  if (ctl) { ctl.abort(); ctl = null; }
  $('sc-deep').hidden = true;
  if (LOCAL) return runLocal(my);
  const bc = readBarcodes(orig, photo);
  const onlyCode = () => (target && codes.length ? [{ k: target, v: codes[0] }] : []);
  if (!sample || !canImg || denied) {
    status(l.reading, true);
    const b = await bc; if (my !== seq) return;
    codes = b; results(onlyCode(), []);
    status(codes.length ? l.found : l.noClaude, false); return;
  }
  status(tier === 'default' ? l.readingDeep : l.reading, true);
  const c = ctl = new AbortController();
  try {
    const [o, b] = await Promise.all([sample.json(prompt(Q.label(target)), { images: [photo], modelTier: tier, signal: c.signal }), bc]);
    if (c !== ctl || my !== seq) return;
    codes = b; const s = fromClaude(o);
    results(s.length ? s : onlyCode(), s.extra);
    status(sugg.length || codes.length || extra.length ? l.found : l.none, false);
    $('sc-deep').hidden = tier === 'default';
  } catch (e) {
    if (c !== ctl || my !== seq) return;
    codes = await bc; if (my !== seq) return;
    const code = e && e.code;
    if (code === 'cancelled') return;
    if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed', 'images_unavailable'].includes(code)) { denied = true; status(l.notGranted, false); }
    else { status(code === 'rate_limited' ? l.rate : code === 'image_rejected' ? l.imgBad : l.failed, false); $('sc-deep').hidden = code === 'rate_limited'; }
    results(onlyCode(), [], false); // opened again, this photo is read again
  }
}

// ---------- the sheet: a row for each field a label carries, and the texts found in the photo ----------
// A text is tapped, then its field: one photo fills several fields. Rows can also be typed in, fixed or pasted into.
const rowKeys = () => ROWS.concat(sugg.map(s => s.k).filter(k => !ROWS.includes(k))).filter(k => !Q.skip(k));
const val = k => String(vals[k] || '').trim();
const isNew = k => !!val(k) && val(k) !== Q.get(k);
const usedBy = v => rowKeys().find(k => (val(k) || Q.get(k)).toUpperCase() === v.toUpperCase());
function texts() { // barcodes first: they're exact
  const seen = new Set(), out = [];
  const add = (v, tag) => { v = String(v || '').trim(); const u = v.toUpperCase(); if (v && !seen.has(u)) { seen.add(u); out.push({ v, tag }); } };
  codes.forEach(v => add(v, Q.L().barcode)); sugg.forEach(s => add(s.v)); extra.forEach(x => add(x.v));
  return out.slice(0, 24);
}
function status(text, busy) {
  $('sc-status').innerHTML = (busy ? '<span class="spin" aria-hidden="true"></span>' : '') + '<span>' + Q.esc(text) + '</span>';
}
function prefill() { // a value found for a field goes in when that field is empty, or when the photo was taken for it
  rowKeys().forEach(k => {
    if (touched[k]) return;
    const s = sugg.find(x => x.k === k);
    vals[k] = s && (k === target || !Q.get(k)) ? s.v : '';
  });
}
function results(s, ex, done) { sugg = s || []; extra = ex || []; if (done !== false) read = true; prefill(); render(); }
function render() { renderRows(); renderTexts(); syncFill(); }
function renderRows() {
  const l = Q.L(), keys = rowKeys(), box = $('sc-rows');
  // Rebuilt only when the fields change, so a reading that ends mid-typing doesn't close the keyboard.
  if (box.children.length !== keys.length || keys.some((k, i) => box.children[i].dataset.row !== k))
    box.innerHTML = keys.map(k => '<li class="frow" data-row="' + k + '"><label for="sc-v-' + k + '"></label><input id="sc-v-' + k + '" data-k="' + k + '" dir="auto"'
      + (Q.CAPS.has(k) ? ' class="caps" autocapitalize="characters"' : '') + ' autocorrect="off" spellcheck="false" enterkeyhint="next"></li>').join('');
  keys.forEach((k, i) => {
    const li = box.children[i], inp = li.querySelector('input'), now = Q.get(k);
    li.querySelector('label').textContent = Q.label(k);
    if (inp.value !== (vals[k] || '')) inp.value = vals[k] || '';
    inp.placeholder = now ? Q.fmt(l.current, { v: '⁨' + now + '⁩' }) : ''; // the value isolated: a leading digit stays with it
    sideOf(inp); li.classList.toggle('new', isNew(k));
  });
}
// Empty, the row reads in the page's direction (its hint is a sentence); typed in, it follows what's typed.
const sideOf = inp => { if (inp.value) inp.setAttribute('dir', 'auto'); else inp.removeAttribute('dir'); };
function renderTexts() {
  const l = Q.L(), list = texts();
  $('sc-otherWrap').hidden = !list.length;
  $('sc-otherH').textContent = l.texts;
  $('sc-other').innerHTML = list.map((c, i) => {
    const k = usedBy(c.v), open = pick === c.v;
    return '<button type="button" class="chip' + (k ? ' used' : '') + '" data-i="' + i + '" aria-expanded="' + open + '">'
      + (c.tag ? Q.esc(c.tag) + ': ' : '') + '<bdi>' + Q.esc(c.v) + '</bdi>' + (k ? '<span class="to">✓ ' + Q.esc(Q.label(k)) + '</span>' : '') + '</button>'
      + (open ? '<div class="to-row" role="group" aria-label="' + Q.esc(l.putIn) + '"><p>' + Q.esc(l.putIn) + '</p>'
        + rowKeys().map(f => '<button type="button" class="chip" data-to="' + f + '">' + Q.esc(Q.label(f)) + '</button>').join('') + '</div>' : '');
  }).join('');
}
function syncFill() {
  const n = rowKeys().filter(isNew).length, l = Q.L();
  $('sc-fill').disabled = !n; $('sc-fill').textContent = n ? Q.fmt(l.fillN, { n }) : l.fill;
}
function put(k, v) { // v goes into field k's row
  if (v == null || !k) return;
  vals[k] = Q.CAPS.has(k) ? v.toUpperCase() : v; touched[k] = true;
  render();
  const inp = $('sc-v-' + k), row = inp && inp.closest('.frow');
  if (row) { row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); }
}
function place(k) { const v = pick; pick = null; put(k, v); } // the text waiting in pick goes into field k

// Text selected in the photo. On an iPhone, a touch and hold on text in a picture selects it: the phone's own reading,
// far better than ours. WebKit puts that text in a hidden layer over the image, so the page gets it as the selection's
// text, with the image's parent as the selection's node. isCollapsed stays true for it there, so only type is checked.
function heldValue() { // "S/N: 5CD…" gives 5CD…, and the field its label names
  for (const [k, re] of LBL) {
    const m = held.match(re);
    if (m && m.index === 0 && !Q.skip(k)) return { v: m[1].replace(/[\s.:;,\-]+$/, '').trim(), k };
  }
  const s = sugg.find(x => x.v.toUpperCase() === held.toUpperCase());
  return { v: held, k: s ? s.k : '' };
}
function renderHeld() {
  const l = Q.L(), box = $('sc-sel');
  $('sc-hold').hidden = !Q.ios || !!held || !url;
  box.hidden = !held;
  if (!held) { box.innerHTML = ''; return; }
  const h = heldValue();
  box.innerHTML = '<p>' + Q.fmt(Q.esc(l.selIn), { v: '<bdi>' + Q.esc(h.v) + '</bdi>' }) + '</p>'
    + rowKeys().map(f => '<button type="button" class="chip' + (f === h.k ? ' sug' : '') + '" data-to="' + f + '">' + Q.esc(Q.label(f)) + '</button>').join('')
    + '<button type="button" class="chip" data-x aria-label="' + Q.esc(l.selX) + '">✕</button>';
}
function dropHeld() { // the bar goes, and so does the selection in the photo
  held = ''; renderHeld();
  const s = getSelection();
  if (s && s.rangeCount && inPhoto(s.anchorNode)) { heldIn = false; s.removeAllRanges(); }
}
function zoom(on) { // larger, to read the label by eye; it scrolls inside its frame
  $('sc-shot').classList.toggle('zoom', on); $('sc-zoom').setAttribute('aria-pressed', String(on));
  const s = $('sc-scroll');
  if (on) requestAnimationFrame(() => { s.scrollLeft = (s.scrollWidth - s.clientWidth) / 2; s.scrollTop = (s.scrollHeight - s.clientHeight) / 2; });
}
function open(fresh) {
  const l = Q.L();
  $('sc-for').textContent = Q.fmt(l.scanFor, { f: Q.label(target) });
  $('sc-img').alt = Q.label(target);
  vals = {}; touched = {}; pick = null; held = ''; heldIn = false; zoom(false);
  if (fresh) { codes = []; sugg = []; extra = []; read = false; }
  prefill(); render(); renderHeld();
  if (!sc.open) sc.showModal();
  sc.scrollTop = 0;
  if (read) status(l.kept, false); else run('quick');
}

function shoot(fromDialog) {
  fromDialog.appendChild(cam); // keep the input inside the top dialog so the picker isn't blocked
  cam.value = ''; cam.click();
}
ed.addEventListener('click', e => { // field cameras, and in a batch the next-serial cameras
  const b = e.target.closest('[data-scan]'); if (!b) return;
  target = b.dataset.scan;
  // The item's label photo serves its other fields too. A batch's next serial is another laptop: always a new photo.
  if (photo && keptRun === Q.run() && !(Q.batch() && target === 'serial')) { open(false); return; }
  shoot(ed);
  if (LOCAL) { textReader().catch(() => {}); if (!BD) lib('bar').catch(() => {}); } // get the readers ready while the photo is taken
});
cam.addEventListener('change', async () => {
  const f = cam.files && cam.files[0]; if (!f || !target) return;
  orig = f; photo = await shrink(f); keptRun = Q.run();
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(photo); $('sc-img').src = url;
  open(true);
});
$('sc-other').addEventListener('click', e => {
  const to = e.target.closest('[data-to]'); if (to) { place(to.dataset.to); return; }
  const b = e.target.closest('[data-i]'), c = b && texts()[+b.dataset.i]; if (!c) return;
  pick = pick === c.v ? null : c.v; renderTexts();
  const row = pick != null && $('sc-other').querySelector('.to-row'); if (row) row.scrollIntoView({ block: 'nearest' });
});
$('sc-rows').addEventListener('input', e => {
  const k = e.target.dataset.k; if (!k) return;
  vals[k] = e.target.value; touched[k] = true; sideOf(e.target);
  e.target.closest('.frow').classList.toggle('new', isNew(k)); renderTexts(); syncFill();
});
$('sc-form').addEventListener('submit', e => e.preventDefault());
$('sc-fill').addEventListener('click', () => {
  // A batch's serial answers with its own message ("Serial 5 added", or that it's already there); fields are counted.
  let said = '', n = 0;
  rowKeys().filter(isNew).forEach(k => {
    const m = Q.set(k, Q.CAPS.has(k) ? val(k).toUpperCase() : val(k));
    if (typeof m === 'string') said = m; else n++;
  });
  Q.toast([said, n ? (n === 1 ? Q.L().filled1 : Q.fmt(Q.L().filled, { n })) : ''].filter(Boolean).join(' ')); sc.close();
});
const flip = () => zoom(!$('sc-shot').classList.contains('zoom'));
$('sc-zoom').addEventListener('click', flip);
// A tap on the photo enlarges it; a long press stays the phone's, to select text. A tap while text is selected only clears
// the selection, as it does on a phone (the bar stays); one just after the selection went doesn't zoom either.
$('sc-img').addEventListener('click', () => {
  if (heldIn) { getSelection().removeAllRanges(); return; }
  if (Date.now() - heldOff > 700) flip();
});
const inPhoto = n => { // also through a shadow tree over the photo
  for (const box = $('sc-scroll'); n; n = n.getRootNode().host) if (box.contains(n)) return true;
  return false;
};
document.addEventListener('selectionchange', () => {
  if (!sc.open) return;
  const s = getSelection();
  const t = s && s.rangeCount && s.type === 'Range' && inPhoto(s.anchorNode)
    ? s.toString().replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  if (!t) { if (heldIn) { heldIn = false; heldOff = Date.now(); } return; } // the bar stays: its buttons still work
  heldIn = true;
  if (t !== held) { held = t; renderHeld(); }
});
$('sc-sel').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.to) put(b.dataset.to, heldValue().v);
  dropHeld();
});
$('sc-retake').addEventListener('click', () => shoot(sc));
$('sc-deep').addEventListener('click', () => run('default'));
sc.addEventListener('close', () => {
  seq++; // drop a reading still in progress: opened again, the photo is read again
  if (ctl) { ctl.abort(); ctl = null; }
  ed.appendChild(cam); pick = null; dropHeld();
});
ed.addEventListener('close', () => { // the photo was this item's
  if (url) URL.revokeObjectURL(url);
  url = ''; orig = photo = null; keptRun = -1; read = false; codes = []; sugg = []; extra = [];
  $('sc-img').removeAttribute('src');
});
}
