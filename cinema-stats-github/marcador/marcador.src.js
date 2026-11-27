// Marcador «Enviar a Cinema Stats»: se pulsa en tu página de valoraciones de IMDb.
// Lee lo que la página ya muestra (tus 250 últimas valoraciones) y lo deja en el repositorio
// de GitHub (carpeta inbox/). GitHub Actions lo procesa y la web se actualiza en 2-3 minutos.
(async () => {
  const TOKEN = '__TOKEN__', REPO = '__REPO__';
  const RATINGS = 'https://www.imdb.com/es-es/user/p.q5hybfc37jxlay42nlojlsozvq/ratings/';
  if (!/imdb\.com/.test(location.host) || !/\/ratings/.test(location.pathname)) {
    if (confirm('Abre primero tu página de valoraciones de IMDb y vuelve a pulsar el marcador. ¿Ir ahora?')) location.href = RATINGS;
    return;
  }
  const MES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, set: 9, oct: 10, nov: 11, dic: 12, jan: 1, apr: 4, aug: 8, dec: 12 };
  const fecha = s => {
    const m = String(s).toLowerCase().match(/(\d{1,2})\s+([a-zé]+)\.?\s+(\d{4})/);
    if (!m) return null;
    const mm = MES[m[2].slice(0, 4)] || MES[m[2].slice(0, 3)];
    return mm ? `${m[3]}-${String(mm).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}` : null;
  };
  const meta = {};
  try {
    const nd = JSON.parse(document.getElementById('__NEXT_DATA__').textContent);
    for (const e of nd.props.pageProps.mainColumnData.advancedTitleSearch.edges) meta[e.node.title.id] = e.node.title;
  } catch (e) {}
  const KIND = { movie: 'film', tvMovie: 'film', video: 'film', short: 'short', tvShort: 'short', tvSeries: 'series',
    tvMiniSeries: 'series', tvEpisode: 'series', tvSpecial: 'series', musicVideo: 'music' };
  const items = [];
  for (const li of document.querySelectorAll('li.ipc-metadata-list-summary-item')) {
    const a = li.querySelector('a[href*="/title/tt"]');
    const id = a && (a.getAttribute('href').match(/tt\d+/) || [])[0];
    const rEl = [...li.querySelectorAll('[aria-label]')].find(x => /usuario|user rating/i.test(x.getAttribute('aria-label')));
    const r = rEl && Number((rEl.getAttribute('aria-label').match(/(\d+)\s*$/) || [])[1]);
    const dEl = [...li.querySelectorAll('div,span')].find(x => !x.children.length && /^(Calificado el|Rated on)/i.test(x.textContent.trim()));
    const d = dEl && fecha(dEl.textContent);
    if (!id || !r || !d) continue;
    const t = meta[id] || {};
    const ty = t.titleType?.id || null;
    items.push({
      c: id, r, d,
      t: t.titleText?.text || li.querySelector('h3,h4')?.textContent.replace(/^\d+\.\s*/, '') || id,
      ty, k: KIND[ty] || 'other',
      y: t.releaseYear?.year ?? null,
      rt: t.runtime?.seconds ? Math.round(t.runtime.seconds / 60) : null,
      ir: t.ratingsSummary?.aggregateRating ?? null,
      v: t.ratingsSummary?.voteCount ?? null,
      g: (t.titleGenres?.genres || []).map(x => x.genre?.text).filter(Boolean),
      gid: [], po: t.primaryImage?.url || null, dn: [],
    });
  }
  if (!items.length) { alert('No he encontrado valoraciones en esta página. Espera a que cargue del todo y vuelve a pulsar.'); return; }
  const bytes = new TextEncoder().encode(JSON.stringify({ cinemaStats: 1, items }));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/contents/inbox/${Date.now()}.json`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${TOKEN}`, accept: 'application/vnd.github+json' },
      body: JSON.stringify({ message: `Marcador: ${items.length} valoraciones`, content: btoa(bin) }),
    });
    if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
    alert(`✅ Cinema Stats: ${items.length} valoraciones enviadas. La app se actualizará en 2-3 minutos.`);
  } catch (e) {
    alert(`❌ No se han podido enviar: ${e.message}. Revisa el token del marcador.`);
  }
})();
