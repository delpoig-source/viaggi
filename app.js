/**
 * WanderPro v4.2 PWA - Motore Overpass veloce (bbox) + Fallback automatico Wikipedia + Tutte le funzioni v4
 */
const CONFIG = {
  NOMINATIM_URL: 'https://nominatim.openstreetmap.org/search',
  NOMINATIM_REVERSE_URL: 'https://nominatim.openstreetmap.org/reverse',
  OVERPASS_ENDPOINTS: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://lz4.overpass-api.de/api/interpreter'
  ],
  OSRM_WALK_URL: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
  OSRM_DRIVE_URL: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  OSRM_FALLBACK_URL: 'https://router.project-osrm.org/route/v1/driving',
  OPEN_METEO_URL: 'https://api.open-meteo.com/v1/forecast',
  CACHE_TTL_MS: 1000 * 60 * 30,
  MIN_REQUEST_INTERVAL_MS: 900,
  TRIPS_STORAGE_KEY: 'wanderpro_v4_trips',
  LEGACY_V3_KEY: 'wanderpro_v3_saved',
  THEME_STORAGE_KEY: 'wanderpro_v4_theme'
};

const state = {
  coords: null, customRadius: null, rawPlaces: [], trips: [], activeTripId: null,
  showingSavedOnly: false, selectedDay: 'all', travelMode: 'walking', currentRouteLegs: [],
  map: null, clusterLayer: null, itineraryLayer: null, routePolyline: null, centerMarker: null,
  ignoreMapMove: false, wikiObserver: null, wikiCache: new Map(), lastApiCallTime: 0,
  autocompleteTimer: null, deferredInstallPrompt: null
};

// Query leggere indicizzate su bbox (solo elementi con nome, niente relazioni pesanti)
const CATEGORY_QUERIES = {
  culture: `nw["tourism"~"^(museum|gallery|attraction|viewpoint)$"]["name"];nw["historic"~"^(castle|monument|ruins|archaeological_site)$"]["name"];`,
  food: `node["amenity"~"^(restaurant|cafe|ice_cream|biergarten)$"]["name"];`,
  nature: `nw["leisure"~"^(park|nature_reserve|garden)$"]["name"];node["natural"~"^(peak|waterfall|beach)$"]["name"];`,
  nightlife: `node["amenity"~"^(bar|pub|nightclub|theatre|cinema)$"]["name"];`,
  family: `nw["tourism"~"^(zoo|theme_park|aquarium)$"]["name"];nw["leisure"~"^(water_park|sports_centre)$"]["name"];`
};

const $ = (id) => document.getElementById(id);
const dom = {
  form: $('search-form'), input: $('location-input'), autocompleteList: $('autocomplete-list'),
  geoBtn: $('geo-btn'), category: $('category-select'), vibe: $('vibe-select'),
  radius: $('radius-select'), sort: $('sort-select'), quickFilter: $('quick-filter-input'),
  indoorCheck: $('indoor-checkbox'), durationSelect: $('trip-duration-select'),
  generateBtn: $('generate-trip-btn'), tripManagerBar: $('trip-manager-bar'),
  tripSelector: $('trip-selector'), newTripBtn: $('new-trip-btn'),
  renameTripBtn: $('rename-trip-btn'), deleteTripBtn: $('delete-trip-btn'),
  startTimeInput: $('start-time-input'), dayTabsBar: $('day-tabs-bar'),
  statusText: $('status-text'), loader: $('loader'), loaderText: $('loader-text'),
  messageBox: $('message-box'), contentArea: $('content-area'), resultsList: $('results-list'),
  searchAreaBtn: $('search-area-btn'), toggleList: $('toggle-list'), toggleMap: $('toggle-map'),
  savedViewBtn: $('saved-view-btn'), savedCount: $('saved-count'),
  travelModeSelect: $('travel-mode-select'), routeGmapsBtn: $('route-gmaps-btn'),
  shareTripBtn: $('share-trip-btn'), copyTextBtn: $('copy-text-btn'),
  printTripBtn: $('print-trip-btn'), clearSavedBtn: $('clear-saved-btn'),
  tripSummaryBar: $('trip-summary-bar'), sumStops: $('sum-stops'), sumHours: $('sum-hours'),
  sumBudget: $('sum-budget'), sumKm: $('sum-km'), sumTravelTime: $('sum-travel-time'),
  weatherWidget: $('weather-widget'), weatherIcon: $('weather-icon'),
  weatherTemp: $('weather-temp'), weatherDesc: $('weather-desc'),
  weatherForecast: $('weather-forecast'), indoorQuickBtn: $('indoor-quick-btn'),
  installAppBtn: $('install-app-btn'), themeToggleBtn: $('theme-toggle-btn'), toast: $('toast')
};

document.addEventListener('DOMContentLoaded', () => {
  initPWA(); initTheme(); loadTripsData(); initMap(); initWikiObserver(); bindEvents(); checkSharedTripInUrl();
});

// --- PWA ---
function initPWA() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); state.deferredInstallPrompt = e; dom.installAppBtn.classList.remove('hidden');
  });
  dom.installAppBtn.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const { outcome } = await state.deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') { dom.installAppBtn.classList.add('hidden'); showToast('📲 App installata!'); }
    state.deferredInstallPrompt = null;
  });
}

// --- MULTI-VIAGGIO ---
function getActiveTrip() {
  let trip = state.trips.find((t) => t.id === state.activeTripId);
  if (!trip) {
    if (!state.trips.length) state.trips.push(createTripObject('Il mio Viaggio'));
    trip = state.trips[0]; state.activeTripId = trip.id;
  }
  return trip;
}

function createTripObject(name, places = [], startTime = '09:30') {
  const maxDays = places.reduce((acc, p) => Math.max(acc, Number(p.day) || 1), 1);
  return { id: 'trip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name: name.trim() || 'Nuovo Viaggio', startTime, maxDays, places };
}

function loadTripsData() {
  try {
    const raw = localStorage.getItem(CONFIG.TRIPS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.trips) && parsed.trips.length) {
        state.trips = parsed.trips; state.activeTripId = parsed.activeTripId || state.trips[0].id;
      }
    } else {
      const legacy = localStorage.getItem(CONFIG.LEGACY_V3_KEY);
      if (legacy) {
        const old = JSON.parse(legacy);
        if (Array.isArray(old) && old.length) {
          const m = createTripObject('Il mio Viaggio', old);
          state.trips = [m]; state.activeTripId = m.id; persistTripsData();
        }
      }
    }
  } catch {}
  if (!state.trips.length) { const d = createTripObject('Il mio Viaggio'); state.trips = [d]; state.activeTripId = d.id; }
  updateSavedCounter();
}

function persistTripsData() {
  try { localStorage.setItem(CONFIG.TRIPS_STORAGE_KEY, JSON.stringify({ activeTripId: state.activeTripId, trips: state.trips })); } catch {}
  updateSavedCounter();
}

function updateSavedCounter() { dom.savedCount.textContent = getActiveTrip().places.length; }

function renderTripSelector() {
  dom.tripSelector.innerHTML = '';
  state.trips.forEach((t) => {
    const opt = document.createElement('option');
    opt.value = t.id; opt.textContent = `${t.name} (${t.places.length})`;
    if (t.id === state.activeTripId) opt.selected = true;
    dom.tripSelector.appendChild(opt);
  });
  dom.startTimeInput.value = getActiveTrip().startTime || '09:30';
}

// --- TEMA ---
function initTheme() {
  const saved = localStorage.getItem(CONFIG.THEME_STORAGE_KEY);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved ? saved === 'dark' : prefersDark);
}
function applyTheme(isDark) {
  document.body.classList.toggle('dark-theme', isDark);
  dom.themeToggleBtn.textContent = isDark ? '☀️' : '🌙';
  localStorage.setItem(CONFIG.THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
}

// --- MAPPA ---
function initMap() {
  state.map = L.map('map').setView([42.5, 12.5], 6);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19
  }).addTo(state.map);
  state.clusterLayer = L.markerClusterGroup({ maxClusterRadius: 45, spiderfyOnMaxZoom: true, showCoverageOnHover: false }).addTo(state.map);
  state.itineraryLayer = L.layerGroup().addTo(state.map);

  state.map.on('moveend', () => {
    if (state.ignoreMapMove) { state.ignoreMapMove = false; return; }
    if (!state.showingSavedOnly) dom.searchAreaBtn.classList.remove('hidden');
  });
}

function runProgrammaticMapMove(fn) {
  state.ignoreMapMove = true; fn();
  setTimeout(() => { state.ignoreMapMove = false; }, 600);
}

async function searchInCurrentMapBounds() {
  dom.searchAreaBtn.classList.add('hidden');
  const center = state.map.getCenter();
  const ne = state.map.getBounds().getNorthEast();
  const radiusMeters = Math.max(600, Math.min(20000, Math.round(calculateDistanceKm(center.lat, center.lng, ne.lat, ne.lng) * 850)));
  state.customRadius = radiusMeters;
  state.coords = { lat: center.lat, lon: center.lng, displayName: 'Zona sulla mappa' };

  fetch(`${CONFIG.NOMINATIM_REVERSE_URL}?format=json&lat=${center.lat}&lon=${center.lng}&accept-language=it`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      const label = data?.address?.city || data?.address?.town || data?.address?.village;
      if (label && state.coords) {
        state.coords.displayName = label; dom.input.value = label;
        if (!state.showingSavedOnly && state.rawPlaces.length) dom.statusText.textContent = `${state.rawPlaces.length} luoghi reali vicino a ${label}`;
      }
    }).catch(() => {});

  fetchWeather(center.lat, center.lng);
  await fetchAndRenderPlaces();
}

// --- LAZY WIKIPEDIA ---
function initWikiObserver() {
  if (!('IntersectionObserver' in window)) return;
  state.wikiObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        const card = entry.target; state.wikiObserver.unobserve(card);
        if (card._placeData) enrichCardWithWikipedia(card._placeData, card);
      }
    });
  }, { rootMargin: '180px 0px' });
}

// --- EVENTI ---
function bindEvents() {
  dom.themeToggleBtn.addEventListener('click', () => applyTheme(!document.body.classList.contains('dark-theme')));
  dom.searchAreaBtn.addEventListener('click', searchInCurrentMapBounds);

  dom.input.addEventListener('input', () => {
    clearTimeout(state.autocompleteTimer);
    const val = dom.input.value.trim();
    if (val.length < 3) { dom.autocompleteList.classList.add('hidden'); return; }
    state.autocompleteTimer = setTimeout(() => fetchCitySuggestions(val), 400);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.autocomplete-wrapper')) dom.autocompleteList.classList.add('hidden'); });

  dom.form.addEventListener('submit', async (e) => {
    e.preventDefault(); dom.autocompleteList.classList.add('hidden');
    const q = dom.input.value.trim(); if (!q) return;
    state.customRadius = null; exitSavedMode(); await searchByLocationName(q);
  });

  dom.geoBtn.addEventListener('click', () => { dom.autocompleteList.classList.add('hidden'); state.customRadius = null; exitSavedMode(); handleGeolocation(); });
  dom.category.addEventListener('change', () => { if (!state.showingSavedOnly && state.coords) fetchAndRenderPlaces(); });
  dom.radius.addEventListener('change', () => { state.customRadius = null; if (!state.showingSavedOnly && state.coords) fetchAndRenderPlaces(); });
  dom.vibe.addEventListener('change', () => { if (!state.showingSavedOnly && state.rawPlaces.length) renderPlaces(); });
  dom.sort.addEventListener('change', () => { if (!state.showingSavedOnly && state.rawPlaces.length) renderPlaces(); });
  dom.quickFilter.addEventListener('input', () => { if (!state.showingSavedOnly && state.rawPlaces.length) renderPlaces(); });
  dom.indoorCheck.addEventListener('change', () => { if (!state.showingSavedOnly && state.rawPlaces.length) renderPlaces(); });

  dom.indoorQuickBtn.addEventListener('click', () => {
    dom.indoorCheck.checked = true; exitSavedMode();
    if (state.rawPlaces.length) renderPlaces();
    showToast('Filtro "Solo al coperto" attivato!');
  });

  dom.generateBtn.addEventListener('click', generatePerfectDay);
  dom.toggleList.addEventListener('click', () => setMobileView('list'));
  dom.toggleMap.addEventListener('click', () => setMobileView('map'));

  dom.savedViewBtn.addEventListener('click', () => {
    if (state.showingSavedOnly) {
      exitSavedMode();
      if (state.rawPlaces.length) renderPlaces();
      else { dom.contentArea.classList.add('hidden'); dom.statusText.textContent = 'Inserisci una destinazione o muovi la mappa per iniziare.'; }
    } else enterSavedMode();
  });

  dom.tripSelector.addEventListener('change', () => { state.activeTripId = dom.tripSelector.value; state.selectedDay = 'all'; persistTripsData(); renderSavedPlaces(); });
  dom.newTripBtn.addEventListener('click', () => {
    const name = prompt('Nome del nuovo viaggio (es. Weekend Torino, Vacanza Estate):');
    if (!name || !name.trim()) return;
    const nt = createTripObject(name); state.trips.push(nt); state.activeTripId = nt.id; state.selectedDay = 'all';
    persistTripsData(); renderSavedPlaces(); showToast(`🧳 Viaggio "${nt.name}" creato!`);
  });
  dom.renameTripBtn.addEventListener('click', () => {
    const trip = getActiveTrip(); const name = prompt('Rinomina viaggio:', trip.name);
    if (!name || !name.trim()) return;
    trip.name = name.trim(); persistTripsData(); renderTripSelector(); showToast('✏️ Nome aggiornato.');
  });
  dom.deleteTripBtn.addEventListener('click', () => {
    const trip = getActiveTrip();
    if (state.trips.length <= 1) {
      if (confirm(`Svuotare tutte le tappe di "${trip.name}"?`)) { trip.places = []; trip.maxDays = 1; state.selectedDay = 'all'; persistTripsData(); renderSavedPlaces(); }
      return;
    }
    if (confirm(`Eliminare il viaggio "${trip.name}"?`)) {
      state.trips = state.trips.filter((t) => t.id !== trip.id); state.activeTripId = state.trips[0].id; state.selectedDay = 'all';
      persistTripsData(); renderSavedPlaces(); showToast('🗑️ Viaggio eliminato.');
    }
  });

  dom.startTimeInput.addEventListener('change', () => { getActiveTrip().startTime = dom.startTimeInput.value || '09:30'; persistTripsData(); updateTimelineUI(); });
  dom.travelModeSelect.addEventListener('change', () => { state.travelMode = dom.travelModeSelect.value; if (state.showingSavedOnly) renderSavedPlaces(); });
  dom.clearSavedBtn.addEventListener('click', () => {
    const trip = getActiveTrip();
    if (confirm(`Rimuovere tutte le tappe da "${trip.name}"?`)) { trip.places = []; trip.maxDays = 1; state.selectedDay = 'all'; persistTripsData(); renderSavedPlaces(); }
  });

  dom.shareTripBtn.addEventListener('click', copyShareableTripLink);
  dom.copyTextBtn.addEventListener('click', copyFormattedItineraryText);
  dom.printTripBtn.addEventListener('click', () => window.print());
  dom.routeGmapsBtn.addEventListener('click', openMultiStopGoogleMaps);
}

// --- AUTOCOMPLETE & METEO ---
async function fetchCitySuggestions(query) {
  try {
    const res = await fetch(`${CONFIG.NOMINATIM_URL}?format=json&q=${encodeURIComponent(query)}&limit=5&addressdetails=1&accept-language=it`);
    if (!res.ok) return;
    const items = await res.json();
    if (!items?.length) { dom.autocompleteList.classList.add('hidden'); return; }
    dom.autocompleteList.innerHTML = '';
    items.forEach((item) => {
      const li = document.createElement('li');
      const parts = item.display_name.split(',');
      li.innerHTML = `<strong>${escapeHtml(parts[0].trim())}</strong><small>${escapeHtml(parts.slice(1, 4).join(',').trim())}</small>`;
      li.addEventListener('click', async () => {
        dom.input.value = parts[0].trim(); dom.autocompleteList.classList.add('hidden');
        state.customRadius = null; exitSavedMode();
        state.coords = { lat: parseFloat(item.lat), lon: parseFloat(item.lon), displayName: parts.slice(0, 3).join(', ') };
        fetchWeather(state.coords.lat, state.coords.lon); await fetchAndRenderPlaces();
      });
      dom.autocompleteList.appendChild(li);
    });
    dom.autocompleteList.classList.remove('hidden');
  } catch {}
}

async function fetchWeather(lat, lon) {
  try {
    const res = await fetch(`${CONFIG.OPEN_METEO_URL}?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max&timezone=auto&forecast_days=4`);
    if (!res.ok) return;
    const data = await res.json();
    const info = decodeWeatherCode(data.current.weather_code);
    dom.weatherIcon.textContent = info.icon;
    dom.weatherTemp.textContent = `${Math.round(data.current.temperature_2m)}°C`;
    dom.weatherDesc.textContent = info.label;
    dom.weatherForecast.innerHTML = '';
    if (data.daily?.time) {
      for (let i = 1; i <= 3; i++) {
        if (!data.daily.time[i]) break;
        const dName = new Date(data.daily.time[i]).toLocaleDateString('it-IT', { weekday: 'short' });
        const dInfo = decodeWeatherCode(data.daily.weather_code[i]);
        const el = document.createElement('div');
        el.className = 'forecast-day';
        el.innerHTML = `<div>${escapeHtml(dName)}</div><div>${dInfo.icon} ${Math.round(data.daily.temperature_2m_max[i])}°</div>`;
        dom.weatherForecast.appendChild(el);
      }
    }
    dom.weatherWidget.classList.remove('hidden');
    dom.indoorQuickBtn.classList.toggle('hidden', !info.isRainy);
  } catch { dom.weatherWidget.classList.add('hidden'); }
}

function decodeWeatherCode(code) {
  if (code === 0) return { icon: '☀️', label: 'Sereno', isRainy: false };
  if (code <= 3) return { icon: '⛅', label: 'Nuvoloso', isRainy: false };
  if (code <= 48) return { icon: '🌫️', label: 'Nebbia', isRainy: false };
  if (code <= 67 || (code >= 80 && code <= 82)) return { icon: '🌧️', label: 'Pioggia', isRainy: true };
  if (code <= 77) return { icon: '❄️', label: 'Neve', isRainy: true };
  return { icon: '⛈️', label: 'Temporale', isRainy: true };
}

// --- GEOCODING ---
async function searchByLocationName(query) {
  showLoading(true, `Ricerca coordinate per "${query}"...`); hideMessage();
  const cacheKey = `geo_v42_${query.toLowerCase()}`;
  const cached = getFromCache(cacheKey);
  if (cached) { state.coords = cached; fetchWeather(cached.lat, cached.lon); await fetchAndRenderPlaces(); return; }

  try {
    await throttleApi();
    const res = await fetch(`${CONFIG.NOMINATIM_URL}?format=json&q=${encodeURIComponent(query)}&limit=1&accept-language=it`);
    if (!res.ok) throw new Error();
    const results = await res.json();
    if (!results?.length) { showLoading(false); showMessage(`Nessuna località trovata per "${query}".`); return; }
    const p = results[0];
    state.coords = { lat: parseFloat(p.lat), lon: parseFloat(p.lon), displayName: p.display_name.split(',').slice(0, 3).join(', ') };
    saveToCache(cacheKey, state.coords); fetchWeather(state.coords.lat, state.coords.lon); await fetchAndRenderPlaces();
  } catch { showLoading(false); showMessage('Errore di connessione con il servizio mappe. Riprova.'); }
}

function handleGeolocation() {
  if (!navigator.geolocation) { showMessage('GPS non supportato dal browser.'); return; }
  showLoading(true, 'Rilevamento posizione GPS...'); hideMessage();
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const lat = pos.coords.latitude, lon = pos.coords.longitude;
    let label = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    try {
      await throttleApi();
      const res = await fetch(`${CONFIG.NOMINATIM_REVERSE_URL}?format=json&lat=${lat}&lon=${lon}&accept-language=it`);
      if (res.ok) { const d = await res.json(); label = d.address?.city || d.address?.town || d.address?.village || label; }
    } catch {}
    dom.input.value = label; state.coords = { lat, lon, displayName: label };
    fetchWeather(lat, lon); await fetchAndRenderPlaces();
  }, () => { showLoading(false); showMessage('Permesso posizione negato. Scrivi la città nella barra di ricerca.'); }, { timeout: 10000 });
}

// --- OVERPASS VELOCE (BBOX) + FALLBACK AUTOMATICO WIKIPEDIA ---
function computeBbox(lat, lon, radiusMeters) {
  const r = Math.min(Number(radiusMeters) || 5000, 25000);
  const dLat = r / 111320;
  const dLon = r / (111320 * Math.cos((lat * Math.PI) / 180));
  return `${(lat - dLat).toFixed(5)},${(lon - dLon).toFixed(5)},${(lat + dLat).toFixed(5)},${(lon + dLon).toFixed(5)}`;
}

async function queryOverpassWithFailover(overpassQuery) {
  for (let i = 0; i < CONFIG.OVERPASS_ENDPOINTS.length; i++) {
    if (i > 0) showLoading(true, `Server #${i} occupato, passo al server mirror #${i + 1}...`);
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 14000);
    try {
      const res = await fetch(CONFIG.OVERPASS_ENDPOINTS[i], {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: ctrl.signal
      });
      clearTimeout(tid);
      if (!res.ok) continue;
      const json = await res.json();
      if (json && Array.isArray(json.elements)) return json;
    } catch { clearTimeout(tid); }
  }
  return null;
}

async function fetchWikipediaFallbackPlaces(lat, lon, radiusMeters) {
  showLoading(true, 'OpenStreetMap lento: attivo il motore rapido Wikipedia...');
  const r = Math.min(Math.max(Number(radiusMeters) || 5000, 1000), 10000);
  for (const lang of ['it', 'en']) {
    try {
      const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat}|${lon}&gsradius=${r}&gslimit=45&format=json&origin=*`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      const items = data?.query?.geosearch || [];
      if (items.length > 0) {
        return items.map((item) => ({
          id: `wiki_${lang}_${item.pageid}`,
          name: item.title,
          category: '🏛️ Luogo d’interesse (Wikipedia)',
          group: 'culture',
          isIndoor: false,
          isMustSee: true,
          cuisine: null,
          openingHours: null,
          wikiTag: `${lang}:${item.title}`,
          lat: item.lat,
          lon: item.lon,
          distanceKm: item.dist / 1000,
          address: '',
          website: `https://${lang}.wikipedia.org/?curid=${item.pageid}`,
          relevanceScore: 10 - (item.dist / 1000) * 0.2
        }));
      }
    } catch {}
  }
  return [];
}

async function fetchAndRenderPlaces() {
  const { lat, lon } = state.coords;
  const category = dom.category.value;
  const radius = state.customRadius || dom.radius.value;

  const cacheKey = `poi_v42_${lat.toFixed(3)}_${lon.toFixed(3)}_${category}_${radius}`;
  const cached = getFromCache(cacheKey);
  if (cached) { state.rawPlaces = cached; showLoading(false); renderPlaces(); return; }

  showLoading(true, 'Ricerca luoghi reali in corso...'); hideMessage();

  const bbox = computeBbox(lat, lon, radius);
  const body = category === 'all' ? Object.values(CATEGORY_QUERIES).join('') : CATEGORY_QUERIES[category];
  const overpassQuery = `[out:json][timeout:14][bbox:${bbox}];(${body});out center 95;`;

  await throttleApi();
  const data = await queryOverpassWithFailover(overpassQuery);
  let places = data ? normalizeOverpassElements(data.elements || [], lat, lon) : [];

  // Piano B automatico su Wikipedia se Overpass non risponde
  if (!data) {
    places = await fetchWikipediaFallbackPlaces(lat, lon, radius);
    if (places.length > 0) {
      showToast('⚡ Server OSM congestionati: caricati luoghi reali da Wikipedia!');
    }
  }

  if (!data && places.length === 0) {
    showLoading(false);
    showMessage('Impossibile caricare i dati in questo momento. Controlla la connessione o prova con un raggio minore (1.5 km o 5 km).');
    return;
  }

  state.rawPlaces = places;
  if (places.length > 0) saveToCache(cacheKey, places);
  showLoading(false);
  renderPlaces();
}

function normalizeOverpassElements(elements, originLat, originLon) {
  const seen = new Set(); const places = [];
  for (const el of elements) {
    const tags = el.tags || {};
    const name = (tags.name || tags['name:it'] || '').trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const pLat = el.lat ?? el.center?.lat, pLon = el.lon ?? el.center?.lon;
    if (!pLat || !pLon) continue;
    const distanceKm = calculateDistanceKm(originLat, originLon, pLat, pLon);
    const meta = analyzePlaceMetadata(tags, distanceKm);
    places.push({
      id: el.id, name, category: meta.label, group: meta.group, isIndoor: meta.isIndoor,
      isMustSee: meta.isMustSee, cuisine: tags.cuisine ? tags.cuisine.replaceAll(';', ', ') : null,
      openingHours: tags.opening_hours || null, wikiTag: tags.wikipedia || null,
      lat: pLat, lon: pLon, distanceKm, address: buildAddress(tags),
      website: sanitizeUrl(tags.website || tags['contact:website'] || tags.url), relevanceScore: meta.score
    });
  }
  return places;
}

function analyzePlaceMetadata(tags, distanceKm) {
  let label = '📍 Punto di interesse', group = 'other', isIndoor = false, score = 0;
  if (tags.tourism === 'museum') { label = '🏛️ Museo'; group = 'culture'; isIndoor = true; score += 4; }
  else if (tags.tourism === 'gallery') { label = '🖼️ Galleria d’arte'; group = 'culture'; isIndoor = true; score += 3; }
  else if (tags.tourism === 'viewpoint') { label = '🔭 Punto panoramico'; group = 'nature'; score += 3; }
  else if (tags.historic) { label = '🏰 Monumento / Storico'; group = 'culture'; isIndoor = tags.historic === 'castle'; score += 3; }
  else if (tags.leisure === 'park' || tags.leisure === 'garden') { label = '🌳 Parco / Giardino'; group = 'nature'; score += 2; }
  else if (tags.leisure === 'nature_reserve' || tags.natural) { label = '🌲 Natura'; group = 'nature'; score += 2; }
  else if (tags.amenity === 'restaurant') { label = '🍝 Ristorante'; group = 'food'; isIndoor = true; score += 2; }
  else if (tags.amenity === 'cafe') { label = '☕ Caffetteria'; group = 'food'; isIndoor = true; score += 1; }
  else if (tags.amenity === 'ice_cream') { label = '🍨 Gelateria'; group = 'food'; isIndoor = true; score += 1; }
  else if (tags.amenity === 'bar' || tags.amenity === 'pub') { label = '🍸 Bar / Pub'; group = 'nightlife'; isIndoor = true; score += 1; }
  else if (tags.amenity === 'theatre' || tags.amenity === 'cinema') { label = '🎭 Teatro / Cinema'; group = 'nightlife'; isIndoor = true; score += 3; }
  else if (tags.tourism === 'zoo' || tags.tourism === 'theme_park' || tags.tourism === 'aquarium') { label = '🎡 Parco Tematico'; group = 'family'; isIndoor = tags.tourism === 'aquarium'; score += 4; }
  else if (tags.leisure) { label = '🛝 Area Famiglie'; group = 'family'; score += 1; }

  const hasWiki = Boolean(tags.wikipedia || tags.wikidata);
  if (hasWiki) score += 6;
  if (tags.website || tags['contact:website']) score += 2;
  if (tags['addr:street']) score += 1;
  if (tags.cuisine) score += 1;

  const isMustSee = hasWiki || tags.tourism === 'museum' || tags.tourism === 'theme_park' || Boolean(tags.historic);
  return { label, group, isIndoor, isMustSee, score: score - distanceKm * 0.12 };
}

function buildAddress(tags) {
  const s = tags['addr:street'], n = tags['addr:housenumber'], c = tags['addr:city'];
  return s ? `${s}${n ? ' ' + n : ''}${c ? ', ' + c : ''}` : (c || '');
}

// --- ARRICCHIMENTO WIKIPEDIA ---
async function enrichCardWithWikipedia(place, cardEl) {
  const key = `wiki_${place.id}`;
  if (state.wikiCache.has(key)) { const c = state.wikiCache.get(key); if (c) injectWikiContent(cardEl, place.name, c); return; }

  let lang = 'it', title = null;
  if (place.wikiTag) {
    const parts = place.wikiTag.split(':');
    lang = parts.length > 1 ? parts[0] : 'it';
    title = parts.length > 1 ? parts.slice(1).join(':') : parts[0];
  } else if (place.group === 'culture' || place.group === 'nature' || place.group === 'family') {
    try {
      const r = await fetch(`https://it.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${place.lat}|${place.lon}&gsradius=120&gslimit=3&format=json&origin=*`);
      if (r.ok) {
        const d = await r.json();
        const match = (d?.query?.geosearch || []).find((c) => titlesLooselyMatch(place.name, c.title));
        if (match) title = match.title;
      }
    } catch {}
  }

  if (!title) { state.wikiCache.set(key, null); return; }
  try {
    const res = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
    if (!res.ok) { state.wikiCache.set(key, null); return; }
    const data = await res.json();
    const payload = { photo: data.thumbnail?.source || null, extract: data.extract || null };
    state.wikiCache.set(key, payload);
    injectWikiContent(cardEl, place.name, payload);
  } catch { state.wikiCache.set(key, null); }
}

function titlesLooselyMatch(a, b) {
  const clean = (s) => s.toLowerCase().replace(/[^a-zàèéìòù0-9\s]/g, '').split(/\s+/).filter((w) => w.length > 3);
  const wa = clean(a), wb = clean(b);
  return wa.some((w) => wb.includes(w));
}

function injectWikiContent(cardEl, name, payload) {
  if (!cardEl.isConnected) return;
  if (payload.photo && !cardEl.querySelector('.poi-photo')) {
    const img = document.createElement('img');
    img.src = payload.photo; img.alt = name; img.className = 'poi-photo'; img.loading = 'lazy';
    cardEl.prepend(img);
  }
  if (payload.extract && !cardEl.querySelector('.poi-wiki-desc')) {
    const p = document.createElement('p');
    p.className = 'poi-wiki-desc';
    p.textContent = payload.extract.length > 175 ? payload.extract.slice(0, 175) + '...' : payload.extract;
    const body = cardEl.querySelector('.poi-card-body'), actions = cardEl.querySelector('.poi-actions');
    if (body && actions) body.insertBefore(p, actions);
  }
}

// --- TIMELINE & OSRM ROUTING ---
function parseTimeToMinutes(s) { const [h, m] = (s || '09:30').split(':').map(Number); return (isNaN(h) ? 9 : h) * 60 + (isNaN(m) ? 30 : m); }
function formatMinutesToTime(tot) { const n = ((Math.round(tot) % 1440) + 1440) % 1440; return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; }

function computeTimelineSlots(places) {
  let curr = parseTimeToMinutes(getActiveTrip().startTime || '09:30');
  return places.map((p, idx) => {
    const dur = Number(p.durationMin) || 60;
    const slot = { startStr: formatMinutesToTime(curr), endStr: formatMinutesToTime(curr + dur) };
    curr += dur + (state.currentRouteLegs[idx]?.durMin || 0);
    return slot;
  });
}

function updateTimelineUI() {
  if (!state.showingSavedOnly) return;
  const places = getFilteredSavedPlaces(); if (!places.length) return;
  const slots = computeTimelineSlots(places);
  const icon = state.travelMode === 'driving' ? '🚗' : '🚶';
  const lbl = state.travelMode === 'driving' ? 'in auto' : 'a piedi';
  slots.forEach((slot, idx) => {
    const b = dom.resultsList.querySelector(`.badge-time[data-stop-idx="${idx}"]`);
    if (b) b.textContent = `🕒 ${slot.startStr} – ${slot.endStr}`;
    const legEl = dom.resultsList.querySelector(`.leg-connector[data-leg-idx="${idx}"]`);
    const leg = state.currentRouteLegs[idx];
    if (legEl && leg) {
      const kmTxt = leg.distKm < 1 ? `${Math.round(leg.distKm * 1000)} m` : `${leg.distKm.toFixed(1)} km`;
      legEl.textContent = `↓ ${icon} ${leg.durMin} min ${lbl} (${kmTxt}) verso la tappa successiva`;
    }
  });
}

function computeEstimatedLegs(places) {
  const speed = state.travelMode === 'driving' ? 32 : 4.5;
  const legs = [];
  for (let i = 0; i < places.length - 1; i++) {
    const km = calculateDistanceKm(places[i].lat, places[i].lon, places[i + 1].lat, places[i + 1].lon) * 1.25;
    legs.push({ distKm: km, durMin: Math.max(1, Math.round((km / speed) * 60)) });
  }
  return legs;
}

async function drawRealStreetRoute(places) {
  if (state.routePolyline) { state.map.removeLayer(state.routePolyline); state.routePolyline = null; }
  if (places.length < 2) { state.currentRouteLegs = []; dom.sumKm.textContent = '0 km'; dom.sumTravelTime.textContent = '0 min'; updateTimelineUI(); return; }

  state.currentRouteLegs = computeEstimatedLegs(places); updateTimelineUI();
  const stops = places.slice(0, 15);
  const coordsStr = stops.map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  const base = state.travelMode === 'driving' ? CONFIG.OSRM_DRIVE_URL : CONFIG.OSRM_WALK_URL;
  const eps = [{ url: `${base}/${coordsStr}?overview=full&geometries=geojson`, fb: false }, { url: `${CONFIG.OSRM_FALLBACK_URL}/${coordsStr}?overview=full&geometries=geojson`, fb: true }];

  for (const ep of eps) {
    try {
      const res = await fetch(ep.url); if (!res.ok) continue;
      const data = await res.json();
      if (data.code === 'Ok' && data.routes?.length) {
        const route = data.routes[0];
        state.routePolyline = L.polyline(route.geometry.coordinates.map(([lo, la]) => [la, lo]), {
          color: state.travelMode === 'driving' ? '#2563eb' : '#7c3aed', weight: 5, opacity: 0.85, lineJoin: 'round'
        }).addTo(state.map);

        if (route.legs?.length) {
          state.currentRouteLegs = route.legs.map((leg) => {
            const km = leg.distance / 1000;
            const min = (state.travelMode === 'walking' && ep.fb) ? Math.max(1, Math.round((km / 4.6) * 60)) : Math.max(1, Math.round(leg.duration / 60));
            return { distKm: km, durMin: min };
          });
        }
        dom.sumKm.textContent = `${(route.distance / 1000).toFixed(1)} km`;
        dom.sumTravelTime.textContent = `${state.currentRouteLegs.reduce((s, l) => s + l.durMin, 0)} min`;
        updateTimelineUI(); return;
      }
    } catch {}
  }

  state.routePolyline = L.polyline(stops.map((p) => [p.lat, p.lon]), { color: '#7c3aed', weight: 4, opacity: 0.75, dashArray: '8, 8' }).addTo(state.map);
  dom.sumKm.textContent = `~${state.currentRouteLegs.reduce((s, l) => s + l.distKm, 0).toFixed(1)} km`;
  dom.sumTravelTime.textContent = `~${state.currentRouteLegs.reduce((s, l) => s + l.durMin, 0)} min`;
  updateTimelineUI();
}

// --- GENERATORE GIORNATA PERFETTA ---
function generatePerfectDay() {
  if (!state.rawPlaces.length) { showToast('Prima cerca una città per generare l’itinerario!'); return; }
  const mode = dom.durationSelect.value;
  const pool = [...state.rawPlaces].sort((a, b) => b.relevanceScore - a.relevanceScore);
  let selected = [];
  if (mode === 'foodtour') selected = pool.filter((p) => p.group === 'food').slice(0, 4);
  else {
    const target = mode === 'half' ? 3 : 5;
    const cult = pool.filter((p) => p.group === 'culture' || p.group === 'nature');
    const food = pool.filter((p) => p.group === 'food');
    if (cult[0]) selected.push(cult[0]);
    if (food[0]) selected.push(food[0]);
    if (cult[1]) selected.push(cult[1]);
    if (target >= 5) { if (food[1]) selected.push(food[1]); if (cult[2]) selected.push(cult[2]); }
    for (const p of pool) { if (selected.length >= target) break; if (!selected.some((s) => s.id === p.id)) selected.push(p); }
  }
  if (!selected.length) { showToast('Non ci sono abbastanza luoghi.'); return; }

  const ordered = optimizeRouteOrder(selected, state.coords);
  const trip = getActiveTrip();
  const targetDay = state.selectedDay === 'all' ? 1 : state.selectedDay;
  ordered.forEach((p) => {
    if (!isPlaceSaved(p.id)) {
      trip.places.push({ ...p, day: targetDay, savedCity: state.coords?.displayName || '', note: 'Tappa itinerario', cost: p.group === 'food' ? 20 : 10, durationMin: p.group === 'food' ? 75 : 60 });
    }
  });
  syncTripMaxDays(trip); persistTripsData(); enterSavedMode();
  showToast(`✨ Itinerario creato con ${ordered.length} tappe!`);
}

function optimizeRouteOrder(places, start) {
  const rem = [...places], ord = [];
  let cLat = start ? start.lat : rem[0].lat, cLon = start ? start.lon : rem[0].lon;
  while (rem.length) {
    let bIdx = 0, bDist = Infinity;
    for (let i = 0; i < rem.length; i++) {
      const d = calculateDistanceKm(cLat, cLon, rem[i].lat, rem[i].lon);
      if (d < bDist) { bDist = d; bIdx = i; }
    }
    const next = rem.splice(bIdx, 1)[0];
    ord.push(next); cLat = next.lat; cLon = next.lon;
  }
  return ord;
}

// --- PREFERITI, GIORNI & EXPORT ---
function syncTripMaxDays(trip) { trip.maxDays = Math.max(trip.maxDays || 1, trip.places.reduce((a, p) => Math.max(a, Number(p.day) || 1), 1)); }
function isPlaceSaved(id) { return getActiveTrip().places.some((p) => String(p.id) === String(id)); }
function getFilteredSavedPlaces() { const t = getActiveTrip(); return state.selectedDay === 'all' ? t.places : t.places.filter((p) => Number(p.day || 1) === Number(state.selectedDay)); }

function toggleSavePlace(place) {
  const trip = getActiveTrip();
  const idx = trip.places.findIndex((p) => String(p.id) === String(place.id));
  if (idx >= 0) { trip.places.splice(idx, 1); showToast(`Rimosso da "${trip.name}"`); }
  else {
    trip.places.push({ ...place, day: state.selectedDay === 'all' ? 1 : state.selectedDay, savedCity: state.coords?.displayName || '', note: '', cost: 0, durationMin: 60 });
    showToast(`❤️ Salvato in "${trip.name}"!`);
  }
  syncTripMaxDays(trip); persistTripsData();
  if (state.showingSavedOnly) renderSavedPlaces(); else renderPlaces();
}

function moveSavedPlace(placeId, dir) {
  const trip = getActiveTrip(), vis = getFilteredSavedPlaces();
  const vIdx = vis.findIndex((p) => String(p.id) === String(placeId)), tIdx = vIdx + dir;
  if (vIdx < 0 || tIdx < 0 || tIdx >= vis.length) return;
  const iA = trip.places.findIndex((p) => String(p.id) === String(vis[vIdx].id));
  const iB = trip.places.findIndex((p) => String(p.id) === String(vis[tIdx].id));
  if (iA >= 0 && iB >= 0) { [trip.places[iA], trip.places[iB]] = [trip.places[iB], trip.places[iA]]; persistTripsData(); renderSavedPlaces(); }
}

function renderDayTabs() {
  const trip = getActiveTrip(); dom.dayTabsBar.innerHTML = '';
  const mkTab = (txt, active, cls, fn) => {
    const b = document.createElement('button'); b.type = 'button';
    b.className = `day-tab ${active ? 'active' : ''} ${cls || ''}`; b.textContent = txt;
    b.addEventListener('click', fn); dom.dayTabsBar.appendChild(b);
  };
  mkTab(`Tutti (${trip.places.length})`, state.selectedDay === 'all', '', () => { state.selectedDay = 'all'; renderSavedPlaces(); });
  for (let d = 1; d <= (trip.maxDays || 1); d++) {
    const cnt = trip.places.filter((p) => Number(p.day || 1) === d).length;
    mkTab(`Giorno ${d} (${cnt})`, Number(state.selectedDay) === d, '', () => { state.selectedDay = d; renderSavedPlaces(); });
  }
  mkTab('+ Giorno', false, 'add-day', () => { trip.maxDays = (trip.maxDays || 1) + 1; state.selectedDay = trip.maxDays; persistTripsData(); renderSavedPlaces(); });
}

function enterSavedMode() { state.showingSavedOnly = true; dom.savedViewBtn.classList.add('active'); dom.searchAreaBtn.classList.add('hidden'); dom.tripManagerBar.classList.remove('hidden'); renderSavedPlaces(); }
function exitSavedMode() {
  state.showingSavedOnly = false; dom.savedViewBtn.classList.remove('active');
  [dom.tripManagerBar, dom.dayTabsBar, dom.travelModeSelect, dom.routeGmapsBtn, dom.shareTripBtn, dom.copyTextBtn, dom.printTripBtn, dom.clearSavedBtn, dom.tripSummaryBar].forEach((el) => el.classList.add('hidden'));
}

function renderSavedPlaces() {
  hideMessage(); const trip = getActiveTrip(); renderTripSelector();
  const hasAny = trip.places.length > 0;
  [dom.dayTabsBar, dom.clearSavedBtn, dom.shareTripBtn, dom.copyTextBtn, dom.printTripBtn].forEach((el) => el.classList.toggle('hidden', !hasAny));
  if (hasAny) renderDayTabs();

  const vis = getFilteredSavedPlaces();
  dom.travelModeSelect.classList.toggle('hidden', vis.length < 2);
  dom.routeGmapsBtn.classList.toggle('hidden', vis.length < 2);
  dom.tripSummaryBar.classList.toggle('hidden', vis.length === 0);

  if (!hasAny) { dom.contentArea.classList.add('hidden'); dom.statusText.textContent = `"${trip.name}": nessuna tappa salvata.`; showMessage('Salva i posti che ti piacciono o clicca "Crea Giornata Perfetta"!'); return; }
  if (!vis.length) { dom.contentArea.classList.add('hidden'); dom.statusText.textContent = `Giorno ${state.selectedDay}: vuoto.`; showMessage(`Nessuna tappa nel Giorno ${state.selectedDay}.`); return; }

  updateVisitStats(vis);
  dom.statusText.textContent = `${trip.name} (${state.selectedDay === 'all' ? 'Intero viaggio' : 'Giorno ' + state.selectedDay}): ${vis.length} tappe`;
  renderCardsAndMap(vis, null, true); drawRealStreetRoute(vis);
}

function updateVisitStats(places) {
  const min = places.reduce((s, p) => s + (Number(p.durationMin) || 60), 0);
  const cost = places.reduce((s, p) => s + (Number(p.cost) || 0), 0);
  dom.sumStops.textContent = places.length;
  dom.sumHours.textContent = `${(min / 60).toFixed(1).replace('.0', '')} ore`;
  dom.sumBudget.textContent = `${cost} €`;
}

function openMultiStopGoogleMaps() {
  const stops = getFilteredSavedPlaces().slice(0, 9); if (stops.length < 2) return;
  const wp = stops.slice(1, -1).map((p) => `${p.lat},${p.lon}`).join('|');
  let url = `https://www.google.com/maps/dir/?api=1&origin=${stops[0].lat},${stops[0].lon}&destination=${stops[stops.length - 1].lat},${stops[stops.length - 1].lon}&travelmode=${state.travelMode}`;
  if (wp) url += `&waypoints=${encodeURIComponent(wp)}`;
  window.open(url, '_blank', 'noopener');
}

function copyFormattedItineraryText() {
  const trip = getActiveTrip(), stops = getFilteredSavedPlaces(); if (!stops.length) return;
  const slots = computeTimelineSlots(stops);
  let txt = `🗺️ ${trip.name.toUpperCase()}${state.selectedDay === 'all' ? '' : ' — GIORNO ' + state.selectedDay}\n\n`;
  stops.forEach((p, idx) => {
    txt += `${idx + 1}. [${slots[idx].startStr}–${slots[idx].endStr}] ${p.name} (${p.category})\n`;
    if (p.address) txt += `   📍 ${p.address}\n`;
    if (p.note) txt += `   📝 ${p.note}\n`;
    if (p.cost) txt += `   💶 ~${p.cost} €\n`;
    txt += `   🔗 https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}\n`;
    if (state.currentRouteLegs[idx]) txt += `   ↓ ${state.currentRouteLegs[idx].durMin} min (${state.currentRouteLegs[idx].distKm.toFixed(1)} km)\n`;
    txt += '\n';
  });
  navigator.clipboard.writeText(txt).then(() => showToast('📋 Itinerario con orari copiato!')).catch(() => showToast('Copia non riuscita.'));
}

function encodeTripData(obj) { const b = new TextEncoder().encode(JSON.stringify(obj)); let s = ''; b.forEach((x) => (s += String.fromCharCode(x))); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function decodeTripData(str) { let b = str.replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '='; return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)))); }

function copyShareableTripLink() {
  const trip = getActiveTrip(); if (!trip.places.length) return;
  const payload = { tn: trip.name, st: trip.startTime || '09:30', pl: trip.places.map((p) => ({ i: p.id, n: p.name, c: p.category, d: Number(p.day) || 1, la: Number(p.lat.toFixed(5)), lo: Number(p.lon.toFixed(5)), a: p.address || '', w: p.website || '', sc: p.savedCity || '', nt: p.note || '', cs: Number(p.cost) || 0, dm: Number(p.durationMin) || 60 })) };
  const url = `${window.location.origin}${window.location.pathname}?trip=${encodeTripData(payload)}`;
  navigator.clipboard.writeText(url).then(() => showToast('🔗 Link viaggio copiato!')).catch(() => prompt('Copia questo link:', url));
}

function checkSharedTripInUrl() {
  const p = new URLSearchParams(window.location.search).get('trip'); if (!p) return;
  try {
    const dec = decodeTripData(p), items = Array.isArray(dec) ? dec : (dec.pl || []);
    if (!items.length) return;
    const imp = createTripObject(!Array.isArray(dec) && dec.tn ? `${dec.tn} (Condiviso)` : 'Viaggio Condiviso',
      items.map((x) => ({ id: x.i, name: x.n, category: x.c, day: Number(x.d) || 1, lat: x.la, lon: x.lo, address: x.a, website: sanitizeUrl(x.w), savedCity: x.sc || '', note: x.nt || '', cost: Number(x.cs) || 0, durationMin: Number(x.dm) || 60 })),
      (!Array.isArray(dec) && dec.st) || '09:30');
    state.trips.push(imp); state.activeTripId = imp.id; state.selectedDay = 'all';
    persistTripsData(); enterSavedMode(); window.history.replaceState({}, document.title, window.location.pathname);
    showToast(`🎒 Viaggio "${imp.name}" importato!`);
  } catch {}
}

// --- RENDERING ---
function renderPlaces() {
  const vibe = dom.vibe.value, indoor = dom.indoorCheck.checked, sort = dom.sort.value, q = dom.quickFilter.value.trim().toLowerCase();
  let f = [...state.rawPlaces];
  if (vibe === 'mustsee') f = f.filter((p) => p.isMustSee);
  else if (vibe === 'local') f = f.filter((p) => !p.isMustSee);
  if (indoor) f = f.filter((p) => p.isIndoor);
  if (q) f = f.filter((p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || (p.cuisine && p.cuisine.toLowerCase().includes(q)) || (p.address && p.address.toLowerCase().includes(q)));
  f.sort(sort === 'distance' ? (a, b) => a.distanceKm - b.distanceKm : (a, b) => b.relevanceScore - a.relevanceScore);

  if (!f.length) { dom.contentArea.classList.add('hidden'); dom.statusText.textContent = '0 risultati con i filtri attuali.'; showMessage('Nessun luogo corrisponde ai filtri. Prova a cambiare categoria o stile.'); return; }
  hideMessage(); dom.statusText.textContent = `${f.length} luoghi reali vicino a ${state.coords.displayName}`;
  renderCardsAndMap(f, state.coords, false);
}

function renderCardsAndMap(places, origin, isSaved) {
  dom.resultsList.innerHTML = ''; state.clusterLayer.clearLayers(); state.itineraryLayer.clearLayers();
  if (state.centerMarker) { state.map.removeLayer(state.centerMarker); state.centerMarker = null; }
  if (!isSaved && state.routePolyline) { state.map.removeLayer(state.routePolyline); state.routePolyline = null; }

  dom.contentArea.classList.remove('hidden');
  if (!dom.contentArea.classList.contains('show-map')) dom.contentArea.classList.add('show-list');

  const trip = getActiveTrip(), bounds = L.latLngBounds();
  if (origin) {
    state.centerMarker = L.circleMarker([origin.lat, origin.lon], { radius: 8, fillColor: '#dc2626', color: '#fff', weight: 2, fillOpacity: 0.95 })
      .addTo(state.map).bindPopup(`<strong>Punto di riferimento:</strong><br>${escapeHtml(origin.displayName)}`);
    bounds.extend([origin.lat, origin.lon]);
  }

  places.forEach((place, idx) => {
    const saved = isPlaceSaved(place.id);
    const dist = origin && typeof place.distanceKm === 'number'
      ? (place.distanceKm < 1 ? `${Math.round(place.distanceKm * 1000)} m` : `${place.distanceKm.toFixed(1)} km`)
      : (place.savedCity ? `📍 ${place.savedCity.split(',')[0]}` : `Giorno ${place.day || 1}`);
    const cityCtx = origin ? origin.displayName.split(',')[0] : (place.savedCity || '');
    const gRev = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name + ' ' + cityCtx)}`;
    const taUrl = `https://www.tripadvisor.it/Search?q=${encodeURIComponent(place.name + ' ' + cityCtx)}`;

    const card = document.createElement('article');
    card.className = 'poi-card'; card._placeData = place;

    let dayOpts = '';
    if (isSaved) for (let d = 1; d <= Math.max(trip.maxDays || 1, 3); d++) dayOpts += `<option value="${d}" ${Number(place.day || 1) === d ? 'selected' : ''}>Giorno ${d}</option>`;

    card.innerHTML = `
      <div class="poi-card-body">
        <div class="poi-header-row">
          <div class="poi-top-badges">
            ${isSaved ? `<span class="badge badge-step">Tappa #${idx + 1}</span><span class="badge badge-time" data-stop-idx="${idx}">🕒 --:--</span>` : ''}
            <span class="badge badge-dist">${escapeHtml(dist)}</span>
            ${place.isMustSee ? '<span class="badge badge-mustsee">⭐ Must-See</span>' : '<span class="badge badge-local">💎 Chicca Locale</span>'}
          </div>
          ${isSaved ? '<div class="reorder-controls"><button type="button" class="btn-reorder move-up-btn">↑</button><button type="button" class="btn-reorder move-down-btn">↓</button></div>' : ''}
        </div>
        <h2 class="poi-title">${escapeHtml(place.name)}</h2>
        <div class="poi-meta">${escapeHtml(place.category)}${place.cuisine ? ` • Cucina: ${escapeHtml(place.cuisine)}` : ''}${place.openingHours ? ` • Orari: ${escapeHtml(place.openingHours)}` : ''}</div>
        ${place.address ? `<p class="poi-address">📍 ${escapeHtml(place.address)}</p>` : ''}
        ${isSaved ? `<div class="saved-planner-box"><input type="text" class="note-input" placeholder="Nota (es. Prenotare alle 20:00)" value="${escapeHtml(place.note || '')}" /><select class="day-select">${dayOpts}</select><input type="number" class="cost-input" min="0" placeholder="€ Costo" value="${place.cost || ''}" /><input type="number" class="min-input" min="10" step="15" placeholder="Min" value="${place.durationMin || 60}" /></div>` : ''}
        <div class="poi-actions">
          <button type="button" class="poi-link save-btn ${saved ? 'is-saved' : ''}">${saved ? '❤️ Salvato' : '🤍 Salva'}</button>
          <a href="${gRev}" target="_blank" rel="noopener" class="poi-link reviews">⭐ Recensioni & Foto ↗</a>
          <a href="${taUrl}" target="_blank" rel="noopener" class="poi-link">🦉 TripAdvisor ↗</a>
          ${place.website ? `<a href="${escapeHtml(place.website)}" target="_blank" rel="noopener" class="poi-link maps">Sito ↗</a>` : ''}
          <button type="button" class="poi-link focus-map-btn">Mappa</button>
        </div>
      </div>`;

    if (state.wikiObserver) state.wikiObserver.observe(card); else enrichCardWithWikipedia(place, card);

    if (isSaved) {
      const gIdx = trip.places.findIndex((p) => String(p.id) === String(place.id));
      card.querySelector('.move-up-btn').addEventListener('click', () => moveSavedPlace(place.id, -1));
      card.querySelector('.move-down-btn').addEventListener('click', () => moveSavedPlace(place.id, 1));
      card.querySelector('.note-input').addEventListener('input', (e) => { if (gIdx >= 0) { trip.places[gIdx].note = e.target.value; persistTripsData(); } });
      card.querySelector('.day-select').addEventListener('change', (e) => { if (gIdx >= 0) { trip.places[gIdx].day = Number(e.target.value); syncTripMaxDays(trip); persistTripsData(); renderSavedPlaces(); } });
      card.querySelector('.cost-input').addEventListener('input', (e) => { if (gIdx >= 0) { trip.places[gIdx].cost = Number(e.target.value) || 0; persistTripsData(); updateVisitStats(getFilteredSavedPlaces()); } });
      card.querySelector('.min-input').addEventListener('input', (e) => { if (gIdx >= 0) { trip.places[gIdx].durationMin = Number(e.target.value) || 60; persistTripsData(); updateVisitStats(getFilteredSavedPlaces()); updateTimelineUI(); } });
    }

    let marker;
    if (isSaved) {
      marker = L.marker([place.lat, place.lon], { icon: L.divIcon({ className: 'numbered-pin', html: `${idx + 1}`, iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(state.itineraryLayer);
    } else {
      marker = L.marker([place.lat, place.lon]); state.clusterLayer.addLayer(marker);
    }
    marker.bindPopup(`<strong>${isSaved ? `#${idx + 1} ` : ''}${escapeHtml(place.name)}</strong><br><small>${escapeHtml(place.category)}</small><br><a href="${gRev}" target="_blank" rel="noopener">Recensioni e Indicazioni ↗</a>`);
    bounds.extend([place.lat, place.lon]);

    card.querySelector('.save-btn').addEventListener('click', () => toggleSavePlace(place));
    card.querySelector('.focus-map-btn').addEventListener('click', () => {
      if (window.innerWidth < 900) setMobileView('map');
      runProgrammaticMapMove(() => {
        if (!isSaved) state.clusterLayer.zoomToShowLayer(marker, () => { state.map.setView([place.lat, place.lon], 16); marker.openPopup(); });
        else { state.map.setView([place.lat, place.lon], 16); marker.openPopup(); }
      });
    });

    dom.resultsList.appendChild(card);
    if (isSaved && idx < places.length - 1) {
      const conn = document.createElement('div'); conn.className = 'leg-connector'; conn.dataset.legIdx = idx;
      conn.textContent = '↓ Calcolo percorso reale...'; dom.resultsList.appendChild(conn);
    }
  });

  if (bounds.isValid() && !state.customRadius) runProgrammaticMapMove(() => state.map.fitBounds(bounds, { padding: [35, 35], maxZoom: 15 }));
  dom.searchAreaBtn.classList.add('hidden');
  setTimeout(() => state.map.invalidateSize(), 150);
}

// --- UTILITY ---
function calculateDistanceKm(a1, o1, a2, o2) {
  const R = 6371, dLa = ((a2 - a1) * Math.PI) / 180, dLo = ((o2 - o1) * Math.PI) / 180;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos((a1 * Math.PI) / 180) * Math.cos((a2 * Math.PI) / 180) * Math.sin(dLo / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
function sanitizeUrl(u) { if (!u) return null; const t = String(u).trim(); if (/^https?:\/\//i.test(t)) return t; return /^[\w.-]+\.[a-z]{2,}/i.test(t) ? 'https://' + t : null; }
function setMobileView(v) {
  dom.contentArea.classList.toggle('show-list', v === 'list'); dom.contentArea.classList.toggle('show-map', v === 'map');
  dom.toggleList.classList.toggle('active', v === 'list'); dom.toggleMap.classList.toggle('active', v === 'map');
  if (v === 'map') setTimeout(() => state.map.invalidateSize(), 150);
}
async function throttleApi() { const e = Date.now() - state.lastApiCallTime; if (e < CONFIG.MIN_REQUEST_INTERVAL_MS) await new Promise((r) => setTimeout(r, CONFIG.MIN_REQUEST_INTERVAL_MS - e)); state.lastApiCallTime = Date.now(); }
function getFromCache(k) { try { const p = JSON.parse(localStorage.getItem(k)); if (!p || Date.now() - p.t > CONFIG.CACHE_TTL_MS) { localStorage.removeItem(k); return null; } return p.d; } catch { return null; } }
function saveToCache(k, d) { try { localStorage.setItem(k, JSON.stringify({ t: Date.now(), d })); } catch {} }
function showLoading(on, msg) { if (msg) dom.loaderText.textContent = msg; dom.loader.classList.toggle('hidden', !on); if (on) dom.contentArea.classList.add('hidden'); }
function showMessage(t) { dom.messageBox.textContent = t; dom.messageBox.classList.remove('hidden'); }
function hideMessage() { dom.messageBox.classList.add('hidden'); }
function showToast(m) { dom.toast.textContent = m; dom.toast.classList.remove('hidden'); clearTimeout(window._tt); window._tt = setTimeout(() => dom.toast.classList.add('hidden'), 3200); }
function escapeHtml(s) { return s ? String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;') : ''; }
