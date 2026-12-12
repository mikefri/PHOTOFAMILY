// MyPhoto v5 — MEGA + envois famille → galerie, avec état MEGA explicite.
import { File } from 'megajs';
import sharp from 'sharp';
import exifr from 'exifr';
import fs from 'node:fs';

const VERSION = 5;
const PUBLIER_GPS = false;
const IMAGES = /\.(jpe?g|png|webp|gif|heic|heif)$/i;
const LIEN = (process.env.MEGA_LINK || '').replace('/collection/', '/folder/');

const json = fs.existsSync('photos.json')
  ? JSON.parse(fs.readFileSync('photos.json', 'utf8'))
  : { photos: [] };
const connus = new Map(json.photos.map(p => [p.h, p]));
fs.mkdirSync('thumbs', { recursive: true });
fs.mkdirSync('dist', { recursive: true });
fs.mkdirSync('uploads', { recursive: true });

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
const metas = fs.readdirSync('uploads').filter(f => f.endsWith('.json'));
for (const mf of metas) {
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
    const d = dateFinale(exif, meta.n || img, dClient ?? meta.u);
    const entree = {
      h: id, n: meta.n || img, e: ext, d, r: ratio,
      a: meta.a || '', de: meta.de || '',
      u: meta.u || Date.now(), src: 'famille', v: VERSION
    };
    json.photos.push(entree);
    connus.set(id, entree);
    fs.rmSync(`uploads/${mf}`, { force: true });
    fs.rmSync(`uploads/${img}`, { force: true });
    traites++;
  } catch (e) { console.error('❌ Envoi', id, ':', e.message); }
}

// ---------- 2) MEGA ----------
const mega = { configure: !!LIEN, ok: false, images: 0, erreur: null };
if (!LIEN) {
  console.log('⚠️ MEGA_LINK absent — MEGA sauté. Ajoute le secret dans Settings → Secrets and variables → Actions.');
} else {
  for (const p of json.photos) if (!p.src) p.src = 'mega';
  try {
    console.log('📂 Lecture du dossier MEGA…');
    const racine = File.fromURL(LIEN);
    await reessayer(() => racine.loadAttributes());
    mega.ok = true;
    console.log('✅ Dossier MEGA accessible : « ' + (racine.name || 'sans nom') + ' »');
    const fichiers = [];
    (function parcourir(n, album) {
      for (const c of (n.children || [])) {
        if (c.directory) parcourir(c, c.name || album);
        else if (IMAGES.test(c.name || '')) fichiers.push({ f: c, album });
      }
    })(racine, '');
    mega.images = fichiers.length;
    console.log(`🖼 ${fichiers.length} image(s) trouvée(s) dans MEGA.`);
    const presents = new Set(fichiers.map(x => x.f.handle));

    async function traiter({ f, album }) {
      const ancien = connus.get(f.handle);
      if (ancien && ancien.v === VERSION && (ancien.a || '') === album && ancien.src === 'mega') return false;
      console.log(ancien ? '🔄 Mise à jour :' : '📥 Nouvelle photo :', f.name);
      const brut = await reessayer(() => f.downloadBuffer());
      const { ext, ratio, exif } = await fabriquer(brut, f.name.match(IMAGES)[0].toLowerCase(), f.handle);
      const d = dateFinale(exif, f.name, f.timestamp ? f.timestamp * 1000 : null);
      const entree = {
        h: f.handle, n: f.name, e: ext, d, r: ratio, a: album,
        u: ancien?.u || ancien?.d || Date.now(), src: 'mega', v: VERSION
      };
      if (PUBLIER_GPS && exif?.latitude)
        entree.g = [+exif.latitude.toFixed(5), +exif.longitude.toFixed(5)];
      if (ancien) { Object.assign(ancien, entree); if (!entree.g) delete ancien.g; }
      else { json.photos.push(entree); connus.set(f.handle, entree); }
      return true;
    }
    const file = [...fichiers];
    async function ouvrier() {
      while (file.length) {
        const t = file.shift();
        try { if (await traiter(t)) traites++; }
        catch (e) { console.error('❌', t.f.name, ':', e.message); }
      }
    }
    await Promise.all([ouvrier(), ouvrier(), ouvrier()]);

    // Retraits côté MEGA uniquement
    const avant = json.photos.length;
    for (const p of json.photos)
      if (p.src === 'mega' && !presents.has(p.h)) fs.rmSync(`thumbs/${p.h}.webp`, { force: true });
    json.photos = json.photos.filter(p => p.src !== 'mega' || presents.has(p.h));
    console.log(`🗑 ${avant - json.photos.length} retrait(s) MEGA.`);
  } catch (e) {
    mega.erreur = String(e.message || e).slice(0, 200);
    console.error('❌ MEGA inaccessible :', mega.erreur);
    console.error('👉 Vérifie le lien de partage (révoqué ? clé incomplète ?) puis relance.');
    // On ne supprime RIEN : les photos MEGA existantes restent dans la galerie.
  }
}

json.photos.sort((a, b) => b.d - a.d);
json.mega = mega;
json.maj = new Date().toISOString();
fs.writeFileSync('photos.json', JSON.stringify(json, null, 1));
console.log(`✅ ${traites} traitement(s) — total : ${json.photos.length} photo(s).`);
if (mega.configure && !mega.ok) process.exitCode = 1; // échec visible si MEGA configuré mais cassé
