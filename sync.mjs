// MyPhoto v6.1 — MEGA + envois famille → galerie.
// Correctif : megajs expose nodeId (pas handle) → identifiants stables + réparation.
// Format robuste au copier-coller : une propriété par ligne, pas de ?? ni ?.
import { File } from 'megajs';
import sharp from 'sharp';
import exifr from 'exifr';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const VERSION = 6;
const PUBLIER_GPS = false;
const IMAGES = /\.(jpe?g|png|webp|gif|heic|heif)$/i;

const LIEN_BRUT = process.env.MEGA_LINK || '';
const LIEN = LIEN_BRUT.trim()
  .replace(/^["'`]+/, '')
  .replace(/["'`]+$/, '')
  .trim()
  .replace('/collection/', '/folder/');

const json = fs.existsSync('photos.json')
  ? JSON.parse(fs.readFileSync('photos.json', 'utf8'))
  : { photos: [] };

// ---- Réparation : on retire les entrées sans identifiant (bug v5) ----
const avantReparation = json.photos.length;
json.photos = (json.photos || []).filter(function (p) {
  return p && typeof p.h === 'string' && p.h !== '' && p.h !== 'undefined';
});
if (json.photos.length !== avantReparation) {
  console.log('🔧 ' + (avantReparation - json.photos.length) + ' entrée(s) cassée(s) retirée(s) — réimport propre.');
}
fs.rmSync('thumbs/undefined.webp', { force: true });
if (fs.existsSync('dist')) {
  for (const f of fs.readdirSync('dist')) {
    if (f.startsWith('undefined.')) fs.rmSync('dist/' + f, { force: true });
  }
}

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
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug + '-' + createHash('sha1').update(f.name || '').digest('hex').slice(0, 8);
}

const pause = function (ms) { return new Promise(r => setTimeout(r, ms)); };

async function reessayer(fn, essais) {
  const max = essais || 3;
  for (let n = 1; ; n++) {
    try {
      return await fn();
    } catch (e) {
      if (n >= max) throw e;
      console.warn('⚠️ Essai ' + n + ' échoué (' + e.message + '), nouvel essai…');
      await pause(2000 * n);
    }
  }
}

function dateNom(nom) {
  const j = (nom || '').match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
  if (!j) return null;
  const mois = +j[2];
  const jour = +j[3];
  if (mois < 1 || mois > 12 || jour < 1 || jour > 31) return null;
  const reste = nom.slice(j.index + j[0].length);
  const h = reste.match(/(\d{2})\D?(\d{2})\D?(\d{2})/);
  const hh = h ? +h[1] : 12;
  const mm = h ? +h[2] : 0;
  const ss = h ? +h[3] : 0;
  return new Date(+j[1], mois - 1, jour, hh, mm, ss).getTime();
}

async function fabriquer(brut, ext, handle) {
  let extension = ext;
  if (extension === '.jpeg') extension = '.jpg';
  if (extension === '.heif') extension = '.heic';
  const anime = extension === '.gif' || extension === '.webp';
  const m = await sharp(brut).metadata();
  const swap = (m.orientation || 1) >= 5;
  const largeur = swap ? m.height : m.width;
  const hauteur = swap ? m.width : m.height;
  const ratio = +((largeur / hauteur) || 1).toFixed(3);
  if (!fs.existsSync('thumbs/' + handle + '.webp')) {
    const dims = anime
      ? { width: 480, withoutEnlargement: true }
      : { width: 480, height: 480, fit: 'inside', withoutEnlargement: true };
    await sharp(brut, { animated: anime }).rotate().resize(dims)
      .webp({ quality: 72 })
      .toFile('thumbs/' + handle + '.webp');
  }
  if (extension === '.heic' || extension === '.jpg') {
    await sharp(brut).rotate().jpeg({ quality: 90 }).toFile('dist/' + handle + '.jpg');
    extension = '.jpg';
  } else {
    fs.writeFileSync('dist/' + handle + extension, brut);
  }
  const exif = await exifr.parse(brut).catch(function () { return null; });
  return { ext: extension, ratio: ratio, exif: exif };
}

function dateFinale(exif, nom, repli) {
  const prise = exif ? (exif.DateTimeOriginal || exif.CreateDate) : null;
  const t = prise ? +new Date(prise) : NaN;
  if (Number.isFinite(t)) return t;
  const dn = dateNom(nom);
  if (dn !== null) return dn;
  if (repli) return repli;
  return Date.now();
}

let traites = 0;

// ---------- 1) Envois famille (dossier uploads/) ----------
const metas = fs.readdirSync('uploads').filter(f => f.endsWith('.json'));
for (const mf of metas) {
  const id = mf.slice(0, -5);
  try {
    const meta = JSON.parse(fs.readFileSync('uploads/' + mf, 'utf8'));
    const img = fs.readdirSync('uploads').find(f => f.startsWith(id + '.') && !f.endsWith('.json'));
    if (!img) {
      fs.rmSync('uploads/' + mf, { force: true });
      continue;
    }
    if (connus.has(id)) {
      fs.rmSync('uploads/' + mf, { force: true });
      fs.rmSync('uploads/' + img, { force: true });
      continue;
    }
    console.log('📤 Envoi famille :', meta.n || img, meta.de ? '(de ' + meta.de + ')' : '');
    const brut = fs.readFileSync('uploads/' + img);
    const extBrute = (img.match(IMAGES) || ['.jpg'])[0].toLowerCase();
    const fab = await fabriquer(brut, extBrute, id);
    const nomFichier = meta.n || img;
    const repli = (Number.isFinite(+meta.d) && +meta.d > 0)
      ? +meta.d
      : (meta.u || Date.now());
    const entree = {
      h: id,
      n: nomFichier,
      e: fab.ext,
      d: dateFinale(fab.exif, nomFichier, repli),
      r: fab.ratio,
      a: meta.a || '',
      de: meta.de || '',
      u: meta.u || Date.now(),
      src: 'famille',
      v: VERSION
    };
    json.photos.push(entree);
    connus.set(id, entree);
    fs.rmSync('uploads/' + mf, { force: true });
    fs.rmSync('uploads/' + img, { force: true });
    traites++;
  } catch (e) {
    console.error('❌ Envoi', id, ':', e.message);
  }
}

// ---------- 2) MEGA ----------
const mega = { configure: !!LIEN, ok: false, images: 0, erreur: null };
if (!LIEN) {
  console.log('⚠️ MEGA_LINK absent — MEGA sauté.');
} else {
  for (const p of json.photos) {
    if (!p.src) p.src = 'mega';
  }
  try {
    console.log('📂 Lecture du dossier MEGA…');
    const racine = File.fromURL(LIEN);
    await reessayer(function () { return racine.loadAttributes(); });
    mega.ok = true;
    const fichiers = [];
    (function parcourir(n, album) {
      for (const c of (n.children || [])) {
        if (c.directory) parcourir(c, c.name || album);
        else if (IMAGES.test(c.name || '')) fichiers.push({ f: c, album: album, id: idPour(c) });
      }
    })(racine, '');
    mega.images = fichiers.length;
    console.log('🖼 ' + fichiers.length + ' image(s) trouvée(s) dans MEGA.');
    const presents = new Set(fichiers.map(x => x.id));

    async function traiter(item) {
      const f = item.f;
      const album = item.album;
      const id = item.id;
      const ancien = connus.get(id);
      if (ancien && ancien.v === VERSION && (ancien.a || '') === album && ancien.src === 'mega') {
        return false;
      }
      console.log(ancien ? '🔄 Mise à jour :' : '📥 Nouvelle photo :', f.name, '[' + id + ']');
      const brut = await reessayer(function () { return f.downloadBuffer(); });
      const extBrute = f.name.match(IMAGES)[0].toLowerCase();
      const fab = await fabriquer(brut, extBrute, id);
      const repli = f.timestamp ? f.timestamp * 1000 : null;
      const entree = {
        h: id,
        n: f.name,
        e: fab.ext,
        d: dateFinale(fab.exif, f.name, repli),
        r: fab.ratio,
        a: album,
        u: ancien ? (ancien.u || Date.now()) : Date.now(),
        src: 'mega',
        v: VERSION
      };
      if (PUBLIER_GPS && fab.exif && fab.exif.latitude) {
        entree.g = [+fab.exif.latitude.toFixed(5), +fab.exif.longitude.toFixed(5)];
      }
      if (ancien) {
        Object.assign(ancien, entree);
        if (!entree.g) delete ancien.g;
      } else {
        json.photos.push(entree);
        connus.set(id, entree);
      }
      return true;
    }

    const file = fichiers.slice();
    async function ouvrier() {
      while (file.length) {
        const t = file.shift();
        try {
          if (await traiter(t)) traites++;
        } catch (e) {
          console.error('❌', t.f.name, ':', e.message);
        }
      }
    }
    await Promise.all([ouvrier(), ouvrier(), ouvrier()]);

    const avant = json.photos.length;
    json.photos = json.photos.filter(p => p.src !== 'mega' || presents.has(p.h));
    console.log('🗑 ' + (avant - json.photos.length) + ' retrait(s) MEGA.');
  } catch (e) {
    mega.erreur = String(e.message || e).slice(0, 200);
    console.error('❌ MEGA inaccessible :', mega.erreur);
  }
}

// ---------- 3) Dédoublonnage + tri + nettoyage des miniatures orphelines ----------
const parId = new Map();
for (const p of json.photos) parId.set(p.h, p);
json.photos = Array.from(parId.values()).sort(function (a, b) {
  return (b.d - a.d) || (b.u - a.u);
});
const idsValides = new Set(json.photos.map(p => p.h));
for (const f of fs.readdirSync('thumbs')) {
  if (f.endsWith('.webp') && !idsValides.has(f.slice(0, -5))) {
    console.log('🧹 Miniature orpheline supprimée :', f);
    fs.rmSync('thumbs/' + f, { force: true });
  }
}

json.mega = mega;
json.maj = new Date().toISOString();
fs.writeFileSync('photos.json', JSON.stringify(json, null, 1));
console.log('✅ ' + traites + ' traitement(s) — total : ' + json.photos.length + ' photo(s).');
if (mega.configure && !mega.ok) process.exitCode = 1;
