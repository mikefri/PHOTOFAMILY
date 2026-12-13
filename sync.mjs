// MyPhoto v6 — MEGA + envois famille → galerie.
// Correctif : megajs expose nodeId (pas handle) → identifiants stables + réparation des entrées cassées.
import { File } from 'megajs';
import sharp from 'sharp';
import exifr from 'exifr';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const VERSION = 6;
const PUBLIER_GPS = false;
const IMAGES = /\.(jpe?g|png|webp|gif|heic|heif)$/i;
const LIEN = (process.env.MEGA_LINK || '')
  .trim().replace(/^["'`]+|["'`]+$/g, '').trim().replace('/collection/', '/folder/');

const json = fs.existsSync('photos.json')
  ? JSON.parse(fs.readFileSync('photos.json', 'utf8'))
  : { photos: [] };

// ---- Réparation : on jette les entrées sans identifiant (bug v5), elles seront réimportées ----
const avantReparation = json.photos.length;
json.photos = (json.photos || []).filter(p => p && typeof p.h === 'string' && p.h && p.h !== 'undefined');
if (json.photos.length !== avantReparation)
  console.log(`🔧 ${avantReparation - json.photos.length} entrée(s) cassée(s) retirée(s) — réimport propre.`);
fs.rmSync('thumbs/undefined.webp', { force: true });
for (const f of fs.existsSync('dist') ? fs.readdirSync('dist') : [])
  if (f.startsWith('undefined.')) fs.rmSync(`dist/${f}`, { force: true });

const connus = new Map(json.photos.map(p => [p.h, p]));
fs.mkdirSync('thumbs', { recursive: true });
fs.mkdirSync('dist', { recursive: true });
fs.mkdirSync('uploads', { recursive: true });

// Identifiant stable : nodeId (API megajs), repli handle, repli slug+hash du nom
function idPour(f) {
  if (f.nodeId) return String(f.nodeId);
  if (f.handle) return String(f.handle);
  const slug = (f.name || 'photo').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug + '-' + createHash('sha1').update(f.name || '').digest('hex').slice(0, 8);
}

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
function dateNom(nom) {
  const j = (nom || '').match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
  if (!j || +j[2] < 1 || +j[2] > 12 || +j[3] < 1 || +j[3] > 31) return null;
  const h = nom.slice(j.index + j[0].length).match(/(\d{2})\D?(\d{2})\D?(\d{2})/);
  return new Date(+j[1], +j[2] - 1, +j[3], h ? +h[1] : 12, h ? +h[2] : 0, h ? +h[3] : 0).getTime();
}
async function fabriquer(brut, ext, handle) {
  if (ext === '.jpeg') ext = '.jpg';
  if (ext === '.heif') ext = '.heic';
  const anime = ext === '.gif' || ext === '.webp';
  const m = await sharp(brut).metadata();
  const swap = (m.orientation || 1) >= 5;
  const ratio = +(((swap ? m.height : m.width) / (swap ? m.width : m.height)) || 1).toFixed(3);
  if (!fs.existsSync(`thumbs/${handle}.webp`)) {
    const dims = anime
      ? { width: 480, withoutEnlargement: true }
      : { width: 480, height: 480, fit: 'inside', withoutEnlargement: true };
    await sharp(brut, { animated: anime }).rotate().resize(dims)
      .webp({ quality: 72 }).toFile(`thumbs/${handle}.webp`);
  }
  if (ext === '.heic' || ext === '.jpg') {
    await sharp(brut).rotate().jpeg({ quality: 90 }).toFile(`dist/${handle}.jpg`);
    ext = '.jpg';
  } else {
    fs.writeFileSync(`dist/${handle}${ext}`, brut);
  }
  const exif = await exifr.parse(brut).catch(() => null);
  return { ext, ratio, exif };
}
function dateFinale(exif, nom, repli) {
  const prise = exif?.DateTimeOriginal || exif?.CreateDate;
  const t = prise ? +new Date(prise) : NaN;
  return Number.isFinite(t) ? t : (dateNom(nom) ?? repli ?? Date.now());
}

let traites = 0;

// ---------- 1) Envois famille (dossier uploads/) ----------
for (const mf of fs.readdirSync('uploads').filter(f => f.endsWith('.json'))) {
  const id = mf.slice(0, -5);
  try {
    const meta = JSON.parse(fs.readFileSync(`uploads/${mf}`, 'utf8'));
    const img = fs.readdirSync('uploads').find(f => f.startsWith(id + '.') && !f.endsWith('.json'));
    if (!img) { fs.rmSync(`uploads/${mf}`, { force: true }); continue; }
    if (connus.has(id)) {
      fs.rmSync(`uploads/${mf}`, { force: true });
      fs.rmSync(`uploads/${img}`, { force: true });
      continue;
    }
    console.log('📤 Envoi famille :', meta.n || img, meta.de ? `(de ${meta.de})` : '');
    const brut = fs.readFileSync(`uploads/${img}`);
    const { ext, ratio, exif } = await fabriquer(brut, (img.match(IMAGES) || ['.jpg'])[0].toLowerCase(), id);
    const dClient = Number.isFinite(+meta.d) && +meta.d > 0 ? +meta.d : null;
    const entree = {
      h: id, n: meta.n || img, e: ext,
      d: dateFinale(exif, meta.n || img, dClient
