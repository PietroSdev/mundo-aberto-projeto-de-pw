/*
 * Viagem no seu bolso — catálogo público.
 * Dados publicados: static/json/dados.json (somente leitura).
 * Roteiro: armazenamento local do visitante. Favoritos: conta (Supabase) ou só em memória (visitante).
 * O catálogo e os pacotes demonstrativos são publicados como arquivos estáticos.
 */
(() => {
  'use strict';

  const STORAGE = { packagePlans: 'mundoAberto.pacotesSalvos', comparisonPackages: 'mundoAberto.pacotesComparados' };
  let catalog = [];
  let packages = [];
  let comparisonSelection = [];
  let listingControls = null;
  let slideInterval = null;
  let toastTimer = null;
  let favoritesCache = []; // lista de favoritos: Supabase se logado; só em memória se visitante (nada vai ao localStorage)
  let itineraryCache = []; // slugs dos destinos do roteiro (Supabase), na ordem; vazio para visitante
  let itineraryPlan = {}; // slug -> { pos, day, time, note } (posicao, dia, horario, observacao)
  let favoritesRemote = false; // true = usuário logado (favoritos na conta)
  let authenticatedUserId = null;

  function readList(key) {
    try {
      const result = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(result) ? [...new Set(result.filter(value => typeof value === 'string'))] : [];
    } catch { return []; }
  }

  function saveList(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { notify('Não foi possível salvar. Verifique o espaço e as permissões do navegador.', true); return false; }
  }

  // Favoritos: conta logada usa o Supabase (por usuário); visitante fica só em memória (some ao recarregar).
  async function loadFavorites() {
    favoritesRemote = false;
    if (typeof supabaseClient === 'undefined' || typeof buscarFavoritos !== 'function') return;
    let session = null;
    try {
      const result = await supabaseClient.auth.getSession();
      session = result.data?.session || null;
      authenticatedUserId = session?.user?.id || null;
    } catch (error) {
      console.error('Viagem no seu bolso: não foi possível verificar a sessão', error);
    }
    if (!session) return; // visitante: favoritos só em memória
    try {
      favoritesCache = [...new Set(await buscarFavoritos())];
      favoritesRemote = true;
    } catch (error) {
      // Logado, mas a leitura falhou: mantém o modo "conta" (sem salvar no navegador) e mostra o motivo.
      console.error('Viagem no seu bolso: erro ao ler a tabela favoritos', error);
      favoritesCache = [];
      favoritesRemote = true;
      notify('Não foi possível carregar seus favoritos: ' + (error.message || 'erro desconhecido'), true);
    }
  }

  function getFavorites() {
    return favoritesCache;
  }

  // Roteiro: destinos (slug) salvos na conta (Supabase); visitante não tem roteiro. Nada vai ao localStorage.
  async function loadItinerary() {
    itineraryCache = [];
    itineraryPlan = {};
    if (typeof supabaseClient === 'undefined' || typeof buscarRoteiro !== 'function') return;
    const session = await getAccountSession();
    if (!session) return;
    try {
      const rows = await buscarRoteiro(); // já vem ordenado por posicao
      rows.forEach(row => {
        if (!catalog.some(d => d.slug === row.destino_slug) || itineraryCache.includes(row.destino_slug)) return;
        itineraryCache.push(row.destino_slug);
        itineraryPlan[row.destino_slug] = {
          pos: row.posicao,
          day: row.dia,
          time: row.horario ? String(row.horario).slice(0, 5) : '',
          note: row.observacao || ''
        };
      });
    } catch (error) {
      console.error('Viagem no seu bolso: erro ao ler a tabela roteiro_itens', error);
      notify('Não foi possível carregar seu roteiro: ' + (error.message || 'erro desconhecido'), true);
    }
  }

  function getItinerary() {
    return itineraryCache;
  }

  function getItineraryPlan() {
    return itineraryPlan;
  }

  function setItinerary(list, plan) {
    itineraryCache = list;
    itineraryPlan = plan;
  }

  // Favorito de pacote: chave "pacote:<destino>:<id>" (não colide com o slug dos destinos).
  const packageKey = pack => `pacote:${pack.destino}:${pack.id}`;
  const isPackageKey = key => packages.some(pack => packageKey(pack) === key);

  function packageHeart(pack, favorites) {
    const selected = favorites.includes(packageKey(pack));
    return `<button type="button" class="heart-btn ${selected ? 'is-favorite' : ''}" data-favorite-package="${html(packageKey(pack))}"
      aria-label="${selected ? 'Remover' : 'Adicionar'} ${html(pack.nome)} ${selected ? 'dos' : 'aos'} favoritos" aria-pressed="${selected}">${selected ? '♥' : '♡'}</button>`;
  }

  function renderFavoritePackages() {
    let root = document.getElementById('favorite-packages');
    const fallbackGrid = !root ? document.querySelector('[data-favorites-only]') : null;
    root = root || fallbackGrid;
    if (!root) return;
    if (!favoritesRemote) {
      root.replaceChildren();
      const empty = document.getElementById('empty-state');
      if (empty) {
        empty.hidden = false;
        empty.querySelector('h2').textContent = 'Entre para acessar seus pacotes favoritos';
        empty.querySelector('p').textContent = 'Assim, seus favoritos ficam salvos na sua conta e aparecem quando você voltar.';
        const action = empty.querySelector('a');
        if (action) { action.href = loginHref('favoritos.html'); action.textContent = 'Entrar para ver favoritos ↗'; }
      }
      const label = document.getElementById('results-count');
      if (label) label.textContent = 'Faça login para consultar sua lista de pacotes favoritos.';
      return;
    }
    const favorites = getFavorites();
    const items = packages.filter(pack => favorites.includes(packageKey(pack)) && catalog.some(d => d.slug === pack.destino));
    if (fallbackGrid) { // página antiga de favoritos (grade de destinos): mostra os pacotes no lugar
      const empty = document.getElementById('empty-state');
      if (empty) empty.hidden = items.length > 0; // sem favoritos: mostra o mesmo bloco de estado vazio do roteiro
      const label = document.getElementById('results-count');
      if (label) label.textContent = `${items.length} ${items.length === 1 ? 'pacote favorito' : 'pacotes favoritos'}`;
    }
    root.innerHTML = `<div class="package-grid">${items.map(pack => {
      const d = catalog.find(item => item.slug === pack.destino);
      const href = `destino.html?slug=${encodeURIComponent(d.slug)}&pacote=${encodeURIComponent(pack.id)}&orcamento=20000`;
      return `<article class="package-card"><img src="${html(pack.imagem || d.imagem)}" alt="Paisagem de ${html(d.nome)}" loading="lazy"><div class="package-card-body"><span class="package-duration">${html(d.nome)} · ${html(pack.duracao)}</span><h3>${html(pack.nome)}</h3><p>${html(pack.subtitulo)}</p><strong>${html(formatPrice(pack.preco, 'BRL'))} <small>/ pessoa</small></strong><div class="package-actions"><a class="btn-dark" href="${href}">Ver detalhes ↗</a>${packageHeart(pack, favorites)}</div></div></article>`;
    }).join('')}</div>`;
  }

  function html(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  const detailUrl = slug => 'destino.html?slug=' + encodeURIComponent(slug);
  const mapUrl = destination => 'https://www.openstreetmap.org/?mlat=' +
    encodeURIComponent(destination.lat) + '&mlon=' + encodeURIComponent(destination.lon) +
    '#map=12/' + encodeURIComponent(destination.lat) + '/' + encodeURIComponent(destination.lon);
  const hasCoords = destination => Number.isFinite(Number(destination.lat)) && Number.isFinite(Number(destination.lon)) && destination.lat != null && destination.lon != null;

  function formatPrice(value, currency) {
    if (value == null || value === '') return 'Preço a consultar';
    try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: currency || 'BRL' }).format(Number(value)); }
    catch { return Number(value).toFixed(2) + ' ' + (currency || ''); }
  }
  function parseBudget(value) {
    const cleaned = String(value ?? '').trim().replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
    if (!cleaned) return null;
    const amount = Number(cleaned);
    return Number.isFinite(amount) && amount >= 0 ? amount : null;
  }
  function dateAfter(start, offset) {
    const date = new Date(`${start}T12:00:00`);
    date.setDate(date.getDate() + offset);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }
  function packageDayCount(pack) {
    return Math.max(1, Number(String(pack?.duracao || '').match(/\d+/)?.[0]) || 1);
  }
  function packageDates(startDate, days) {
    return Array.from({ length: Math.max(1, days) }, (_, index) => dateAfter(startDate, index));
  }
  function getDateConflict(startDate, days, plans = readPackagePlans()) {
    if (!startDate) return null;
    const requested = new Set(packageDates(startDate, days));
    return plans.find(plan => plan.demoPayment?.status === 'simulado' && !plan.cancellation && (!plan.accountId || !authenticatedUserId || plan.accountId === authenticatedUserId) && (plan.schedule || []).some(day => requested.has(day.date))) || null;
  }
  async function getAccountSession() {
    if (typeof supabaseClient === 'undefined') return null;
    try {
      const { data, error } = await supabaseClient.auth.getSession();
      if (error) return null;
      authenticatedUserId = data?.session?.user?.id || null;
      return data?.session || null;
    } catch { return null; }
  }
  function loginHref(nextPath) {
    return `login.html?next=${encodeURIComponent(nextPath)}`;
  }
  function selectedComparisonPackages() {
    comparisonSelection = readList(STORAGE.comparisonPackages).filter(key => packages.some(pack => packageKey(pack) === key)).slice(-3);
    return comparisonSelection.map(key => packages.find(pack => packageKey(pack) === key)).filter(Boolean);
  }
  function syncPackageComparison(root) {
    const selected = selectedComparisonPackages();
    root.querySelectorAll('[data-compare-package]').forEach(input => {
      input.checked = comparisonSelection.includes(input.value);
      input.disabled = comparisonSelection.length >= 3 && !input.checked;
    });
    const comparisonLink = root.querySelector('#package-comparison-jump');
    if (comparisonLink) comparisonLink.hidden = selected.length < 2;
    renderPackageComparison(root.querySelector('#package-comparison'), selected);
  }
  function formatBudgetInput(input) {
    const raw = input.value.replace(/[^\d,]/g, '');
    const comma = raw.indexOf(',');
    const integerPart = (comma < 0 ? raw : raw.slice(0, comma)).replace(/^0+(?=\d)/, '');
    const decimals = comma < 0 ? null : raw.slice(comma + 1).slice(0, 2);
    const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    input.value = grouped ? `R$ ${grouped}${decimals === null ? '' : ',' + decimals}` : (decimals === null ? '' : `R$ 0,${decimals}`);
  }
  function initializeBudgetInputs() {
    document.querySelectorAll('input[name="orcamento"], #budget-max').forEach(input => {
      if (input.value) { const amount = parseBudget(input.value); if (amount !== null) input.value = formatPrice(amount, 'BRL'); }
      input.addEventListener('input', () => {
        formatBudgetInput(input);
        if (input.id === 'budget-max') renderListing();
      });
      input.addEventListener('blur', () => formatBudgetInput(input));
    });
  }
  function priceLabel(destination) {
    if (destination.preco_tipo === 'gratuito' || destination.preco_passeio === 0) return 'Gratuito';
    return destination.preco_passeio == null ? 'Preço a consultar' : 'A partir de ' + formatPrice(destination.preco_passeio, destination.moeda);
  }

  function notify(message, error = false) {
    let root = document.querySelector('.flash-wrap');
    if (!root) {
      root = document.createElement('div');
      root.className = 'flash-wrap';
      root.setAttribute('aria-live', 'polite');
      document.body.append(root);
    }
    root.innerHTML = `<div class="flash ${error ? 'erro' : 'sucesso'}" role="status">${html(message)}</div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => root.replaceChildren(), 3200);
  }

  function initializeMenu() {
    const toggle = document.getElementById('menuToggle');
    const nav = document.getElementById('menu');
    if (!toggle || !nav) return;
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('menu-aberto');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
      toggle.textContent = open ? '×' : '☰';
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && nav.classList.contains('menu-aberto')) toggle.click();
    });
    nav.addEventListener('click', event => {
      if (event.target.closest('a') && nav.classList.contains('menu-aberto')) toggle.click();
    });
    const name = location.pathname.split('/').pop() || 'index.html';
    nav.querySelectorAll('a').forEach(link => {
      if (link.getAttribute('href') === name) link.setAttribute('aria-current', 'page');
    });
  }

  function updateNavCount() {
    const count = getItinerary().length;
    document.querySelectorAll('[data-roteiro-count]').forEach(node => node.textContent = String(count));
  }

  function card(destination, favorites, packageBudget = null) {
    const destinationHref = detailUrl(destination.slug) + (packageBudget ? '&orcamento=' + encodeURIComponent(packageBudget) : '');
    return `
      <article class="destination-card reveal">
        <a class="card-image" href="${destinationHref}">
          <img src="${html(destination.imagem)}" alt="Paisagem de ${html(destination.nome)}" loading="lazy">
          <span class="card-country">${html(destination.emoji)} ${html(destination.pais)}</span>
          <span class="card-arrow" aria-hidden="true">↗</span>
        </a>
        <div class="card-info">
          <p>${packageBudget ? 'Pacotes de viagem' : html(destination.categoria)} <span>· ${html(destination.duracao)}</span></p>
          <p class="card-price">${packageBudget ? `Pacotes a partir de ${html(formatPrice(Math.min(...packages.filter(p => p.destino === destination.slug && p.preco <= packageBudget).map(p => p.preco)), 'BRL'))}` : html(priceLabel(destination))}</p>
          <h3><a href="${destinationHref}">${html(destination.nome)}</a></h3>
          <p class="card-description">${html(destination.resumo)}</p>
          <div class="card-actions">
            <span class="destination-rating" title="Nota ilustrativa; não representa avaliação de usuários">★ ${Number(destination.nota || 0).toFixed(1)} <small>exemplo</small></span>
            <a href="${destinationHref}" class="text-link">${packageBudget ? 'Ver pacotes ↗' : 'Conhecer ↗'}</a>
          </div>
        </div>
      </article>`;
  }

  const normalize = value => String(value ?? '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const synonymGroups = {
    bonito: ['bonito', 'bonita', 'bonitos', 'bonitas', 'lindo', 'linda', 'lindos', 'lindas', 'belo', 'bela', 'paisagem', 'paisagens'],
    historico: ['historico', 'historica', 'historicos', 'historicas', 'historia', 'cultura', 'cultural', 'antigo', 'antiga'],
    natureza: ['natureza', 'natural', 'praia', 'praias', 'montanha', 'montanhas', 'floresta', 'lago', 'trilha'],
    aventura: ['aventura', 'aventuras', 'trilha', 'radical'],
    gastronomia: ['comida', 'gastronomia', 'culinaria', 'restaurante']
  };
  const ignored = new Set(['lugar', 'lugares', 'destino', 'destinos', 'de', 'do', 'da', 'dos', 'das', 'para', 'com', 'em', 'no', 'na']);

  function matchesSearch(destination, terms) {
    const searchable = normalize([
      destination.nome, destination.cidade, destination.pais, destination.continente,
      destination.categoria, destination.resumo, destination.descricao, ...(destination.tags || []),
      ...(destination.atracoes || [])
    ].join(' '));
    return terms.every(term => {
      if (ignored.has(term)) return true;
      if (searchable.includes(term)) return true;
      return Object.entries(synonymGroups).some(([tag, words]) =>
        words.includes(term) && (destination.tags || []).includes(tag));
    });
  }

  function renderCards(target, destinations, favorites, packageBudget = null) {
    target.innerHTML = destinations.map(d => card(d, favorites, packageBudget)).join('');
    window.MundoAbertoAnimacoes?.refresh(target);
  }

  function renderListing() {
    const grid = document.getElementById('destination-grid');
    if (!grid) return;
    const favorites = getFavorites();
    const c = listingControls || {};
    const terms = normalize(c.search?.value).trim().split(/\s+/).filter(Boolean);
    const min = c.minRating?.value ? Number(c.minRating.value) : 0;
    const max = c.maxRating?.value ? Number(c.maxRating.value) : 5;
    const maxPrice = c.maxPrice?.value === '' || !c.maxPrice ? null : Number(c.maxPrice.value);
    const packageBudget = c.budget ? parseBudget(c.budget.value) : null;
    const filtered = catalog.filter(d => {
      if (grid.hasAttribute('data-favorites-only') && !favorites.includes(d.slug)) return false;
      if (!matchesSearch(d, terms)) return false;
      if (packageBudget !== null) return packages.some(p => p.destino === d.slug && p.preco <= packageBudget);
      if (c.country?.value && d.pais !== c.country.value) return false;
      if (c.category?.value && d.categoria !== c.category.value) return false;
      if (Number(d.nota || 0) < min || Number(d.nota || 0) > max) return false;
      if (maxPrice !== null) {
        if (!c.priceCurrency?.value || d.moeda !== c.priceCurrency.value || d.preco_passeio == null) return false;
        if (Number(d.preco_passeio) > maxPrice) return false;
      }
      return true;
    });
    if (c.sortPrice?.value === 'menor') filtered.sort((a, b) => (a.preco_passeio ?? Infinity) - (b.preco_passeio ?? Infinity));
    if (c.sortPrice?.value === 'maior') filtered.sort((a, b) => (b.preco_passeio ?? -Infinity) - (a.preco_passeio ?? -Infinity));
    renderCards(grid, filtered, favorites, packageBudget);
    const label = document.getElementById('results-count');
    if (label) label.textContent = packageBudget !== null ? `${filtered.length} ${filtered.length === 1 ? 'destino com pacote' : 'destinos com pacotes'} até ${formatPrice(packageBudget, 'BRL')} por pessoa` : `${filtered.length} ${filtered.length === 1 ? 'destino encontrado' : 'destinos encontrados'}`;
    const empty = document.getElementById('empty-state');
    if (empty) empty.hidden = filtered.length > 0;
  }

  function initializeListing() {
    if (!document.getElementById('destination-grid')) return;
    const params = new URLSearchParams(location.search);
    const elements = {
      search: 'search', country: 'country', category: 'category',
      minRating: 'rating-min', maxRating: 'rating-max', maxPrice: 'price-max',
      priceCurrency: 'price-currency', sortPrice: 'price-sort'
    };
    listingControls = Object.fromEntries(Object.entries(elements).map(([key, id]) => [key, document.getElementById(id)]));
    const c = listingControls;
    c.budget = document.getElementById('budget-max');
    if (c.budget) c.budget.value = params.get('orcamento') || '';
    if (params.has('orcamento')) {
      const heading = document.querySelector('.page-banner h1');
      const description = document.querySelector('.page-banner>p:last-child');
      if (heading) heading.textContent = 'Pacotes que cabem no seu orçamento.';
      if (description) description.textContent = 'Escolha um destino para ver pacotes disponíveis nessa faixa de preço por pessoa.';
      const disclaimer = document.querySelector('.rating-disclaimer');
      if (disclaimer) disclaimer.textContent = 'Pacotes e preços fictícios para demonstração. Não são ofertas ou reservas reais.';
      ['country','category','price-max','price-currency','price-sort','rating-min','rating-max'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { if (el.tagName === 'SELECT') el.hidden = true; else if (el.closest('label')) el.closest('label').hidden = true; }
      });
    }
    if (c.search) c.search.value = params.get('q') || '';
    if (c.budget?.value) { const amount = parseBudget(c.budget.value); c.budget.value = amount === null ? '' : formatPrice(amount, 'BRL'); }
    for (const [key, param] of [['search', 'q'], ['minRating', 'notaMin'], ['maxRating', 'notaMax'], ['maxPrice', 'precoMax']]) {
      if (c[key]) c[key].value = params.get(param) || '';
    }
    for (const [control, field, param] of [[c.country, 'pais', 'pais'], [c.category, 'categoria', 'categoria'], [c.priceCurrency, 'moeda', 'moeda']]) {
      if (!control) continue;
      [...new Set(catalog.map(item => item[field]).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'pt-BR'))
        .forEach(value => control.add(new Option(value, value)));
      control.value = params.get(param) || '';
    }
    const knownPrices = catalog.some(d => d.preco_passeio != null);
    if (!knownPrices) {
      if (c.maxPrice) c.maxPrice.closest('label').hidden = true;
      if (c.priceCurrency) c.priceCurrency.hidden = true;
      if (c.sortPrice) c.sortPrice.hidden = true;
      const disclaimer = document.querySelector('.rating-disclaimer');
      if (disclaimer) disclaimer.textContent = 'Valores de ingresso ainda não confirmados. Os filtros de preço ficarão disponíveis quando houver preços verificados; não mostramos preços inventados.';
    }
    Object.values(c).filter(Boolean).forEach(control => {
      control.addEventListener(control.tagName === 'INPUT' ? 'input' : 'change', renderListing);
    });
    document.getElementById('filters')?.addEventListener('submit', event => { event.preventDefault(); renderListing(); });
    renderListing();
  }

  function initializeSlideshow(landscapes) {
    const node = document.getElementById('slideshow');
    if (!node || !landscapes?.length || slideInterval !== null) return;
    const caption = document.getElementById('legenda');
    let current = 0;
    const show = () => {
      const image = landscapes[current % landscapes.length];
      current += 1;
      node.style.backgroundImage = `url("${image.url}")`;
      if (caption) caption.textContent = `✦ ${(image.local || 'Paisagens pelo mundo').toLocaleUpperCase('pt-BR')}`;
    };
    show();
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      slideInterval = window.setInterval(() => { if (!document.hidden) show(); }, 7000);
      window.addEventListener('pagehide', () => clearInterval(slideInterval), { once: true });
    }
  }

  function renderDetails() {
    const root = document.getElementById('detail-root');
    if (!root) return;
    const params = new URLSearchParams(location.search);
    const slug = params.get('slug');
    const d = catalog.find(item => item.slug === slug);
    if (!d) {
      root.innerHTML = '<section class="error-state"><p class="eyebrow dark">404</p><h1>Destino não encontrado</h1><a class="btn-dark" href="destinos.html">Ver destinos ↗</a></section>';
      return;
    }
    document.title = `${d.nome} — Viagem no seu bolso`;
    const budget = parseBudget(params.get('orcamento'));
    const packageId = params.get('pacote');
    if (packageId) {
      const pack = packages.find(item => item.id === packageId && item.destino === slug);
      if (!pack) {
        root.innerHTML = `<section class="error-state"><h1>Pacote não encontrado</h1><a class="btn-dark" href="destino.html?slug=${encodeURIComponent(slug)}&orcamento=${encodeURIComponent(budget || 2000)}">Voltar aos pacotes ↗</a></section>`;
        return;
      }
      renderPackageDetail(root, d, pack, budget || pack.preco);
      return;
    }
    if (params.has('orcamento') && Number.isFinite(budget)) {
    const available = packages.filter(item => item.destino === slug && item.preco <= budget).sort((a, b) => a.preco - b.preco);
      renderDestinationPackages(root, d, available, budget);
      return;
    }
    const planned = getItinerary().includes(slug);
    const attractions = (d.passeios?.length ? d.passeios : d.atracoes || []);
    root.innerHTML = `
      <section class="detail-hero">
        <img src="${html(d.imagem)}" alt="Paisagem de ${html(d.nome)}">
        <div class="detail-shade"></div>
        <div class="detail-hero-content">
          <a class="back-link" href="destinos.html">← Todos os destinos</a>
          <p class="eyebrow"><span></span>${html(d.continente.toUpperCase())} · ${html(d.pais.toUpperCase())}</p>
          <h1>${html(d.nome)}</h1><p>${html(d.resumo)}</p>
        </div>
        <span class="detail-flag">${html(d.emoji)}</span>
      </section>
      <section class="detail-layout">
        <article class="detail-main">
          <p class="eyebrow dark">UM POUCO SOBRE O LUGAR</p>
          <h2>Uma experiência para lembrar.</h2><p class="detail-description">${html(d.descricao)}</p>
          <h3>O que vale conhecer</h3>
          <div class="price-panel"><span class="eyebrow dark">PREÇO DE REFERÊNCIA DO PASSEIO</span>
            <strong>${html(priceLabel(d))}</strong><small>Moeda: ${html(d.moeda || 'Não informada')}</small>
            ${d.fonte_preco ? `<small>Fonte: ${html(d.fonte_preco)}</small>` : ''}
            ${d.atualizado_em ? `<small>Atualizado em ${html(d.atualizado_em)}</small>` : ''}
            <small>Confirme preços, horários e condições diretamente com a atração.</small>
          </div>
          <div class="attraction-list">${attractions.map((attraction, i) => {
            const a = typeof attraction === 'string' ? { nome: attraction } : attraction;
            const price = a.gratuito || a.preco === 0 ? 'Gratuito' : formatPrice(a.preco, a.moeda || d.moeda);
            return `<div class="attraction-price-row"><span>${String(i+1).padStart(2, '0')}</span><strong>${html(a.nome)}</strong><small>${html(price)}</small></div>`;
          }).join('')}</div>
          <div class="travel-note"><span>✦</span><div><strong>Dica de planejamento</strong>
            <p>Melhor época: ${html(d.melhor_epoca)}. Reserve ${html(d.duracao)} para conhecer a região.</p></div></div>
          ${hasCoords(d) ? `<section class="destination-map"><div class="section-heading"><div><p class="eyebrow dark">LOCALIZAÇÃO APROXIMADA</p><h3>Explore no mapa</h3></div></div>
            <iframe title="Mapa interativo da região de ${html(d.nome)}" loading="lazy" referrerpolicy="no-referrer" src="${embedMap(d)}"></iframe>
            <p>Marcador de referência da região; confira o endereço exato da atração.</p>
            <a href="${mapUrl(d)}" target="_blank" rel="noopener noreferrer" class="text-link">Abrir no OpenStreetMap ↗</a>
          </section>` : ''}
        </article>
        <aside class="detail-aside"><p class="eyebrow dark">GUARDE PARA SUA VIAGEM</p>
          <h3>Não perca esse lugar de vista.</h3><p>Seu roteiro fica salvo na sua conta.</p>
          <a class="btn-dark full-width" href="destino.html?slug=${encodeURIComponent(slug)}&orcamento=20000">Ver planos ↗</a>
          <button class="btn-dark full-width" type="button" data-itinerary="${html(slug)}">${planned ? '✓ Remover do roteiro' : '+ Adicionar ao meu roteiro'}</button>
          <a class="btn-outline full-width" href="roteiro.html?destino=${encodeURIComponent(slug)}#transporte">Como chegar ↗</a>
          <div class="aside-meta"><span>⌖ País</span><strong>${html(d.pais)}</strong>
            <span>◷ Tempo sugerido</span><strong>${html(d.duracao)}</strong>
            <span>✧ Categoria</span><strong>${html(d.categoria)}</strong></div>
        </aside>
      </section>`;
  }

  function renderDestinationPackages(root, d, available, budget) {
    document.title = `Pacotes em ${d.nome} — Viagem no seu bolso`;
    const back = 'destinos.html?orcamento=' + encodeURIComponent(budget);
    comparisonSelection = readList(STORAGE.comparisonPackages).filter(key => packages.some(pack => packageKey(pack) === key)).slice(-3);
    const cardFor = pack => `<article class="package-card"><img src="${html(pack.imagem || d.imagem)}" alt="Paisagem de ${html(d.nome)}" loading="lazy"><div class="package-card-body"><span class="package-duration">${html(pack.duracao)}</span><h3>${html(pack.nome)}</h3><p>${html(pack.subtitulo)}</p><ul class="package-highlights">${(pack.beneficios || []).slice(0, 3).map(item => `<li>${html(item)}</li>`).join('')}</ul><strong>${html(formatPrice(pack.preco, 'BRL'))} <small>/ pessoa</small></strong><label class="compare-check"><input type="checkbox" value="${html(packageKey(pack))}" data-compare-package ${comparisonSelection.includes(packageKey(pack)) ? 'checked' : ''} ${comparisonSelection.length >= 3 && !comparisonSelection.includes(packageKey(pack)) ? 'disabled' : ''}> Comparar pacote</label><div class="package-actions"><a class="btn-dark" href="destino.html?slug=${encodeURIComponent(d.slug)}&pacote=${encodeURIComponent(pack.id)}&orcamento=${encodeURIComponent(budget)}">Ver detalhes ↗</a>${packageHeart(pack, getFavorites())}</div></div></article>`;
    const cards = available.map(cardFor).join('');
    const nearby = packages.filter(pack => pack.destino === d.slug && Number(pack.preco) > budget).sort((a,b) => a.preco - b.preco).slice(0, 3);
    const nearCards = nearby.map(cardFor).join('');
    root.innerHTML = `<section class="detail-hero"><img src="${html(d.imagem)}" alt="Paisagem de ${html(d.nome)}"><div class="detail-shade"></div><div class="detail-hero-content"><a class="back-link" href="${back}">← Destinos no meu orçamento</a><p class="eyebrow"><span></span>PACOTES DEMONSTRATIVOS · ${html(d.pais.toUpperCase())}</p><h1>${html(d.nome)}</h1><p>Opções por pessoa até ${html(formatPrice(budget, 'BRL'))}. Compare o que está incluído em cada viagem.</p></div></section><section class="section package-section"><div class="section-heading" id="package-cards"><div><p class="eyebrow dark">SUA PRÓXIMA VIAGEM</p><h2>${available.length ? 'Pacotes disponíveis' : 'Nenhum pacote nesta faixa'}</h2></div><span class="package-disclaimer">Valores fictícios para demonstração</span></div><a class="package-comparison-jump" id="package-comparison-jump" href="#package-comparison" hidden>Ver comparação selecionada ↓</a>${available.length ? `<div class="package-grid">${cards}</div>` : '<p class="package-empty">Nenhum pacote está dentro desse limite. Veja opções próximas abaixo.</p>'}<div class="near-budget-section"><p class="eyebrow dark">ALTERNATIVAS PRÓXIMAS</p><h2>Outras opções perto do seu orçamento</h2><p>Estas opções custam um pouco mais que o limite que você informou.</p>${nearby.length ? `<div class="package-grid">${nearCards}</div>` : '<p class="package-empty">Não há outros pacotes cadastrados para este destino.</p>'}</div><div id="package-comparison" class="package-comparison"></div></section>`;
    const comparisonRoot = root.querySelector('#package-comparison');
    syncPackageComparison(root);
    if (comparisonRoot && !root.dataset.compareHandlerBound) {
      root.dataset.compareHandlerBound = 'true';
      root.addEventListener('change', event => {
        const checkbox = event.target.closest('[data-compare-package]');
        if (!checkbox) return;
        comparisonSelection = checkbox.checked
          ? [...comparisonSelection.filter(id => id !== checkbox.value), checkbox.value].slice(-3)
          : comparisonSelection.filter(id => id !== checkbox.value);
        saveList(STORAGE.comparisonPackages, comparisonSelection);
        syncPackageComparison(root);
        if (checkbox.checked && comparisonSelection.length >= 2 && window.matchMedia('(max-width: 768px)').matches) {
          comparisonRoot.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      root.addEventListener('click', event => {
        const remove = event.target.closest('[data-remove-compare]');
        if (!remove) return;
        comparisonSelection = comparisonSelection.filter(key => key !== remove.dataset.removeCompare);
        saveList(STORAGE.comparisonPackages, comparisonSelection);
        syncPackageComparison(root);
      });
    }
  }

  function renderPackageComparison(target, selected) {
    if (!target) return;
    target.style.display = selected.length === 0 ? 'none' : 'block';
    target.hidden = selected.length === 0;
    if (selected.length < 2) {
      target.innerHTML = '<div class="comparison-hint"><strong>Compare até 3 opções</strong><span>Marque “Comparar pacote” em duas ou três opções, inclusive em destinos diferentes, para ver as diferenças lado a lado.</span><a class="comparison-back-link" href="#package-cards">Voltar aos pacotes ↑</a></div>';
      return;
    }
    const rows = [
      ['Destino', p => catalog.find(d => d.slug === p.destino)?.nome || p.destino],
      ['Preço por pessoa', p => formatPrice(p.preco, 'BRL')],
      ['Duração', p => p.duracao], ['Hotel', p => p.hospedagem], ['Transporte', p => p.transporte],
      ['Refeições', p => p.refeicoes], ['Benefícios', p => (p.beneficios || []).join(' · ')],
      ['Atividades', p => (p.atividades || []).join(' · ')], ['Taxas incluídas', p => (p.taxas || []).join(' · ')],
      ['Não incluído', p => (p.nao_inclui || []).join(' · ')]
    ];
    const mobileCards = selected.map(pack => `<article class="comparison-mobile-card"><div class="comparison-mobile-title"><div><h3>${html(pack.nome)}</h3><small>${html(catalog.find(d => d.slug === pack.destino)?.nome || '')}</small></div><button type="button" class="compare-remove-button" data-remove-compare="${html(packageKey(pack))}">Remover ×</button></div><dl>${rows.map(([label, value]) => `<div><dt>${html(label)}</dt><dd>${html(value(pack))}</dd></div>`).join('')}</dl></article>`).join('');
    target.innerHTML = `<div class="comparison-heading"><div><p class="eyebrow dark">ESCOLHA COM CLAREZA</p><h2>Comparação de pacotes</h2></div><span>${selected.length} opções selecionadas</span><a class="comparison-back-link" href="#package-cards">Voltar aos pacotes ↑</a></div><div class="comparison-scroll"><table class="comparison-table"><thead><tr><th>O que comparar</th>${selected.map(pack => `<th>${html(pack.nome)}<small class="compare-destination-name">${html(catalog.find(d => d.slug === pack.destino)?.nome || '')}</small><button type="button" class="compare-remove-button" data-remove-compare="${html(packageKey(pack))}">Remover ×</button></th>`).join('')}</tr></thead><tbody>${rows.map(([label, value]) => `<tr><th scope="row">${html(label)}</th>${selected.map(pack => `<td>${html(value(pack))}</td>`).join('')}</tr>`).join('')}</tbody></table></div><div class="comparison-mobile">${mobileCards}</div><p class="package-disclaimer">Valores e condições são exemplos fictícios. Confira os detalhes de cada pacote antes de montar seu plano.</p>`;
  }

  function renderPackageDetail(root, d, pack, budget) {
    const section = (title, values) => `<section class="package-inclusion"><h3>${title}</h3><ul>${(values || []).map(value => `<li>${html(value)}</li>`).join('')}</ul></section>`;
    const back = `destino.html?slug=${encodeURIComponent(d.slug)}&orcamento=${encodeURIComponent(budget)}`;
    root.innerHTML = `<section class="detail-hero"><img src="${html(pack.imagem || d.imagem)}" alt="Paisagem de ${html(d.nome)}"><div class="detail-shade"></div><div class="detail-hero-content"><a class="back-link" href="${back}">← Todos os pacotes de ${html(d.nome)}</a><p class="eyebrow"><span></span>PACOTE DEMONSTRATIVO · ${html(d.pais.toUpperCase())}</p><h1>${html(pack.nome)}</h1><p>${html(pack.subtitulo)}</p></div></section><section class="detail-layout package-detail-layout"><article class="detail-main"><p class="eyebrow dark">DETALHES DA VIAGEM</p><h2>${html(pack.duracao)} · ${html(formatPrice(pack.preco, 'BRL'))} por pessoa</h2><p class="package-disclaimer">Valores fictícios para demonstração; esta página não realiza reservas.</p><div class="package-inclusions">${section('Benefícios especiais',pack.beneficios)}${section('Transporte',[pack.transporte])}${section('Hospedagem',[pack.hospedagem])}${section('Refeições',[pack.refeicoes])}${section('Roteiro',pack.roteiro)}${section('Atividades incluídas',pack.atividades)}${section('Taxas incluídas',pack.taxas)}${section('Não incluído',pack.nao_inclui)}</div></article><aside class="detail-aside"><p class="eyebrow dark">RESUMO DO PACOTE</p><h3>${html(formatPrice(pack.preco, 'BRL'))}<small class="package-person"> por pessoa</small></h3><p>${html(pack.duracao)} em ${html(d.nome)}.</p><a class="btn-dark full-width" href="montar-pacote.html?destino=${encodeURIComponent(d.slug)}&pacote=${encodeURIComponent(pack.id)}">Personalizar e montar meu plano ↗</a><button class="btn-outline full-width" type="button" data-favorite-package="${html(packageKey(pack))}">${getFavorites().includes(packageKey(pack)) ? '♥ Remover pacote dos favoritos' : '♡ Salvar pacote nos favoritos'}</button><a class="btn-outline full-width" href="${back}">Voltar aos pacotes ↗</a><p class="package-disclaimer">Montar o plano não efetua reserva nem pagamento.</p></aside></section>`;
  }

  function readPackagePlans() {
    try {
      const plans = JSON.parse(localStorage.getItem(STORAGE.packagePlans) || '[]');
      return Array.isArray(plans) ? plans : [];
    } catch { return []; }
  }

  function writePackagePlans(plans) {
    try { localStorage.setItem(STORAGE.packagePlans, JSON.stringify(plans)); return true; }
    catch { notify('Não foi possível salvar o plano neste navegador.', true); return false; }
  }

  // Planos na conta (Supabase). O localStorage continua sendo o cache que as telas usam;
  // quem está logado também grava na conta, visitante fica só neste navegador.
  // Plano de outra conta (accountId diferente) nunca é enviado nem alterado aqui.
  function ownPlans(plans, userId) {
    return plans.filter(plan => !plan.accountId || plan.accountId === userId);
  }

  async function savePlansRemote(plans) {
    if (typeof salvarPlanosComprados !== 'function') return true;
    try {
      const session = await getAccountSession();
      if (!session) return true;
      await salvarPlanosComprados(ownPlans(plans, session.user.id));
      return true;
    } catch (error) {
      console.error('Mundo Aberto: não foi possível salvar na conta.', error);
      notify('Plano salvo neste navegador. Não foi possível salvar na sua conta agora; tentaremos de novo no próximo acesso.', true);
      return false;
    }
  }

  async function removePlansRemote(ids) {
    if (typeof removerPlanosComprados !== 'function') return;
    try {
      if (await getAccountSession()) await removerPlanosComprados(ids);
    } catch (error) {
      console.error('Mundo Aberto: não foi possível apagar na conta.', error);
      notify('Apagado neste navegador, mas não foi possível apagar na sua conta.', true);
    }
  }

  // Nas páginas de plano, estando logado: junta os planos da conta com os do navegador.
  // Plano só local (rascunho de visitante ou falha ao salvar) sobe para a conta; se existe nos dois
  // lugares, vale o mais avançado (rascunho < confirmado < pago < cancelado). Planos de outras contas ficam como estão.
  async function loadPlans() {
    if (typeof buscarPlanosComprados !== 'function') return;
    if (!document.querySelector('#calendar-root, #payment-root, #package-builder-root')) return;
    try {
      const session = await getAccountSession();
      if (!session) return;
      const userId = session.user.id;
      const rank = plan => PLANO_RANK[statusDoPlano(plan)] ?? 0;
      const local = readPackagePlans();
      const merged = new Map((await buscarPlanosComprados()).map(plan => [plan.id, plan]));
      const toUpload = [];
      ownPlans(local, userId).forEach(plan => {
        const remote = merged.get(plan.id);
        if (!remote || rank(plan) > rank(remote)) { merged.set(plan.id, plan); toUpload.push(plan); }
      });
      if (toUpload.length) await salvarPlanosComprados(toUpload);
      const others = local.filter(plan => plan.accountId && plan.accountId !== userId);
      writePackagePlans([...merged.values()].sort((a, b) => String(b.id).localeCompare(String(a.id))).concat(others));
    } catch (error) {
      console.error('Mundo Aberto: não foi possível sincronizar os planos.', error);
    }
  }

  function defaultTripDate() {
    const date = new Date();
    date.setDate(date.getDate() + 14);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  function scheduleTime(startTime, offsetMinutes) {
    const [hours, minutes] = String(startTime || '09:00').split(':').map(Number);
    const total = (hours * 60 + minutes + offsetMinutes + 1440) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  function buildTripSchedule(destination, pack, startDate, activityStart) {
    const days = Math.max(1, Number(String(pack.duracao).match(/\d+/)?.[0]) || 3);
    const attractions = destination.atracoes?.length ? destination.atracoes : [destination.nome];
    const hotel = pack.hospedagem;
    const schedule = [];
    for (let day = 0; day < days; day++) {
      const date = new Date(`${startDate}T12:00:00`);
      date.setDate(date.getDate() + day);
      const dateKey = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      let events;
      if (day === 0) {
        events = [
          { time: scheduleTime(activityStart, 300), duration: '60 min', activity: 'Chegada e check-in', place: hotel, details: 'Horário sugerido. Confirme a entrada e a bagagem diretamente com a hospedagem.' },
          { time: scheduleTime(activityStart, 375), duration: '45 min estimados', activity: 'Deslocamento até a região do passeio', place: `Hotel → ${attractions[0]}`, details: 'Tempo ilustrativo para planejamento; confira a rota e o trânsito local.' },
          { time: scheduleTime(activityStart, 420), duration: '90 min', activity: `Passeio de reconhecimento: ${attractions[0]}`, place: attractions[0], details: 'Atividade leve para começar a conhecer o destino.' }
        ];
      } else if (day === days - 1) {
        events = [
          { time: scheduleTime(activityStart, -60), duration: '45 min', activity: 'Café da manhã', place: hotel, details: 'Conforme a hospedagem descrita no pacote.' },
          { time: scheduleTime(activityStart, 0), duration: '90 min', activity: `Última visita: ${attractions[(day * 2) % attractions.length]}`, place: attractions[(day * 2) % attractions.length], details: 'Passeio curto próximo ao hotel; confira o deslocamento antes de sair.' },
          { time: scheduleTime(activityStart, 105), duration: '45 min estimados', activity: 'Retorno ao hotel e retirada das malas', place: `${attractions[(day * 2) % attractions.length]} → hotel`, details: 'Tempo ilustrativo. Confira trânsito e horário do check-out.' },
          { time: scheduleTime(activityStart, 150), duration: '60 min estimados', activity: 'Deslocamento ao aeroporto ou terminal', place: 'Hotel → terminal de embarque', details: 'Margem de planejamento; confirme o endereço e a antecedência exigida pela transportadora.' },
          { time: scheduleTime(activityStart, 210), duration: 'A confirmar', activity: 'Embarque de retorno', place: 'Aeroporto ou rodoviária', details: `Horário apenas sugerido: confira o bilhete. ${pack.transporte}` }
        ];
      } else {
        const first = attractions[((day - 1) * 2) % attractions.length];
        const second = attractions[((day - 1) * 2 + 1) % attractions.length];
        events = [
          { time: scheduleTime(activityStart, -60), duration: '45 min', activity: 'Café da manhã', place: hotel, details: 'Conforme a hospedagem descrita no pacote.' },
          { time: scheduleTime(activityStart, 0), duration: '45 min estimados', activity: 'Deslocamento até a primeira visita', place: `Hotel → ${first}`, details: 'Estimativa genérica para organização; confira rota, distância e trânsito do destino.' },
          { time: scheduleTime(activityStart, 45), duration: '2 h 15 min', activity: `Visita: ${first}`, place: first, details: (pack.atividades || []).join(' · ') },
          { time: scheduleTime(activityStart, 180), duration: '1 h 30 min', activity: 'Pausa para almoço', place: `Região de ${first}`, details: 'Refeição livre, exceto quando indicada como incluída no pacote.' },
          { time: scheduleTime(activityStart, 270), duration: '45 min estimados', activity: 'Deslocamento até a segunda visita', place: `${first} → ${second}`, details: 'Estimativa genérica; confirme a rota e os horários de transporte local.' },
          { time: scheduleTime(activityStart, 315), duration: '2 h 15 min', activity: `Passeio: ${second}`, place: second, details: (pack.roteiro || [])[day] || 'Tempo para explorar o local.' },
          { time: scheduleTime(activityStart, 450), duration: '45 min estimados', activity: 'Retorno ao hotel', place: `${second} → hotel`, details: 'Tempo ilustrativo para deslocamento; confirme a rota local.' },
          { time: scheduleTime(activityStart, 495), duration: 'Livre', activity: 'Descanso e tempo livre', place: hotel, details: 'Intervalo sem atividade programada.' }
        ];
      }
      schedule.push({ date: dateKey, events });
    }
    return schedule;
  }

  function renderPackageBuilder(root) {
    if (!root) return;
    const params = new URLSearchParams(location.search);
    const destination = catalog.find(item => item.slug === params.get('destino'));
    const pack = packages.find(item => item.id === params.get('pacote'));
    if (!destination || !pack || pack.destino !== destination.slug) {
      root.innerHTML = '<section class="error-state"><h1>Não encontramos esse pacote</h1><a class="btn-dark" href="destinos.html">Explorar destinos ↗</a></section>';
      return;
    }
    document.title = `Personalizar ${pack.nome} — Viagem no seu bolso`;
    const extras = pack.extras || [];
    root.innerHTML = `<section class="page-banner"><p class="eyebrow"><span></span>MONTE SUA VIAGEM</p><h1>Personalize seu pacote.</h1><p>${html(pack.nome)} · ${html(destination.nome)} · ${html(pack.duracao)}</p></section><section class="section builder-section"><form id="package-builder-form" class="builder-layout"><div class="builder-panel"><p class="eyebrow dark">ESCOLHAS DA VIAGEM</p><h2>Como você quer viajar?</h2><div class="builder-fields"><label>Data de início<input type="date" name="startDate" min="${new Date().toISOString().slice(0,10)}" value="${defaultTripDate()}" required></label><label>Número de viajantes<input type="number" name="travelers" min="1" max="8" value="1" required></label><label>Saída do hotel para passeios<input type="time" name="activityStart" min="07:00" max="10:30" step="1800" value="09:00" required></label></div><h3>Adicione experiências</h3><p class="builder-help">Os adicionais são opcionais e calculados por pessoa.</p><div class="extra-options">${extras.map(extra => `<label class="extra-option"><input type="checkbox" name="extras" value="${html(extra.id)}" data-extra-price="${Number(extra.preco)}"><span><strong>${html(extra.nome)}</strong><small>${html(extra.descricao)}</small></span><b>+ ${html(formatPrice(extra.preco,'BRL'))} / pessoa</b></label>`).join('')}</div></div><aside class="builder-summary"><p class="eyebrow">RESUMO DO PLANO</p><h2>${html(pack.nome)}</h2><p>${html(destination.nome)} · ${html(pack.duracao)}</p><div class="builder-price-row"><span>Pacote por pessoa</span><strong>${html(formatPrice(pack.preco,'BRL'))}</strong></div><div class="builder-price-row"><span>Viajantes</span><strong id="builder-travelers-label">1</strong></div><div class="builder-price-row"><span>Adicionais</span><strong id="builder-extras-total">${html(formatPrice(0,'BRL'))}</strong></div><div class="builder-total"><span>Total demonstrativo</span><strong id="builder-total">${html(formatPrice(pack.preco,'BRL'))}</strong></div><button class="btn-dark full-width" type="submit">Continuar para revisar cronograma ↗</button><small>Este site não cobra nem reserva. O plano ficará salvo somente neste navegador.</small></aside></form></section>`;
    const form = document.getElementById('package-builder-form');
    const dateInput = form.elements.startDate;
    const dateLabel = dateInput.closest('label');
    const dateFeedback = document.createElement('small');
    dateFeedback.className = 'date-conflict-message';
    dateFeedback.setAttribute('aria-live', 'polite');
    dateLabel.append(dateFeedback);
    const validateTripDate = () => {
      const conflict = getDateConflict(dateInput.value, packageDayCount(pack));
      const message = conflict ? `Esse período coincide com o pacote fechado em ${conflict.destinationName}. Escolha outras datas.` : '';
      dateInput.setCustomValidity(message);
      dateFeedback.textContent = message;
      dateLabel.classList.toggle('has-date-conflict', Boolean(conflict));
      return !conflict;
    };
    dateInput.addEventListener('input', validateTripDate);
    dateInput.addEventListener('change', validateTripDate);
    validateTripDate();
    const updateTotal = () => {
      const travelers = Math.max(1, Math.min(8, Number(form.elements.travelers.value) || 1));
      const extrasTotal = [...form.querySelectorAll('[data-extra-price]:checked')].reduce((sum, input) => sum + Number(input.dataset.extraPrice), 0);
      document.getElementById('builder-travelers-label').textContent = String(travelers);
      document.getElementById('builder-extras-total').textContent = formatPrice(extrasTotal * travelers, 'BRL');
      document.getElementById('builder-total').textContent = formatPrice((Number(pack.preco) + extrasTotal) * travelers, 'BRL');
    };
    form.addEventListener('input', updateTotal);
    form.addEventListener('change', updateTotal);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const startDate = form.elements.startDate.value;
      if (!startDate || !validateTripDate()) {
        dateInput.reportValidity();
        return;
      }
      const travelers = Math.max(1, Math.min(8, Number(form.elements.travelers.value) || 1));
      const selected = [...form.querySelectorAll('[data-extra-price]:checked')].map(input => extras.find(extra => extra.id === input.value)).filter(Boolean);
      const total = (Number(pack.preco) + selected.reduce((sum, extra) => sum + Number(extra.preco), 0)) * travelers;
      const plan = { id: `plano-${Date.now()}`, destination: destination.slug, destinationName: destination.nome, packageId: pack.id, packageName: pack.nome, packageImage: pack.imagem || destination.imagem, packageDuration: pack.duracao, startDate, activityStart: form.elements.activityStart.value, travelers, extras: selected, total, scheduleConfirmed: false, schedule: buildTripSchedule(destination, pack, startDate, form.elements.activityStart.value) };
      const plans = readPackagePlans().filter(item => item.id !== plan.id);
      plans.unshift(plan);
      if (!writePackagePlans(plans)) return;
      await savePlansRemote(plans);
      location.href = `calendario.html?plano=${encodeURIComponent(plan.id)}&revisao=1`;
    });
  }

  async function renderPayment(root) {
    if (!root) return;
    const planId = new URLSearchParams(location.search).get('plano');
    const session = await getAccountSession();
    if (!session) {
      const next = `pagamento.html?plano=${encodeURIComponent(planId || '')}`;
      root.innerHTML = `<section class="page-banner"><p class="eyebrow"><span></span>CONTA DE VIAJANTE</p><h1>Entre para concluir seu pacote.</h1><p>O cronograma continua salvo. Faça login ou crie sua conta para chegar à etapa de fechamento.</p></section><section class="section payment-section account-required-section"><a class="btn-dark" href="${html(loginHref(next))}">Entrar para continuar ↗</a><a class="btn-outline" href="${html(`cadastro.html?next=${encodeURIComponent(next)}`)}">Criar conta</a><a class="account-required-back" href="calendario.html?plano=${encodeURIComponent(planId || '')}&revisao=1">Voltar ao cronograma</a></section>`;
      return;
    }
    const plan = readPackagePlans().find(item => item.id === planId);
    if (!plan) {
      root.innerHTML = '<section class="error-state"><h1>Plano não encontrado</h1><a class="btn-dark" href="calendario.html">Ver meus planos ↗</a></section>';
      return;
    }
    if (plan.accountId && plan.accountId !== session.user.id) {
      root.innerHTML = '<section class="error-state"><h1>Esse pacote pertence a outra conta.</h1><a class="btn-dark" href="calendario.html">Ver meus pacotes ↗</a></section>';
      return;
    }
    if (!plan.scheduleConfirmed) {
      root.innerHTML = `<section class="page-banner"><p class="eyebrow"><span></span>REVISE ANTES DO PAGAMENTO</p><h1>Confirme seu cronograma primeiro.</h1><p>Confira os horários e os lugares do plano antes de seguir.</p></section><section class="section payment-section"><a class="btn-dark" href="calendario.html?plano=${encodeURIComponent(plan.id)}&revisao=1">Revisar horários e lugares ↗</a></section>`;
      return;
    }
    if (plan.cancellation) {
      root.innerHTML = `<section class="page-banner"><p class="eyebrow"><span></span>PLANO CANCELADO · SIMULAÇÃO</p><h1>Este pacote foi cancelado.</h1><p>O cancelamento é apenas demonstrativo. Nenhuma cobrança ou reserva real foi afetada.</p></section><section class="section payment-section"><a class="btn-dark" href="calendario.html?plano=${encodeURIComponent(plan.id)}">Ver meus planos ↗</a></section>`;
      return;
    }
    if (plan.demoPayment) {
      root.innerHTML = `<section class="page-banner"><p class="eyebrow"><span></span>PLANO FECHADO · SIMULAÇÃO</p><h1>Seu plano já foi concluído.</h1><p>Esta etapa não fez cobrança nem reservou serviços.</p></section><section class="section payment-section"><a class="btn-dark" href="calendario.html?plano=${encodeURIComponent(plan.id)}&fechado=1">Abrir meu calendário ↗</a></section>`;
      return;
    }
    document.title = 'Fechamento demonstrativo — Viagem no seu bolso';
    root.innerHTML = `<section class="page-banner"><p class="eyebrow"><span></span>ETAPA FICTÍCIA</p><h1>Feche seu plano de viagem.</h1><p>Confira o resumo e escolha uma forma de pagamento demonstrativa.</p></section><section class="payment-progress-wrap"><ol class="payment-progress"><li class="complete"><span>✓</span><div><strong>Plano pronto</strong><small>Personalizado</small></div></li><li class="complete"><span>✓</span><div><strong>Cronograma</strong><small>Horários confirmados</small></div></li><li class="current"><span>3</span><div><strong>Pagamento</strong><small>Etapa fictícia</small></div></li></ol></section><section class="section payment-section payment-page"><form id="demo-payment-form" class="payment-layout"><div class="payment-options"><p class="eyebrow dark">FORMA DE PAGAMENTO</p><h2>Como você pagaria?</h2><p class="payment-intro">Escolha uma opção para concluir a demonstração do seu pacote.</p><label class="payment-choice"><input type="radio" name="method" value="pix" checked><span><strong>Pix de demonstração</strong><small>Confirmação simulada, sem gerar cobrança ou código de pagamento.</small></span><b>PIX</b></label><label class="payment-choice"><input type="radio" name="method" value="cartao"><span><strong>Cartão de teste</strong><small>Não pediremos número do cartão, senha ou código de segurança.</small></span><b>▰</b></label><div id="installment-field" class="installment-field" hidden><label>Parcelas<select name="installments"><option value="1">1x sem juros</option><option value="3">3x sem juros</option><option value="6">6x sem juros</option></select></label><small id="installment-preview"></small></div><p class="demo-payment-notice"><strong>🔒 Demonstração segura</strong><br>Esta etapa é apenas visual. Nenhum dado financeiro será solicitado, enviado ou cobrado.</p></div><aside class="payment-summary"><p class="eyebrow">SEU RESUMO</p><h2>${html(plan.packageName)}</h2><p class="payment-destination">✦ ${html(plan.destinationName)} · ${plan.travelers} viajante(s)</p><div class="payment-summary-divider"></div><p>Data de início: ${html(plan.startDate)}</p>${plan.extras?.length ? `<p>Adicionais: ${plan.extras.map(extra => html(extra.nome)).join(' · ')}</p>` : '<p>Sem adicionais selecionados.</p>'}<div class="builder-total"><span>Total demonstrativo</span><strong>${html(formatPrice(plan.total,'BRL'))}</strong></div><button class="btn-dark full-width" type="submit">Concluir meu pacote ↗</button><a class="payment-back" href="calendario.html?plano=${encodeURIComponent(plan.id)}&revisao=1">Voltar ao cronograma</a><small>Não é uma reserva real. Você não será cobrado.</small></aside></form></section>`;
    const form = document.getElementById('demo-payment-form');
    const methodInputs = form.querySelectorAll('[name="method"]');
    const installmentField = document.getElementById('installment-field');
    const updateInstallments = () => {
      const isCard = form.elements.method.value === 'cartao';
      installmentField.hidden = !isCard;
      const count = Number(form.elements.installments.value || 1);
      document.getElementById('installment-preview').textContent = isCard ? `${count} parcelas demonstrativas de ${formatPrice(plan.total / count, 'BRL')}.` : '';
    };
    methodInputs.forEach(input => input.addEventListener('change', updateInstallments));
    form.elements.installments.addEventListener('change', updateInstallments);
    updateInstallments();
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const currentSession = await getAccountSession();
      if (!currentSession) {
        location.href = loginHref(`pagamento.html?plano=${encodeURIComponent(plan.id)}`);
        return;
      }
      const plans = readPackagePlans();
      const saved = plans.find(item => item.id === plan.id);
      if (!saved) return;
      saved.accountId = currentSession.user.id;
      const closedAt = new Date().toISOString();
      const reference = `MA-${Date.now().toString(36).toUpperCase()}`;
      saved.demoPayment = { status: 'simulado', method: form.elements.method.value, methodLabel: form.elements.method.value === 'pix' ? 'Pix demonstrativo' : 'Cartão de teste', installments: form.elements.method.value === 'cartao' ? Number(form.elements.installments.value) : 1, closedAt, reference, amount: saved.total };
      if (!writePackagePlans(plans)) return;
      await savePlansRemote(plans);
      location.href = `calendario.html?plano=${encodeURIComponent(plan.id)}&fechado=1`;
    });
  }

  async function renderCalendar(root) {
    if (!root) return;
    const params = new URLSearchParams(location.search);
    const session = await getAccountSession();
    const storedPlans = readPackagePlans();
    const plans = storedPlans.filter(plan => !plan.accountId || plan.accountId === session?.user?.id);
    const selectedId = params.get('plano');
    const matchingPlan = selectedId ? plans.filter(plan => plan.id === selectedId) : [];
    const filterMode = params.get('filtro') === 'todos' ? 'todos' : 'fechados';
    const closedOnly = filterMode === 'fechados';
    const visible = matchingPlan.length ? matchingPlan : plans.filter(plan => !closedOnly || plan.demoPayment?.status === 'simulado');
    const reviewing = params.get('revisao') === '1' && matchingPlan.length > 0 && !matchingPlan[0].scheduleConfirmed && !matchingPlan[0].demoPayment;
    if (!visible.length) {
      root.innerHTML = plans.length && closedOnly
        ? `<section class="page-banner"><p class="eyebrow"><span></span>MEUS PACOTES</p><h1>Nenhum pacote fechado ainda.</h1><p>Seus planos concluídos aparecerão aqui.</p></section><section class="section"><div class="empty-state"><span>✧</span><h2>Você tem planos em andamento</h2><p>Continue a revisão ou consulte todos os planos salvos.</p><a class="btn-dark" href="calendario.html?filtro=todos">Ver todos os planos ↗</a></div></section>`
        : `<section class="page-banner"><p class="eyebrow"><span></span>SEU CRONOGRAMA</p><h1>Seu calendário de viagem.</h1><p>Monte um pacote para criar seu cronograma por dia.</p></section><section class="section"><div class="empty-state"><span>✧</span><h2>Nenhum plano salvo ainda</h2><p>Escolha um pacote, personalize a viagem e salve seu plano para montar o calendário.</p><a class="btn-dark" href="destinos.html">Encontrar um pacote ↗</a></div></section>`;
      return;
    }
    const dateLabel = value => new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${value}T12:00:00`));
    root.innerHTML = `<section class="page-banner"><p class="eyebrow"><span></span>SEU CRONOGRAMA</p><h1>Calendário da viagem.</h1><p>Atividades, horários e lugares do seu plano. Você pode ajustar os horários e adicionar atividades.</p></section><section class="section calendar-section">${visible.map(plan => `<article class="saved-plan"><div class="saved-plan-heading"><div><p class="eyebrow dark">${html(plan.destinationName)}</p><h2>${html(plan.packageName)}</h2><p>${plan.travelers} viajante(s) · início em ${html(dateLabel(plan.startDate))}</p></div><strong>${html(formatPrice(plan.total,'BRL'))}<small> total demonstrativo</small></strong></div>${plan.extras?.length ? `<p class="saved-extras"><strong>Adicionais:</strong> ${plan.extras.map(extra => html(extra.nome)).join(' · ')}</p>` : ''}<div class="calendar-days">${plan.schedule.map((day, dayIndex) => `<section class="calendar-day"><div class="calendar-day-heading"><span>Dia ${dayIndex + 1}</span><h3>${html(dateLabel(day.date))}</h3></div><div class="calendar-events">${day.events.map((item, eventIndex) => `<article class="calendar-event"><label>Horário<input type="time" value="${html(item.time)}" data-calendar-plan="${html(plan.id)}" data-calendar-day="${dayIndex}" data-calendar-event="${eventIndex}" data-calendar-field="time"></label><div class="calendar-event-content"><strong>${html(item.activity)}</strong><p>${html(item.details)}</p><label>Lugar<input type="text" value="${html(item.place)}" data-calendar-plan="${html(plan.id)}" data-calendar-day="${dayIndex}" data-calendar-event="${eventIndex}" data-calendar-field="place"></label></div></article>`).join('')}</div><form class="calendar-add-form" data-add-plan="${html(plan.id)}" data-add-day="${dayIndex}"><input type="time" name="time" value="18:30" aria-label="Horário da atividade" required><input name="activity" placeholder="Nova atividade" aria-label="Nome da atividade" required><input name="place" placeholder="Lugar" aria-label="Lugar da atividade" required><button class="btn-outline" type="submit">+ Adicionar ao dia</button></form></section>`).join('')}</div><p class="package-disclaimer">Plano demonstrativo salvo neste navegador. Nenhum serviço, ingresso ou hospedagem foi reservado.</p></article>`).join('')}</section>`;
    const bannerTitle = root.querySelector('.page-banner h1');
    if (bannerTitle) bannerTitle.textContent = reviewing ? 'Revise o cronograma antes de continuar.' : closedOnly ? 'Pacotes fechados.' : 'Meus planos de viagem.';
    const bannerCopy = root.querySelector('.page-banner > p:last-child');
    if (bannerCopy) bannerCopy.textContent = reviewing
      ? 'Ajuste os horários e lugares, depois confirme o cronograma para liberar o fechamento do pacote.'
      : closedOnly ? 'Veja os pacotes concluídos e abra um cartão para consultar o cronograma e o histórico.' : 'Seus planos ficam organizados em cartões. Abra um deles para ver e editar o cronograma.';

    const filterTabs = document.createElement('nav');
    filterTabs.className = 'calendar-filter-tabs';
    filterTabs.setAttribute('aria-label', 'Filtrar planos');
    filterTabs.innerHTML = `<a class="${closedOnly ? 'is-active' : ''}" href="calendario.html?filtro=fechados" ${closedOnly ? 'aria-current="page"' : ''}>Pacotes fechados <span>${plans.filter(plan => plan.demoPayment?.status === 'simulado').length}</span></a><a class="${!closedOnly ? 'is-active' : ''}" href="calendario.html?filtro=todos" ${!closedOnly ? 'aria-current="page"' : ''}>Todos os planos <span>${plans.length}</span></a>`;
    root.querySelector('.calendar-section')?.prepend(filterTabs);

    const savedPlanCards = [...root.querySelectorAll('.saved-plan')];
    savedPlanCards.forEach((card, index) => {
      const plan = visible[index];
      const oldHeading = card.querySelector('.saved-plan-heading');
      const copy = oldHeading?.querySelector('div');
      const total = oldHeading?.querySelector('strong');
      const destination = catalog.find(item => item.slug === plan.destination);
      const image = document.createElement('img');
      image.className = 'my-plan-photo';
      image.src = plan.packageImage || destination?.imagem || '';
      image.alt = `Foto do pacote ${plan.packageName}`;
      image.loading = 'lazy';
      const summary = document.createElement('summary');
      summary.className = 'my-plan-summary';
      const summaryCopy = document.createElement('div');
      summaryCopy.className = 'my-plan-summary-copy';
      if (copy) summaryCopy.append(copy);
      summary.append(image, summaryCopy);
      if (total) summary.append(total);
      if (plan.cancellation) {
        const badge = document.createElement('span');
        badge.className = 'my-plan-status is-cancelled';
        badge.textContent = 'Cancelado na simulação';
        summary.append(badge);
      } else if (plan.demoPayment?.status === 'simulado') {
        const badge = document.createElement('span');
        badge.className = 'my-plan-status';
        badge.textContent = 'Fechado na simulação';
        summary.append(badge);
      }
      const disclosure = document.createElement('details');
      disclosure.className = 'my-plan-disclosure';
      disclosure.open = Boolean(reviewing && plan.id === selectedId);
      const content = document.createElement('div');
      content.className = 'my-plan-content';
      [...card.childNodes].forEach(node => { if (node !== oldHeading) content.append(node); });
      if (reviewing && plan.id === selectedId) {
        const confirmBox = document.createElement('div');
        confirmBox.className = 'schedule-confirm-box';
        confirmBox.innerHTML = '<label><input type="checkbox" data-schedule-ack> Revisei os horários e lugares deste cronograma.</label><button class="btn-dark" type="button" data-confirm-schedule disabled>Confirmar horários e seguir para pagamento ↗</button><small>Depois da confirmação, você poderá escolher a forma de pagamento fictícia.</small>';
        content.append(confirmBox);
      } else if (!plan.scheduleConfirmed && !plan.demoPayment) {
        const reviewLink = document.createElement('a');
        reviewLink.className = 'btn-dark schedule-review-link';
        reviewLink.href = `calendario.html?plano=${encodeURIComponent(plan.id)}&revisao=1`;
        reviewLink.textContent = 'Revisar e confirmar horários ↗';
        content.append(reviewLink);
      }
      if (plan.demoPayment?.status === 'simulado') {
        const record = document.createElement('section');
        record.className = 'purchase-record';
        record.innerHTML = '<p class="eyebrow dark">HISTÓRICO DO PEDIDO</p>';
        const recordTitle = document.createElement('h3');
        recordTitle.textContent = plan.cancellation ? 'Cancelamento registrado' : 'Pacote concluído';
        record.append(recordTitle);
        const facts = document.createElement('dl');
        const addFact = (label, value) => {
          const row = document.createElement('div');
          const term = document.createElement('dt');
          term.textContent = label;
          const detail = document.createElement('dd');
          detail.textContent = value || '—';
          row.append(term, detail);
          facts.append(row);
        };
        addFact('Pedido', plan.demoPayment.reference);
        addFact('Status', plan.cancellation ? 'Cancelado na simulação' : 'Concluído na simulação');
        addFact('Forma escolhida', plan.demoPayment.methodLabel || (plan.demoPayment.method === 'pix' ? 'Pix demonstrativo' : 'Cartão de teste'));
        addFact('Total demonstrativo', formatPrice(plan.demoPayment.amount ?? plan.total, 'BRL'));
        addFact('Data do fechamento', new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(plan.demoPayment.closedAt)));
        if (plan.cancellation) {
          addFact('Solicitação', plan.cancellation.reference);
          addFact('Data do cancelamento', new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(plan.cancellation.cancelledAt)));
          addFact('Motivo informado', plan.cancellation.reason || 'Não informado');
        }
        record.append(facts);
        const disclaimer = document.createElement('p');
        disclaimer.className = 'purchase-record-note';
        disclaimer.textContent = plan.cancellation ? 'Como a compra foi fictícia, nenhum estorno real é necessário.' : 'Registro demonstrativo da compra simulada. Nenhuma cobrança ou reserva foi feita.';
        record.append(disclaimer);
        const scheduleList = content.querySelector('.calendar-days');
        content.insertBefore(record, scheduleList || content.firstChild);
      }
      disclosure.append(summary, content);
      card.replaceChildren(disclosure);
    });
    if (params.get('fechado') === '1' && visible.some(item => item.id === selectedId && item.demoPayment?.status === 'simulado')) {
      const notice = document.createElement('div');
      notice.className = 'plan-toast';
      notice.setAttribute('role', 'status');
      notice.setAttribute('aria-live', 'polite');
      const closedPlan = visible.find(item => item.id === selectedId);
      notice.innerHTML = `<span class="plan-toast-icon">✓</span><span><strong>Pedido ${html(closedPlan?.demoPayment?.reference || 'confirmado')}!</strong><small>Pacote concluído. Nenhuma cobrança ou reserva real foi feita.</small></span><button type="button" aria-label="Fechar aviso">×</button>`;
      root.prepend(notice);
      notice.querySelector('button').addEventListener('click', () => notice.remove());
      window.setTimeout(() => notice.isConnected && notice.remove(), 7000);
    }
    if (params.get('cancelado') === '1' && visible.some(item => item.id === selectedId && item.cancellation)) {
      const notice = document.createElement('div');
      notice.className = 'plan-toast is-cancelled';
      notice.setAttribute('role', 'status');
      notice.setAttribute('aria-live', 'polite');
      notice.innerHTML = '<span class="plan-toast-icon">✓</span><span><strong>Pacote cancelado</strong><small>Apenas na demonstração; nenhuma cobrança ou reserva foi afetada.</small></span><button type="button" aria-label="Fechar aviso">×</button>';
      root.prepend(notice);
      notice.querySelector('button').addEventListener('click', () => notice.remove());
      window.setTimeout(() => notice.isConnected && notice.remove(), 7000);
    }
    const calendarTools = document.createElement('div');
    calendarTools.className = 'calendar-tools';
    const deleteAllButton = document.createElement('button');
    deleteAllButton.type = 'button';
    deleteAllButton.className = 'btn-outline calendar-delete-all';
    deleteAllButton.dataset.deleteAllPlans = '';
    deleteAllButton.textContent = 'Apagar todos os planos salvos';
    calendarTools.append(deleteAllButton);
    root.querySelector('.calendar-section')?.prepend(calendarTools);
    const printButton = document.createElement('button');
    printButton.type = 'button';
    printButton.className = 'btn-dark calendar-print';
    printButton.dataset.printCalendar = '';
    printButton.textContent = 'Imprimir ou salvar em PDF ↗';
    root.querySelector('.page-banner > p:last-child')?.after(printButton);
    const eventCards = root.querySelectorAll('.calendar-event');
    let cardIndex = 0;
    visible.forEach(plan => plan.schedule.forEach(day => day.events.forEach(item => {
      const title = eventCards[cardIndex++]?.querySelector('.calendar-event-content > strong');
      if (!title) return;
      const duration = document.createElement('small');
      duration.className = 'calendar-event-duration';
      duration.textContent = item.duration || 'Duração a definir';
      title.after(duration);
    })));
    visible.forEach((plan, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'small-outline plan-delete';
      button.dataset.deletePlan = plan.id;
      button.textContent = 'Apagar este plano';
      savedPlanCards[index]?.querySelector('.my-plan-content')?.append(button);
      if (plan.demoPayment?.status === 'simulado' && !plan.cancellation) {
        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.className = 'cancel-package-button';
        cancelButton.dataset.cancelPlan = plan.id;
        cancelButton.textContent = 'Cancelar pacote';
        savedPlanCards[index]?.querySelector('.my-plan-content')?.append(cancelButton);
      }
    });
    if (!root.dataset.calendarHandlersBound) {
      root.dataset.calendarHandlersBound = 'true';
      root.addEventListener('click', async event => {
        if (event.target.closest('[data-print-calendar]')) window.print();
        const cancelButton = event.target.closest('[data-cancel-plan]');
        if (cancelButton) {
          const cancelPlanId = cancelButton.dataset.cancelPlan;
          const cancelTarget = readPackagePlans().find(item => item.id === cancelPlanId);
          const dialog = document.createElement('dialog');
          dialog.className = 'cancel-package-dialog';
          dialog.innerHTML = `<form class="cancel-package-card"><button class="cancel-dialog-close" type="button" aria-label="Fechar">×</button><p class="eyebrow dark">CANCELAMENTO</p><h2>Quer cancelar este pacote?</h2><div class="cancel-package-order"><strong>${html(cancelTarget?.packageName || 'Pacote')}</strong><span>${html(cancelTarget?.destinationName || '')}</span><span>Pedido ${html(cancelTarget?.demoPayment?.reference || '')} · ${html(formatPrice(cancelTarget?.total || 0, 'BRL'))}</span></div><p>Confira o pedido antes de confirmar. Na simulação, ele ficará marcado como cancelado; não há cobrança nem reserva real.</p><label>Se quiser, conte o motivo<select name="reason"><option value="">Prefiro não informar</option><option value="Mudei de ideia">Mudei de ideia</option><option value="Encontrei outra opção">Encontrei outra opção</option><option value="Preciso alterar as datas">Preciso alterar as datas</option><option value="Outro motivo">Outro motivo</option></select></label><div class="cancel-dialog-actions"><button class="btn-outline" type="button" data-keep-package>Manter pacote</button><button class="btn-dark" type="submit">Confirmar cancelamento</button></div></form>`;
          document.body.append(dialog);
          dialog.showModal();
          dialog.querySelector('[data-keep-package]').addEventListener('click', () => dialog.close());
          dialog.querySelector('.cancel-dialog-close').addEventListener('click', () => dialog.close());
          dialog.addEventListener('close', () => dialog.remove(), { once: true });
          dialog.querySelector('form').addEventListener('submit', async submitEvent => {
            submitEvent.preventDefault();
            const plansNow = readPackagePlans();
            const cancelPlan = plansNow.find(item => item.id === cancelPlanId);
            if (!cancelPlan || cancelPlan.cancellation) return;
            cancelPlan.cancellation = { status: 'cancelado_simulado', reason: dialog.querySelector('[name="reason"]').value, cancelledAt: new Date().toISOString(), reference: `CAN-${Date.now().toString(36).toUpperCase()}` };
            if (!writePackagePlans(plansNow)) return;
            await savePlansRemote(plansNow);
            location.href = `calendario.html?plano=${encodeURIComponent(cancelPlanId)}&cancelado=1`;
          });
          return;
        }
        const confirmButton = event.target.closest('[data-confirm-schedule]');
        if (confirmButton) {
          const accountSession = await getAccountSession();
          if (!accountSession) {
            const returnTo = `calendario.html?plano=${encodeURIComponent(selectedId)}&revisao=1`;
            location.href = loginHref(returnTo);
            return;
          }
          const card = confirmButton.closest('.saved-plan');
          if (!card?.querySelector('[data-schedule-ack]')?.checked) return;
          const plansNow = readPackagePlans();
          const plan = plansNow.find(item => item.id === selectedId);
          if (!plan) return;
          plan.accountId = accountSession.user.id;
          plan.scheduleConfirmed = true;
          plan.scheduleConfirmedAt = new Date().toISOString();
          if (!writePackagePlans(plansNow)) return;
          await savePlansRemote(plansNow);
          location.href = `pagamento.html?plano=${encodeURIComponent(plan.id)}`;
          return;
        }
        if (event.target.closest('[data-delete-all-plans]')) {
          if (!window.confirm('Apagar todos os planos salvos?')) return;
          if (writePackagePlans([])) { await removePlansRemote(null); renderCalendar(root); }
          return;
        }
        const button = event.target.closest('[data-delete-plan]');
        if (!button) return;
        if (!window.confirm('Apagar este plano salvo?')) return;
        const remaining = readPackagePlans().filter(plan => plan.id !== button.dataset.deletePlan);
        if (writePackagePlans(remaining)) { await removePlansRemote([button.dataset.deletePlan]); renderCalendar(root); }
      });
      root.addEventListener('change', event => {
      const acknowledgement = event.target.closest('[data-schedule-ack]');
      if (acknowledgement) {
        const confirm = acknowledgement.closest('.schedule-confirm-box')?.querySelector('[data-confirm-schedule]');
        if (confirm) confirm.disabled = !acknowledgement.checked;
        return;
      }
      const input = event.target.closest('[data-calendar-field]');
      if (!input) return;
      const current = readPackagePlans();
      const plan = current.find(item => item.id === input.dataset.calendarPlan);
      const entry = plan?.schedule?.[Number(input.dataset.calendarDay)]?.events?.[Number(input.dataset.calendarEvent)];
      if (!entry) return;
      entry[input.dataset.calendarField] = input.value;
      if (writePackagePlans(current)) savePlansRemote(current);
      });
      root.addEventListener('submit', event => {
      const form = event.target.closest('.calendar-add-form');
      if (!form) return;
      event.preventDefault();
      const plansNow = readPackagePlans();
      const plan = plansNow.find(item => item.id === form.dataset.addPlan);
      const day = plan?.schedule?.[Number(form.dataset.addDay)];
      if (!day) return;
      day.events.push({ time: form.elements.time.value, duration: 'A definir', activity: form.elements.activity.value, place: form.elements.place.value, details: 'Atividade adicionada por você.' });
      day.events.sort((a,b) => a.time.localeCompare(b.time));
      if (writePackagePlans(plansNow)) { savePlansRemote(plansNow); renderCalendar(root); }
      });
    }
  }

  function embedMap(d) {
    const lat = Number(d.lat), lon = Number(d.lon);
    const deltaLat = 0.14, deltaLon = 0.2;
    const bbox = [lon - deltaLon, lat - deltaLat, lon + deltaLon, lat + deltaLat].join(',');
    return 'https://www.openstreetmap.org/export/embed.html?bbox=' + encodeURIComponent(bbox) +
      '&layer=mapnik&marker=' + encodeURIComponent(lat + ',' + lon);
  }

  function renderDynamic() {
    updateNavCount();
    const home = document.getElementById('home-destinations');
    if (home) renderCards(home, catalog.slice(0, Number(home.dataset.limit) || 6), getFavorites());
    renderListing();
    renderFavoritePackages();
    renderDetails();
    renderPackageBuilder(document.getElementById('package-builder-root'));
    renderPayment(document.getElementById('payment-root'));
    renderCalendar(document.getElementById('calendar-root'));
    window.MundoAbertoPlanejamento?.render(catalog);
    window.MundoAbertoMapa?.render(catalog);
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-favorite-package], [data-itinerary]');
    if (!button || !catalog.length) return;
    const isFavorite = button.hasAttribute('data-favorite-package'); // só pacotes podem ser favoritados
    // "slug" = chave "pacote:<destino>:<id>" (favorito) ou slug do destino (roteiro)
    const slug = isFavorite ? button.dataset.favoritePackage : button.dataset.itinerary;
    if (isFavorite ? !isPackageKey(slug) : !catalog.some(d => d.slug === slug)) return;

    if (isFavorite && !favoritesRemote) {
      const session = await getAccountSession();
      if (!session) {
        const returnTo = `${location.pathname.split('/').pop() || 'index.html'}${location.search}${location.hash}`;
        location.href = loginHref(returnTo);
        return;
      }
      await loadFavorites();
    }

    // Usuário logado: favorito salvo na conta (Supabase), atualizando a tela na hora.
    if (isFavorite && favoritesRemote) {
      const previous = favoritesCache;
      const adding = !previous.includes(slug);
      favoritesCache = adding ? [...previous, slug] : previous.filter(v => v !== slug);
      renderDynamic();
      try {
        await (adding ? adicionarFavorito(slug) : removerFavorito(slug));
        notify(adding ? 'Salvo nos favoritos!' : 'Removido dos favoritos.');
      } catch (error) {
        console.error('Viagem no seu bolso: erro ao salvar favorito', error);
        favoritesCache = previous;
        renderDynamic();
        notify('Não foi possível salvar o favorito: ' + (error.message || 'tente de novo.'), true);
      }
      return;
    }

    // Visitante: favorito só em memória (não grava no localStorage).
    if (isFavorite) {
      const adding = !favoritesCache.includes(slug);
      favoritesCache = adding ? [...favoritesCache, slug] : favoritesCache.filter(v => v !== slug);
      notify(adding ? 'Salvo nos favoritos!' : 'Removido dos favoritos.');
      renderDynamic();
      return;
    }

    // Roteiro: salvo na conta. Visitante é levado ao login.
    const session = await getAccountSession();
    if (!session) {
      const returnTo = `${location.pathname.split('/').pop() || 'index.html'}${location.search}${location.hash}`;
      location.href = loginHref(returnTo);
      return;
    }
    const previous = itineraryCache;
    const previousPlan = itineraryPlan;
    const adding = !previous.includes(slug);
    const nextPos = Math.max(-1, ...previous.map(s => previousPlan[s]?.pos ?? -1)) + 1;
    itineraryCache = adding ? [...previous, slug] : previous.filter(v => v !== slug);
    itineraryPlan = { ...previousPlan };
    if (adding) itineraryPlan[slug] = { pos: nextPos, day: 1, time: '', note: '' };
    else delete itineraryPlan[slug];
    renderDynamic();
    try {
      await (adding ? salvarItemRoteiro({ destino_slug: slug, posicao: nextPos }) : removerItemRoteiro(slug));
      notify(adding ? 'Adicionado ao roteiro!' : 'Removido do roteiro.');
    } catch (error) {
      console.error('Viagem no seu bolso: erro ao salvar o roteiro', error);
      itineraryCache = previous;
      itineraryPlan = previousPlan;
      renderDynamic();
      notify('Não foi possível salvar o roteiro: ' + (error.message || 'tente de novo.'), true);
    }
  });

  async function init() {
    initializeMenu();
    initializeBudgetInputs();
    updateNavCount();
    try {
      const [response, packageResponse] = await Promise.all([fetch('static/json/dados.json'), fetch('static/json/pacotes.json')]);
      if (!response.ok || !packageResponse.ok) throw new Error('Falha ao carregar dados');
      const [data, packageData] = await Promise.all([response.json(), packageResponse.json()]);
      if (!Array.isArray(data.destinos)) throw new Error('Dados de destinos inválidos');
      catalog = data.destinos; // Somente destinos aprovados e publicados pelo projeto.
      packages = Array.isArray(packageData.pacotes) ? packageData.pacotes : [];
      await loadFavorites();
      await loadItinerary();
      await loadPlans();
      initializeListing();
      window.MundoAbertoPlanejamento?.init(catalog, { html, formatPrice, detailUrl, mapUrl, hasCoords, notify, readList, saveList, STORAGE, getItinerary, getItineraryPlan, setItinerary });
      window.MundoAbertoTransporte?.init(catalog, { formatPrice, normalize, hasCoords, savedDestinations: getItinerary() });
      window.MundoAbertoMapa?.init(catalog, { html, embedMap, mapUrl, hasCoords });
      initializeSlideshow(data.paisagens);
      renderDynamic();
    } catch (error) {
      console.error('Viagem no seu bolso:', error);
      const target = document.querySelector('#destination-grid, #home-destinations, #detail-root, #itinerary-list, #map-list, #package-builder-root, #calendar-root');
      if (target) target.innerHTML = '<div class="empty-state"><h2>Não foi possível carregar os destinos</h2><p>Use o Live Server no VS Code para abrir o projeto e confira o arquivo dados.json.</p></div>';
    }
  }

  window.addEventListener('storage', event => {
    if (Object.values(STORAGE).includes(event.key) && catalog.length) renderDynamic();
  });
  document.addEventListener('DOMContentLoaded', init);
})();


