/**
 * Esplora Dintorni - Web App statica per GitHub Pages
 * Utilizza Nominatim (Geocoding) + Overpass API (Punti di interesse reali OpenStreetMap) + Leaflet.js
 */

// --- CONFIGURAZIONE E STATO GLOBALE ---
const CONFIG = {
  NOMINATIM_URL: 'https://nominatim.openstreetmap.org/search',
  NOMINATIM_REVERSE_URL: 'https://nominatim.openstreetmap.org/reverse',
  OVERPASS_URL: 'https://overpass-api.de/api/interpreter',
  CACHE_TTL_MS: 1000 * 60 * 30, // Cache valida per 30 minuti
  MIN_REQUEST_INTERVAL_MS: 1100 // Throttling: minimo 1.1s tra richieste API
};

let state = {
  coords: null,          // { lat, lon, displayName }
  rawPlaces: [],         // Risultati grezzi normalizzati
  map: null,             // Istanza mappa Leaflet
  markersLayer: null,    // Layer marker POI
  centerMarker: null,    // Marker posizione cercata
  lastApiCallTime: 0
};

// Mappatura filtri -> tag reali OpenStreetMap Overpass QL
const CATEGORY_QUERIES = {
  culture: `
    nwr["tourism"~"museum|gallery|attraction|viewpoint|artwork"](around:{{R}},{{LAT}},{{LON}});
    nwr["historic"~"castle|monument|memorial|ruins|archaeological_site"](around:{{R}},{{LAT}},{{LON}});
  `,
  nature: `
    nwr["leisure"~"park|nature_reserve|garden"](around:{{R}},{{LAT}},{{LON}});
    nwr["natural"~"peak|waterfall|beach|wood"](around:{{R}},{{LAT}},{{LON}});
  `,
  food: `
    nwr["amenity"~"restaurant|cafe|ice_cream|biergarten"](around:{{R}},{{LAT}},{{LON}});
  `,
  nightlife: `
    nwr["amenity"~"bar|pub|nightclub|theatre|cinema"](around:{{R}},{{LAT}},{{LON}});
  `,
  family: `
    nwr["tourism"~"zoo|theme_park|aquarium"](around:{{R}},{{LAT}},{{LON}});
    nwr["leisure"~"playground|water_park|sports_centre"](around:{{R}},{{LAT}},{{LON}});
  `
};

// --- ELEMENTI DOM ---
const dom = {
  form: document.getElementById('search-form'),
  input: document.getElementById('location-input'),
  geoBtn: document.getElementById('geo-btn'),
  category: document.getElementById('category-select'),
  radius: document.getElementById('radius-select'),
  sort: document.getElementById('sort-select'),
  statusText: document.getElementById('status-text'),
  loader: document.getElementById('loader'),
  messageBox: document.getElementById('message-box'),
  contentArea: document.getElementById('content-area'),
  resultsList: document.getElementById('results-list'),
  toggleList: document.getElementById('toggle-list'),
  toggleMap: document.getElementById('toggle-map')
};

// --- INIZIALIZZAZIONE ---
document.addEventListener('DOMContentLoaded', () => {
  initMap();
  bindEvents();
});

function initMap() {
  // Centra inizialmente sull'Italia
  state.map = L.map('map').setView([42.5, 12.5], 6);

  L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    maxZoom: 19
  }).addTo(state.map);

  state.markersLayer = L.layerGroup().addTo(state.map);
}

function bindEvents() {
  // Invio ricerca testuale
  dom.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = dom.input.value.trim();
    if (!query) return;
    await searchByLocationName(query);
  });

  // Geolocalizzazione browser
  dom.geoBtn.addEventListener('click', handleGeolocation);

  // Cambio categoria o raggio -> nuova query Overpass sulle coordinate attuali
  dom.category.addEventListener('change', () => {
    if (state.coords) fetchAndRenderPlaces();
  });

  dom.radius.addEventListener('change', () => {
    if (state.coords) fetchAndRenderPlaces();
  });

  // Cambio ordinamento -> riordina subito i dati già in memoria senza chiamare API
  dom.sort.addEventListener('change', () => {
    if (state.rawPlaces.length > 0) renderPlaces();
  });

  // Toggle vista mobile (Elenco / Mappa)
  dom.toggleList.addEventListener('click', () => setMobileView('list'));
  dom.toggleMap.addEventListener('click', () => setMobileView('map'));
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
    // Forza ricalcolo dimensioni mappa quando diventa visibile su mobile
    setTimeout(() => state.map.invalidateSize(), 150);
  }
}

// --- THROTTLING & CACHE ---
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
    localStorage.setItem(key, JSON.stringify({
      timestamp: Date.now(),
      data
    }));
  } catch {
    // Ignora errori se localStorage è pieno
  }
}

// --- GEOCODING (NOMINATIM) ---
async function searchByLocationName(query) {
  showLoading(true);
  hideMessage();

  const cacheKey = `geo_${query.toLowerCase()}`;
  const cached = getFromCache(cacheKey);

  if (cached) {
    state.coords = cached;
    await fetchAndRenderPlaces();
    return;
  }

  try {
    await throttleApi();
    const url = `${CONFIG.NOMINATIM_URL}?format=json&q=${encodeURIComponent(query)}&limit=1&accept-language=it`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Errore servizio di geocodifica.');

    const results = await response.json();
    if (!results || results.length === 0) {
      showLoading(false);
      showMessage(`Nessuna località trovata per "${query}". Prova a specificare meglio il nome o la provincia.`);
      return;
    }

    const place = results[0];
    state.coords = {
      lat: parseFloat(place.lat),
      lon: parseFloat(place.lon),
      displayName: place.display_name.split(',').slice(0, 3).join(',')
    };

    saveToCache(cacheKey, state.coords);
    await fetchAndRenderPlaces();
  } catch (err) {
    showLoading(false);
    showMessage('Impossibile contattare il servizio mappe. Controlla la connessione e riprova.');
    console.error(err);
  }
}

function handleGeolocation() {
  if (!navigator.geolocation) {
    showMessage('Il tuo browser non supporta la geolocalizzazione GPS.');
    return;
  }

  showLoading(true);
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
      } catch {
        // Fallback alle coordinate se reverse geocoding non risponde
      }

      dom.input.value = label;
      state.coords = { lat, lon, displayName: label };
      await fetchAndRenderPlaces();
    },
    () => {
      showLoading(false);
      showMessage('Permesso posizione negato o non disponibile. Inserisci il nome della città manualmente.');
    },
    { timeout: 10000 }
  );
}

// --- RICERCA PUNTI DI INTERESSE (OVERPASS API) ---
async function fetchAndRenderPlaces() {
  const { lat, lon, displayName } = state.coords;
  const category = dom.category.value;
  const radius = dom.radius.value;

  const cacheKey = `poi_${lat.toFixed(3)}_${lon.toFixed(3)}_${category}_${radius}`;
  const cachedPlaces = getFromCache(cacheKey);

  if (cachedPlaces) {
    state.rawPlaces = cachedPlaces;
    showLoading(false);
    renderPlaces();
    return;
  }

  showLoading(true);
  hideMessage();

  // Costruzione query Overpass QL
  let queryBody = '';
  if (category === 'all') {
    queryBody = Object.values(CATEGORY_QUERIES).join('\n');
  } else {
    queryBody = CATEGORY_QUERIES[category];
  }

  queryBody = queryBody
    .replaceAll('{{R}}', radius)
    .replaceAll('{{LAT}}', lat)
    .replaceAll('{{LON}}', lon);

  const overpassQuery = `
    [out:json][timeout:20];
    (
      ${queryBody}
    );
    out center 80;
  `;

  try {
    await throttleApi();
    const response = await fetch(CONFIG.OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(overpassQuery)}`
    });

    if (!response.ok) {
      throw new Error(`Overpass API status: ${response.status}`);
    }

    const data = await response.json();
    const normalized = normalizeOverpassElements(data.elements || [], lat, lon);

    state.rawPlaces = normalized;
    saveToCache(cacheKey, normalized);

    showLoading(false);
    renderPlaces();
  } catch (err) {
    showLoading(false);
    showMessage('Il server dei dati turistici è momentaneamente sovraccarico. Riprova tra qualche secondo.');
    console.error(err);
  }
}

// Normalizza i dati grezzi OSM ed elimina elementi senza nome
function normalizeOverpassElements(elements, originLat, originLon) {
  const seenNames = new Set();
  const places = [];

  for (const el of elements) {
    const tags = el.tags || {};
    const name = tags.name || tags['name:it'];
    if (!name) continue; // Scarta nodi anonimi per garantire qualità

    const cleanName = name.trim();
    if (seenNames.has(cleanName.toLowerCase())) continue; // Evita duplicati
    seenNames.add(cleanName.toLowerCase());

    const pLat = el.lat ?? el.center?.lat;
    const pLon = el.lon ?? el.center?.lon;
    if (!pLat || !pLon) continue;

    const distanceKm = calculateDistanceKm(originLat, originLon, pLat, pLon);
    const categoryLabel = detectCategoryLabel(tags);
    const address = buildAddress(tags);
    const website = tags.website || tags['contact:website'] || tags.url || null;

    // Punteggio di rilevanza basato sulla ricchezza dei metadati reali
    let relevanceScore = 0;
    if (website) relevanceScore += 3;
    if (tags.wikipedia || tags.wikidata) relevanceScore += 4;
    if (address) relevanceScore += 2;
    if (tags.opening_hours) relevanceScore += 1;
    // Penalità leggera per distanza elevata
    relevanceScore -= distanceKm * 0.15;

    places.push({
      id: el.id,
      name: cleanName,
      category: categoryLabel,
      lat: pLat,
      lon: pLon,
      distanceKm,
      address,
      website,
      relevanceScore
    });
  }

  return places;
}

function detectCategoryLabel(tags) {
  if (tags.tourism === 'museum') return '🏛️ Museo';
  if (tags.tourism === 'gallery') return '🖼️ Galleria d’arte';
  if (tags.tourism === 'viewpoint') return '🔭 Punto panoramico';
  if (tags.historic) return '🏰 Sito storico / Monumento';
  if (tags.leisure === 'park' || tags.leisure === 'garden') return '🌳 Parco / Giardino';
  if (tags.leisure === 'nature_reserve' || tags.natural) return '🌲 Area naturale';
  if (tags.amenity === 'restaurant') return '🍝 Ristorante';
  if (tags.amenity === 'cafe') return '☕ Caffetteria';
  if (tags.amenity === 'ice_cream') return '🍨 Gelateria';
  if (tags.amenity === 'bar' || tags.amenity === 'pub') return '🍸 Bar / Pub';
  if (tags.amenity === 'theatre' || tags.amenity === 'cinema') return '🎭 Teatro / Cinema';
  if (tags.leisure === 'playground') return '🛝 Area giochi / Famiglie';
  if (tags.tourism === 'zoo' || tags.tourism === 'theme_park' || tags.tourism === 'aquarium') return '🎡 Parco tematico / Zoo';
  return '📍 Punto di interesse';
}

function buildAddress(tags) {
  const street = tags['addr:street'];
  const number = tags['addr:housenumber'];
  const city = tags['addr:city'];
  if (!street) return city || '';
  return `${street}${number ? ' ' + number : ''}${city ? ', ' + city : ''}`;
}

// Formula di Haversine per distanza reale in linea d'aria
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

// --- RENDERING INTERFACCIA E MAPPA ---
function renderPlaces() {
  const sortBy = dom.sort.value;
  const places = [...state.rawPlaces];

  if (sortBy === 'distance') {
    places.sort((a, b) => a.distanceKm - b.distanceKm);
  } else {
    places.sort((a, b) => b.relevanceScore - a.relevanceScore);
  }

  dom.resultsList.innerHTML = '';
  state.markersLayer.clearLayers();

  if (places.length === 0) {
    dom.contentArea.classList.add('hidden');
    dom.statusText.textContent = `0 risultati trovati vicino a ${state.coords.displayName}.`;
    showMessage('Nessun luogo trovato con questi filtri. Prova ad aumentare il raggio di ricerca o cambiare categoria.');
    return;
  }

  hideMessage();
  dom.contentArea.classList.remove('hidden');
  if (!dom.contentArea.classList.contains('show-map')) {
    dom.contentArea.classList.add('show-list');
  }

  dom.statusText.textContent = `Trovati ${places.length} luoghi reali vicino a ${state.coords.displayName}`;

  // Aggiorna centro mappa
  const { lat, lon, displayName } = state.coords;
  if (state.centerMarker) state.map.removeLayer(state.centerMarker);

  state.centerMarker = L.circleMarker([lat, lon], {
    radius: 8,
    fillColor: '#dc2626',
    color: '#ffffff',
    weight: 2,
    fillOpacity: 0.9
  })
    .addTo(state.map)
    .bindPopup(`<strong>Punto di partenza:</strong><br>${escapeHtml(displayName)}`);

  const bounds = L.latLngBounds([[lat, lon]]);

  places.forEach((place) => {
    const distFormatted =
      place.distanceKm < 1
        ? `${Math.round(place.distanceKm * 1000)} m`
        : `${place.distanceKm.toFixed(1)} km`;

    const gmapsUrl = `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}`;

    // 1. Crea Card nella lista
    const card = document.createElement('article');
    card.className = 'poi-card';
    card.innerHTML = `
      <div class="poi-header">
        <h2 class="poi-title">${escapeHtml(place.name)}</h2>
        <span class="badge-distance">${distFormatted}</span>
      </div>
      <span class="poi-category">${escapeHtml(place.category)}</span>
      ${place.address ? `<p class="poi-address">📍 ${escapeHtml(place.address)}</p>` : ''}
      <div class="poi-actions">
        <a href="${gmapsUrl}" target="_blank" rel="noopener" class="poi-link maps">Apri in Google Maps ↗</a>
        ${place.website ? `<a href="${escapeHtml(place.website)}" target="_blank" rel="noopener" class="poi-link">Sito ufficiale ↗</a>` : ''}
        <button type="button" class="poi-link focus-map-btn">Vedi su mappa</button>
      </div>
    `;

    // 2. Crea Marker su Leaflet
    const marker = L.marker([place.lat, place.lon]).bindPopup(`
      <strong>${escapeHtml(place.name)}</strong><br>
      <small>${escapeHtml(place.category)} • ${distFormatted}</small><br>
      <a href="${gmapsUrl}" target="_blank" rel="noopener">Indicazioni stradali</a>
    `);

    marker.addTo(state.markersLayer);
    bounds.extend([place.lat, place.lon]);

    // Interazione card -> centra marker su mappa
    card.querySelector('.focus-map-btn').addEventListener('click', () => {
      if (window.innerWidth < 900) setMobileView('map');
      state.map.setView([place.lat, place.lon], 16);
      marker.openPopup();
    });

    dom.resultsList.appendChild(card);
  });

  state.map.fitBounds(bounds, { padding: [35, 35], maxZoom: 15 });
  setTimeout(() => state.map.invalidateSize(), 150);
}

// --- UTILITY UI ---
function showLoading(isLoading) {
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

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
