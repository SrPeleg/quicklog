// QuickLog scanner: a photo from the phone camera, then suggestions the person confirms before anything is filled.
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
let sample = null, canImg = false, denied = false, target = null, photo = null, url = '', ctl = null, codes = [], sugg = [], seq = 0;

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
async function readBarcodes(blob) {
  try {
    if (!('BarcodeDetector' in window)) { if (!LOCAL) return []; await lib('bar'); }
    const found = await new window.BarcodeDetector().detect(await createImageBitmap(blob));
    return [...new Set(found.map(x => String(x.rawValue || '').trim()).filter(Boolean))].slice(0, 8);
  } catch (e) { return []; }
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
  const add = (k, v) => { if (v && !Q.skip(k) && !out.some(s => s.k === k)) out.push({ k, v, on: k === t || !Q.get(k) }); };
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
  out.sort((a, b) => (b.k === t) - (a.k === t));
  const have = new Set(out.map(s => s.v).concat(codes));
  const lines = txt.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s.length >= 3 && s.length <= 40 && /[A-Za-z0-9]/.test(s));
  out.extra = [...new Set(w.concat(lines))].filter(v => !have.has(v)).slice(0, 12).map(v => ({ v }));
  return out;
}
async function runLocal() {
  const l = Q.L(), my = ++seq, t = target;
  sugg = []; codes = []; renderSug();
  status(l.localReading, true);
  onProg = m => {
    if (my !== seq) return;
    status(Q.fmt(/recogn/i.test(m.status || '') ? l.localReadingP : l.localPrep, { p: Math.round((m.progress || 0) * 100) }), true);
  };
  const bc = readBarcodes(photo);
  let text = null;
  try { text = (await (await textReader()).recognize(photo)).data.text || ''; } catch (e) { text = null; }
  const b = await bc;
  if (my !== seq) return;
  codes = b; sugg = fromText(text, t);
  status(sugg.length || codes.length || sugg.extra.length ? l.found : text === null ? l.localFail : l.none, false);
  renderSug();
}

// ---------- dialog ----------
function status(text, busy) {
  $('sc-status').innerHTML = (busy ? '<span class="spin" aria-hidden="true"></span>' : '') + '<span>' + Q.esc(text) + '</span>';
}
function renderSug() {
  const l = Q.L();
  $('sc-sug').innerHTML = sugg.map((s, i) => {
    const now = Q.get(s.k);
    return '<li><label><input type="checkbox" data-i="' + i + '"' + (s.on ? ' checked' : '') + '><span>' + Q.esc(Q.label(s.k)) + '</span><bdi>' + Q.esc(s.v)
      + (now && now !== s.v ? '<span class="was">' + Q.esc(Q.fmt(l.current, { v: now })) + '</span>' : '') + '</bdi></label></li>';
  }).join('');
  const chips = codes.map(v => ({ v, tag: l.barcode })).concat(sugg.extra || []);
  $('sc-otherWrap').hidden = !chips.length;
  $('sc-otherH').textContent = Q.fmt(l.other, { f: Q.label(target) });
  $('sc-other').innerHTML = chips.map(c => '<button type="button" class="chip" data-v="' + Q.esc(c.v) + '">' + (c.tag ? Q.esc(c.tag) + ': ' : '') + '<bdi>' + Q.esc(c.v) + '</bdi></button>').join('');
  $('sc-fill').disabled = !sugg.some(s => s.on);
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
    out.push({ k, v, on: k === target || !Q.get(k) });
  });
  out.sort((a, b) => (b.k === target) - (a.k === target));
  const have = new Set(out.map(s => s.v));
  out.extra = (Array.isArray(o && o.lines) ? o.lines : []).map(x => String(x == null ? '' : x).trim().slice(0, 120)).filter(v => v && !have.has(v)).slice(0, 12).map(v => ({ v }));
  return out;
}

async function run(tier) {
  const l = Q.L();
  if (ctl) ctl.abort();
  $('sc-deep').hidden = true;
  if (LOCAL) return runLocal();
  const bc = readBarcodes(photo);
  if (!sample || !canImg || denied) {
    codes = await bc; sugg = [];
    if (target && codes.length) sugg = [{ k: target, v: codes[0], on: true }];
    status(codes.length ? l.found : l.noClaude, false); renderSug(); return;
  }
  status(tier === 'default' ? l.readingDeep : l.reading, true);
  sugg = []; codes = []; renderSug();
  const c = ctl = new AbortController();
  try {
    const [o, b] = await Promise.all([sample.json(prompt(Q.label(target)), { images: [photo], modelTier: tier, signal: c.signal }), bc]);
    if (c !== ctl) return;
    codes = b; sugg = fromClaude(o);
    if (!sugg.length && codes.length && target) sugg = [{ k: target, v: codes[0], on: true }];
    status(sugg.length || codes.length || (sugg.extra || []).length ? l.found : l.none, false);
    $('sc-deep').hidden = tier === 'default';
  } catch (e) {
    if (c !== ctl) return;
    codes = await bc;
    const code = e && e.code;
    if (code === 'cancelled') return;
    if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed', 'images_unavailable'].includes(code)) { denied = true; status(l.notGranted, false); }
    else { status(code === 'rate_limited' ? l.rate : code === 'image_rejected' ? l.imgBad : l.failed, false); $('sc-deep').hidden = code === 'rate_limited'; }
    sugg = target && codes.length ? [{ k: target, v: codes[0], on: true }] : [];
  }
  renderSug();
}

function shoot(fromDialog) {
  fromDialog.appendChild(cam); // keep the input inside the top dialog so the picker isn't blocked
  cam.value = ''; cam.click();
}
ed.addEventListener('click', e => { // field cameras, and in a batch the next-serial cameras
  const b = e.target.closest('[data-scan]'); if (!b) return;
  target = b.dataset.scan; shoot(ed);
  if (LOCAL) { textReader().catch(() => {}); if (!BD) lib('bar').catch(() => {}); } // get the readers ready while the photo is taken
});
cam.addEventListener('change', async () => {
  const f = cam.files && cam.files[0]; if (!f || !target) return;
  photo = await shrink(f);
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(photo);
  $('sc-img').src = url; $('sc-img').alt = Q.label(target);
  $('sc-for').textContent = Q.fmt(Q.L().scanFor, { f: Q.label(target) });
  sugg = []; codes = []; renderSug();
  if (!sc.open) sc.showModal();
  run('quick');
});
$('sc-sug').addEventListener('change', e => { const i = e.target.dataset.i; if (i != null && sugg[i]) { sugg[i].on = e.target.checked; $('sc-fill').disabled = !sugg.some(s => s.on); } });
$('sc-other').addEventListener('click', e => {
  const b = e.target.closest('[data-v]'); if (!b || !target) return;
  const m = Q.set(target, target === 'serial' || target === 'pn' ? b.dataset.v.toUpperCase() : b.dataset.v);
  Q.toast(typeof m === 'string' ? m : Q.fmt(Q.L().filled, { n: 1 })); sc.close();
});
$('sc-fill').addEventListener('click', () => {
  // A batch's serial answers with its own message ("Serial 5 added", or that it's already there); fields are counted.
  let said = '', n = 0;
  sugg.filter(s => s.on).forEach(s => { const m = Q.set(s.k, s.v); if (typeof m === 'string') said = m; else n++; });
  Q.toast([said, n ? Q.fmt(Q.L().filled, { n }) : ''].filter(Boolean).join(' ')); sc.close();
});
$('sc-retake').addEventListener('click', () => shoot(sc));
$('sc-deep').addEventListener('click', () => run('default'));
sc.addEventListener('close', () => {
  seq++; // drop a reading still in progress
  if (ctl) { ctl.abort(); ctl = null; }
  ed.appendChild(cam);
  if (url) { URL.revokeObjectURL(url); url = ''; $('sc-img').removeAttribute('src'); }
});
}
