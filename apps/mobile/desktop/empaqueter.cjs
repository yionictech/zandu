// Prépare la configuration « single executable application » de Node à partir de la démo web
// exportée (dossier passé en argument) : chaque fichier devient une ressource de l'exécutable.
const { readdirSync, statSync, writeFileSync } = require('node:fs');
const { join, relative, resolve } = require('node:path');

const site = resolve(process.argv[2]);
const list = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else list.push(relative(site, full).split('\\').join('/'));
  }
};
walk(site);
writeFileSync(join(__dirname, 'manifest.json'), JSON.stringify(list));
const assets = { 'manifest.json': join(__dirname, 'manifest.json') };
for (const f of list) assets[f] = join(site, f);
writeFileSync(
  join(__dirname, 'sea-config.json'),
  JSON.stringify({
    main: join(__dirname, 'serveur.cjs'),
    output: join(__dirname, 'sea-prep.blob'),
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    assets,
  }),
);
console.log(`${list.length} fichiers`);
