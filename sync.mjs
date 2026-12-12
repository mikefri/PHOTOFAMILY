// MyPhoto — copie les nouvelles photos de MEGA vers GitHub
import { File } from 'megajs';
import sharp from 'sharp';
import fs from 'node:fs';

const LIEN = (process.env.MEGA_LINK || '').replace('/collection/', '/folder/');
if (!LIEN) { console.error("❌ Secret MEGA_LINK manquant"); process.exit(1); }

const json = fs.existsSync('photos.json')
  ? JSON.parse(fs.readFileSync('photos.json', 'utf8'))
  : { photos: [] };
const connus = new Set(json.photos.map(p => p.h));
fs.mkdirSync('thumbs', { recursive: true });
fs.mkdirSync('dist', { recursive: true });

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

let ajouts = 0;
for (const f of fichiers) {
  if (connus.has(f.handle)) continue;          // déjà connue → on passe
  console.log('📥 Nouvelle photo :', f.name);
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
  json.photos.push({ h: f.handle, n: f.name, e: ext, d: (f.timestamp || Date.now()/1000) * 1000 });
  ajouts++;
}

// Retirer de la galerie les photos supprimées de MEGA
const presents = new Set(fichiers.map(f => f.handle));
const avant = json.photos.length;
json.photos = json.photos.filter(p => presents.has(p.h));
json.photos.sort((a, b) => b.d - a.d);
json.maj = new Date().toISOString();
fs.writeFileSync('photos.json', JSON.stringify(json, null, 1));
console.log(`✅ ${ajouts} ajout(s), ${avant - json.photos.length} retrait(s) — total : ${json.photos.length}`);
