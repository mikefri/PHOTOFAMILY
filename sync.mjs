// MyPhoto — copie les nouvelles photos de MEGA vers GitHub
// Version 2 : chaque photo est identifiée par son NOM (plus par son identifiant MEGA)
import { File } from 'megajs';
import sharp from 'sharp';
import fs from 'node:fs';
import crypto from 'node:crypto';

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
(function parcourir(n, chemin) {
  for (const c of (n.children || [])) {
    const nom = c.name || '';
    if (c.directory) parcourir(c, chemin + nom + '/');
    else if (IMAGES.test(nom)) fichiers.push({ f: c, chemin: chemin + nom });
  }
})(racine, '');

// Identifiant unique et "propre" fabriqué à partir du nom de la photo
function idPour(chemin) {
  const base = chemin
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // enlève les accents
    .replace(/\.[^.]+$/, '')                        // enlève l'extension
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')                    // espaces et symboles → tirets
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'photo';
  const empreinte = crypto.createHash('sha1').update(chemin).digest('hex').slice(0, 8);
  return `${base}-${empreinte}`;
}

let ajouts = 0;
const vus = new Set();
for (const { f, chemin } of fichiers) {
  const id = idPour(chemin);
  if (vus.has(id)) continue;      // doublon → on ignore
  vus.add(id);
  if (connus.has(id)) continue;   // déjà dans la galerie → on passe
  console.log('📥 Nouvelle photo :', chemin, '→', id);
  const brut = await f.downloadBuffer();
  let ext = chemin.match(IMAGES)[0].toLowerCase();
  if (ext === '.jpeg') ext = '.jpg';

  // Miniature légère pour la galerie
  await sharp(brut).rotate()
    .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 72 })
    .toFile(`thumbs/${id}.webp`);

  // Photo complète (convertie en JPEG si format iPhone HEIC)
  if (ext === '.heic') {
    await sharp(brut).rotate().jpeg({ quality: 90 }).toFile(`dist/${id}.jpg`);
    ext = '.jpg';
  } else {
    fs.writeFileSync(`dist/${id}${ext}`, brut);
  }
  json.photos.push({ h: id, n: f.name, e: ext, d: (f.timestamp || Date.now() / 1000) * 1000 });
  ajouts++;
}

// Retirer de la galerie les photos supprimées de MEGA + les anciennes fiches cassées
const avant = json.photos.length;
json.photos = json.photos.filter(p => vus.has(p.h));
json.photos.sort((a, b) => b.d - a.d);
json.maj = new Date().toISOString();
fs.writeFileSync('photos.json', JSON.stringify(json, null, 1));
console.log(`✅ ${ajouts} ajout(s), ${avant - json.photos.length} retrait(s) — total : ${json.photos.length}`);
