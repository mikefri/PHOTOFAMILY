// MyPhoto — copie les nouvelles photos de MEGA vers GitHub
import { File } from 'megajs';
import sharp from 'sharp';
import exifr from 'exifr';
import fs from 'node:fs';

const LIEN = (process.env.MEGA_LINK || '').replace('/collection/', '/folder/');
if (!LIEN) { console.error("❌ Secret MEGA_LINK manquant"); process.exit(1); }
const TOUT = process.env.REFRESH === 'true';   // case "Tout re-télécharger" du Run workflow

const json = fs.existsSync('photos.json')
  ? JSON.parse(fs.readFileSync('photos.json', 'utf8'))
  : { photos: [] };
const avant  = new Map(json.photos.map(p => [p.h, p]));
const connus = new Map(avant);
fs.mkdirSync('thumbs', { recursive: true });
fs.mkdirSync('dist',   { recursive: true });

// Lire le dossier MEGA partagé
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

// Sécurité : dossier vide = sûrement un souci MEGA → on n'efface pas la galerie
if (!fichiers.length && avant.size) {
  console.error("⚠️ Dossier MEGA vide ou illisible — sync annulée pour protéger la galerie.");
  process.exit(1);
}

const pause = ms => new Promise(r => setTimeout(r, ms));
let ajouts = 0, echecs = 0;

for (const f of fichiers) {
  if (!TOUT && connus.has(f.handle)) continue;   // déjà connue → on passe
  try {
    console.log('📥', f.name);
    const brut = await f.downloadBuffer();
    let ext = f.name.match(IMAGES)[0].toLowerCase();
    if (ext === '.jpeg') ext = '.jpg';

    // Miniature légère pour la galerie
    await sharp(brut).rotate()
      .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 72 })
      .toFile(`thumbs/${f.handle}.webp`);

    // Photo complète (convertie en JPEG si format iPhone HEIC)
    if (ext === '.heic') {
      await sharp(brut).rotate().jpeg({ quality: 90 }).toFile(`dist/${f.handle}.jpg`);
      ext = '.jpg';
    } else {
      fs.writeFileSync(`dist/${f.handle}${ext}`, brut);
    }

    // Vraie date de prise de vue (EXIF), sinon date d'ajout MEGA
    let d = (f.timestamp || Date.now() / 1000) * 1000;
    try {
      const exif = await exifr.parse(brut, { pick: ['DateTimeOriginal', 'CreateDate'] });
      const date = exif && (exif.DateTimeOriginal || exif.CreateDate);
      if (date instanceof Date && !isNaN(date)) d = +date;
    } catch {}

    connus.set(f.handle, { h: f.handle, n: f.name, e: ext, d });
    ajouts++;
    await pause(300);   // ménage les quotas de téléchargement MEGA
  } catch (e) {
    echecs++;
    console.warn(`⚠️ Échec pour ${f.name} : ${e.message} — réessayé à la prochaine sync`);
  }
}

// Retirer de la galerie les photos supprimées de MEGA + nettoyer
const presents  = new Set(fichiers.map(f => f.handle));
const supprimes = [...avant.values()].filter(p => !presents.has(p.h));
json.photos = [...connus.values()].filter(p => presents.has(p.h)).sort((a, b) => b.d - a.d);

// Supprimer les miniatures orphelines
const garde = new Set(json.photos.map(p => p.h + '.webp'));
for (const f of fs.readdirSync('thumbs')) {
  if (!garde.has(f)) fs.unlinkSync('thumbs/' + f);
}
// Liste des fichiers à retirer de la Release (lue par le workflow)
fs.writeFileSync('supprimes.txt', supprimes.map(p => p.h + p.e).join('\n'));

json.maj = new Date().toISOString();
fs.writeFileSync('photos.json', JSON.stringify(json, null, 1));
console.log(`✅ ${ajouts} traitement(s), ${echecs} échec(s), ${supprimes.length} retrait(s) — total : ${json.photos.length}`);
