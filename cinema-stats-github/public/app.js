/* Cinema Stats — cálculo y pintado de estadísticas en el cliente */
(() => {
  'use strict';

  const IMG = 'https://image.tmdb.org/t/p/';
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MONTHS_S = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const KINDS = [['film', 'Películas', 'película', 'películas'], ['series', 'Series', 'serie', 'series'], ['short', 'Cortos', 'corto', 'cortos'], ['music', 'Videoclips', 'videoclip', 'videoclips'], ['other', 'Otros', 'otro', 'otros']];
  // Una serie cuenta como 1 título (para géneros, actores y directores), pero no suma minutos vistos
  const mins = t => t.k === 'series' ? 0 : (t.rt ?? 0);
  const plural = (n, s, p) => `${fmt(n)} ${n === 1 ? s : p}`;
  const regionName = safeDN('region');
  const langName = safeDN('language');

  const $ = s => document.querySelector(s);
  const view = $('#view');
  const periodEl = $('#period');

  let DB = null;
  const state = { tab: 'month', month: null, year: null, gender: 'all', topKind: 'all', starSort: 'min', dirSort: 'min', starScope: 'all', dirScope: 'all', starMore: false, dirMore: false };
  let bounds = {};

  // ---------- utilidades ----------
  const norm = s => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  function safeDN(type) { try { return new Intl.DisplayNames(['es'], { type }); } catch { return { of: x => x }; } }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Math.round(n).toLocaleString('es-ES');
  const fmt1 = n => (Math.round(n * 10) / 10).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
  const avg = (a, f) => { const v = a.map(f).filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const flag = cc => cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 127397 + c.charCodeAt(0))) : '';
  const hours = m => m >= 60 ? `${fmt(m / 60)} h` : `${fmt(m)} min`;
  const imdb = c => `https://www.imdb.com/title/${c}/`;
  const initials = n => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const prettyDate = s => { const d = parseDay(s); return `${d.getDate()} ${MONTHS_S[d.getMonth()]} ${d.getFullYear()}`; };
  const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6.2 6.8.8-5 4.6 1.3 6.7L12 17.5l-6 3.3 1.3-6.7-5-4.6 6.8-.8z"/></svg>';

  // TMDB da rutas (/abc.jpg); IMDb, URLs completas a las que se les pide el ancho
  const imgUrl = (path, size) => {
    if (!path) return '';
    if (path.startsWith('M:')) return `https://m.media-amazon.com/images/M/${path.slice(2)}._V1_UX${size.replace('w', '')}_.jpg`;
    if (/^https?:/.test(path)) return path.replace(/\._V1_.*?(\.\w+)$/, `._V1_UX${size.replace('w', '')}_$1`);
    return `${IMG}${size}${path}`;
  };
  function posterImg(t, size = 'w342', cls = '') {
    if (t.po) return `<img class="${cls}" loading="lazy" src="${imgUrl(t.po, size)}" alt="${esc(t.t)}">`;
    return `<div class="noposter ${cls}">${esc(t.t)}</div>`;
  }
  function personImg(p, size = 'w185') {
    if (p.img) return `<img loading="lazy" src="${imgUrl(p.img, size)}" alt="${esc(p.name)}">`;
    return `<div class="ini">${esc(initials(p.name))}</div>`;
  }

  // ---------- carga ----------
  // Los datos los prepara GitHub Actions y se publican junto a la web (data.json)
  async function load() {
    let data = null;
    try {
      const res = await fetch('data.json', { cache: 'no-store' });
      if (res.ok) data = await res.json();
    } catch {}
    if (!data || !data.titles?.length) {
      view.innerHTML = `<div class="card empty"><b>Preparando tus datos</b>La primera actualización tarda unos minutos. Vuelve a abrir la app en un rato.</div>`;
      $('#updated').textContent = '';
      return;
    }
    setData(data);
    try { const t = localStorage.getItem('cs-tab'); if (t) state.tab = t; } catch {}
    selectTab(state.tab, false);
  }

  function setData(data) {
    DB = data;
    // cada vez que has vuelto a ver algo cuenta como un visionado más, con su fecha y su nota
    DB.count = DB.titles.length;
    DB.titles = DB.titles.flatMap(t => [t, ...(t.h || []).map(([d, r]) => ({ ...t, d, r }))]).sort((a, b) => b.d.localeCompare(a.d));
    // nombre → foto para directores (los nombres del CSV)
    DB.photoByName = {};
    DB.idByName = {};
    for (const [id, [n, p, g]] of Object.entries(DB.people)) {
      if (p && !DB.photoByName[n]) DB.photoByName[n] = p;
      if (!DB.idByName[n] || p) DB.idByName[n] = DB.idByName[n] && !p ? DB.idByName[n] : id;
    }

    const days = DB.titles.map(t => t.d).filter(Boolean).sort();
    const today = new Date();
    const curMonth = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;
    const lastMonth = DB.lastRated ? DB.lastRated.slice(0, 7) : curMonth;
    bounds = {
      minMonth: days[0].slice(0, 7), maxMonth: curMonth > lastMonth ? curMonth : lastMonth,
      minYear: +days[0].slice(0, 4), maxYear: Math.max(today.getFullYear(), +lastMonth.slice(0, 4)),
    };
    if (!state.month) { state.month = curMonth; state.year = today.getFullYear(); }

    const gen = new Date(DB.generated);
    $('#updated').textContent = `${fmt(DB.count)} títulos · actualizado ${gen.getDate()} ${MONTHS_S[gen.getMonth()]}`
      + (DB.error ? ` · ${DB.error}` : '');
  }

  // ---------- navegación ----------
  document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => selectTab(b.dataset.tab)));
  function selectTab(tab, scroll = true) {
    state.tab = tab;
    try { localStorage.setItem('cs-tab', tab); } catch {}
    document.querySelectorAll('.tabbar button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
    render();
    if (scroll) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }
  function shiftPeriod(dir) {
    if (state.tab === 'month') {
      let [y, m] = state.month.split('-').map(Number);
      m += dir; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
      const k = `${y}-${pad(m)}`;
      if (k < bounds.minMonth || k > bounds.maxMonth) return;
      state.month = k;
    } else if (state.tab === 'year') {
      const y = state.year + dir;
      if (y < bounds.minYear || y > bounds.maxYear) return;
      state.year = y;
    }
    render();
  }
  periodEl.addEventListener('click', e => {
    const b = e.target.closest('[data-shift]');
    if (b) shiftPeriod(+b.dataset.shift);
  });
  // swipe horizontal en la cabecera de periodo
  let sx = null;
  periodEl.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  periodEl.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) > 50) shiftPeriod(dx < 0 ? 1 : -1);
  });

  view.addEventListener('click', e => {
    const pe = e.target.closest('[data-person]');
    if (pe) { openPerson(pe.dataset.person); return; }
    const mo = e.target.closest('[data-more]');
    if (mo) { state[mo.dataset.more] = !state[mo.dataset.more]; render(true); return; }
    const sc = e.target.closest('[data-scope]');
    if (sc) { state[sc.dataset.scopefor] = sc.dataset.scope; render(true); return; }
    const ss = e.target.closest('[data-ssort]');
    if (ss) { state.starSort = ss.dataset.ssort; render(true); return; }
    const ds = e.target.closest('[data-dsort]');
    if (ds) { state.dirSort = ds.dataset.dsort; render(true); return; }
    const g = e.target.closest('[data-gender]');
    if (g) { state.gender = g.dataset.gender; render(true); return; }
    const k = e.target.closest('[data-topkind]');
    if (k) { state.topKind = k.dataset.topkind; render(true); }
  });

  // ---------- periodo ----------
  function periodInfo() {
    const arrow = d => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
    if (state.tab === 'month') {
      const [y, m] = state.month.split('-').map(Number);
      return {
        label: `${MONTHS[m - 1]} ${y}`, sub: 'Este mes', key: state.month,
        title: `Tu ${MONTHS[m - 1]} en cine`,
        prev: state.month > bounds.minMonth, next: state.month < bounds.maxMonth, arrow,
        filter: t => t.d && t.d.startsWith(state.month),
      };
    }
    if (state.tab === 'year') {
      return {
        label: String(state.year), sub: 'Este año', key: String(state.year),
        title: `Tu ${state.year} en cine`,
        prev: state.year > bounds.minYear, next: state.year < bounds.maxYear, arrow,
        filter: t => t.d && t.d.startsWith(String(state.year)),
      };
    }
    return { label: 'Desde siempre', sub: `Desde ${prettyDate(DB.titles[DB.titles.length - 1].d)}`, title: 'Toda tu vida en cine', all: true, filter: () => true, arrow };
  }

  // ---------- estadísticas ----------
  function compute(list) {
    const rated = list.filter(t => t.k !== 'music');
    // todos los formatos cuentan: películas, series, cortos, videoclips…
    const films = list;
    const watch = list;
    const series = list.filter(t => t.k === 'series');
    const shorts = list.filter(t => t.k === 'short');
    const S = { list, rated, films, watch, series, shorts };

    S.minutes = sum(watch, mins);
    S.byKind = KINDS.map(([k, L, s, pl]) => ({ k, L, s, pl, n: list.filter(t => t.k === k).length })).filter(x => x.n);
    S.avg = avg(rated, t => t.r);
    S.avgFilms = avg(films, t => t.r);
    const withImdb = films.filter(t => t.ir != null);
    S.diff = withImdb.length ? avg(withImdb, t => t.r - t.ir) : null;
    S.avgImdb = avg(withImdb, t => t.ir);

    // géneros
    const gm = new Map();
    for (const t of films) for (const g of t.g) {
      const e = gm.get(g) || { name: g, n: 0, r: 0, min: 0 };
      e.n++; e.r += t.r; e.min += mins(t); gm.set(g, e);
    }
    S.genres = [...gm.values()].map(e => ({ ...e, avg: e.r / e.n })).sort((a, b) => b.n - a.n || b.avg - a.avg);
    const minG = Math.max(3, Math.round(films.length * 0.03));
    S.bestGenre = [...S.genres].filter(g => g.n >= minG).sort((a, b) => b.avg - a.avg)[0] || null;

    // estrellas y directores, por ámbito: cine (pelis, cortos, videoclips), series o todo
    const SCOPES = { cine: t => t.k !== 'series', series: t => t.k === 'series', all: () => true };
    S.peopleBy = {}; S.directorsBy = {};
    for (const [sc, f] of Object.entries(SCOPES)) {
      const sub = list.filter(f);
      // se agrupa por nombre: la misma persona puede venir de TMDB y de IMDb
      const pm = new Map();
      for (const t of sub) {
        if (!t.ca) continue;
        const seen = new Set();
        for (const id of t.ca) {
          const [name, img, g] = DB.people[id] || ['?', null, 0];
          const key = norm(name);
          if (seen.has(key)) continue;
          seen.add(key);
          const e = pm.get(key) || { id: null, name, img: null, g: 0, min: 0, n: 0, r: 0, best: null, ts: [] };
          if (!e.id || (/^nm/.test(e.id) && !/^nm/.test(id))) e.id = id;
          if (!e.img && img) e.img = img;
          if (!e.g && g) e.g = g;
          e.min += mins(t); e.n++; e.r += t.r; e.ts.push(t);
          if (!e.best || t.r > e.best.r) e.best = t;
          pm.set(key, e);
        }
      }
      S.peopleBy[sc] = [...pm.values()].map(e => ({ ...e, avg: e.r / e.n }));
      // directores (nombres del CSV; para series, los creadores según TMDB)
      const dm = new Map();
      for (const t of sub) {
        const names = t.dn.length ? t.dn : (t.di || []).map(id => DB.people[id]?.[0]).filter(Boolean);
        for (const n of names) {
          const e = dm.get(norm(n)) || { name: n, n: 0, min: 0, r: 0, ts: [], best: null };
          e.n++; e.min += mins(t); e.r += t.r; e.ts.push(t);
          if (!e.best || t.r > e.best.r) e.best = t;
          dm.set(norm(n), e);
        }
      }
      S.directorsBy[sc] = [...dm.values()].map(e => ({ ...e, id: DB.idByName[e.name] || null, img: DB.photoByName[e.name] || null, avg: e.r / e.n }));
    }

    // mejores / peores
    const byBest = (a, b) => b.r - a.r || (b.ir || 0) - (a.ir || 0) || b.d.localeCompare(a.d);
    const once = a => [...new Map(a.map(t => [t.c, t]).reverse()).values()].sort(byBest);
    S.top = { all: once([...list].sort(byBest)).slice(0, 5) };
    for (const [k] of KINDS) S.top[k] = once(list.filter(t => t.k === k).sort(byBest)).slice(0, 5);
    S.worst = [...films].sort((a, b) => a.r - b.r || (a.ir || 10) - (b.ir || 10))[0] || null;

    // opiniones impopulares (con un mínimo de votos para que sea "opinión de la mayoría")
    const pop = films.filter(t => t.ir != null && (t.v || 0) >= 2000);
    S.loved = [...pop].sort((a, b) => (b.r - b.ir) - (a.r - a.ir))[0] || null;
    S.hated = [...pop].sort((a, b) => (a.r - a.ir) - (b.r - b.ir))[0] || null;
    if (S.loved && S.loved.r - S.loved.ir < 1) S.loved = null;
    if (S.hated && S.hated.r - S.hated.ir > -1) S.hated = null;
    S.gem = films.filter(t => t.r >= 8 && t.v).sort((a, b) => a.v - b.v)[0] || null;
    S.longest = list.filter(t => t.rt && t.k !== 'series').sort((a, b) => b.rt - a.rt)[0] || null;
    S.oldest = [...films].filter(t => t.y).sort((a, b) => a.y - b.y)[0] || null;
    S.newest = [...films].filter(t => t.y).sort((a, b) => b.y - a.y || b.r - a.r)[0] || null;

    // distribución de notas
    S.dist = Array.from({ length: 10 }, (_, i) => rated.filter(t => t.r === i + 1).length);

    // décadas
    const dec = new Map();
    for (const t of films) if (t.y) {
      const k = Math.floor(t.y / 10) * 10;
      const e = dec.get(k) || { k, n: 0, r: 0 }; e.n++; e.r += t.r; dec.set(k, e);
    }
    S.decades = [...dec.values()].map(e => ({ ...e, avg: e.r / e.n })).sort((a, b) => a.k - b.k);

    // países e idiomas (TMDB)
    const cm = new Map(), lm = new Map();
    for (const t of films) {
      for (const c of t.co || []) cm.set(c, (cm.get(c) || 0) + 1);
      if (t.la) lm.set(t.la, (lm.get(t.la) || 0) + 1);
    }
    S.countries = [...cm.entries()].sort((a, b) => b[1] - a[1]);
    S.langs = [...lm.entries()].sort((a, b) => b[1] - a[1]);

    // días: racha, día más cinéfilo
    const dayMap = new Map();
    for (const t of rated) {
      const e = dayMap.get(t.d) || { d: t.d, n: 0, min: 0 };
      e.n++; if (t.k !== 'series') e.min += t.rt || 0; dayMap.set(t.d, e);
    }
    const ds = [...dayMap.keys()].sort();
    let best = 0, cur = 0, prev = null, bestEnd = null;
    for (const d of ds) {
      if (prev) {
        const p = parseDay(prev); p.setDate(p.getDate() + 1);
        cur = ymd(p) === d ? cur + 1 : 1;
      } else cur = 1;
      if (cur > best) { best = cur; bestEnd = d; }
      prev = d;
    }
    S.streak = best; S.streakEnd = bestEnd;
    S.activeDays = ds.length;
    S.busiest = [...dayMap.values()].filter(e => e.n <= 12).sort((a, b) => b.min - a.min || b.n - a.n)[0] || null;

    // día de la semana
    S.weekdays = Array(7).fill(0);
    for (const t of rated) S.weekdays[(parseDay(t.d).getDay() + 6) % 7]++;
    return S;
  }

  // ---------- pintado ----------
  let lastKey = null;
  function render(keepScroll = false) {
    if (!DB) return;
    const P = periodInfo();
    periodEl.className = 'period' + (P.all ? ' all' : '');
    periodEl.innerHTML = P.all
      ? `<div class="mid"><h2>${P.label}</h2><div class="sub">${esc(P.sub)}</div></div>`
      : `<button class="nav-btn" data-shift="-1" aria-label="Anterior" ${P.prev ? '' : 'disabled'}>${P.arrow('M15 5l-7 7 7 7')}</button>
         <div class="mid"><h2>${P.label}</h2><div class="sub">${P.sub}</div></div>
         <button class="nav-btn" data-shift="1" aria-label="Siguiente" ${P.next ? '' : 'disabled'}>${P.arrow('M9 5l7 7-7 7')}</button>`;

    REG.clear();
    // una serie es siempre 1 título dentro del periodo, aunque la hayas puntuado varias veces
    const seenSeries = new Set();
    const list = DB.titles.filter(P.filter).filter(t => t.k !== 'series' || (!seenSeries.has(t.c) && seenSeries.add(t.c)));
    const S = compute(list);
    const y = window.scrollY;

    if (!S.rated.length) {
      view.innerHTML = `<div class="card empty"><b>Aún no hay nada aquí</b>No hay valoraciones en este periodo. Las estadísticas se actualizan solas cada hora.</div>`;
      return;
    }

    const parts = [
      DB.error ? `<section class="card"><b>⚠️ ${esc(DB.error)}</b></section>` : '',
      hero(S, P), genres(S), stars(S), top(S), directors(S), verdict(S),
      highlights(S), distribution(S), activity(S, P), decades(S), world(S), trivia(S, P),
      `<p class="foot">${'Datos de tus valoraciones de IMDb · Information courtesy of IMDb (https://www.imdb.com). Used with permission.'}${DB.excluded ? ` · sin ${fmt(DB.excluded)} programas de TV (tertulias, late nights, realities)` : ''}${DB.tmdb ? '' : ''}</p>`,
    ];
    view.innerHTML = parts.filter(Boolean).join('');
    if (keepScroll) window.scrollTo(0, y);
    if (!keepScroll) view.querySelectorAll('.card').forEach((c, i) => c.style.animationDelay = `${Math.min(i, 6) * 50}ms`);
    else view.querySelectorAll('.card').forEach(c => c.style.animation = 'none');
    lastKey = P.key;
  }

  function hero(S, P) {
    const mosaic = [...S.watch].filter(t => t.po).sort((a, b) => b.r - a.r).slice(0, 16);
    const tiles = mosaic.length >= 4
      ? mosaic.map(t => `<img src="${imgUrl(t.po, 'w185')}" alt="" loading="lazy">`).join('')
      : Array(16).fill('<div></div>').join('');
    const days = S.minutes / 1440;
    const chips = S.byKind.map(x => plural(x.n, x.s, x.pl));
    if (S.activeDays) chips.push(`${fmt(S.activeDays)} días de cine`);
    if (days >= 1) chips.push(`${fmt1(days)} días de metraje`);
    return `<section class="card hero">
      <div class="hero-mosaic" aria-hidden="true">${tiles}</div>
      <div class="hero-in">
        <div class="eyebrow">${esc(P.title)}</div>
        <div class="hero-big">${fmt(S.list.length)}</div>
        <div class="hero-big-label">${S.list.length === 1 ? 'título visto' : 'títulos vistos'}</div>
        <div class="hero-grid">
          <div class="hero-stat"><b>${fmt(S.minutes)}</b><span>minutos</span></div>
          <div class="hero-stat"><b>${fmt(S.minutes / 60)}</b><span>horas</span></div>
          <div class="hero-stat"><b>${S.avg != null ? fmt1(S.avg) : '–'}</b><span>nota media</span></div>
        </div>
        ${chips.length ? `<div class="chips">${chips.map(c => `<span class="chip">${c}</span>`).join('')}</div>` : ''}
      </div>
    </section>`;
  }

  function genres(S) {
    if (!S.genres.length) return '';
    const top = S.genres.slice(0, 6), max = top[0].n;
    const fav = S.genres[0];
    return `<section class="card">
      <div class="eyebrow">Género favorito</div>
      <div class="fav-genre"><b>${esc(fav.name)}</b><span class="note" style="margin:0">${plural(fav.n, 'título', 'títulos')} · ${hours(fav.min)}</span></div>
      <div class="bars">${top.map(g => `
        <div class="bar-row"><span class="lbl">${esc(g.name)}</span><div class="bar"><i style="width:${(g.n / max * 100).toFixed(1)}%"></i></div><span class="val">${fmt(g.n)}</span></div>`).join('')}
      </div>
      ${S.bestGenre ? `<p class="note">El que mejor puntúas: <b>${esc(S.bestGenre.name)}</b> (media ${fmt1(S.bestGenre.avg)})</p>` : ''}
    </section>`;
  }

  function podium(items, sub) {
    const [a, b, c] = items;
    const pod = (p, cls, n) => p ? `<div class="pod ${cls}" data-person="${reg(p)}" role="button"><div class="ph">${personImg(p, cls === 'first' ? 'w342' : 'w185')}<span class="medal">${n}</span></div><div class="nm">${esc(p.name)}</div><div class="mn">${sub(p)}</div></div>` : '<div></div>';
    return `<div class="podium">${pod(b, 'second', 2)}${pod(a, 'first', 1)}${pod(c, 'third', 3)}</div>`;
  }
  function rankList(items, start, amt) {
    return items.length ? `<div class="rank-list">${items.map((p, i) => `
      <div class="rank-item" data-person="${reg(p)}" role="button"><span class="n">${start + i}</span>${personImg(p)}<div class="who"><b>${esc(p.name)}</b><span>${p.best ? esc(p.best.t) : ''}</span></div><div class="amt">${amt(p)}</div></div>`).join('')}</div>` : '';
  }

  // Ranking de personas: por minutos, por nº de títulos o por nota media
  const SORTS = [['min', 'Minutos'], ['n', 'Títulos'], ['avg', 'Nota media']];
  function rankPeople(list, mode) {
    if (mode === 'n') return [...list].sort((a, b) => b.n - a.n || b.min - a.min);
    if (mode === 'avg') {
      // mínimo de títulos para que la media cuente
      const need = state.tab === 'all' ? 5 : state.tab === 'year' ? 3 : 2;
      for (let k = need; k >= 1; k--) {
        const ok = list.filter(p => p.n >= k);
        if (ok.length >= 5 || k === 1) return ok.sort((a, b) => b.avg - a.avg || b.n - a.n).map(p => ({ ...p, minN: k }));
      }
    }
    return [...list].sort((a, b) => b.min - a.min || b.n - a.n);
  }
  const scopeSeg = key => `<div class="tabs-line">${[['cine', 'Cine'], ['series', 'Series'], ['all', 'Todo']]
    .map(([k, l]) => `<button data-scope="${k}" data-scopefor="${key}" aria-pressed="${state[key] === k}">${l}</button>`).join('')}</div>`;

  // ---------- ficha emergente de una persona ----------
  const REG = new Map();
  let regN = 0;
  function reg(p) { const k = 'p' + (++regN); REG.set(k, p); return k; }
  function imdbPersonUrl(p) {
    const id = p.id || null;
    if (id && /^nm\d+$/.test(id)) return `https://www.imdb.com/name/${id}/`;
    return id && !String(id).startsWith('n:') ? `https://www.themoviedb.org/person/${encodeURIComponent(id)}`
      : `https://www.imdb.com/find/?q=${encodeURIComponent(p.name)}&s=nm`;
  }
  function openPerson(key) {
    const p = REG.get(key);
    if (!p) return;
    const ts = [...p.ts].sort((a, b) => b.r - a.r || b.d.localeCompare(a.d));
    const sheet = document.createElement('div');
    sheet.className = 'sheet-wrap';
    sheet.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(p.name)}">
      <div class="sheet-grip"></div>
      <div class="sheet-head">
        <div class="sheet-ph">${personImg(p, 'w185')}</div>
        <div style="min-width:0"><b>${esc(p.name)}</b><span>${plural(p.n, 'título', 'títulos')} · ${hours(p.min)} · media ${fmt1(p.avg)}</span></div>
        <button class="sheet-x" aria-label="Cerrar">✕</button>
      </div>
      <a class="sheet-btn" href="${imdbPersonUrl(p)}" target="_blank" rel="noopener">${/^nm/.test(p.id || '') ? 'Ver ficha en IMDb' : 'Ver ficha'}</a>
      <div class="sheet-list">${ts.map(t => `
        <a class="sheet-item" href="${imdb(t.c)}" target="_blank" rel="noopener">
          ${posterImg(t, 'w92')}
          <div><b>${esc(t.t)}</b><span>${t.y || ''}${t.k === 'series' ? ' · serie' : ''} · ${prettyDate(t.d)}</span></div>
          <span class="rate-pill">${STAR}${t.r}</span>
        </a>`).join('')}</div>
    </div>`;
    const close = () => { sheet.classList.add('out'); setTimeout(() => sheet.remove(), 200); document.body.style.overflow = ''; };
    sheet.addEventListener('click', e => { if (e.target === sheet || e.target.closest('.sheet-x')) close(); });
    document.addEventListener('keydown', function esc_(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc_); } });
    document.body.appendChild(sheet);
    document.body.style.overflow = 'hidden';
  }

  const moreBtn = (key, n) => n > 5 ? `<div class="tabs-line"><button data-more="${key}" aria-pressed="${state[key]}">${state[key] ? 'Ver menos' : 'Ver más'}</button></div>` : '';
  const sortSeg = (attr, cur, scope) => `<div class="seg">${SORTS.filter(([k]) => scope !== 'series' || k !== 'min').map(([k, l]) => `<button data-${attr}="${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</div>`;
  function personLine(p, mode) {
    if (mode === 'avg') return `media ${fmt1(p.avg)} · ${plural(p.n, 'título', 'títulos')}`;
    if (mode === 'n' || !p.min) return `${plural(p.n, 'título', 'títulos')}${p.min ? ` · ${hours(p.min)}` : ''}`;
    return `${hours(p.min)} · ${plural(p.n, 'título', 'títulos')}`;
  }
  function personAmt(p, mode) {
    if (mode === 'avg') return `${fmt1(p.avg)}<small>${plural(p.n, 'título', 'títulos')}</small>`;
    if (mode === 'n' || !p.min) return `${fmt(p.n)}<small>${p.min ? hours(p.min) : p.n === 1 ? 'título' : 'títulos'}</small>`;
    return `${hours(p.min)}<small>${plural(p.n, 'título', 'títulos')}</small>`;
  }
  function kicker(mode, top) {
    if (mode === 'avg') return `mínimo ${plural(top[0]?.minN || 1, 'título', 'títulos')}`;
    return mode === 'n' ? 'por nº de títulos' : 'por minutos en pantalla';
  }

  function stars(S) {
    if (!DB.tmdb) {
      return `<section class="card"><h3>⭐ Tus estrellas</h3><p class="note" style="margin:0">Falta la clave de TMDB para ver actores y actrices con sus fotos.</p></section>`;
    }
    const mode = state.starScope === 'series' && state.starSort === 'min' ? 'n' : state.starSort;
    const base = S.peopleBy[state.starScope];
    const filt = state.gender === 'm' ? base.filter(p => p.g === 2) : state.gender === 'f' ? base.filter(p => p.g === 1) : base;
    const ranked = rankPeople(filt, mode);
    const top = ranked.slice(0, state.starMore ? 25 : 5);
    const gseg = [['all', 'Todos'], ['m', 'Actores'], ['f', 'Actrices']]
      .map(([k, l]) => `<button data-gender="${k}" aria-pressed="${state.gender === k}">${l}</button>`).join('');
    return `<section class="card">
      <h3>⭐ Tus estrellas <span class="kicker">${kicker(mode, top)}</span></h3>
      ${scopeSeg('starScope')}
      ${sortSeg('ssort', mode, state.starScope)}
      <div class="seg seg-sub">${gseg}</div>
      ${top.length ? podium(top, p => personLine(p, mode)) + rankList(top.slice(3), 4, p => personAmt(p, mode))
        : '<p class="note">Sin datos de reparto en este periodo.</p>'}
      ${moreBtn('starMore', ranked.length)}
    </section>`;
  }

  function directors(S) {
    const mode = state.dirScope === 'series' && state.dirSort === 'min' ? 'n' : state.dirSort;
    const ranked = rankPeople(S.directorsBy[state.dirScope], mode);
    const top = ranked.slice(0, state.dirMore ? 25 : 5);
    return `<section class="card">
      <h3>🎬 Directores <span class="kicker">${kicker(mode, top)}</span></h3>
      ${scopeSeg('dirScope')}
      ${sortSeg('dsort', mode, state.dirScope)}
      ${top.length ? podium(top, p => personLine(p, mode)) + rankList(top.slice(3), 4, p => personAmt(p, mode)) : '<p class="note">Sin datos en este periodo.</p>'}
      ${moreBtn('dirMore', ranked.length)}
    </section>`;
  }

  function posterCard(t, i, big) {
    return `<a class="pc ${big ? 'big' : ''}" href="${imdb(t.c)}" target="_blank" rel="noopener">
      <div class="pimg">${posterImg(t)}<span class="rate">${STAR}${t.r}</span>${i != null ? `<span class="pos">${i + 1}</span>` : ''}</div>
      <div class="tt">${esc(t.t)}</div><div class="yy">${t.y || ''}${t.ir ? ` · IMDb ${fmt1(t.ir)}` : ''}</div></a>`;
  }

  function top(S) {
    if (!S.top.all.length) return '';
    const kinds = S.byKind.length > 1 ? [['all', 'Todo'], ...S.byKind.map(x => [x.k, x.L])] : [['all', 'Todo']];
    const kind = kinds.some(([k]) => k === state.topKind) ? state.topKind : 'all';
    const items = S.top[kind];
    const seg = kinds.length > 1 ? `<div class="seg seg-scroll">${kinds.map(([k, l]) => `<button data-topkind="${k}" aria-pressed="${kind === k}">${l}</button>`).join('')}</div>` : '';
    return `<section class="card">
      <h3>🏆 Tu Top 5</h3>${seg}
      <div class="poster-row">${items.map((t, i) => posterCard(t, i)).join('')}</div>
    </section>`;
  }

  function feature(t, eyebrow, line) {
    if (!t) return '';
    return `<a class="feature" href="${imdb(t.c)}" target="_blank" rel="noopener">${posterImg(t, 'w185')}
      <div style="min-width:0"><div class="eyebrow">${eyebrow}</div><div class="ft">${esc(t.t)}</div><div class="fs">${line}</div></div></a>`;
  }

  // Tú contra IMDb: tu media frente a la del público y dónde más te separas
  function verdict(S) {
    if (S.diff == null || S.films.length < 3) return '';
    const d = S.diff;
    const label = d > 0.6 ? 'Eres generoso' : d > 0.15 ? 'Algo generoso' : d < -0.6 ? 'Eres un crítico duro' : d < -0.15 ? 'Algo exigente' : 'Vas con la mayoría';
    const pos = Math.max(4, Math.min(96, 50 + d * 25));
    const f = [];
    if (S.loved) f.push(feature(S.loved, 'Te gustó mucho más que al resto', `Tú le das un <b>${S.loved.r}</b> y en IMDb tiene un ${fmt1(S.loved.ir)} <span class="up">(+${fmt1(S.loved.r - S.loved.ir)})</span>`));
    if (S.hated) f.push(feature(S.hated, 'Te gustó mucho menos que al resto', `Tú le das un <b>${S.hated.r}</b> y en IMDb tiene un ${fmt1(S.hated.ir)} <span class="down">(${fmt1(S.hated.r - S.hated.ir)})</span>`));
    return `<section class="card">
      <h3>🎭 Tú contra IMDb</h3>
      <p class="verdict">${label}</p>
      <div class="gauge"><i style="left:${pos}%"></i></div>
      <div class="gauge-l"><span>Más duro</span><span>Más generoso</span></div>
      <p class="note">Tu nota media es <b>${fmt1(S.avgFilms)}</b> y la de IMDb para esos mismos títulos, <b>${fmt1(S.avgImdb)}</b> (<b class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '+' : ''}${fmt1(d)}</b>).</p>
      ${f.length ? `<p class="note" style="margin:14px 0 10px">Donde más te alejas de la opinión general (títulos con más de 2.000 votos):</p><div class="feature-grid">${f.join('')}</div>` : ''}
    </section>`;
  }

  // Joya oculta y tu nota más baja
  function highlights(S) {
    const f = [];
    if (S.gem) f.push(feature(S.gem, 'Joya oculta', `Le das un <b>${S.gem.r}</b> y casi nadie la conoce: solo ${fmt(S.gem.v)} votos en IMDb`));
    if (S.worst && S.films.length > 3) f.push(feature(S.worst, 'Tu nota más baja', `Le diste un <b>${S.worst.r}</b>${S.worst.ir ? ` (IMDb ${fmt1(S.worst.ir)})` : ''}`));
    if (!f.length) return '';
    return `<section class="card"><h3>💎 Extremos</h3><div class="feature-grid">${f.join('')}</div></section>`;
  }

  function hist(values, labels, hlIndex) {
    const max = Math.max(...values, 1);
    return `<div class="hist">${values.map((v, i) => `
      <div class="col"><em>${v ? fmt(v) : ''}</em><i class="${v ? '' : 'zero'} ${i === hlIndex ? 'hl' : ''}" style="height:${Math.max(v / max * 100, 2)}%;animation-delay:${i * 30}ms"></i><span>${labels[i]}</span></div>`).join('')}</div>`;
  }

  function distribution(S) {
    const mode = S.dist.indexOf(Math.max(...S.dist));
    return `<section class="card">
      <h3>📊 Tus notas <span class="kicker">${fmt(S.rated.length)} valoraciones</span></h3>
      ${hist(S.dist, S.dist.map((_, i) => i + 1), mode)}
      <p class="note">Tu nota más repetida es el <b>${mode + 1}</b>. ${S.dist[9] ? `Has dado <b>${fmt(S.dist[9])}</b> dieces.` : 'Ningún 10 en este periodo.'}</p>
    </section>`;
  }

  function activity(S, P) {
    if (state.tab === 'month') {
      const wd = S.weekdays, best = wd.indexOf(Math.max(...wd));
      return `<section class="card"><h3>📅 Qué días ves cine</h3>${hist(wd, WEEKDAYS, best)}
        <p class="note">Tu día más cinéfilo es el <b>${['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'][best]}</b>.</p></section>`;
    }
    if (state.tab === 'year') {
      const ms = Array(12).fill(0);
      for (const t of S.films) ms[+t.d.slice(5, 7) - 1]++;
      const best = ms.indexOf(Math.max(...ms));
      return `<section class="card"><h3>📅 Mes a mes <span class="kicker">títulos</span></h3>${hist(ms, MONTHS_S.map(m => m[0].toUpperCase()), best)}
        <p class="note">Tu mes más cinéfilo fue <b>${MONTHS[best]}</b> con ${fmt(ms[best])} títulos.</p></section>`;
    }
    const years = {};
    for (const t of S.films) years[t.d.slice(0, 4)] = (years[t.d.slice(0, 4)] || 0) + 1;
    const ks = Object.keys(years).sort();
    const vals = ks.map(k => years[k]);
    const best = vals.indexOf(Math.max(...vals));
    return `<section class="card"><h3>📅 Año a año <span class="kicker">títulos valorados</span></h3>${hist(vals, ks.map(k => `’${k.slice(2)}`), best)}
      <p class="note">Tu año récord: <b>${ks[best]}</b> con ${fmt(vals[best])} títulos.</p></section>`;
  }

  function decades(S) {
    if (S.decades.length < 2) return '';
    const fav = [...S.decades].sort((a, b) => b.n - a.n)[0];
    const bestQ = [...S.decades].filter(d => d.n >= 3).sort((a, b) => b.avg - a.avg)[0];
    return `<section class="card"><h3>🕰️ Por décadas</h3>
      ${hist(S.decades.map(d => d.n), S.decades.map(d => S.decades.length > 8 ? `’${String(d.k).slice(2)}` : `${d.k}s`), S.decades.indexOf(fav))}
      <p class="note">Ves sobre todo títulos de los <b>${fav.k}</b>${bestQ && bestQ !== fav ? `, pero la década que mejor puntúas son los <b>${bestQ.k}</b> (${fmt1(bestQ.avg)})` : ''}.</p></section>`;
  }

  function world(S) {
    if (!DB.tmdb || !S.countries.length) return '';
    const top = S.countries.slice(0, 5), max = top[0][1];
    const lang = S.langs.filter(([l]) => l !== 'en')[0];
    return `<section class="card"><h3>🌍 Cine del mundo <span class="kicker">${S.countries.length} países</span></h3>
      <div class="bars">${top.map(([c, n]) => `
        <div class="bar-row"><span class="lbl">${flag(c)} ${esc(regionName.of(c) || c)}</span><div class="bar"><i style="width:${(n / max * 100).toFixed(1)}%"></i></div><span class="val">${fmt(n)}</span></div>`).join('')}</div>
      ${lang ? `<p class="note">Idioma favorito que no es el inglés: <b>${esc(langName.of(lang[0]) || lang[0])}</b> (${fmt(lang[1])} títulos).</p>` : ''}
    </section>`;
  }

  function trivia(S, P) {
    const m = [];
    if (S.streak > 1) m.push(`<div class="mini"><b>${S.streak} días</b><span>racha seguida valorando</span><small>hasta el ${prettyDate(S.streakEnd)}</small></div>`);
    if (S.busiest && S.busiest.min) m.push(`<div class="mini"><b>${hours(S.busiest.min)}</b><span>tu maratón más larga</span><small>${prettyDate(S.busiest.d)} · ${S.busiest.n} títulos</small></div>`);
    if (S.longest) m.push(`<div class="mini"><b>${S.longest.rt} min</b><span>la más larga</span><small>${esc(S.longest.t)}</small></div>`);
    if (S.oldest) m.push(`<div class="mini"><b>${S.oldest.y}</b><span>la más antigua</span><small>${esc(S.oldest.t)}</small></div>`);
    { const one = S.list.filter(t => t.rt && t.k !== 'series'); if (one.length) m.push(`<div class="mini"><b>${fmt(sum(one, t => t.rt) / one.length)} min</b><span>duración media</span><small>sin contar series</small></div>`); }
    if (S.newest) m.push(`<div class="mini"><b>${S.newest.y}</b><span>la más reciente</span><small>${esc(S.newest.t)}</small></div>`);
    if (!m.length) return '';
    return `<section class="card"><h3>🍿 Curiosidades</h3><div class="minis">${m.join('')}</div></section>`;
  }

  load();
})();
