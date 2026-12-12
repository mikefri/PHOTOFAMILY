// MyPhoto v3 — MEGA → GitHub : EXIF, ratios, albums (dossiers MEGA), date d'ajout
import { File } from 'megajs';
import sharp from 'sharp';
import exifr from 'exifr';
import fs from 'node:fs';

const VERSION = 3;
const PUBLIER_GPS = false; // dépôt public : ne publie pas les coordonnées GPS

const LIEN = (process.env.MEGA_LINK || '').replace('/collection/', '/folder/');
if (!LIEN) { console.error('❌ Secret MEGA_LINK manquant'); process.exit(1); }

const json = fs.existsSync('photos.json')
  ? JSON.parse(fs.readFileSync('photos.json', 'utf8'))
  : { photos: [] };
const connus = new Map(json.photos.map(p => [p.h, p]));
fs.mkdirSync('thumbs', { recursive: true });
fs.mkdirSync('dist', { recursive: true });

const pause = ms => new Promise(r => setTimeout(r, ms));
async function reessayer(fn, essais = 3) {
  for (let n = 1; ; n++) {
    try { return await fn(); }
    catch (e) {
      if (n >= essais) throw e;
      console.warn(`⚠️ Essai ${n} échoué (${e.message}), nouvel essai…`);
      await pause(2000 * n);
    }
  }
}

console.log('📂 Lecture du dossier MEGA…');
const racine = File.fromURL(LIEN);
await reessayer(() => racine.loadAttributes());

const IMAGES = /\.(jpe?g|png|webp|gif|heic)$/i;
const fichiers = [];
(function parcourir(n, album) {
  for (const c of (n.children || [])) {
    if (c.directory) parcourir(c, c.name || album);
    else if (IMAGES.test(c.name || '')) fichiers.push({ f: c, album });
  }
})(racine, '');

// Repli : date lisible dans le nom (captures d'écran, WhatsApp, Signal…)
function dateNom(nom) {
  const j = nom.match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
  if (!j || +j[2] < 1 || +j[2] > 12 || +j[3] < 1 || +j[3] > 31) return null;
  const h = nom.slice(j.index + j[0].length).match(/(\d{2})\D?(\d{2})\D?(\d{2})/);
  return new Date(+j[1], +j[2] - 1, +j[3], h ? +h[1] : 12, h ? +h[2] : 0, h ? +h[3] : 0).getTime();
}

async function traiter({ f, album }) {
  const ancien = connus.get(f.handle);
  if (ancien && ancien.v === VERSION && (ancien.a || '') === album) return false;
  console.log(ancien ? '🔄 Mise à jour :' : '📥 Nouvelle photo :', f.name);
  const brut = await reessayer(() => f.downloadBuffer());
  let ext = f.name.match(IMAGES)[0].toLowerCase();
  if (ext === '.jpeg') ext = '.jpg';
  const anime = ext === '.gif' || ext === '.webp';

  // 1) EXIF : vraie date de prise de vue
  const exif = await exifr.parse(brut).catch(() => null);
  const prise = exif?.DateTimeOriginal || exif?.CreateDate;
  const tExif = prise ? +new Date(prise) : NaN;
  const d = Number.isFinite(tExif) ? tExif
    : (dateNom(f.name) ?? (f.timestamp ? f.timestamp * 1000 : Date.now()));

  // 2) Ratio largeur/hauteur (orientation EXIF comprise)
  const m = await sharp(brut).metadata();
  const swap = (m.orientation || 1) >= 5;
  const ratio = +(((swap ? m.height : m.width) / (swap ? m.width : m.height)) || 1).toFixed(3);

  // 3) Miniature (GIF/WebP animés conservés)
  if (!fs.existsSync(`thumbs/${f.handle}.webp`)) {
    const dims = anime
      ? { width: 480, withoutEnlargement: true }
      : { width: 480, height: 480, fit: 'inside', withoutEnlargement: true };
    await sharp(brut, { animated: anime }).rotate().resize(dims)
      .webp({ quality: 72 }).toFile(`thumbs/${f.handle}.webp`);
  }

  // 4) Photo complète — JPEG réencodé = EXIF retiré (vie privée)
  if (ext === '.heic' || ext === '.jpg') {
    await sharp(brut).rotate().jpeg({ quality: 90 }).toFile(`dist/${f.handle}.jpg`);
    ext = '.jpg';
  } else {
    fs.writeFileSync(`dist/${f.handle}${ext}`, brut);
  }

  const entree = {
    h: f.handle, n: f.name, e: ext, d, r: ratio,
    a: album,                                  // album = dossier MEGA parent
    u: ancien?.u || ancien?.d || Date.now(),   // date d'ajout (badge 🆕)
    v: VERSION
  };
  if (PUBLIER_GPS && exif?.latitude)
    entree.g = [+exif.latitude.toFixed(5), +exif.longitude.toFixed(5)];
  if (ancien) { Object.assign(ancien, entree); if (!entree.g) delete ancien.g; }
  else json.photos.push(entree);
  return true;
}

// 3 téléchargements en parallèle
let traites = 0;
const file = [...fichiers];
async function ouvrier() {
  while (file.length) {
    const t = file.shift();
    try { if (await traiter(t)) traites++; }
    catch (e) { console.error('❌', t.f.name, ':', e.message); }
  }
}
await Promise.all([ouvrier(), ouvrier(), ouvrier()]);

// Retraits : galerie + miniatures
const presents = new Set(fichiers.map(x => x.f.handle));
const avant = json.photos.length;
for (const p of json.photos) if (!presents.has(p.h)) fs.rmSync(`thumbs/${p.h}.webp`, { force: true });
json.photos = json.photos.filter(p => presents.has(p.h));
json.photos.sort((a, b) => b.d - a.d);
json.maj = new Date().toISOString();
fs.writeFileSync('photos.json', JSON.stringify(json, null, 1));
console.log(`✅ ${traites} traitement(s), ${avant - json.photos.length} retrait(s) — total : ${json.photos.length}`);
