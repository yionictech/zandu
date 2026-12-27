// Démo Zandu pour ordinateur (docs/exploitation/demo-pc.md) : un seul fichier exécutable qui
// sert la démonstration web (données fictives) sur cet ordinateur et ouvre le navigateur.
const http = require('node:http');
const sea = require('node:sea');
const { extname } = require('node:path');
const { exec } = require('node:child_process');

const files = new Set(JSON.parse(sea.getAsset('manifest.json', 'utf8')));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  let key = decodeURIComponent(new URL(req.url, 'http://local').pathname).slice(1);
  if (key === '' || key.endsWith('/')) key += 'index.html';
  // Application d'une seule page : toute adresse inconnue (/sante, /compte…) ouvre index.html.
  if (!files.has(key)) key = 'index.html';
  res.writeHead(200, {
    'Content-Type': TYPES[extname(key).toLowerCase()] ?? 'application/octet-stream',
  });
  res.end(Buffer.from(sea.getAsset(key)));
});

// Port fixe : le navigateur garde les données de la démo d'un lancement à l'autre.
const open = () => {
  const url = `http://localhost:${server.address().port}/`;
  console.log(
    `Démo Zandu ouverte : ${url}\nGardez cette fenêtre ouverte ; fermez-la pour arrêter.`,
  );
  const cmd =
    process.platform === 'win32'
      ? `start "" "${url}"`
      : process.platform === 'darwin'
        ? `open "${url}"`
        : `xdg-open "${url}"`;
  if (!process.env.ZANDU_NO_BROWSER) exec(cmd);
};
server.once('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  server.listen(0, '127.0.0.1', open);
});
server.listen(47321, '127.0.0.1', open);
