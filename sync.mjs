// MyPhoto v2 — MEGA → GitHub + métadonnées EXIF
import { File } from 'megajs';
import sharp from 'sharp';
import exifr from 'exifr';
import fs from 'node:fs';

const PUBLIER_GPS = false; // ⚠️ dépôt public : ne pas activer à la légère (voir plus bas)

const LIEN = (process.env.MEGA_LINK || '').replace('/collection/', '/folder/');
if (!LIEN) { console.error("❌ Secret MEGA_LINK manquant"); process.exit(1); }

const json = fs.existsSync('photos.json')
  ? JSON.parse(fs.readFileSync('photos.json', 'utf8'))
  : { photos: [] };
const connus = new Map(json.photos.map(p => [p.h, p]));
fs.mkdirSync('thumbs', { recursive: true });
fs.mkdirSync('dist', { recursive: true });

const racine = File.fromURL(LIEN);
await racine.loadAttributes();
const IMAGES = /\.(jpe?g|png|webp|gif|heic)$/i;
const fichiers = [];
(function parcourir(n){
  for (const c of (n.children || [])) {
    if (c.directory) parcourir(c);
    else if (IMAGES.test(c.name || '')) fichiers.push(c);
  }
})(racine);

// Repli : date lisible dans le nom (captures d'écran, WhatsApp, Signal…)
function dateNom(nom){
  const j = nom.match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
  if (!j || +j[2] < 1 || +j[2] > 12 || +j[3] < 1 || +j[3] > 31) return null;
  const h = nom.slice(j.index + j[0].length).match(/(\d{2})\D?(\d{2})\D?(\d{2})/);
  return new Date(+j[1], +j[2]-1, +j[3], h ? +h[1] : 12, h ? +h[2] : 0, h ? +h[3] : 0).getTime();
}

let ajouts = 0;
for (const f of fichiers) {
  const ancien = connus.get(f.handle);
  if (ancien && ancien.v === 2) continue;      // déjà à jour → on passe
  console.log(ancien ? '🔄 Relecture EXIF :' : '📥 Nouvelle photo :', f.name);
  const brut = await f.downloadBuffer();
  let ext = f.name.match(IMAGES)[0].toLowerCase();
  if (ext === '.jpeg') ext = '.jpg';

  // 1) EXIF : vraie date de prise de vue
  const exif = await exifr.parse(brut).catch(() => null);
  const prise = exif?.DateTimeOriginal || exif?.CreateDate;
  const d = prise ? +new Date(prise)
        : dateNom(f.name) ?? (f.timestamp ? f.timestamp * 1000 : Date.now());

  // 2) Ratio largeur/hauteur (orientation EXIF comprise) pour la galerie
  const m = await sharp(brut).metadata();
  const swap = (m.orientation || 1) >= 5;
  const ratio = +(((swap ? m.height : m.width) / (swap ? m.width : m.height)) || 1).toFixed(3);

  // 3) Miniature (inchangée, on ne la refait pas si elle existe)
  if (!fs.existsSync(`thumbs/${f.handle}.webp`))
    await sharp(brut).rotate().resize(480, 480, { fit:'inside', withoutEnlargement:true })
      .webp({ quality: 72 }).toFile(`thumbs/${f.handle}.webp`);

  // 4) Photo complète — JPEG réencodé = EXIF retiré (vie privée)
  if (ext === '.heic' || ext === '.jpg') {
    await sharp(brut).rotate().jpeg({ quality: 90 }).toFile(`dist/${f.handle}.jpg`);
    ext = '.jpg';
  } else {
    fs.writeFileSync(`dist/${f.handle}${ext}`, brut);
  }

  const entree = { h: f.handle, n: f.name, e: ext, d, r: ratio, v: 2 };
  if (PUBLIER_GPS && exif?.latitude)
    entree.g = [+exif.latitude.toFixed(5), +exif.longitude.toFixed(5)];
  if (ancien) Object.assign(ancien, entree); else json.photos.push(entree);
  ajouts++;
}

const presents = new Set(fichiers.map(f => f.handle));
const avant = json.photos.length;
json.photos = json.photos.filter(p => presents.has(p.h));
json.photos.sort((a, b) => b.d - a.d);
json.maj = new Date().toISOString();
fs.writeFileSync('photos.json', JSON.stringify(json, null, 1));
console.log(`✅ ${ajouts} traitement(s), ${avant - json.photos.length} retrait(s) — total : ${json.photos.length}`);
