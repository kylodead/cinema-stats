// Reparto y dirección completos desde los ficheros oficiales de IMDb para uso personal
// (https://datasets.imdbws.com). Cubre cortos y videoclips a los que TMDB no les tiene reparto.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';

const BASE = process.env.IMDB_DATASETS || 'https://datasets.imdbws.com';
const REFRESH_DAYS = 30;

async function eachLine(file, fn) {
  let src;
  if (/^https?:/.test(BASE)) {
    const res = await fetch(`${BASE}/${file}`);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    src = Readable.fromWeb(res.body);
  } else src = fs.createReadStream(path.join(BASE, file));
  const gz = zlib.createGunzip();
  src.on('error', e => gz.destroy(e));
  src.pipe(gz);
  gz.setEncoding('utf8');
  let rest = '';
  for await (const chunk of gz) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const l of lines) fn(l);
  }
  if (rest) fn(rest);
}

// Devuelve { items: { tt: { c: [[nm, nombre, género]], d: [[nm, nombre, 0]] } } }
export async function updateCredits(store, ids, seriesIds = []) {
  const prev = await store.get('credits');
  const old = prev?.v === 2 ? prev : null;
  const fresh = old && Date.now() - old.t < REFRESH_DAYS * 864e5;
  const todo = ids.filter(id => !fresh || !old.items[id]);
  if (!todo.length) return old;
  const want = new Set(todo), found = new Map(), names = new Map();
  // series: el reparto está repartido entre los capítulos; cada persona cuenta una vez para la serie
  const series = new Set(seriesIds.filter(id => want.has(id))), episode = new Map();
  if (series.size) await eachLine('title.episode.tsv.gz', l => {
    const [ep, parent] = l.split('\t');
    if (series.has(parent)) episode.set(ep, parent);
  });
  await eachLine('title.principals.tsv.gz', l => {
    const tab = l.indexOf('\t');
    const id = l.slice(0, tab);
    if (!want.has(id) && !episode.has(id)) return;
    const [, , nm, cat] = l.split('\t');
    const tt = episode.get(id) || id;
    const g = cat === 'actress' ? 1 : cat === 'actor' ? 2 : 0;
    const isCast = g || cat === 'self';
    if (!isCast && cat !== 'director') return;
    const e = found.get(tt) || { c: [], d: [] };
    const list = isCast ? e.c : e.d;
    if (!list.some(x => x[0] === nm)) list.push([nm, g]);
    found.set(tt, e); names.set(nm, null);
  });
  await eachLine('name.basics.tsv.gz', l => {
    const nm = l.slice(0, l.indexOf('\t'));
    if (names.has(nm)) names.set(nm, l.split('\t')[1]);
  });
  const items = { ...(old?.items || {}) };
  const named = list => list.filter(([nm]) => names.get(nm)).map(([nm, g]) => [nm, names.get(nm), g]);
  for (const id of todo) {
    const e = found.get(id);
    items[id] = e ? { c: named(e.c), d: named(e.d) } : { c: [], d: [] };
  }
  const out = { v: 2, t: fresh ? old.t : Date.now(), items };
  await store.set('credits', out);
  return out;
}
