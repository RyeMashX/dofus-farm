// Capture de la fenêtre du jeu (partage d'écran du navigateur) et lecture du texte (Tesseract, embarqué dans vendor/).
const ZONE_KEY = 'elevage-scan-zone';
let stream = null, video = null, worker = null, workerLoading = null;
const listeners = new Set();
export const onChange = fn => listeners.add(fn);
const emit = () => listeners.forEach(fn => fn());

export const isActive = () => !!stream;
export const canCapture = () => !!navigator.mediaDevices?.getDisplayMedia;

export async function start() {
  stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'window', frameRate: 5 }, audio: false });
  video = document.createElement('video');
  video.srcObject = stream; video.muted = true; video.playsInline = true;
  await video.play();
  stream.getVideoTracks()[0].addEventListener('ended', () => { stream = null; video = null; emit(); });
  emit();
}
export function stop() { stream?.getTracks().forEach(t => t.stop()); stream = null; video = null; emit(); }

export function grab() {
  if (!video) throw new Error('Capture non active');
  const c = document.createElement('canvas');
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  return c;
}
export async function fromBlob(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0);
  return c;
}

// Zone du panneau de filtres, en fractions de l'image (mémorisée dans ce navigateur)
export const getZone = () => { try { return JSON.parse(localStorage.getItem(ZONE_KEY)); } catch { return null; } };
export const setZone = z => { try { z ? localStorage.setItem(ZONE_KEY, JSON.stringify(z)) : localStorage.removeItem(ZONE_KEY); } catch {} };
export function crop(canvas, z) {
  if (!z) return canvas;
  const x = Math.round(z.x * canvas.width), y = Math.round(z.y * canvas.height);
  const w = Math.max(4, Math.round(z.w * canvas.width)), h = Math.max(4, Math.round(z.h * canvas.height));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return c;
}

// Texte clair sur fond sombre → niveaux de gris inversés, contraste étiré, agrandi : bien meilleur pour l'OCR
export function preprocess(src) {
  const f = Math.max(1, Math.min(3, 640 / src.width));
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * f); c.height = Math.round(src.height * f);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    const v = 255 - (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = v; if (v < lo) lo = v; if (v > hi) hi = v;
  }
  const k = hi > lo ? 255 / (hi - lo) : 1;
  for (let i = 0; i < d.length; i += 4) { const v = (d[i] - lo) * k; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  c.scale = f;
  return c;
}

const abs = p => new URL(p, document.baseURI).href;
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Chargement impossible : ' + src)); document.head.appendChild(s); });
}
export async function ocr(canvas) {
  if (!worker) {
    workerLoading ||= (async () => {
      if (!window.Tesseract) await loadScript(abs('vendor/tesseract/tesseract.min.js'));
      const w = await window.Tesseract.createWorker('fra', 1, {
        workerPath: abs('vendor/tesseract/worker.min.js'), corePath: abs('vendor/tesseract/core/'),
        langPath: abs('vendor/tesseract/lang'), gzip: true, cacheMethod: 'none',
      });
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      worker = w;
    })();
    await workerLoading;
  }
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  return data;
}

// Case cochée, onglet actif, titre de filtre actif : le jeu écrit le libellé en jaune, nettement plus lumineux que
// le lavande des libellés inactifs. La couleur souffre de la compression vidéo du partage d'écran, la luminosité non :
// on mesure donc la luminance haute (85e centile) des pixels du libellé.
function brightness(src, x0, y0, x1, y1) {
  const x = Math.max(0, Math.floor(x0)), y = Math.max(0, Math.floor(y0));
  const w = Math.min(src.width - x, Math.ceil(x1 - x0)), h = Math.min(src.height - y, Math.ceil(y1 - y0));
  if (w <= 0 || h <= 0) return null;
  const d = src.getContext('2d').getImageData(x, y, w, h).data, v = [];
  for (let i = 0; i < d.length; i += 4) { const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; if (l > 95) v.push(l); }
  if (v.length < 8) return null;
  v.sort((a, b) => a - b);
  return v[Math.floor(v.length * 0.85)];
}
const box = (ws, s) => ({ x0: Math.min(...ws.map(w => w.bbox.x0)) / s, y0: Math.min(...ws.map(w => w.bbox.y0)) / s, x1: Math.max(...ws.map(w => w.bbox.x1)) / s, y1: Math.max(...ws.map(w => w.bbox.y1)) / s });
// Lignes OCR avec un indice « mis en évidence » de 0 à 1 (recalé sur la capture), et onglet actif (ETABLE ou ENCLOS)
export function readLines(src, data, scale) {
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const ws = (l.words || []).filter(w => /[A-Za-zÀ-ÿ]{3,}/.test(w.text));
    const bb = ws.length ? box(ws, scale) : null;
    lines.push({ text: l.text.replace(/\n$/, ''), lum: bb ? brightness(src, bb.x0, bb.y0, bb.x1, bb.y1) : null, y: l.bbox.y0, y1: l.bbox.y1 });
    const et = (l.words || []).find(w => /ETABLE|ÉTABLE/i.test(w.text)), en = (l.words || []).find(w => /ENCLOS/i.test(w.text));
    if (et && en) {
      const a = box([et], scale), c = box([en], scale);
      const le = brightness(src, a.x0, a.y0, a.x1, a.y1), ln = brightness(src, c.x0, c.y0, c.x1, c.y1);
      if (le != null && ln != null && Math.abs(le - ln) > 10) lines.tab = le > ln ? 'etable' : 'enclos';
    }
  }
  // Référence : la plupart des lignes sont inactives (médiane) ; la plus lumineuse est active s'il y en a une
  const ls = lines.map(l => l.lum).filter(v => v != null).sort((a, b) => a - b);
  const base = ls.length ? ls[Math.floor(ls.length / 2)] : 0, top = ls.length ? ls[ls.length - 1] : 0;
  for (const l of lines) l.yellow = l.lum == null || top - base < 12 ? null : Math.max(0, Math.min(1, (l.lum - base) / (top - base)));
  lines.sort((a, b) => a.y - b.y);
  return lines;
}

// Nombres de la colonne de droite (compteurs du panneau). Un libellé sur deux lignes a son nombre centré entre
// les deux : l'OCR de la page le rate ou le lit mal (« “ », « ! », « 9 » pour 0). On relit donc cette colonne
// seule, chiffres uniquement, et on rattache chaque nombre à la ligne de texte la plus proche (line.num).
export async function readCounts(pre, data, lines) {
  const words = (data.blocks || []).flatMap(b => b.paragraphs || []).flatMap(p => p.lines || []).flatMap(l => l.words || []);
  const W = pre.width;
  // Bord gauche de la colonne : les nombres bien lus en fin de ligne ; sinon le dernier cinquième
  const nums = words.filter(w => /^[\(\[]?[0-9oOQ]{1,4}[\)\]]?$/.test(w.text) && w.bbox.x0 > W * 0.55);
  const xs = nums.map(w => w.bbox.x0).sort((a, b) => a - b), xe = nums.map(w => w.bbox.x1).sort((a, b) => a - b);
  const x0 = Math.max(0, (xs.length >= 3 ? xs[Math.floor(xs.length * 0.2)] : W * 0.8) - W * 0.03);
  const x1 = Math.min(W, (xe.length >= 3 ? xe[Math.floor(xe.length * 0.8)] : W * 0.95) + W * 0.03);
  // bande agrandie ×2 avec une marge blanche : une image très étroite est mal découpée par l'OCR
  const K = 2, PAD = 40, cw = Math.round(x1 - x0);
  const c = document.createElement('canvas'); c.width = cw * K + PAD * 2; c.height = pre.height * K;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(pre, x0, 0, cw, pre.height, PAD, 0, cw * K, pre.height * K);
  // noir sur blanc franc : le fond gris du panneau gêne la découpe en lignes
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const t = d[i] < 140 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = t; d[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  // Chaque nombre est une bande de lignes de pixels sombres : on les repère, puis on lit chacune seule (une
  // lecture de toute la colonne d'un coup en saute parfois)
  const rows = [];
  for (let y = 0; y < c.height; y++) {
    let n = 0;
    for (let x = PAD; x < c.width - PAD; x++) if (d[(y * c.width + x) * 4] === 0) n++;
    rows.push(n);
  }
  const segs = [];
  for (let y = 0; y < rows.length; y++) {
    if (rows[y] < 2) continue;
    const last = segs[segs.length - 1];
    if (last && y - last.y1 <= 3 * K) last.y1 = y; else segs.push({ y0: y, y1: y });
  }
  const found = [];
  await worker.setParameters({ tessedit_char_whitelist: '0123456789', tessedit_pageseg_mode: '7' });
  try {
    for (const sg of segs) {
      const h = sg.y1 - sg.y0 + 1;
      if (h < 8 * K || h > 60 * K) continue;                                   // trait de séparation, bruit, bloc
      if (Math.max(...rows.slice(sg.y0, sg.y1 + 1)) > (c.width - 2 * PAD) * 0.8) continue;   // ligne horizontale
      const m = 12 * K, s = document.createElement('canvas');
      s.width = c.width; s.height = h + 2 * m;
      const sgx = s.getContext('2d'); sgx.fillStyle = '#fff'; sgx.fillRect(0, 0, s.width, s.height);
      sgx.drawImage(c, 0, sg.y0, c.width, h, 0, m, c.width, h);
      const r = (await worker.recognize(s, {}, { text: true })).data;
      const t = (r.text || '').replace(/\s+/g, '');
      if (/^\d{1,4}$/.test(t) && (r.confidence ?? 100) > 30) found.push({ text: t, bbox: { y0: sg.y0, y1: sg.y1 } });
    }
  } finally { await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '6' }); }
  const txt = lines.filter(l => /[A-Za-zÀ-ÿ]{3,}/.test(l.text) && l.y1 != null);
  for (const w of found) {
    const cy = (w.bbox.y0 + w.bbox.y1) / 2 / K;
    let best = null;
    for (const l of txt) { const d = cy < l.y ? l.y - cy : cy > l.y1 ? cy - l.y1 : 0; if (!best || d < best.d) best = { d, l }; }
    if (best && best.d < (best.l.y1 - best.l.y) * 1.2) { best.l.num = parseInt(w.text, 10); best.l.numY = cy; }
  }
  lines.numsRead = found.length;
  return found.length;
}
