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
  const { data } = await worker.recognize(canvas);
  return data.text;
}
