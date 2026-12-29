// Shared Google Maps module for Veloce.
// Used by Ride Mode, Pending Deliveries, and Nearby Help.
// Loads the Google Maps JavaScript API only once per page load.
// Server keys never reach the browser; routes/places/geocode go through /api/maps/*.
// Google place results are never persisted to storage.

let configPromise = null;
let mapsLoadPromise = null;

async function fetchJson(url, opts = {}, timeoutMs = 8000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal, cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('json')) return null;
    const data = await res.json();
    return res.ok ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function getMapsConfig() {
  if (!configPromise) {
    configPromise = fetchJson('./api/config', {}, 5000).then((cfg) => {
      if (!cfg) {
        configPromise = null; // allow retry on next attempt if offline just now
        return { mapsBrowserKey: null, googleRoutes: false };
      }
      return {
        mapsBrowserKey: typeof cfg.mapsBrowserKey === 'string' && cfg.mapsBrowserKey.trim()
          ? cfg.mapsBrowserKey.trim()
          : null,
        googleRoutes: cfg.googleRoutes === true,
      };
    });
  }
  return configPromise;
}

export async function hasGoogleMaps() {
  const cfg = await getMapsConfig();
  return Boolean(cfg.mapsBrowserKey);
}

export async function hasGoogleRoutes() {
  const cfg = await getMapsConfig();
  return Boolean(cfg.mapsBrowserKey && cfg.googleRoutes);
}

// Loads Google Maps JavaScript API exactly once. Resolves to window.google.maps or null.
export function loadGoogleMaps() {
  if (globalThis.google?.maps?.Map) return Promise.resolve(globalThis.google.maps);
  if (mapsLoadPromise) return mapsLoadPromise;

  mapsLoadPromise = (async () => {
    const cfg = await getMapsConfig();
    if (!cfg.mapsBrowserKey) {
      mapsLoadPromise = null;
      return null;
    }

    return new Promise((resolve) => {
      const existing = document.querySelector('script[data-veloce-gmaps="1"]');
      if (existing) {
        existing.addEventListener('load', () => resolve(globalThis.google?.maps || null), { once: true });
        existing.addEventListener('error', () => { mapsLoadPromise = null; resolve(null); }, { once: true });
        return;
      }

      const script = document.createElement('script');
      script.dataset.veloceGmaps = '1';
      script.async = true;
      script.defer = true;
      // Override document-level no-referrer so HTTP-referrer-restricted browser keys work on localhost / HTTPS
      script.referrerPolicy = 'strict-origin-when-cross-origin';
      const params = new URLSearchParams({
        key: cfg.mapsBrowserKey,
        v: 'weekly',
        region: 'IN',
      });
      script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
      globalThis.gm_authFailure = () => {
        console.warn('[Veloce Maps] Google Maps auth failed. Check GOOGLE_MAPS_BROWSER_KEY restrictions and enabled APIs.');
      };
      script.onload = () => resolve(globalThis.google?.maps || null);
      script.onerror = () => {
        console.warn('[Veloce Maps] Failed to load Google Maps JavaScript API.');
        mapsLoadPromise = null;
        resolve(null);
      };
      document.head.append(script);
    });
  })();

  return mapsLoadPromise;
}

// Decode a Google encoded polyline string into [{ lat, lng }, ...].
export function decodePolyline(encoded) {
  if (!encoded || typeof encoded !== 'string') return [];
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

export function googleMapsDirUrl(dest, mode = 'two-wheeler') {
  const destination = typeof dest === 'string'
    ? dest
    : (dest?.lat != null && (dest?.lon != null || dest?.lng != null)
      ? `${dest.lat},${dest.lng ?? dest.lon}`
      : dest?.address || dest?.place || '');
  const params = new URLSearchParams({
    api: '1',
    destination,
    travelmode: mode,
  });
  return `https://www.google.com/maps/dir/?${params}`;
}

export async function fetchGoogleRoute({ origin, destination, intermediates = [], lang = 'en-IN' }) {
  if (!(await hasGoogleRoutes())) return null;
  const data = await fetchJson('./api/maps/route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ origin, destination, intermediates, lang }),
  }, 9000);
  if (!data?.ok || data.source !== 'google') return null;
  return data;
}

export async function fetchGoogleNearby(kind, here, { radiusMeters = 5000, lang = 'en-IN' } = {}) {
  if (!(await hasGoogleRoutes())) return null;
  const data = await fetchJson('./api/maps/nearby', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, lat: here.lat, lng: here.lon ?? here.lng, radiusMeters, lang }),
  }, 9000);
  if (!data?.ok || data.source !== 'google' || !Array.isArray(data.places)) return null;
  return { source: 'google', places: data.places };
}

export async function fetchGoogleGeocode(query, here = null, lang = 'en-IN') {
  if (!(await hasGoogleRoutes())) return null;
  const data = await fetchJson('./api/maps/geocode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      here: here ? { lat: here.lat, lng: here.lon ?? here.lng } : null,
      lang,
    }),
  }, 9000);
  if (!data || data.reason === 'no_key' || data.reason === 'error' || data.reason === 'busy') return null;
  if (!data.ok && data.reason === 'not_found') return { source: 'google', ok: false, notFound: true, matches: [], unclear: true };
  if (!data.ok || data.source !== 'google') return null;
  return { source: 'google', ok: true, unclear: Boolean(data.unclear), matches: data.matches || [] };
}

const DARK_MAP_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#0e0b09' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0e0b09' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#cfc0b0' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2b221c' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#6e3a12' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#101820' }] },
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
];

// Creates a shared Google Map inside `container`. Returns null if Google Maps JS is unavailable.
export async function createMapView(container, { center = { lat: 12.9716, lng: 77.5946 }, zoom = 14 } = {}) {
  const gmaps = await loadGoogleMaps();
  if (!gmaps || !container || !container.isConnected) return null;

  const map = new gmaps.Map(container, {
    center: { lat: center.lat, lng: center.lng ?? center.lon },
    zoom,
    disableDefaultUI: true,
    zoomControl: true,
    gestureHandling: 'greedy',
    styles: DARK_MAP_STYLE,
  });

  let userMarker = null;
  let stopMarkers = [];
  let placeMarkers = [];
  let routeLine = null;
  let infoWindow = new gmaps.InfoWindow();

  function toLatLng(p) {
    return { lat: Number(p.lat), lng: Number(p.lng ?? p.lon) };
  }

  function clearMarkers(arr) {
    arr.forEach((m) => m.setMap(null));
    return [];
  }

  function fitToPoints(points = []) {
    const valid = points.filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng ?? p.lon)));
    if (!valid.length) return;
    if (valid.length === 1) {
      map.setCenter(toLatLng(valid[0]));
      map.setZoom(15);
      return;
    }
    const bounds = new gmaps.LatLngBounds();
    valid.forEach((p) => bounds.extend(toLatLng(p)));
    map.fitBounds(bounds, 36);
  }

  function setUserPosition(pos, { pan = false } = {}) {
    if (!pos || !Number.isFinite(Number(pos.lat))) return;
    const ll = toLatLng(pos);
    if (!userMarker) {
      userMarker = new gmaps.Marker({
        map,
        position: ll,
        title: 'You',
        zIndex: 999,
        icon: {
          path: gmaps.SymbolPath.CIRCLE,
          scale: 7,
          fillColor: '#4a90ff',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2.5,
        },
      });
    } else {
      userMarker.setPosition(ll);
    }
    if (pan) map.panTo(ll);
  }

  function setStops(stops = [], { numbered = true } = {}) {
    stopMarkers = clearMarkers(stopMarkers);
    stops.forEach((s, i) => {
      if (s?.lat == null || (s?.lng == null && s?.lon == null)) return;
      const m = new gmaps.Marker({
        map,
        position: toLatLng(s),
        title: s.name || s.place || `Stop ${i + 1}`,
        label: numbered ? { text: String(i + 1), color: '#1c1205', fontWeight: '700', fontSize: '12px' } : undefined,
        icon: {
          path: gmaps.SymbolPath.CIRCLE,
          scale: 12,
          fillColor: '#f6ad2f',
          fillOpacity: 1,
          strokeColor: '#1a1206',
          strokeWeight: 2,
        },
      });
      stopMarkers.push(m);
    });
  }

  function setPlaces(places = [], { onSelect } = {}) {
    placeMarkers = clearMarkers(placeMarkers);
    places.forEach((p, i) => {
      if (p?.lat == null || (p?.lng == null && p?.lon == null)) return;
      const m = new gmaps.Marker({
        map,
        position: toLatLng(p),
        title: p.name || `Place ${i + 1}`,
        label: { text: String(i + 1), color: '#1c1205', fontWeight: '700', fontSize: '11px' },
        icon: {
          path: gmaps.SymbolPath.CIRCLE,
          scale: 11,
          fillColor: i === 0 ? '#f6ad2f' : '#f8ebe1',
          fillOpacity: 1,
          strokeColor: '#1a1206',
          strokeWeight: 2,
        },
      });
      m.addListener('click', () => {
        const text = document.createElement('div');
        text.style.color = '#1a1206';
        text.style.fontWeight = '700';
        text.textContent = p.name || '';
        infoWindow.setContent(text);
        infoWindow.open({ map, anchor: m });
        if (onSelect) onSelect(p, i);
      });
      placeMarkers.push(m);
    });
  }

  function setPolyline(encodedOrPath) {
    if (routeLine) {
      routeLine.setMap(null);
      routeLine = null;
    }
    const path = typeof encodedOrPath === 'string'
      ? decodePolyline(encodedOrPath)
      : (Array.isArray(encodedOrPath) ? encodedOrPath.map(toLatLng) : []);
    if (!path.length) return;
    routeLine = new gmaps.Polyline({
      map,
      path,
      geodesic: true,
      strokeColor: '#f6ad2f',
      strokeOpacity: 0.95,
      strokeWeight: 5,
    });
  }

  function clear() {
    stopMarkers = clearMarkers(stopMarkers);
    placeMarkers = clearMarkers(placeMarkers);
    if (routeLine) { routeLine.setMap(null); routeLine = null; }
  }

  function destroy() {
    clear();
    if (userMarker) { userMarker.setMap(null); userMarker = null; }
    infoWindow.close();
    if (container) container.innerHTML = '';
  }

  return {
    source: 'google',
    map,
    setUserPosition,
    setStops,
    setPlaces,
    setPolyline,
    fitToPoints,
    clear,
    destroy,
  };
}
