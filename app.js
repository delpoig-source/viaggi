/**
 * WanderPro v4 PWA - Travel Intelligence Web App
 * Stack 100% gratuito: OpenStreetMap (Nominatim + Multi-Overpass) + OSRM Routing + Wikipedia + Open-Meteo + Leaflet + PWA
 */

const CONFIG = {
  NOMINATIM_URL: 'https://nominatim.openstreetmap.org/search',
  NOMINATIM_REVERSE_URL: 'https://nominatim.openstreetmap.org/reverse',
  OVERPASS_ENDPOINTS: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
  ],
  OSRM_WALK_URL: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
  OSRM_DRIVE_URL: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  OSRM_FALLBACK_URL: 'https://router.project-osrm.org/route/v1/driving',
  OPEN_METEO_URL: 'https://api.open-meteo.com/v1/forecast',
  CACHE_TTL_MS: 1000 * 60 * 30,
  MIN_REQUEST_INTERVAL_MS: 1050,
  TRIPS_STORAGE_KEY: 'wanderpro_v4_trips',
  LEGACY_V3_KEY: 'wanderpro_v3_saved',
  THEME_STORAGE_KEY: 'wanderpro_v4_theme'
};

let state = {
  coords: null,
  customRadius: null,
  rawPlaces: [],
  trips: [],
  activeTripId: null,
  showingSavedOnly: false,
  selectedDay: 'all',
  travelMode: 'walking',
  currentRouteLegs: [], // [{ distKm, durMin }] tra tappa i e i+1
  map: null,
  clusterLayer: null,
  itineraryLayer: null,
  routePolyline: null,
  centerMarker: null,
  ignoreMapMove: false,
  wikiObserver: null,
  wikiCache: new Map(),
  lastApiCallTime: 0,
  autocompleteTimer: null,
  deferredInstallPrompt: null
};

const CATEGORY_QUERIES = {
  culture: `
    nwr["tourism"~"museum|gallery|attraction|viewpoint|artwork"](around:{{R}},{{LAT}},{{LON}});
    nwr["historic"~"castle|monument|memorial|ruins|archaeological_site"](around:{{R}},{{LAT}},{{LON}});
  `,
  food: `
    nwr["amenity"~"restaurant|cafe|ice_cream|biergarten|fast_food"](around:{{R}},{{LAT}},{{LON}});
  `,
  nature: `
    nwr["leisure"~"park|nature_reserve|garden"](around:{{R}},{{LAT}},{{LON}});
    nwr["natural"~"peak|waterfall|beach|wood"](around:{{R}},{{LAT}},{{LON}});
  `,
  nightlife: `
    nwr["amenity"~"bar|pub|nightclub|theatre|cinema"](around:{{R}},{{LAT}},{{LON}});
  `,
  family: `
    nwr["tourism"~"zoo|theme_park|aquarium"](around:{{R}},{{LAT}},{{LON}});
    nwr["leisure"~"playground|water_park|sports_centre"](around:{{R}},{{LAT}},{{LON}});
  `
};

const dom = {
  form: document.getElementById('search-form'),
  input: document.getElementById('location-input'),
  autocompleteList: document.getElementById('autocomplete-list'),
  geoBtn: document.getElementById('geo-btn'),
  category: document.getElementById('category-select'),
  vibe: document.getElementById('vibe-select'),
  radius: document.getElementById('radius-select'),
  sort: document.getElementById('sort-select'),
  quickFilter: document.getElementById('quick-filter-input'),
  indoorCheck: document.getElementById('indoor-checkbox'),
  durationSelect: document.getElementById('trip-duration-select'),
  generateBtn: document.getElementById('generate-trip-btn'),
  tripManagerBar: document.getElementById('trip-manager-bar'),
  tripSelector: document.getElementById('trip-selector'),
  newTripBtn: document.getElementById('new-trip-btn'),
  renameTripBtn: document.getElementById('rename-trip-btn'),
  deleteTripBtn: document.getElementById('delete-trip-btn'),
  startTimeInput: document.getElementById('start-time-input'),
  dayTabsBar: document.getElementById('day-tabs-bar'),
  statusText: document.getElementById('status-text'),
  loader: document.getElementById('loader'),
  loaderText: document.getElementById('loader-text'),
  messageBox: document.getElementById('message-box'),
  contentArea: document.getElementById('content-area'),
  resultsList: document.getElementById('results-list'),
  searchAreaBtn: document.getElementById('search-area-btn'),
  toggleList: document.getElementById('toggle-list'),
  toggleMap: document.getElementById('toggle-map'),
  savedViewBtn: document.getElementById('saved-view-btn'),
  savedCount: document.getElementById('saved-count'),
  travelModeSelect: document.getElementById('travel-mode-select'),
  routeGmapsBtn: document.getElementById('route-gmaps-btn'),
  shareTripBtn: document.getElementById('share-trip-btn'),
  copyTextBtn: document.getElementById('copy-text-btn'),
  printTripBtn: document.getElementById('print-trip-btn'),
  clearSavedBtn: document.getElementById('clear-saved-btn'),
  tripSummaryBar: document.getElementById('trip-summary-bar'),
  sumStops: document.getElementById('sum-stops'),
  sumHours: document.getElementById('sum-hours'),
  sumBudget: document.getElementById('sum-budget'),
  sumKm: document.getElementById('sum-km'),
  sumTravelTime: document.getElementById('sum-travel-time'),
  weatherWidget: document.getElementById('weather-widget'),
  weatherIcon: document.getElementById('weather-icon'),
  weatherTemp: document.getElementById('weather-temp'),
  weatherDesc: document.getElementById('weather-desc'),
  weatherForecast: document.getElementById('weather-forecast'),
  indoorQuickBtn: document.getElementById('indoor-quick-btn'),
  installAppBtn: document.getElementById('install-app-btn'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  toast: document.getElementById('toast')
};

document.addEventListener('DOMContentLoaded', () => {
  initPWA();
  initTheme();
  loadTripsData();
  initMap();
  initWikiObserver();
  bindEvents();
  checkSharedTripInUrl();
});

// --- PWA SERVICE WORKER & INSTALLAZIONE ---
function initPWA() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    dom.installAppBtn.classList.remove('hidden');
  });

  dom.installAppBtn.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const { outcome } = await state.deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      dom.installAppBtn.classList.add('hidden');
      showToast('📲 App installata! Ora la trovi nella schermata Home.');
    }
    state.deferredInstallPrompt = null;
  });
}

// --- GESTIONE MULTI-VIAGGIO ---
function getActiveTrip() {
  let trip = state.trips.find((t) => t.id === state.activeTripId);
  if (!trip) {
    if (state.trips.length === 0) {
      trip = createTripObject('Il mio Viaggio');
      state.trips.push(trip);
    } else {
      trip = state.trips[0];
    }
    state.activeTripId = trip.id;
  }
  return trip;
}

function createTripObject(name, places = [], startTime = '09:30') {
  const maxDay = places.reduce((acc, p) => Math.max(acc, Number(p.day) || 1), 1);
  return {
    id: 'trip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    name: name.trim() || 'Nuovo Viaggio',
    startTime,
    maxDays: maxDay,
    places
  };
}

function loadTripsData() {
  try {
    const raw = localStorage.getItem(CONFIG.TRIPS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.trips) && parsed.trips.length > 0) {
        state.trips = parsed.trips;
        state.activeTripId = parsed.activeTripId || state.trips[0].id;
      }
    } else {
      // Migrazione automatica dalla v3 se presente
      const legacy = localStorage.getItem(CONFIG.LEGACY_V3_KEY);
      if (legacy) {
        const oldPlaces = JSON.parse(legacy);
        if (Array.isArray(oldPlaces) && oldPlaces.length > 0) {
          const migrated = createTripObject('Il mio Viaggio', oldPlaces);
          state.trips = [migrated];
          state.activeTripId = migrated.id;
          persistTripsData();
        }
      }
    }
  } catch {}

  if (state.trips.length === 0) {
    const def = createTripObject('Il mio Viaggio');
    state.trips = [def];
    state.activeTripId = def.id;
  }
  updateSavedCounter();
}

function persistTripsData() {
  try {
    localStorage.setItem(CONFIG.TRIPS_STORAGE_KEY, JSON.stringify({
      activeTripId: state.activeTripId,
      trips: state.trips
    }));
  } catch {}
  updateSavedCounter();
}

function updateSavedCounter() {
  const trip = getActiveTrip();
  dom.savedCount.textContent = trip.places.length;
}

function renderTripSelector() {
  dom.tripSelector.innerHTML = '';
  state.trips.forEach((trip) => {
    const opt = document.createElement('option');
    opt.value = trip.id;
    opt.textContent = `${trip.name} (${trip.places.length})`;
    if (trip.id === state.activeTripId) opt.selected = true;
    dom.tripSelector.appendChild(opt);
  });
  dom.startTimeInput.value = getActiveTrip().startTime || '09:30';
}

// --- TEMA DARK / LIGHT ---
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

// --- MAPPA + CLUSTERING + CERCA IN QUESTA ZONA ---
function initMap() {
  state.map = L.map('map').setView([42.5, 12.5], 6);

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19
  }).addTo(state.map);

  state.clusterLayer = L.markerClusterGroup({
    maxClusterRadius: 45,
    spiderfyOnMaxZoom: true,
    showCoverageOnHover: false
  }).addTo(state.map);

  state.itineraryLayer = L.layerGroup().addTo(state.map);

  // Mostra pulsante "Cerca in questa zona" quando l'utente muove manualmente la mappa
  state.map.on('moveend', () => {
    if (state.ignoreMapMove) {
      state.ignoreMapMove = false;
      return;
    }
    if (!state.showingSavedOnly) {
      dom.searchAreaBtn.classList.remove('hidden');
    }
  });
}

function runProgrammaticMapMove(fn) {
  state.ignoreMapMove = true;
  fn();
  setTimeout(() => { state.ignoreMapMove = false; }, 600);
}

async function searchInCurrentMapBounds() {
  dom.searchAreaBtn.classList.add('hidden');
  const center = state.map.getCenter();
  const bounds = state.map.getBounds();
  const ne = bounds.getNorthEast();

  const radiusMeters = Math.max(
    600,
    Math.min(30000, Math.round(calculateDistanceKm(center.lat, center.lng, ne.lat, ne.lng) * 1000 * 0.85))
  );

  state.customRadius = radiusMeters;
  state.coords = {
    lat: center.lat,
    lon: center.lng,
    displayName: 'Zona selezionata sulla mappa'
  };

  // Reverse geocoding rapido in background per etichetta reale
  fetch(`${CONFIG.NOMINATIM_REVERSE_URL}?format=json&lat=${center.lat}&lon=${center.lng}&accept-language=it`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data?.address) {
        const label = data.address.city || data.address.town || data.address.village || data.address.municipality;
        if (label && state.coords) {
          state.coords.displayName = label;
          dom.input.value = label;
          if (!state.showingSavedOnly && state.rawPlaces.length > 0) {
            dom.statusText.textContent = `${state.rawPlaces.length} luoghi reali vicino a ${label}`;
          }
        }
      }
    })
    .catch(() => {});

  fetchWeather(center.lat, center.lng);
  await fetchAndRenderPlaces();
}

// --- LAZY OBSERVER WIKIPEDIA ---
function initWikiObserver() {
  if (!('IntersectionObserver' in window)) return;
  state.wikiObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const card = entry.target;
          state.wikiObserver.unobserve(card);
          if (card._placeData) enrichCardWithWikipedia(card._placeData, card);
        }
      });
    },
    { rootMargin: '180px 0px' }
  );
}

// --- EVENTI UI ---
function bindEvents() {
  dom.themeToggleBtn.addEventListener('click', () => {
    applyTheme(!document.body.classList.contains('dark-theme'));
  });

  dom.searchAreaBtn.addEventListener('click', searchInCurrentMapBounds);

  // Autocomplete città
  dom.input.addEventListener('input', () => {
    clearTimeout(state.autocompleteTimer);
    const val = dom.input.value.trim();
    if (val.length < 3) {
      dom.autocompleteList.classList.add('hidden');
      return;
    }
    state.autocompleteTimer = setTimeout(() => fetchCitySuggestions(val), 420);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.autocomplete-wrapper')) {
      dom.autocompleteList.classList.add('hidden');
    }
  });

  dom.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    dom.autocompleteList.classList.add('hidden');
    const query = dom.input.value.trim();
    if (!query) return;
    state.customRadius = null;
    exitSavedMode();
    await searchByLocationName(query);
  });

  dom.geoBtn.addEventListener('click', () => {
    dom.autocompleteList.classList.add('hidden');
    state.customRadius = null;
    exitSavedMode();
    handleGeolocation();
  });

  dom.category.addEventListener('change', () => {
    if (!state.showingSavedOnly && state.coords) fetchAndRenderPlaces();
  });

  dom.radius.addEventListener('change', () => {
    state.customRadius = null;
    if (!state.showingSavedOnly && state.coords) fetchAndRenderPlaces();
  });

  dom.vibe.addEventListener('change', () => {
    if (!state.showingSavedOnly && state.rawPlaces.length > 0) renderPlaces();
  });

  dom.sort.addEventListener('change', () => {
    if (!state.showingSavedOnly && state.rawPlaces.length > 0) renderPlaces();
  });

  dom.quickFilter.addEventListener('input', () => {
    if (!state.showingSavedOnly && state.rawPlaces.length > 0) renderPlaces();
  });

  dom.indoorCheck.addEventListener('change', () => {
    if (!state.showingSavedOnly && state.rawPlaces.length > 0) renderPlaces();
  });

  dom.indoorQuickBtn.addEventListener('click', () => {
    dom.indoorCheck.checked = true;
    exitSavedMode();
    if (state.rawPlaces.length > 0) renderPlaces();
    showToast('Filtro "Solo al coperto" attivato!');
  });

  dom.generateBtn.addEventListener('click', generatePerfectDay);
  dom.toggleList.addEventListener('click', () => setMobileView('list'));
  dom.toggleMap.addEventListener('click', () => setMobileView('map'));

  dom.savedViewBtn.addEventListener('click', () => {
    if (state.showingSavedOnly) {
      exitSavedMode();
      if (state.rawPlaces.length > 0) {
        renderPlaces();
      } else {
        dom.contentArea.classList.add('hidden');
        dom.statusText.textContent = 'Inserisci una destinazione o muovi la mappa per iniziare.';
      }
    } else {
      enterSavedMode();
    }
  });

  // Eventi Multi-Viaggio e Ora Partenza
  dom.tripSelector.addEventListener('change', () => {
    state.activeTripId = dom.tripSelector.value;
    state.selectedDay = 'all';
    persistTripsData();
    renderSavedPlaces();
  });

  dom.newTripBtn.addEventListener('click', () => {
    const name = prompt('Nome del nuovo viaggio (es. Weekend a Torino, Vacanza Estate):');
    if (!name || !name.trim()) return;
    const newTrip = createTripObject(name);
    state.trips.push(newTrip);
    state.activeTripId = newTrip.id;
    state.selectedDay = 'all';
    persistTripsData();
    renderSavedPlaces();
    showToast(`🧳 Viaggio "${newTrip.name}" creato!`);
  });

  dom.renameTripBtn.addEventListener('click', () => {
    const trip = getActiveTrip();
    const name = prompt('Rinomina questo viaggio:', trip.name);
    if (!name || !name.trim()) return;
    trip.name = name.trim();
    persistTripsData();
    renderTripSelector();
    showToast('✏️ Nome viaggio aggiornato.');
  });

  dom.deleteTripBtn.addEventListener('click', () => {
    const trip = getActiveTrip();
    if (state.trips.length <= 1) {
      if (confirm(`Vuoi svuotare tutte le tappe di "${trip.name}"?`)) {
        trip.places = [];
        trip.maxDays = 1;
        state.selectedDay = 'all';
        persistTripsData();
        renderSavedPlaces();
      }
      return;
    }
    if (confirm(`Vuoi eliminare definitivamente il viaggio "${trip.name}"?`)) {
      state.trips = state.trips.filter((t) => t.id !== trip.id);
      state.activeTripId = state.trips[0].id;
      state.selectedDay = 'all';
      persistTripsData();
      renderSavedPlaces();
      showToast('🗑️ Viaggio eliminato.');
    }
  });

  dom.startTimeInput.addEventListener('change', () => {
    const trip = getActiveTrip();
    trip.startTime = dom.startTimeInput.value || '09:30';
    persistTripsData();
    updateTimelineUI();
  });

  dom.travelModeSelect.addEventListener('change', () => {
    state.travelMode = dom.travelModeSelect.value;
    if (state.showingSavedOnly) renderSavedPlaces();
  });

  dom.clearSavedBtn.addEventListener('click', () => {
    const trip = getActiveTrip();
    if (confirm(`Vuoi rimuovere tutte le tappe dal viaggio "${trip.name}"?`)) {
      trip.places = [];
      trip.maxDays = 1;
      state.selectedDay = 'all';
      persistTripsData();
      if (state.showingSavedOnly) renderSavedPlaces();
    }
  });

  dom.shareTripBtn.addEventListener('click', copyShareableTripLink);
  dom.copyTextBtn.addEventListener('click', copyFormattedItineraryText);
  dom.printTripBtn.addEventListener('click', () => window.print());
  dom.routeGmapsBtn.addEventListener('click', openMultiStopGoogleMaps);
}

// --- AUTOCOMPLETE CITTÀ ---
async function fetchCitySuggestions(query) {
  try {
    const url = `${CONFIG.NOMINATIM_URL}?format=json&q=${encodeURIComponent(query)}&limit=5&addressdetails=1&accept-language=it`;
    const res = await fetch(url);
    if (!res.ok) return;
    const items = await res.json();
    if (!items || items.length === 0) {
      dom.autocompleteList.classList.add('hidden');
      return;
    }

    dom.autocompleteList.innerHTML = '';
    items.forEach((item) => {
      const li = document.createElement('li');
      const parts = item.display_name.split(',');
      const mainTitle = parts[0].trim();
      const subTitle = parts.slice(1, 4).join(',').trim();
      li.innerHTML = `<strong>${escapeHtml(mainTitle)}</strong><small>${escapeHtml(subTitle)}</small>`;
      li.addEventListener('click', async () => {
        dom.input.value = mainTitle;
        dom.autocompleteList.classList.add('hidden');
        state.customRadius = null;
        exitSavedMode();
        state.coords = {
          lat: parseFloat(item.lat),
          lon: parseFloat(item.lon),
          displayName: parts.slice(0, 3).join(', ')
        };
        fetchWeather(state.coords.lat, state.coords.lon);
        await fetchAndRenderPlaces();
      });
      dom.autocompleteList.appendChild(li);
    });
    dom.autocompleteList.classList.remove('hidden');
  } catch {}
}

// --- METEO LIVE + 3 GIORNI ---
async function fetchWeather(lat, lon) {
  try {
    const url = `${CONFIG.OPEN_METEO_URL}?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max&timezone=auto&forecast_days=4`;
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();

    const temp = Math.round(data.current.temperature_2m);
    const info = decodeWeatherCode(data.current.weather_code);
    dom.weatherIcon.textContent = info.icon;
    dom.weatherTemp.textContent = `${temp}°C`;
    dom.weatherDesc.textContent = info.label;

    dom.weatherForecast.innerHTML = '';
    if (data.daily && data.daily.time) {
      for (let i = 1; i <= 3; i++) {
        if (!data.daily.time[i]) break;
        const d = new Date(data.daily.time[i]);
        const dayName = d.toLocaleDateString('it-IT', { weekday: 'short' });
        const dInfo = decodeWeatherCode(data.daily.weather_code[i]);
        const dMax = Math.round(data.daily.temperature_2m_max[i]);
        const el = document.createElement('div');
        el.className = 'forecast-day';
        el.innerHTML = `<div>${escapeHtml(dayName)}</div><div>${dInfo.icon} ${dMax}°</div>`;
        dom.weatherForecast.appendChild(el);
      }
    }

    dom.weatherWidget.classList.remove('hidden');
    dom.indoorQuickBtn.classList.toggle('hidden', !info.isRainy);
  } catch {
    dom.weatherWidget.classList.add('hidden');
  }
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
  showLoading(true, `Ricerca coordinate per "${query}"...`);
  hideMessage();

  const cacheKey = `geo_v4_${query.toLowerCase()}`;
  const cached = getFromCache(cacheKey);
  if (cached) {
    state.coords = cached;
    fetchWeather(cached.lat, cached.lon);
    await fetchAndRenderPlaces();
    return;
  }

  try {
    await throttleApi();
    const url = `${CONFIG.NOMINATIM_URL}?format=json&q=${encodeURIComponent(query)}&limit=1&accept-language=it`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Errore geocodifica.');

    const results = await response.json();
    if (!results || results.length === 0) {
      showLoading(false);
      showMessage(`Nessuna località trovata per "${query}". Prova a selezionarla dai suggerimenti.`);
      return;
    }

    const place = results[0];
    state.coords = {
      lat: parseFloat(place.lat),
      lon: parseFloat(place.lon),
      displayName: place.display_name.split(',').slice(0, 3).join(', ')
    };

    saveToCache(cacheKey, state.coords);
    fetchWeather(state.coords.lat, state.coords.lon);
    await fetchAndRenderPlaces();
  } catch {
    showLoading(false);
    showMessage('Impossibile contattare il servizio di geocodifica. Controlla la connessione o riprova.');
  }
}

function handleGeolocation() {
  if (!navigator.geolocation) {
    showMessage('Il browser non supporta la geolocalizzazione GPS.');
    return;
  }

  showLoading(true, 'Rilevamento posizione GPS...');
  hideMessage();

  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      let label = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;

      try {
        await throttleApi();
        const revUrl = `${CONFIG.NOMINATIM_REVERSE_URL}?format=json&lat=${lat}&lon=${lon}&accept-language=it`;
        const res = await fetch(revUrl);
        if (res.ok) {
          const data = await res.json();
          if (data.address) {
            label = data.address.city || data.address.town || data.address.village || label;
          }
        }
      } catch {}

      dom.input.value = label;
      state.coords = { lat, lon, displayName: label };
      fetchWeather(lat, lon);
      await fetchAndRenderPlaces();
    },
    () => {
      showLoading(false);
      showMessage('Permesso posizione negato. Scrivi il nome della città nella barra di ricerca.');
    },
    { timeout: 10000 }
  );
}

// --- OVERPASS CON FAILOVER MULTI-SERVER ---
async function queryOverpassWithFailover(overpassQuery) {
  let lastError = null;
  for (let i = 0; i < CONFIG.OVERPASS_ENDPOINTS.length; i++) {
    const endpoint = CONFIG.OVERPASS_ENDPOINTS[i];
    if (i > 0) showLoading(true, `Server primario occupato, passo al mirror #${i + 1}...`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 18000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      clearTimeout(timeoutId);
      lastError = err;
    }
  }
  throw lastError || new Error('Tutti i server Overpass sono occupati.');
}

async function fetchAndRenderPlaces() {
  const { lat, lon } = state.coords;
  const category = dom.category.value;
  const radius = state.customRadius || dom.radius.value;

  const cacheKey = `poi_v4_${lat.toFixed(3)}_${lon.toFixed(3)}_${category}_${radius}`;
  const cachedPlaces = getFromCache(cacheKey);
  if (cachedPlaces) {
    state.rawPlaces = cachedPlaces;
    showLoading(false);
    renderPlaces();
    return;
  }

  showLoading(true, 'Analisi luoghi reali e metadati in corso...');
  hideMessage();

  let queryBody = category === 'all'
    ? Object.values(CATEGORY_QUERIES).join('\n')
    : CATEGORY_QUERIES[category];

  queryBody = queryBody
    .replaceAll('{{R}}', radius)
    .replaceAll('{{LAT}}', lat)
    .replaceAll('{{LON}}', lon);

  const overpassQuery = `
    [out:json][timeout:18];
    (
      ${queryBody}
    );
    out center 120;
  `;

  try {
    await throttleApi();
    const data = await queryOverpassWithFailover(overpassQuery);
    const normalized = normalizeOverpassElements(data.elements || [], lat, lon);

    state.rawPlaces = normalized;
    saveToCache(cacheKey, normalized);

    showLoading(false);
    renderPlaces();
  } catch {
    showLoading(false);
    showMessage('I server OpenStreetMap sono momentaneamente occupati. Riprova tra 5 secondi o riduci il raggio.');
  }
}

function normalizeOverpassElements(elements, originLat, originLon) {
  const seenNames = new Set();
  const places = [];

  for (const el of elements) {
    const tags = el.tags || {};
    const name = tags.name || tags['name:it'];
    if (!name) continue;

    const cleanName = name.trim();
    if (seenNames.has(cleanName.toLowerCase())) continue;
    seenNames.add(cleanName.toLowerCase());

    const pLat = el.lat ?? el.center?.lat;
    const pLon = el.lon ?? el.center?.lon;
    if (!pLat || !pLon) continue;

    const distanceKm = calculateDistanceKm(originLat, originLon, pLat, pLon);
    const meta = analyzePlaceMetadata(tags, distanceKm);
    const address = buildAddress(tags);
    const website = sanitizeUrl(tags.website || tags['contact:website'] || tags.url);

    places.push({
      id: el.id,
      name: cleanName,
      category: meta.label,
      group: meta.group,
      isIndoor: meta.isIndoor,
      isMustSee: meta.isMustSee,
      cuisine: tags.cuisine ? tags.cuisine.replaceAll(';', ', ') : null,
      openingHours: tags.opening_hours || null,
      wikiTag: tags.wikipedia || null,
      lat: pLat,
      lon: pLon,
      distanceKm,
      address,
      website,
      relevanceScore: meta.score
    });
  }

  return places;
}

function analyzePlaceMetadata(tags, distanceKm) {
  let label = '📍 Punto di interesse';
  let group = 'other';
  let isIndoor = false;
  let score = 0;

  if (tags.tourism === 'museum') { label = '🏛️ Museo'; group = 'culture'; isIndoor = true; score += 4; }
  else if (tags.tourism === 'gallery') { label = '🖼️ Galleria d’arte'; group = 'culture'; isIndoor = true; score += 3; }
  else if (tags.tourism === 'viewpoint') { label = '🔭 Punto panoramico'; group = 'nature'; isIndoor = false; score += 3; }
  else if (tags.historic) { label = '🏰 Monumento / Storico'; group = 'culture'; isIndoor = tags.historic === 'castle'; score += 3; }
  else if (tags.leisure === 'park' || tags.leisure === 'garden') { label = '🌳 Parco / Giardino'; group = 'nature'; isIndoor = false; score += 2; }
  else if (tags.leisure === 'nature_reserve' || tags.natural) { label = '🌲 Natura'; group = 'nature'; isIndoor = false; score += 2; }
  else if (tags.amenity === 'restaurant') { label = '🍝 Ristorante'; group = 'food'; isIndoor = true; score += 2; }
  else if (tags.amenity === 'cafe') { label = '☕ Caffetteria'; group = 'food'; isIndoor = true; score += 1; }
  else if (tags.amenity === 'ice_cream') { label = '🍨 Gelateria'; group = 'food'; isIndoor = true; score += 1; }
  else if (tags.amenity === 'bar' || tags.amenity === 'pub') { label = '🍸 Bar / Pub'; group = 'nightlife'; isIndoor = true; score += 1; }
  else if (tags.amenity === 'theatre' || tags.amenity === 'cinema') { label = '🎭 Teatro / Cinema'; group = 'nightlife'; isIndoor = true; score += 3; }
  else if (tags.leisure === 'playground') { label = '🛝 Area Famiglie'; group = 'family'; isIndoor = false; score += 1; }
  else if (tags.tourism === 'zoo' || tags.tourism === 'theme_park' || tags.tourism === 'aquarium') { label = '🎡 Parco Tematico'; group = 'family'; isIndoor = tags.tourism === 'aquarium'; score += 4; }

  const hasWiki = Boolean(tags.wikipedia || tags.wikidata);
  if (hasWiki) score += 6;
  if (tags.website || tags['contact:website']) score += 2;
  if (tags['addr:street']) score += 1;
  if (tags.cuisine) score += 1;

  const isMustSee = hasWiki || tags.tourism === 'museum' || tags.tourism === 'theme_park' || Boolean(tags.historic);
  score -= distanceKm * 0.12;

  return { label, group, isIndoor, isMustSee, score };
}

function buildAddress(tags) {
  const street = tags['addr:street'];
  const number = tags['addr:housenumber'];
  const city = tags['addr:city'];
  if (!street) return city || '';
  return `${street}${number ? ' ' + number : ''}${city ? ', ' + city : ''}`;
}

// --- WIKIPEDIA LAZY-LOADING + GEOSEARCH FALLBACK ---
async function enrichCardWithWikipedia(place, cardEl) {
  const cacheKey = `wiki_${place.id}`;
  if (state.wikiCache.has(cacheKey)) {
    const cached = state.wikiCache.get(cacheKey);
    if (cached) injectWikiContent(cardEl, place.name, cached);
    return;
  }

  let lang = 'it';
  let title = null;

  if (place.wikiTag) {
    const parts = place.wikiTag.split(':');
    lang = parts.length > 1 ? parts[0] : 'it';
    title = parts.length > 1 ? parts.slice(1).join(':') : parts[0];
  } else if (place.group === 'culture' || place.group === 'nature' || place.group === 'family') {
    try {
      const geoUrl = `https://it.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${place.lat}|${place.lon}&gsradius=120&gslimit=3&format=json&origin=*`;
      const gRes = await fetch(geoUrl);
      if (gRes.ok) {
        const gData = await gRes.json();
        const candidates = gData?.query?.geosearch || [];
        const match = candidates.find((c) => titlesLooselyMatch(place.name, c.title));
        if (match) title = match.title;
      }
    } catch {}
  }

  if (!title) {
    state.wikiCache.set(cacheKey, null);
    return;
  }

  try {
    const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
    const res = await fetch(url);
    if (!res.ok) {
      state.wikiCache.set(cacheKey, null);
      return;
    }
    const data = await res.json();
    const payload = {
      photo: data.thumbnail?.source || null,
      extract: data.extract || null
    };
    state.wikiCache.set(cacheKey, payload);
    injectWikiContent(cardEl, place.name, payload);
  } catch {
    state.wikiCache.set(cacheKey, null);
  }
}

function titlesLooselyMatch(nameA, nameB) {
  const clean = (s) =>
    s.toLowerCase().replace(/[^a-zàèéìòù0-9\s]/g, '').split(/\s+/).filter((w) => w.length > 3);
  const wordsA = clean(nameA);
  const wordsB = clean(nameB);
  return wordsA.some((w) => wordsB.includes(w));
}

function injectWikiContent(cardEl, placeName, payload) {
  if (!cardEl.isConnected) return;
  if (payload.photo && !cardEl.querySelector('.poi-photo')) {
    const img = document.createElement('img');
    img.src = payload.photo;
    img.alt = placeName;
    img.className = 'poi-photo';
    img.loading = 'lazy';
    cardEl.prepend(img);
  }
  if (payload.extract && !cardEl.querySelector('.poi-wiki-desc')) {
    const desc = document.createElement('p');
    desc.className = 'poi-wiki-desc';
    desc.textContent = payload.extract.length > 175 ? payload.extract.slice(0, 175) + '...' : payload.extract;
    const body = cardEl.querySelector('.poi-card-body');
    const actions = cardEl.querySelector('.poi-actions');
    if (body && actions) body.insertBefore(desc, actions);
  }
}

// --- TIMELINE ORARIA AUTOMATICA + ROUTING STRADALE REALE (OSRM) ---
function parseTimeToMinutes(timeStr) {
  const [h, m] = (timeStr || '09:30').split(':').map(Number);
  return (isNaN(h) ? 9 : h) * 60 + (isNaN(m) ? 30 : m);
}

function formatMinutesToTime(totalMin) {
  const normalized = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function computeTimelineSlots(places) {
  const trip = getActiveTrip();
  let currentMin = parseTimeToMinutes(trip.startTime || '09:30');
  const slots = [];

  places.forEach((p, idx) => {
    const visitDur = Number(p.durationMin) || 60;
    const startStr = formatMinutesToTime(currentMin);
    const endStr = formatMinutesToTime(currentMin + visitDur);
    slots.push({ startStr, endStr });

    currentMin += visitDur;
    const leg = state.currentRouteLegs[idx];
    if (leg) currentMin += leg.durMin;
  });

  return slots;
}

function updateTimelineUI() {
  if (!state.showingSavedOnly) return;
  const places = getFilteredSavedPlaces();
  if (places.length === 0) return;

  const slots = computeTimelineSlots(places);
  const modeIcon = state.travelMode === 'driving' ? '🚗' : '🚶';
  const modeLabel = state.travelMode === 'driving' ? 'in auto' : 'a piedi';

  slots.forEach((slot, idx) => {
    const badge = dom.resultsList.querySelector(`.badge-time[data-stop-idx="${idx}"]`);
    if (badge) badge.textContent = `🕒 ${slot.startStr} – ${slot.endStr}`;

    const legEl = dom.resultsList.querySelector(`.leg-connector[data-leg-idx="${idx}"]`);
    const leg = state.currentRouteLegs[idx];
    if (legEl && leg) {
      const kmTxt = leg.distKm < 1 ? `${Math.round(leg.distKm * 1000)} m` : `${leg.distKm.toFixed(1)} km`;
      legEl.textContent = `↓ ${modeIcon} ${leg.durMin} min ${modeLabel} (${kmTxt}) verso la tappa successiva`;
    }
  });
}

function computeEstimatedLegs(places) {
  const speedKmh = state.travelMode === 'driving' ? 32 : 4.5;
  const legs = [];
  for (let i = 0; i < places.length - 1; i++) {
    const km = calculateDistanceKm(places[i].lat, places[i].lon, places[i + 1].lat, places[i + 1].lon) * 1.25;
    const min = Math.max(1, Math.round((km / speedKmh) * 60));
    legs.push({ distKm: km, durMin: min });
  }
  return legs;
}

async function drawRealStreetRoute(places) {
  if (state.routePolyline) {
    state.map.removeLayer(state.routePolyline);
    state.routePolyline = null;
  }

  if (places.length < 2) {
    state.currentRouteLegs = [];
    dom.sumKm.textContent = '0 km';
    dom.sumTravelTime.textContent = '0 min';
    updateTimelineUI();
    return;
  }

  // Mostra subito una stima provvisoria sulla timeline mentre OSRM risponde
  state.currentRouteLegs = computeEstimatedLegs(places);
  updateTimelineUI();

  const stops = places.slice(0, 15);
  const coordsStr = stops.map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  const primaryBase = state.travelMode === 'driving' ? CONFIG.OSRM_DRIVE_URL : CONFIG.OSRM_WALK_URL;
  const endpoints = [
    { url: `${primaryBase}/${coordsStr}?overview=full&geometries=geojson`, isFallback: false },
    { url: `${CONFIG.OSRM_FALLBACK_URL}/${coordsStr}?overview=full&geometries=geojson`, isFallback: true }
  ];

  dom.sumKm.textContent = '...';
  dom.sumTravelTime.textContent = '...';

  for (const ep of endpoints) {
    try {
      const res = await fetch(ep.url);
      if (!res.ok) continue;
      const data = await res.json();
      if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const latLngs = route.geometry.coordinates.map(([lon, lat]) => [lat, lon]);

        state.routePolyline = L.polyline(latLngs, {
          color: state.travelMode === 'driving' ? '#2563eb' : '#7c3aed',
          weight: 5,
          opacity: 0.85,
          lineJoin: 'round'
        }).addTo(state.map);

        // Estrae distanza e durata reale di ogni singolo tratto (leg)
        if (Array.isArray(route.legs) && route.legs.length > 0) {
          state.currentRouteLegs = route.legs.map((leg) => {
            const legKm = leg.distance / 1000;
            const legMin = (state.travelMode === 'walking' && ep.isFallback)
              ? Math.max(1, Math.round((legKm / 4.6) * 60))
              : Math.max(1, Math.round(leg.duration / 60));
            return { distKm: legKm, durMin: legMin };
          });
        }

        const totalKm = route.distance / 1000;
        const totalMin = state.currentRouteLegs.reduce((sum, l) => sum + l.durMin, 0);

        dom.sumKm.textContent = `${totalKm.toFixed(1)} km`;
        dom.sumTravelTime.textContent = `${totalMin} min`;
        updateTimelineUI();
        return;
      }
    } catch {}
  }

  // Fallback linea retta se OSRM è irraggiungibile o offline
  const fallbackPts = stops.map((p) => [p.lat, p.lon]);
  state.routePolyline = L.polyline(fallbackPts, {
    color: '#7c3aed',
    weight: 4,
    opacity: 0.75,
    dashArray: '8, 8'
  }).addTo(state.map);

  const totKm = state.currentRouteLegs.reduce((s, l) => s + l.distKm, 0);
  const totMin = state.currentRouteLegs.reduce((s, l) => s + l.durMin, 0);
  dom.sumKm.textContent = `~${totKm.toFixed(1)} km`;
  dom.sumTravelTime.textContent = `~${totMin} min`;
  updateTimelineUI();
}

// --- GENERATORE GIORNATA PERFETTA ---
function generatePerfectDay() {
  if (state.rawPlaces.length === 0) {
    showToast('Prima cerca una città per generare l’itinerario!');
    return;
  }

  const mode = dom.durationSelect.value;
  const pool = [...state.rawPlaces].sort((a, b) => b.relevanceScore - a.relevanceScore);
  let selected = [];

  if (mode === 'foodtour') {
    selected = pool.filter((p) => p.group === 'food').slice(0, 4);
  } else {
    const targetCount = mode === 'half' ? 3 : 5;
    const culture = pool.filter((p) => p.group === 'culture' || p.group === 'nature');
    const food = pool.filter((p) => p.group === 'food');

    if (culture[0]) selected.push(culture[0]);
    if (food[0]) selected.push(food[0]);
    if (culture[1]) selected.push(culture[1]);
    if (targetCount >= 5) {
      if (food[1]) selected.push(food[1]);
      if (culture[2]) selected.push(culture[2]);
    }
    for (const p of pool) {
      if (selected.length >= targetCount) break;
      if (!selected.some((s) => s.id === p.id)) selected.push(p);
    }
  }

  if (selected.length === 0) {
    showToast('Non ci sono abbastanza luoghi per creare l’itinerario.');
    return;
  }

  const ordered = optimizeRouteOrder(selected, state.coords);
  const trip = getActiveTrip();
  const targetDay = state.selectedDay === 'all' ? 1 : state.selectedDay;

  ordered.forEach((p) => {
    if (!isPlaceSaved(p.id)) {
      trip.places.push({
        ...p,
        day: targetDay,
        savedCity: state.coords?.displayName || '',
        note: 'Tappa generata automaticamente',
        cost: p.group === 'food' ? 20 : 10,
        durationMin: p.group === 'food' ? 75 : 60
      });
    }
  });

  syncTripMaxDays(trip);
  persistTripsData();
  enterSavedMode();
  showToast(`✨ Itinerario creato con ${ordered.length} tappe e timeline calcolata!`);
}

function optimizeRouteOrder(places, startCoords) {
  const remaining = [...places];
  const ordered = [];
  let currLat = startCoords ? startCoords.lat : remaining[0].lat;
  let currLon = startCoords ? startCoords.lon : remaining[0].lon;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = calculateDistanceKm(currLat, currLon, remaining[i].lat, remaining[i].lon);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const next = remaining.splice(bestIdx, 1)[0];
    ordered.push(next);
    currLat = next.lat;
    currLon = next.lon;
  }
  return ordered;
}

// --- LOGICA PREFERITI & MULTI-GIORNO ---
function syncTripMaxDays(trip) {
  const maxInPlaces = trip.places.reduce((acc, p) => Math.max(acc, Number(p.day) || 1), 1);
  trip.maxDays = Math.max(trip.maxDays || 1, maxInPlaces);
}

function isPlaceSaved(placeId) {
  return getActiveTrip().places.some((p) => String(p.id) === String(placeId));
}

function toggleSavePlace(place) {
  const trip = getActiveTrip();
  const index = trip.places.findIndex((p) => String(p.id) === String(place.id));
  if (index >= 0) {
    trip.places.splice(index, 1);
    showToast(`Rimosso da "${trip.name}"`);
  } else {
    trip.places.push({
      ...place,
      day: state.selectedDay === 'all' ? 1 : state.selectedDay,
      savedCity: state.coords?.displayName || '',
      note: '',
      cost: 0,
      durationMin: 60
    });
    showToast(`❤️ Salvato in "${trip.name}"!`);
  }
  syncTripMaxDays(trip);
  persistTripsData();

  if (state.showingSavedOnly) renderSavedPlaces();
  else renderPlaces();
}

function getFilteredSavedPlaces() {
  const trip = getActiveTrip();
  if (state.selectedDay === 'all') return trip.places;
  return trip.places.filter((p) => Number(p.day || 1) === Number(state.selectedDay));
}

function moveSavedPlace(placeId, direction) {
  const trip = getActiveTrip();
  const visible = getFilteredSavedPlaces();
  const visibleIdx = visible.findIndex((p) => String(p.id) === String(placeId));
  const targetVisibleIdx = visibleIdx + direction;
  if (visibleIdx < 0 || targetVisibleIdx < 0 || targetVisibleIdx >= visible.length) return;

  const idA = visible[visibleIdx].id;
  const idB = visible[targetVisibleIdx].id;
  const idxA = trip.places.findIndex((p) => String(p.id) === String(idA));
  const idxB = trip.places.findIndex((p) => String(p.id) === String(idB));

  if (idxA >= 0 && idxB >= 0) {
    [trip.places[idxA], trip.places[idxB]] = [trip.places[idxB], trip.places[idxA]];
    persistTripsData();
    renderSavedPlaces();
  }
}

function renderDayTabs() {
  const trip = getActiveTrip();
  dom.dayTabsBar.innerHTML = '';

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `day-tab ${state.selectedDay === 'all' ? 'active' : ''}`;
  allBtn.textContent = `Tutti (${trip.places.length})`;
  allBtn.addEventListener('click', () => {
    state.selectedDay = 'all';
    renderSavedPlaces();
  });
  dom.dayTabsBar.appendChild(allBtn);

  for (let d = 1; d <= (trip.maxDays || 1); d++) {
    const count = trip.places.filter((p) => Number(p.day || 1) === d).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `day-tab ${Number(state.selectedDay) === d ? 'active' : ''}`;
    btn.textContent = `Giorno ${d} (${count})`;
    btn.addEventListener('click', () => {
      state.selectedDay = d;
      renderSavedPlaces();
    });
    dom.dayTabsBar.appendChild(btn);
  }

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'day-tab add-day';
  addBtn.textContent = '+ Giorno';
  addBtn.addEventListener('click', () => {
    trip.maxDays = (trip.maxDays || 1) + 1;
    state.selectedDay = trip.maxDays;
    persistTripsData();
    renderSavedPlaces();
  });
  dom.dayTabsBar.appendChild(addBtn);
}

function enterSavedMode() {
  state.showingSavedOnly = true;
  dom.savedViewBtn.classList.add('active');
  dom.searchAreaBtn.classList.add('hidden');
  dom.tripManagerBar.classList.remove('hidden');
  renderSavedPlaces();
}

function exitSavedMode() {
  state.showingSavedOnly = false;
  dom.savedViewBtn.classList.remove('active');
  dom.tripManagerBar.classList.add('hidden');
  dom.dayTabsBar.classList.add('hidden');
  dom.travelModeSelect.classList.add('hidden');
  dom.routeGmapsBtn.classList.add('hidden');
  dom.shareTripBtn.classList.add('hidden');
  dom.copyTextBtn.classList.add('hidden');
  dom.printTripBtn.classList.add('hidden');
  dom.clearSavedBtn.classList.add('hidden');
  dom.tripSummaryBar.classList.add('hidden');
}

function renderSavedPlaces() {
  hideMessage();
  const trip = getActiveTrip();
  renderTripSelector();

  const hasAny = trip.places.length > 0;
  dom.dayTabsBar.classList.toggle('hidden', !hasAny);
  dom.clearSavedBtn.classList.toggle('hidden', !hasAny);
  dom.shareTripBtn.classList.toggle('hidden', !hasAny);
  dom.copyTextBtn.classList.toggle('hidden', !hasAny);
  dom.printTripBtn.classList.toggle('hidden', !hasAny);

  if (hasAny) renderDayTabs();

  const visiblePlaces = getFilteredSavedPlaces();
  dom.travelModeSelect.classList.toggle('hidden', visiblePlaces.length < 2);
  dom.routeGmapsBtn.classList.toggle('hidden', visiblePlaces.length < 2);
  dom.tripSummaryBar.classList.toggle('hidden', visiblePlaces.length === 0);

  if (!hasAny) {
    dom.contentArea.classList.add('hidden');
    dom.statusText.textContent = `"${trip.name}": nessuna tappa salvata.`;
    showMessage('Esplora una località e clicca su "🤍 Salva" oppure usa "Crea Giornata Perfetta" per riempire questo viaggio!');
    return;
  }

  if (visiblePlaces.length === 0) {
    dom.contentArea.classList.add('hidden');
    dom.statusText.textContent = `${trip.name} — Giorno ${state.selectedDay}: vuoto.`;
    showMessage(`Nessuna tappa ancora nel Giorno ${state.selectedDay}. Torna su "Tutti" o esplora per aggiungerle.`);
    return;
  }

  updateVisitStats(visiblePlaces);
  const dayLabel = state.selectedDay === 'all' ? 'Intero viaggio' : `Giorno ${state.selectedDay}`;
  dom.statusText.textContent = `${trip.name} (${dayLabel}): ${visiblePlaces.length} tappe con orari e percorso stradale`;
  renderCardsAndMap(visiblePlaces, null, true);
  drawRealStreetRoute(visiblePlaces);
}

function updateVisitStats(places) {
  let totalMin = 0;
  let totalCost = 0;
  places.forEach((p) => {
    totalMin += Number(p.durationMin) || 60;
    totalCost += Number(p.cost) || 0;
  });
  const hours = (totalMin / 60).toFixed(1).replace('.0', '');
  dom.sumStops.textContent = places.length;
  dom.sumHours.textContent = `${hours} ore`;
  dom.sumBudget.textContent = `${totalCost} €`;
}

// --- EXPORT, NAVIGAZIONE E CONDIVISIONE ---
function openMultiStopGoogleMaps() {
  const stops = getFilteredSavedPlaces().slice(0, 9);
  if (stops.length < 2) return;
  const origin = `${stops[0].lat},${stops[0].lon}`;
  const destination = `${stops[stops.length - 1].lat},${stops[stops.length - 1].lon}`;
  const waypoints = stops.slice(1, -1).map((p) => `${p.lat},${p.lon}`).join('|');

  let url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&travelmode=${state.travelMode}`;
  if (waypoints) url += `&waypoints=${encodeURIComponent(waypoints)}`;
  window.open(url, '_blank', 'noopener');
}

function copyFormattedItineraryText() {
  const trip = getActiveTrip();
  const stops = getFilteredSavedPlaces();
  if (stops.length === 0) return;

  const slots = computeTimelineSlots(stops);
  const title = state.selectedDay === 'all'
    ? `🗺️ ${trip.name.toUpperCase()}`
    : `🗺️ ${trip.name.toUpperCase()} — GIORNO ${state.selectedDay}`;

  let text = `${title}\n\n`;
  stops.forEach((p, idx) => {
    const slot = slots[idx];
    text += `${idx + 1}. [${slot.startStr}–${slot.endStr}] ${p.name} (${p.category})\n`;
    if (p.address) text += `   📍 ${p.address}\n`;
    if (p.note) text += `   📝 ${p.note}\n`;
    if (p.cost) text += `   💶 ~${p.cost} €\n`;
    text += `   🔗 https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}\n`;
    if (state.currentRouteLegs[idx]) {
      const leg = state.currentRouteLegs[idx];
      text += `   ↓ ${leg.durMin} min (${leg.distKm.toFixed(1)} km)\n`;
    }
    text += '\n';
  });

  navigator.clipboard.writeText(text).then(() => {
    showToast('📋 Itinerario con orari copiato! Pronto da incollare su WhatsApp.');
  }).catch(() => showToast('Impossibile copiare automaticamente.'));
}

function encodeTripData(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeTripData(str) {
  let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function copyShareableTripLink() {
  const trip = getActiveTrip();
  if (trip.places.length === 0) return;

  const payload = {
    tn: trip.name,
    st: trip.startTime || '09:30',
    pl: trip.places.map((p) => ({
      i: p.id,
      n: p.name,
      c: p.category,
      d: Number(p.day) || 1,
      la: Number(p.lat.toFixed(5)),
      lo: Number(p.lon.toFixed(5)),
      a: p.address || '',
      w: p.website || '',
      sc: p.savedCity || '',
      nt: p.note || '',
      cs: Number(p.cost) || 0,
      dm: Number(p.durationMin) || 60
    }))
  };

  const encoded = encodeTripData(payload);
  const shareUrl = `${window.location.origin}${window.location.pathname}?trip=${encoded}`;

  navigator.clipboard.writeText(shareUrl).then(() => {
    showToast('🔗 Link viaggio copiato! Chi lo apre importerà questo viaggio con orari e tappe.');
  }).catch(() => prompt('Copia questo link:', shareUrl));
}

function checkSharedTripInUrl() {
  const params = new URLSearchParams(window.location.search);
  const tripParam = params.get('trip');
  if (!tripParam) return;

  try {
    const decoded = decodeTripData(tripParam);
    const items = Array.isArray(decoded) ? decoded : (decoded.pl || []);
    if (items.length === 0) return;

    const tripName = (!Array.isArray(decoded) && decoded.tn) ? `${decoded.tn} (Condiviso)` : 'Viaggio Condiviso';
    const startTime = (!Array.isArray(decoded) && decoded.st) ? decoded.st : '09:30';

    const mappedPlaces = items.map((item) => ({
      id: item.i,
      name: item.n,
      category: item.c,
      day: Number(item.d) || 1,
      lat: item.la,
      lon: item.lo,
      address: item.a,
      website: sanitizeUrl(item.w),
      savedCity: item.sc || '',
      note: item.nt || '',
      cost: Number(item.cs) || 0,
      durationMin: Number(item.dm) || 60
    }));

    const imported = createTripObject(tripName, mappedPlaces, startTime);
    state.trips.push(imported);
    state.activeTripId = imported.id;
    state.selectedDay = 'all';
    persistTripsData();
    enterSavedMode();

    // Pulisce il parametro dall'URL per evitare duplicati al refresh
    window.history.replaceState({}, document.title, window.location.pathname);
    showToast(`🎒 Viaggio "${tripName}" importato!`);
  } catch (e) {
    console.error('Link viaggio non valido', e);
  }
}

// --- RENDERING LISTA & MAPPA ---
function renderPlaces() {
  const vibeFilter = dom.vibe.value;
  const indoorOnly = dom.indoorCheck.checked;
  const sortBy = dom.sort.value;
  const quickQuery = dom.quickFilter.value.trim().toLowerCase();

  let filtered = [...state.rawPlaces];

  if (vibeFilter === 'mustsee') filtered = filtered.filter((p) => p.isMustSee);
  else if (vibeFilter === 'local') filtered = filtered.filter((p) => !p.isMustSee);

  if (indoorOnly) filtered = filtered.filter((p) => p.isIndoor);

  if (quickQuery) {
    filtered = filtered.filter((p) =>
      p.name.toLowerCase().includes(quickQuery) ||
      p.category.toLowerCase().includes(quickQuery) ||
      (p.cuisine && p.cuisine.toLowerCase().includes(quickQuery)) ||
      (p.address && p.address.toLowerCase().includes(quickQuery))
    );
  }

  if (sortBy === 'distance') filtered.sort((a, b) => a.distanceKm - b.distanceKm);
  else filtered.sort((a, b) => b.relevanceScore - a.relevanceScore);

  if (filtered.length === 0) {
    dom.contentArea.classList.add('hidden');
    dom.statusText.textContent = '0 risultati con i filtri attuali.';
    showMessage('Nessun luogo corrisponde ai filtri. Prova a svuotare il filtro rapido o cambiare stile/raggio.');
    return;
  }

  hideMessage();
  dom.statusText.textContent = `${filtered.length} luoghi reali vicino a ${state.coords.displayName}`;
  renderCardsAndMap(filtered, state.coords, false);
}

function renderCardsAndMap(places, originCoords, isSavedView) {
  dom.resultsList.innerHTML = '';
  state.clusterLayer.clearLayers();
  state.itineraryLayer.clearLayers();

  if (state.centerMarker) {
    state.map.removeLayer(state.centerMarker);
    state.centerMarker = null;
  }
  if (!isSavedView && state.routePolyline) {
    state.map.removeLayer(state.routePolyline);
    state.routePolyline = null;
  }

  dom.contentArea.classList.remove('hidden');
  if (!dom.contentArea.classList.contains('show-map')) {
    dom.contentArea.classList.add('show-list');
  }

  const trip = getActiveTrip();
  const bounds = L.latLngBounds();

  if (originCoords) {
    state.centerMarker = L.circleMarker([originCoords.lat, originCoords.lon], {
      radius: 8,
      fillColor: '#dc2626',
      color: '#ffffff',
      weight: 2,
      fillOpacity: 0.95
    })
      .addTo(state.map)
      .bindPopup(`<strong>Punto di riferimento:</strong><br>${escapeHtml(originCoords.displayName)}`);

    bounds.extend([originCoords.lat, originCoords.lon]);
  }

  places.forEach((place, idx) => {
    const saved = isPlaceSaved(place.id);
    const distFormatted = originCoords && typeof place.distanceKm === 'number'
      ? (place.distanceKm < 1 ? `${Math.round(place.distanceKm * 1000)} m` : `${place.distanceKm.toFixed(1)} km`)
      : (place.savedCity ? `📍 ${place.savedCity.split(',')[0]}` : `Giorno ${place.day || 1}`);

    const cityContext = originCoords ? originCoords.displayName.split(',')[0] : (place.savedCity || '');
    const googleReviewsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name + ' ' + cityContext)}`;
    const tripAdvisorUrl = `https://www.tripadvisor.it/Search?q=${encodeURIComponent(place.name + ' ' + cityContext)}`;

    const card = document.createElement('article');
    card.className = 'poi-card';
    card._placeData = place;

    const vibeBadge = place.isMustSee
      ? `<span class="badge badge-mustsee">⭐ Must-See</span>`
      : `<span class="badge badge-local">💎 Chicca Locale</span>`;

    const stepBadge = isSavedView ? `<span class="badge badge-step">Tappa #${idx + 1}</span>` : '';
    const timeBadge = isSavedView ? `<span class="badge badge-time" data-stop-idx="${idx}">🕒 --:--</span>` : '';

    let dayOptionsHtml = '';
    if (isSavedView) {
      for (let d = 1; d <= Math.max(trip.maxDays || 1, 3); d++) {
        dayOptionsHtml += `<option value="${d}" ${Number(place.day || 1) === d ? 'selected' : ''}>Giorno ${d}</option>`;
      }
    }

    card.innerHTML = `
      <div class="poi-card-body">
        <div class="poi-header-row">
          <div class="poi-top-badges">
            ${stepBadge}
            ${timeBadge}
            <span class="badge badge-dist">${escapeHtml(distFormatted)}</span>
            ${vibeBadge}
          </div>
          ${isSavedView ? `
            <div class="reorder-controls">
              <button type="button" class="btn-reorder move-up-btn" title="Sposta su">↑</button>
              <button type="button" class="btn-reorder move-down-btn" title="Sposta giù">↓</button>
            </div>
          ` : ''}
        </div>
        <h2 class="poi-title">${escapeHtml(place.name)}</h2>
        <div class="poi-meta">
          ${escapeHtml(place.category)}
          ${place.cuisine ? ` • Cucina: ${escapeHtml(place.cuisine)}` : ''}
          ${place.openingHours ? ` • Orari: ${escapeHtml(place.openingHours)}` : ''}
        </div>
        ${place.address ? `<p class="poi-address">📍 ${escapeHtml(place.address)}</p>` : ''}

        ${isSavedView ? `
          <div class="saved-planner-box">
            <input type="text" class="note-input" placeholder="Nota (es. Prenotare alle 20:00)" value="${escapeHtml(place.note || '')}" />
            <select class="day-select" title="Assegna al giorno">${dayOptionsHtml}</select>
            <input type="number" class="cost-input" min="0" placeholder="€ Costo" value="${place.cost || ''}" title="Budget stimato €" />
            <input type="number" class="min-input" min="10" step="15" placeholder="Min" value="${place.durationMin || 60}" title="Durata in minuti" />
          </div>
        ` : ''}

        <div class="poi-actions">
          <button type="button" class="poi-link save-btn ${saved ? 'is-saved' : ''}">
            ${saved ? '❤️ Salvato' : '🤍 Salva'}
          </button>
          <a href="${googleReviewsUrl}" target="_blank" rel="noopener" class="poi-link reviews">⭐ Recensioni & Foto ↗</a>
          <a href="${tripAdvisorUrl}" target="_blank" rel="noopener" class="poi-link">🦉 TripAdvisor ↗</a>
          ${place.website ? `<a href="${escapeHtml(place.website)}" target="_blank" rel="noopener" class="poi-link maps">Sito ↗</a>` : ''}
          <button type="button" class="poi-link focus-map-btn">Mappa</button>
        </div>
      </div>
    `;

    if (state.wikiObserver) state.wikiObserver.observe(card);
    else enrichCardWithWikipedia(place, card);

    if (isSavedView) {
      const globalIdx = trip.places.findIndex((p) => String(p.id) === String(place.id));
      card.querySelector('.move-up-btn').addEventListener('click', () => moveSavedPlace(place.id, -1));
      card.querySelector('.move-down-btn').addEventListener('click', () => moveSavedPlace(place.id, 1));

      card.querySelector('.note-input').addEventListener('input', (e) => {
        if (globalIdx >= 0) {
          trip.places[globalIdx].note = e.target.value;
          persistTripsData();
        }
      });

      card.querySelector('.day-select').addEventListener('change', (e) => {
        if (globalIdx >= 0) {
          trip.places[globalIdx].day = Number(e.target.value);
          syncTripMaxDays(trip);
          persistTripsData();
          renderSavedPlaces();
        }
      });

      card.querySelector('.cost-input').addEventListener('input', (e) => {
        if (globalIdx >= 0) {
          trip.places[globalIdx].cost = Number(e.target.value) || 0;
          persistTripsData();
          updateVisitStats(getFilteredSavedPlaces());
        }
      });

      card.querySelector('.min-input').addEventListener('input', (e) => {
        if (globalIdx >= 0) {
          trip.places[globalIdx].durationMin = Number(e.target.value) || 60;
          persistTripsData();
          updateVisitStats(getFilteredSavedPlaces());
          updateTimelineUI();
        }
      });
    }

    let marker;
    if (isSavedView) {
      const icon = L.divIcon({
        className: 'numbered-pin',
        html: `${idx + 1}`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      marker = L.marker([place.lat, place.lon], { icon }).addTo(state.itineraryLayer);
    } else {
      marker = L.marker([place.lat, place.lon]);
      state.clusterLayer.addLayer(marker);
    }

    marker.bindPopup(`
      <strong>${isSavedView ? `#${idx + 1} ` : ''}${escapeHtml(place.name)}</strong><br>
      <small>${escapeHtml(place.category)}</small><br>
      <a href="${googleReviewsUrl}" target="_blank" rel="noopener">Recensioni e Indicazioni ↗</a>
    `);

    bounds.extend([place.lat, place.lon]);

    card.querySelector('.save-btn').addEventListener('click', () => toggleSavePlace(place));

    card.querySelector('.focus-map-btn').addEventListener('click', () => {
      if (window.innerWidth < 900) setMobileView('map');
      runProgrammaticMapMove(() => {
        if (!isSavedView) {
          state.clusterLayer.zoomToShowLayer(marker, () => {
            state.map.setView([place.lat, place.lon], 16);
            marker.openPopup();
          });
        } else {
          state.map.setView([place.lat, place.lon], 16);
          marker.openPopup();
        }
      });
    });

    dom.resultsList.appendChild(card);

    // Connettore timeline tra una tappa e la successiva
    if (isSavedView && idx < places.length - 1) {
      const connector = document.createElement('div');
      connector.className = 'leg-connector';
      connector.dataset.legIdx = idx;
      connector.textContent = '↓ Calcolo percorso reale...';
      dom.resultsList.appendChild(connector);
    }
  });

  if (bounds.isValid() && !state.customRadius) {
    runProgrammaticMapMove(() => {
      state.map.fitBounds(bounds, { padding: [35, 35], maxZoom: 15 });
    });
  }
  dom.searchAreaBtn.classList.add('hidden');
  setTimeout(() => state.map.invalidateSize(), 150);
}

// --- UTILITY ---
function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function sanitizeUrl(url) {
  if (!url) return null;
  const trimmed = String(url).trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[\w.-]+\.[a-z]{2,}/i.test(trimmed)) return 'https://' + trimmed;
  return null;
}

function setMobileView(view) {
  if (view === 'list') {
    dom.contentArea.classList.add('show-list');
    dom.contentArea.classList.remove('show-map');
    dom.toggleList.classList.add('active');
    dom.toggleMap.classList.remove('active');
  } else {
    dom.contentArea.classList.add('show-map');
    dom.contentArea.classList.remove('show-list');
    dom.toggleMap.classList.add('active');
    dom.toggleList.classList.remove('active');
    setTimeout(() => state.map.invalidateSize(), 150);
  }
}

async function throttleApi() {
  const now = Date.now();
  const elapsed = now - state.lastApiCallTime;
  if (elapsed < CONFIG.MIN_REQUEST_INTERVAL_MS) {
    await new Promise((res) => setTimeout(res, CONFIG.MIN_REQUEST_INTERVAL_MS - elapsed));
  }
  state.lastApiCallTime = Date.now();
}

function getFromCache(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.timestamp > CONFIG.CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function saveToCache(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify({ timestamp: Date.now(), data }));
  } catch {}
}

function showLoading(isLoading, message) {
  if (message) dom.loaderText.textContent = message;
  dom.loader.classList.toggle('hidden', !isLoading);
  if (isLoading) dom.contentArea.classList.add('hidden');
}

function showMessage(text) {
  dom.messageBox.textContent = text;
  dom.messageBox.classList.remove('hidden');
}

function hideMessage() {
  dom.messageBox.classList.add('hidden');
}

function showToast(msg) {
  dom.toast.textContent = msg;
  dom.toast.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => dom.toast.classList.add('hidden'), 3200);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
