// Diagnostic MEGA — lecture seule, ne modifie rien.
import { File } from 'megajs';
import fs from 'node:fs';

const brut = process.env.MEGA_LINK || '';
const LIEN = brut.replace('/collection/', '/folder/');
const IMAGES = /\.(jpe?g|png|webp|gif|heic|heif)$/i;

console.log('── Diagnostic MEGA ─────────────────────────');
if (!LIEN) {
  console.log('❌ Secret MEGA_LINK absent ou vide.');
  console.log('👉 Dépôt → Settings → Secrets and variables → Actions → New repository secret');
  console.log('   Nom : MEGA_LINK   Valeur : https://mega.nz/folder/XXXX#CLE');
  process.exit(1);
}
console.log('✅ Secret MEGA_LINK présent (' + LIEN.length + ' caractères).');
if (!/^https:\/\/mega\.nz\/(folder|collection)\//.test(LIEN) || !LIEN.includes('#')) {
  console.log('❌ Format inattendu. Lien attendu : https://mega.nz/folder/ID#CLE (ou /collection/ID#CLE).');
  console.log('   Reçu : ' + LIEN.slice(0, 60) + '…');
  process.exit(1);
}
console.log('✅ Format du lien valide.');

let racine;
try {
  racine = File.fromURL(LIEN);
  await racine.loadAttributes();
  console.log('✅ Dossier MEGA accessible : « ' + (racine.name || 'sans nom') + ' »');
} catch (e) {
  console.log('❌ Impossible d\'ouvrir le dossier : ' + e.message);
  console.log('👉 Le lien a peut-être été révoqué ou la clé est incomplète.');
  console.log('   Régénère le lien de partage MEGA (clic droit sur le dossier → Partager → Lien)');
  console.log('   puis mets à jour le secret MEGA_LINK.');
  process.exit(1);
}

let images = 0, autres = 0, dossiers = 0;
(function parcourir(n, prof) {
  for (const c of (n.children || [])) {
    const pad = '   '.repeat(prof);
    if (c.directory) {
      dossiers++;
      console.log(pad + '📁 ' + c.name);
      parcourir(c, prof + 1);
    } else if (IMAGES.test(c.name || '')) {
      images++;
      console.log(pad + '🖼 ' + c.name + '  (' + Math.round((c.size || 0) / 1024) + ' Ko)');
    } else {
      autres++;
      console.log(pad + '⏭ ' + c.name + '  (ignoré : pas une image)');
    }
  }
})(racine, 1);

console.log('────────────────────────────────────────────');
console.log(`📊 ${images} image(s), ${dossiers} dossier(s), ${autres} fichier(s) ignoré(s).`);

if (fs.existsSync('photos.json')) {
  const j = JSON.parse(fs.readFileSync('photos.json', 'utf8'));
  const mega = (j.photos || []).filter(p => p.src === 'mega').length;
  const famille = (j.photos || []).filter(p => p.src === 'famille').length;
  console.log(`📚 Galerie actuelle : ${j.photos.length} photo(s) — ${mega} MEGA, ${famille} famille.`);
}
if (images === 0) {
  console.log('⚠️ Aucune image trouvée dans le dossier MEGA partagé.');
  console.log('👉 Vérifie que tu as partagé le BON dossier (celui qui contient tes photos),');
  console.log('   et que le lien inclut bien la clé après le #.');
} else {
  console.log('✅ Tout est prêt : lance « Sync photos MEGA » pour importer ces ' + images + ' image(s).');
}
