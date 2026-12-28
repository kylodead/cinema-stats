import fs from 'node:fs';
// Cinema Stats — lógica de datos (se ejecuta en GitHub Actions).
// Valoraciones: lo guardado + lo que envía el marcador desde tu página de IMDb + el CSV de GitHub
// (y la consulta directa a IMDb, si algún día deja de bloquearla).
// Fichas: IMDb si responde; si no, TMDB (pósters, reparto con fotos, dirección, países, tipo de serie).

import { updateCredits } from './imdb-datasets.mjs';

export const CSV_URL = process.env.RATINGS_CSV_URL
  || 'https://raw.githubusercontent.com/kylodead/myfilmfest/main/data/ratings.csv';
const TMDB_BASE = process.env.TMDB_BASE || 'https://api.themoviedb.org/3';
// Clave de TMDB: secreto TMDB_API_KEY del repositorio (vale la clave corta o el token largo).
const clean = s => (s || '').trim().replace(/^["']|["']$/g, '').replace(/^Bearer\s+/i, '');
const CANDIDATES = [...new Set([clean(process.env.TMDB_API_KEY), clean(process.env.TMDB_READ_TOKEN)].filter(k => k && !/TU_CLAVE/i.test(k)))];
let keyIdx = 0;
const currentKey = () => CANDIDATES[keyIdx] || '';
const isToken = k => k.startsWith('eyJ') || k.length > 60;
const LANG = process.env.TMDB_LANGUAGE || 'es-ES';
export const HAS_TMDB = CANDIDATES.length > 0;
const CACHE_VERSION = 2;
const ENTRY_V = 3;              // versión de cada ficha: las más antiguas se vuelven a pedir
const MISS_RETRY_DAYS = 30;
const CONCURRENCY = 10;

// ---------- CSV ----------
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

const KIND = {
  'Película': 'film', 'Movie': 'film', 'Película de TV': 'film', 'TV Movie': 'film',
  'Vídeo': 'film', 'Video': 'film',
  'Corto': 'short', 'Short': 'short', 'Corto de TV': 'short', 'TV Short': 'short',
  'Serie de TV': 'series', 'TV Series': 'series', 'Miniserie de TV': 'series', 'TV Mini Series': 'series',
  'Episodio de TV': 'series', 'TV Episode': 'series', 'Especial de TV': 'series', 'TV Special': 'series',
  'Videoclip': 'music', 'Music Video': 'music',
};
const splitList = s => (s || '').split(',').map(x => x.trim()).filter(Boolean);
const num = s => { const n = parseFloat(s); return Number.isFinite(n) ? n : null; };

// ---------- TMDB ----------
let netFails = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function tmdb(p, params = {}) {
  const url = new URL(TMDB_BASE + p);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const k = currentKey();
  if (!isToken(k)) url.searchParams.set('api_key', k);
  const headers = { accept: 'application/json' };
  if (isToken(k)) headers.authorization = `Bearer ${k}`;
  if (netFails > 40) throw new Error('TMDB no responde');
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try { res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) }); }
    catch (e) { netFails++; await sleep(500 * 2 ** attempt); continue; }
    netFails = 0;
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status === 401) {
      // esta clave no vale: pasar a la siguiente (si la hay) y reintentar
      if (currentKey() === k && keyIdx < CANDIDATES.length - 1) keyIdx++;
      if (currentKey() !== k) return tmdb(p, params);
      throw new Error('TMDB 401: token/API key no válido');
    }
    if (res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers.get('retry-after')) || 0;
      await sleep(Math.max(ra * 1000, 400 * 2 ** attempt));
      continue;
    }
    return null;
  }
  throw new Error('TMDB sin respuesta tras varios intentos');
}

const person = p => ({ id: p.id, n: p.name, p: p.profile_path || null, g: p.gender || 0 });

async function enrich(imdbId) {
  const f = await tmdb(`/find/${imdbId}`, { external_source: 'imdb_id', language: LANG });
  if (!f) return imdbFallback(imdbId);
  const m = f.movie_results?.[0], t = f.tv_results?.[0], ep = f.tv_episode_results?.[0];
  if (m) {
    const d = await tmdb(`/movie/${m.id}`, { language: LANG, append_to_response: 'credits' }) || {};
    const crew = d.credits?.crew || [];
    return {
      id: m.id, mt: 'movie',
      po: d.poster_path || m.poster_path || null,
      co: (d.production_countries || []).map(c => c.iso_3166_1),
      la: d.original_language || m.original_language || null,
      cast: (d.credits?.cast || []).sort((a, b) => a.order - b.order).map(person),
      dir: crew.filter(c => c.job === 'Director').map(person),
    };
  }
  if (t || ep) {
    const showId = t ? t.id : ep.show_id;
    const d = await tmdb(`/tv/${showId}`, { language: LANG, append_to_response: 'aggregate_credits' }) || {};
    return {
      id: showId, mt: 'tv',
      ty: d.type || null,                              // Scripted, Miniseries, Reality, Talk Show, News…
      tg: (d.genres || []).map(g => g.id),
      ne: t ? (d.number_of_episodes || null) : 1,
      er: (d.episode_run_time || [])[0] || null,
      po: d.poster_path || t?.poster_path || null,
      co: d.origin_country || t?.origin_country || [],
      la: d.original_language || t?.original_language || null,
      cast: (d.aggregate_credits?.cast || []).map(person),
      dir: (d.created_by || []).map(person),
    };
  }
  return imdbFallback(imdbId);
}


// Si TMDB no tiene el título (muchos cortos y videoclips), se lee la ficha pública
// de IMDb: póster, actores principales y dirección (bloque JSON-LD de la página).
async function imdbFallback(imdbId) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://www.imdb.com/title/${imdbId}/`, {
        headers: {
          'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
          'accept-language': 'es-ES,es;q=0.9',
          accept: 'text/html',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (res.status === 404) return null;
      if (res.status !== 200) { await sleep(600); continue; }
      const html = await res.text();
      const m = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
      if (!m) return null;
      const ld = JSON.parse(m[1]);
      const arr = x => (Array.isArray(x) ? x : x ? [x] : []);
      const nm = u => (String(u || '').match(/nm\d+/) || [])[0];
      const ppl = list => arr(list).filter(x => x && x.name && nm(x.url)).map(x => ({ id: nm(x.url), n: x.name, p: null, g: 0 }));
      return {
        id: imdbId, mt: 'imdb',
        po: typeof ld.image === 'string' ? ld.image : null,
        co: [], la: null,
        cast: ppl(ld.actor),
        dir: ppl(ld.director),
      };
    } catch { await sleep(400); }
  }
  return null; // IMDb no deja leer la ficha: se reintenta dentro de unos días
}


// ================== IMDb ==================
const IMDB_USER = process.env.IMDB_USER_ID || 'ur47203906';
const GQL = process.env.IMDB_GQL || 'https://api.graphql.imdb.com/';
async function gql(query, variables) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(GQL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/graphql+json, application/json',
          origin: 'https://www.imdb.com',
          referer: 'https://www.imdb.com/',
          'x-imdb-user-language': 'es-ES',
          'x-imdb-user-country': 'ES',
          'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const j = await res.json();
        if (j.data) return j.data;
        last = new Error('IMDb: ' + (j.errors?.[0]?.message || 'respuesta vacía'));
      } else last = new Error(`IMDb HTTP ${res.status}`);
    } catch (e) { last = e; }
    await sleep(500 * (attempt + 1));
  }
  throw last;
}

const RATINGS_Q = `query($first:Int!,$after:String,$u:ID!){
  advancedTitleSearch(first:$first, after:$after,
    constraints:{singleUserRatingConstraint:{filterType:INCLUDE, userId:$u}, explicitContentConstraint:{explicitContentFilter:INCLUDE_ADULT}},
    sort:{sortBy:SINGLE_USER_RATING_DATE, sortOrder:DESC}) {
    total pageInfo { hasNextPage endCursor }
    edges { node { title {
      id titleText{text} titleType{id} releaseYear{year} runtime{seconds}
      ratingsSummary{aggregateRating voteCount} genres{genres{text id}} primaryImage{url}
      otherUserRating: userRating(userId:$u){ date value }
    } } }
  }
}`;

const ENRICH_Q = `query($ids:[ID!]!){
  titles(ids:$ids) {
    id
    countriesOfOrigin{countries{id}}
    spokenLanguages{spokenLanguages{id}}
    episodes{ episodes(first:1){ total } }
    cast: credits(first:30, filter:{categories:["actor","actress"]}){ edges{ node{ category{id} name{ id nameText{text} primaryImage{url} } } } }
    directors: credits(first:6, filter:{categories:["director"]}){ edges{ node{ name{ id nameText{text} primaryImage{url} } } } }
    creators: credits(first:4, filter:{categories:["creator"]}){ edges{ node{ name{ id nameText{text} primaryImage{url} } } } }
  }
}`;

const KIND_BY_TYPE = {
  movie: 'film', tvMovie: 'film', video: 'film',
  short: 'short', tvShort: 'short',
  tvSeries: 'series', tvMiniSeries: 'series', tvEpisode: 'series', tvSpecial: 'series',
  musicVideo: 'music',
};
const madridDay = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(iso));

function fromImdbNode(t) {
  const ur = t.otherUserRating;
  if (!ur) return null;
  return {
    c: t.id, r: ur.value, d: madridDay(ur.date),
    t: t.titleText?.text || t.id,
    ty: t.titleType?.id || null,
    k: KIND_BY_TYPE[t.titleType?.id] || 'other',
    y: t.releaseYear?.year ?? null,
    rt: t.runtime?.seconds ? Math.round(t.runtime.seconds / 60) : null,
    ir: t.ratingsSummary?.aggregateRating ?? null,
    v: t.ratingsSummary?.voteCount ?? null,
    g: (t.genres?.genres || []).map(x => x.text),
    gid: (t.genres?.genres || []).map(x => x.id),
    po: shortImg(t.primaryImage?.url),
    dn: [],
  };
}
function fromCsvRow(r) {
  return {
    c: r.Const, r: num(r['Your Rating']), d: r['Date Rated'], t: r.Title,
    ty: null, k: KIND[r['Title Type']] || 'other', tt: r['Title Type'],
    y: num(r.Year), rt: num(r['Runtime (mins)']), ir: num(r['IMDb Rating']), v: num(r['Num Votes']),
    g: splitList(r.Genres), gid: [], po: null, dn: splitList(r.Directors),
  };
}

// --- sincronización de valoraciones ---
// Cada tanda: la primera página (las 250 más recientes) si hace >5 min que no se mira,
// y una sincronización completa por páginas cada 7 días (detecta notas cambiadas o borradas).
async function syncRatings(store, deadline) {
  const st = (await store.get('ratings')) || { v: 1, items: {}, lastFull: 0, lastQuick: 0, full: null, total: 0 };
  const now = Date.now();
  let changed = false;
  const merge = edges => {
    const ids = [];
    for (const e of edges) {
      const x = fromImdbNode(e.node.title);
      if (!x) continue;
      ids.push(x.c);
      st.items[x.c] = x;
    }
    changed = true;
    return ids;
  };
  if (now - st.lastQuick > 5 * 60e3) {
    const d = await gql(RATINGS_Q, { first: 250, u: IMDB_USER });
    const a = d.advancedTitleSearch;
    const ids = merge(a.edges);
    st.total = a.total; st.lastQuick = now;
    if (!st.full && now - st.lastFull > 7 * 864e5) {
      st.full = { cursor: a.pageInfo.endCursor, seen: ids, more: a.pageInfo.hasNextPage };
    }
  }
  let pages = 0;
  while (st.full && st.full.more && (pages++ === 0 || Date.now() < deadline - 2000)) {
    const d = await gql(RATINGS_Q, { first: 250, after: st.full.cursor, u: IMDB_USER });
    const a = d.advancedTitleSearch;
    st.full.seen.push(...merge(a.edges));
    st.full.cursor = a.pageInfo.endCursor;
    st.full.more = a.pageInfo.hasNextPage;
    st.total = a.total;
  }
  if (st.full && !st.full.more) {
    const seen = new Set(st.full.seen);
    for (const id of Object.keys(st.items)) if (!seen.has(id)) delete st.items[id]; // valoraciones borradas
    st.full = null; st.lastFull = Date.now(); changed = true;
  }
  if (changed) await store.set('ratings', st);
  return { rows: Object.values(st.items), complete: !!st.lastFull, syncing: !st.lastFull, have: Object.keys(st.items).length, total: st.total };
}

// --- fichas de IMDb en lote ---
// Las URLs de imágenes de IMDb se guardan abreviadas ("M:<id>") para que los datos pesen menos
const shortImg = u => { const m = String(u || '').match(/^https:\/\/m\.media-amazon\.com\/images\/M\/(.+?)\._V1_.*$/); return m ? 'M:' + m[1] : (u || null); };
const nameOf = (n, g = 0) => ({ id: n.id, n: n.nameText?.text || '?', p: shortImg(n.primaryImage?.url), g });
async function imdbEnrichBatch(ids) {
  const d = await gql(ENRICH_Q, { ids });
  const out = {};
  for (const t of d.titles || []) {
    if (!t) continue;
    const edges = x => (x?.edges || []).map(e => e.node);
    const cast = [];
    const seen = new Set();
    for (const n of edges(t.cast)) {
      if (seen.has(n.name.id)) continue;
      seen.add(n.name.id);
      cast.push(nameOf(n.name, n.category?.id === 'actress' ? 1 : n.category?.id === 'actor' ? 2 : 0));
    }
    const creators = edges(t.creators).map(n => nameOf(n.name));
    out[t.id] = {
      src: 'imdb',
      co: (t.countriesOfOrigin?.countries || []).map(c => c.id),
      la: t.spokenLanguages?.spokenLanguages?.[0]?.id || null,
      ne: t.episodes?.episodes?.total || null,
      cast,
      dir: edges(t.directors).map(n => nameOf(n.name)),
      cre: creators,
    };
  }
  return out;
}

async function tmdbTvType(imdbId) {
  const f = await tmdb(`/find/${imdbId}`, { external_source: 'imdb_id' });
  const t = f?.tv_results?.[0], ep = f?.tv_episode_results?.[0];
  const showId = t ? t.id : ep?.show_id;
  if (!showId) return null;
  const d = await tmdb(`/tv/${showId}`);
  return d ? { ty: d.type || null, tg: (d.genres || []).map(g => g.id) } : null;
}

// ¿Hay que (re)consultar esta ficha?
const ENRICH_V = 5;
function needsFetch(e, now, kind) {
  if (!e) return true;
  if ((e.v || 0) < ENRICH_V) return true;
  if (kind === 'series' && e.d && e.d.src === 'imdb' && e.d.ty === undefined && HAS_TMDB) return true; // falta el tipo de programa
  if (e.d === null) return now - e.t > MISS_RETRY_DAYS * 864e5;
  return false;
}

// Programas de televisión (tertulias, late nights, realities, concursos, noticias): fuera de las estadísticas
const SHOW_GID = new Set(['Talk-Show', 'Reality-TV', 'Game-Show', 'News']);
const SHOW_TYPES = new Set(['Reality', 'Talk Show', 'News']);
const SHOW_TMDB_GENRES = new Set([10763, 10764, 10767]);
const SHOW_TEXT = /Tertulia|Noticias|Telerrealidad|Concurso|Programa de entrevistas|Talk-Show|Reality-TV|Game-Show/i;
function isTvProgram(R, E) {
  if (R.k !== 'series') return false;
  if (R.gid.some(g => SHOW_GID.has(g))) return true;
  if (R.g.some(g => SHOW_TEXT.test(g))) return true;
  if (E && E.mt === 'tv' && (SHOW_TYPES.has(E.ty) || (E.tg || []).some(g => SHOW_TMDB_GENRES.has(g)))) return true;
  return false;
}

// Volver a puntuar algo otro día = otro visionado. Se guardan los anteriores en h: [[fecha, nota]].
// (Un cambio en 2 días o menos se toma como corrección de la nota.)
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
export function viewings(current, ...others) {
  const out = [];
  for (const [d, r] of others.flat().filter(Boolean).sort((a, b) => b[0].localeCompare(a[0]))) {
    if (days(d, current) > 2 && out.every(([o]) => days(d, o) > 2)) out.push([d, r]);
  }
  return out;
}

// ================== importación desde el marcador ==================
// El marcador «Enviar a Cinema Stats» manda lo que ve en tu página de valoraciones de IMDb.
export async function importRatings(store, items) {
  const st = (await store.get('ratings')) || { v: 1, items: {}, lastFull: 0, lastQuick: 0, full: null, total: 0 };
  let nuevas = 0;
  for (const x of items || []) {
    if (!x || !/^tt\d+$/.test(x.c) || !(x.r >= 1 && x.r <= 10) || !/^\d{4}-\d{2}-\d{2}$/.test(x.d)) continue;
    const prev = st.items[x.c];
    const item = { ...(prev || {}), ...x, po: shortImg(x.po) || prev?.po || null, gid: prev?.gid?.length ? prev.gid : (x.gid || []) };
    if (!prev || prev.r !== item.r || prev.d !== item.d) nuevas++;
    if (prev) item.h = viewings(item.d, prev.h || [], [[prev.d, prev.r]]);
    st.items[x.c] = item;
  }
  if (!st.lastFull) st.lastFull = Date.now(); // con lo guardado + lo importado ya no hace falta el CSV
  st.total = Math.max(st.total || 0, Object.keys(st.items).length);
  await store.set('ratings', st);
  return { nuevas, total: Object.keys(st.items).length };
}

// ================== tanda de trabajo ==================
// store: objeto con get(key) -> JSON|null y set(key, JSON)
export async function refresh(store, { budgetMs = 6000 } = {}) {
  const t0 = Date.now();
  const deadline = t0 + budgetMs;
  let error = null, source = 'imdb', sync = { syncing: false, have: 0, total: 0 };

  // 1) valoraciones, en modo mixto:
  //    - IMDb (tus valoraciones públicas) da lo más reciente al momento, con nota y fecha exactas.
  //    - Mientras IMDb no se haya leído entero, el histórico sale del CSV de GitHub
  //      y lo de IMDb se superpone (si un título está en los dos, manda IMDb).
  //    - Cuando la lectura completa de IMDb termina (se repite cada semana), ya no hace falta el CSV.
  //    - Si IMDb bloquea las consultas: lo ya guardado + el CSV de GitHub (lo nuevo del CSV
  //      se añade y se guarda, para que no se pierda).
  let rows, imdbRows = [], complete = false, blocked = null;
  try {
    sync = await syncRatings(store, deadline);
    imdbRows = sync.rows; complete = sync.complete;
  } catch (e) {
    blocked = (await store.get('ratings')) || null;
    if (blocked) imdbRows = Object.values(blocked.items);
    // IMDb bloquea las consultas desde servidores: no es un error, las valoraciones llegan por el marcador o el CSV
  }
  if (complete) rows = imdbRows;
  else {
    const byId = new Map(imdbRows.map(r => [r.c, r]));
    let added = 0;
    try {
      const res = await fetch(CSV_URL, { headers: { 'cache-control': 'no-cache' } });
      if (res.ok) {
        for (const r of parseCSV((await res.text()).replace(/^\uFEFF/, '')).filter(r => r.Const && r['Your Rating'])) {
          const x = fromCsvRow(r), prev = byId.get(x.c);
          if (!prev) { byId.set(x.c, x); added++; }
          else if (x.d > prev.d) { byId.set(x.c, { ...prev, r: x.r, d: x.d, h: viewings(x.d, prev.h || [], [[prev.d, prev.r]]) }); added++; }
          else {
            const h = viewings(prev.d, prev.h || [], [[x.d, x.r]]);
            if (h.length !== (prev.h || []).length) { byId.set(x.c, { ...prev, h }); added++; }
          }
        }
        source = imdbRows.length ? 'mixto' : 'csv';
      }
    } catch {}
    rows = [...byId.values()];
    if (!rows.length) throw new Error('No se han podido leer las valoraciones (ni IMDb ni el CSV)');
    // lo nuevo del CSV se guarda junto a lo de IMDb
    if (blocked && added) { blocked.items = Object.fromEntries(rows.map(r => [r.c, r])); await store.set('ratings', blocked); }
  }
  if (blocked) complete = true;
  rows.sort((a, b) => b.d.localeCompare(a.d));

  // 2) fichas: IMDb por lotes; si IMDb no responde, TMDB una a una
  const c = await store.get('enrich');
  const cache = c?.items || {};
  const now = Date.now();
  const kindOf = new Map(rows.map(r => [r.c, r.k]));
  let pending = rows.filter(r => needsFetch(cache[r.c], now, r.k)).map(r => r.c);
  let changed = 0, imdbDown = false;
  netFails = 0;
  const queue = [...pending];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length && Date.now() < deadline && !imdbDown) {
      const batch = queue.splice(0, 25);
      try {
        const got = await imdbEnrichBatch(batch);
        // series: TMDB dice si es ficción o un programa de TV (late night, tertulia, reality…)
        if (HAS_TMDB) await Promise.all(batch.filter(id => kindOf.get(id) === 'series' && got[id]).map(async id => {
          const tv = await tmdbTvType(id).catch(() => null);
          got[id].ty = tv?.ty ?? null;          // Scripted, Reality, Talk Show, News…
          got[id].tg = tv?.tg || [];
          if (tv) got[id].mt = 'tv';
        }));
        for (const id of batch) { cache[id] = { t: Date.now(), v: ENRICH_V, d: got[id] || null }; changed++; }
      } catch { imdbDown = true; queue.unshift(...batch); }
    }
  }));
  if (imdbDown && HAS_TMDB) {
    let i = 0, tmdbStop = false;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (i < queue.length && Date.now() < deadline && !tmdbStop) {
        const id = queue[i++];
        try {
          const prev = cache[id]?.d;
          if (prev && prev.src === 'imdb' && (cache[id].v || 0) >= ENRICH_V) {
            // ficha de IMDb completa a la que solo le falta saber si es un programa de TV
            const tv = await tmdbTvType(id);
            cache[id] = { ...cache[id], d: { ...prev, ty: tv?.ty ?? null, tg: tv?.tg || [], ...(tv ? { mt: 'tv' } : {}) } };
          } else {
            const d = await enrich(id);
            // se juntan el reparto nuevo y el que ya había: nunca se pierde nadie
            let nd = d ? { src: 'tmdb', ...d } : prev || null;
            if (d && prev) {
              const have = new Set(nd.cast.map(p => norm(p.n)));
              nd.cast = nd.cast.concat((prev.cast || []).filter(p => !have.has(norm(p.n))));
              for (const k of ['dir', 'cre', 'co', 'la', 'po', 'ne', 'ty', 'tg']) if (!nd[k] || nd[k].length === 0) nd[k] = prev[k] ?? nd[k];
            }
            cache[id] = { t: Date.now(), v: ENRICH_V, d: nd };
          }
          changed++;
        }
        catch (e) {
          if (/401/.test(e.message)) { tmdbStop = true; error = 'Ninguna clave de TMDB es válida'; }
          else if (/no responde/.test(e.message)) { tmdbStop = true; error = 'IMDb y TMDB no responden ahora mismo'; }
        }
      }
    }));
  }
  if (changed) await store.set('enrich', { v: 1, items: cache });
  pending = pending.filter(id => needsFetch(cache[id], Date.now(), kindOf.get(id)));

  // reparto completo (ficheros oficiales de IMDb) y fotos de esas personas en TMDB
  let credits = null;
  try { credits = await updateCredits(store, rows.map(r => r.c), rows.filter(r => r.k === 'series').map(r => r.c)); }
  catch (e) { credits = await store.get('credits'); console.log('Reparto de IMDb no disponible:', e.message); }
  const photos = await personPhotos(store, rows, credits?.items || {});

  const out = buildOutput(rows, cache, credits?.items || {}, photos, { pending: pending.length, error, source, syncing: sync.syncing, have: sync.have, imdbTotal: sync.total });
  await store.set('data', out);
  return { total: rows.length, pending: pending.length, syncing: sync.syncing, have: sync.have, imdbTotal: sync.total, source, error, ms: Date.now() - t0 };
}

const norm = s => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const extra = JSON.parse(fs.readFileSync(new URL('./extra.json', import.meta.url), 'utf8'));

async function personPhotos(store, rows, credits) {
  const st = (await store.get('photos')) || { v: 1, items: {} };
  st.g ||= {};
  if (!HAS_TMDB) return st;
  const count = new Map(), recent = new Set();
  const year = String(new Date().getFullYear());
  const noGender = new Set();
  for (const r of rows) for (const [nm, , g] of [...(credits[r.c]?.c || []), ...(credits[r.c]?.d || []), ...(extra.cast?.[r.c] || [])]) {
    if (!g) noGender.add(nm);
    count.set(nm, (count.get(nm) || 0) + 1);
    if (r.d.startsWith(year)) recent.add(nm);
  }
  const todo = [...count.keys()].filter(nm => (recent.has(nm) || count.get(nm) >= 3) && (!(nm in st.items) || (noGender.has(nm) && !(nm in st.g)))).slice(0, 3000);
  let i = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (i < todo.length) {
      const nm = todo[i++];
      try {
        const f = await tmdb(`/find/${nm}`, { external_source: 'imdb_id' });
        st.items[nm] = f?.person_results?.[0]?.profile_path || null;
        st.g[nm] = f?.person_results?.[0]?.gender || 0;
      } catch { i = todo.length; }
    }
  }));
  if (todo.length) await store.set('photos', st);
  return st;
}

function buildOutput(rows, cache, credits, photos, meta) {
  const people = {};
  const ref = p => {
    if (!people[p.id]) people[p.id] = [p.n, p.p, p.g];
    else {
      if (!people[p.id][1] && p.p) people[p.id][1] = p.p;
      if (!people[p.id][2] && p.g) people[p.id][2] = p.g;
    }
    return p.id;
  };
  let excluded = 0;
  const titles = [];
  for (const R of rows) {
    const E = cache[R.c]?.d || null;
    if (R.k === 'other' && /videoGame|podcast/i.test(R.ty || '')) continue;
    if (isTvProgram(R, E)) { excluded++; continue; }
    const o = { c: R.c, r: R.r, d: R.d, t: R.t, k: R.k, ir: R.ir, rt: R.rt, y: R.y, g: R.g, v: R.v, dn: R.dn };
    o.po = R.po || E?.po || null;
    const h = viewings(R.d, R.h || [], extra.history?.[R.c] || []);
    if (h.length) o.h = h;
    // minutos: en series completas, episodios × duración del episodio
    o.m = o.rt;
    const fullSeries = R.ty ? /^tv(Mini)?Series$/.test(R.ty) : /Serie|Miniserie|Series/.test(R.tt || '');
    const ne = E?.ne;
    if (fullSeries && ne > 1) { o.ne = ne; o.m = ne * (o.rt || E?.er || 0) || o.rt; }
    if (E) {
      o.co = E.co; o.la = E.la;
      o.ca = (E.cast || []).map(ref);
      const dirs = R.k === 'series' && E.cre?.length ? E.cre : (E.dir || []);
      o.di = dirs.map(ref);
      if (!o.dn.length) o.dn = dirs.map(p => p.n);
    }
    const X = credits[R.c];
    const manual = extra.cast?.[R.c] || [];
    if (X || manual.length) {
      const ca = o.ca || [];
      const have = new Set(ca.map(id => norm(people[id][0])));
      for (const [id, n, g] of [...(X?.c || []), ...manual]) {
        if (have.has(norm(n))) continue;
        have.add(norm(n));
        ca.push(ref({ id, n, p: photos.items[id] || null, g: g || photos.g?.[id] || 0 }));
      }
      o.ca = ca;
      const dirs = X?.d || [];
      // en series cuentan también quienes dirigen capítulos (una vez por serie)
      if (R.k === 'series') o.dn = [...new Map([...o.dn, ...dirs.map(d => d[1])].map(n => [norm(n), n])).values()];
      else if (!o.dn.length) o.dn = dirs.map(d => d[1]);
      for (const [id, n] of dirs) if (o.dn.includes(n)) ref({ id, n, p: photos.items[id] || null, g: 0 });
    }
    if (R.k === 'music' && !o.ca?.length && R.t.includes(': ')) {
      o.ca = R.t.split(': ')[0].split(/\s+(?:feat\.?|ft\.?)\s+/i).map(n => ref({ id: 'n:' + norm(n), n: n.trim(), p: null, g: 0 }));
    }
    titles.push(o);
  }
  titles.sort((a, b) => b.d.localeCompare(a.d));
  return {
    generated: new Date().toISOString(),
    tmdb: true,
    ...meta,
    excluded,
    lastRated: titles[0]?.d || null,
    people,
    titles,
  };
}

