// Cinema Stats — actualización de datos (lo ejecuta GitHub Actions)
// 1. Importa lo que haya enviado el marcador (carpeta inbox/)
// 2. Junta valoraciones guardadas + CSV de GitHub, completa fichas con TMDB/IMDb
// 3. Escribe public/data.json (lo que lee la web) y guarda la caché en store/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = path.join(ROOT, 'store');
const INBOX = path.join(ROOT, 'inbox');
const OUT = path.join(ROOT, 'public', 'data.json');
const SEED_URL = process.env.SEED_URL || 'https://cinema-stats-david.netlify.app/api/data';
fs.mkdirSync(STORE, { recursive: true });

// Guardado en ficheros: una ficha por línea, para que los cambios en git sean pequeños
function writeStore(key, val) {
  const f = path.join(STORE, key + '.json');
  if (val && val.items && typeof val.items === 'object') {
    const { items, ...head } = val;
    const lines = Object.keys(items).sort().map(k => `${JSON.stringify(k)}:${JSON.stringify(items[k])}`);
    fs.writeFileSync(f, `${JSON.stringify(head).slice(0, -1)}${Object.keys(head).length ? ',' : ''}"items":{\n${lines.join(',\n')}\n}}\n`);
  } else fs.writeFileSync(f, JSON.stringify(val));
}
const store = {
  async get(key) {
    if (key === 'data') return null;
    try { return JSON.parse(fs.readFileSync(path.join(STORE, key + '.json'), 'utf8')); } catch { return null; }
  },
  async set(key, val) {
    if (key === 'data') fs.writeFileSync(OUT, JSON.stringify(val));
    else writeStore(key, val);
  },
};

const { refresh, importRatings } = await import('./core.mjs');

// --- primera vez: se aprovechan los datos de la versión de Netlify (reparto y fotos de IMDb) ---
if (!fs.existsSync(path.join(STORE, 'ratings.json'))) {
  try {
    console.log('Primera ejecución: importando datos de', SEED_URL);
    const d = await (await fetch(SEED_URL)).json();
    const P = d.people || {};
    const person = id => P[id] ? { id, n: P[id][0], p: P[id][1], g: P[id][2] || 0 } : null;
    const ratings = { v: 1, items: {}, lastFull: Date.now(), lastQuick: 0, full: null, total: d.titles.length };
    const enrich = { v: 1, items: {} };
    for (const t of d.titles) {
      ratings.items[t.c] = { c: t.c, r: t.r, d: t.d, t: t.t, ty: null, k: t.k, y: t.y, rt: t.rt, ir: t.ir, v: t.v, g: t.g || [], gid: [],
        po: t.po || null, dn: t.dn || [], ...(t.k === 'series' && t.ne ? { tt: 'Serie de TV' } : {}) };
      if ((t.ca && t.ca.length) || (t.co && t.co.length)) {
        const dir = (t.di || []).map(person).filter(Boolean);
        enrich.items[t.c] = { t: Date.now(), v: 4, d: { src: 'imdb', co: t.co || [], la: t.la || null, ne: t.ne || null,
          cast: (t.ca || []).map(person).filter(Boolean), dir, cre: t.k === 'series' ? dir : [] } };
      }
    }
    writeStore('ratings', ratings);
    writeStore('enrich', enrich);
    console.log(`  ${Object.keys(ratings.items).length} valoraciones y ${Object.keys(enrich.items).length} fichas importadas`);
  } catch (e) { console.log('  No se pudo importar la versión anterior:', e.message); }
}

// --- valoraciones enviadas por el marcador ---
fs.mkdirSync(INBOX, { recursive: true });
for (const f of fs.readdirSync(INBOX).filter(f => f.endsWith('.json')).sort()) {
  try {
    const b = JSON.parse(fs.readFileSync(path.join(INBOX, f), 'utf8'));
    const r = await importRatings(store, b.items || []);
    console.log(`Marcador ${f}: ${(b.items || []).length} valoraciones, ${r.nuevas} nuevas o cambiadas`);
  } catch (e) { console.log(`Marcador ${f}: no se pudo leer (${e.message})`); }
  fs.unlinkSync(path.join(INBOX, f));
}

// --- datos y fichas ---
let r, n = 0;
do {
  r = await refresh(store, { budgetMs: 8 * 60e3 });
  n++;
  console.log(`Tanda ${n}: ${r.total} títulos · faltan ${r.pending} fichas${r.error ? ` · ${r.error}` : ''}`);
} while (r.pending > 0 && n < 4);
console.log(`✅ public/data.json listo (${Math.round(fs.statSync(OUT).size / 1024)} KB)`);
