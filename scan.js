// QuickLog scanner: photo from the phone camera -> Claude reads the label (sample capability),
// plus native barcode reading where the browser has it. Suggestions are confirmed before filling.
{
const Q = window.QL, $ = id => document.getElementById(id);
const cam = $('cam'), sc = $('sc'), ed = $('ed');
const BD = 'BarcodeDetector' in window;
const MAP = { serial: 'serial', partNumber: 'pn', model: 'model', manufacturer: 'maker', warranty: 'warranty', type: 'type' };
const TYPE_KEYS = ['desktop', 'laptop', 'monitor', 'projector', 'board', 'printer', 'tablet', 'network', 'other'];
let sample = null, canImg = false, denied = false, target = null, photo = null, url = '', ctl = null, codes = [], sugg = [];

const avail = () => document.body.classList.toggle('no-scan', !BD && !(canImg && !denied) && !window.claude);
avail();
(async () => {
  try {
    if (window.claude && window.claude.use) {
      sample = await window.claude.use('sample');
      const lim = sample ? await sample.limits().catch(() => null) : null;
      canImg = !!(lim && lim.images);
      if (canImg && lim.images.mediaTypes && lim.images.mediaTypes.length) cam.accept = lim.images.mediaTypes.join(',');
    }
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
async function readBarcodes(blob) {
  if (!BD) return [];
  try {
    const found = await new window.BarcodeDetector().detect(await createImageBitmap(blob));
    return [...new Set(found.map(x => String(x.rawValue || '').trim()).filter(Boolean))].slice(0, 8);
  } catch (e) { return []; }
}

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
$('i-grid').addEventListener('click', e => {
  const b = e.target.closest('[data-scan]'); if (!b) return;
  target = b.dataset.scan; shoot(ed);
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
  Q.set(target, target === 'serial' || target === 'pn' ? b.dataset.v.toUpperCase() : b.dataset.v);
  Q.toast(Q.fmt(Q.L().filled, { n: 1 })); sc.close();
});
$('sc-fill').addEventListener('click', () => {
  const on = sugg.filter(s => s.on);
  on.forEach(s => Q.set(s.k, s.v));
  Q.toast(Q.fmt(Q.L().filled, { n: on.length })); sc.close();
});
$('sc-retake').addEventListener('click', () => shoot(sc));
$('sc-deep').addEventListener('click', () => run('default'));
sc.addEventListener('close', () => {
  if (ctl) { ctl.abort(); ctl = null; }
  ed.appendChild(cam);
  if (url) { URL.revokeObjectURL(url); url = ''; $('sc-img').removeAttribute('src'); }
});
}
