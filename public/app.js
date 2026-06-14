const trackForm = document.getElementById('track-form');
const trackList = document.getElementById('track-list');
const formMessage = document.getElementById('form-message');
const compareForm = document.getElementById('compare-form');
const compareResult = document.getElementById('compare-result');
const trackFileInput = document.getElementById('track-file');
const fileStatus = document.getElementById('file-status');
const loadTrackFileButton = document.getElementById('load-track-file');
const mapContainer = document.getElementById('map');
const playbackPlayBtn = document.getElementById('playback-play');
const playbackPauseBtn = document.getElementById('playback-pause');
const playbackStopBtn = document.getElementById('playback-stop');
const playbackStatus = document.getElementById('playback-status');
let map;
let mapLoaded = false;
let pendingTrackData = null;
const trackSourceId = 'track-data';
const playbackPathSourceId = 'playback-path';
const trackLineLayerId = 'track-line-layer';
const trackStartLayerId = 'track-start-layer';
const trackEndLayerId = 'track-end-layer';
const playbackPathLayerId = 'playback-path-layer';
let playbackMarker = null;
let playbackTimer = null;
let playbackIndex = 0;
let playbackPoints = [];
let playbackIsPlaying = false;
let currentTrackId = null;
const DEFAULT_MAP_STYLE = 'https://demotiles.maplibre.org/style.json';
const MAPBOX_ACCESS_TOKEN = window.MAPBOX_ACCESS_TOKEN || '';
const MAPBOX_STYLE = window.MAPBOX_STYLE || 'mapbox://styles/mapbox/satellite-streets-v11';
const EFFECTIVE_MAP_STYLE = MAPBOX_STYLE.startsWith('mapbox://') && MAPBOX_ACCESS_TOKEN ? MAPBOX_STYLE : DEFAULT_MAP_STYLE;

if (window.mapboxgl && MAPBOX_ACCESS_TOKEN) {
  window.mapboxgl.accessToken = MAPBOX_ACCESS_TOKEN;
}

function enablePlaybackControls(enabled, statusMessage = '') {
  playbackPlayBtn.disabled = !enabled;
  playbackPauseBtn.disabled = !enabled;
  playbackStopBtn.disabled = !enabled;
  if (statusMessage !== undefined && playbackStatus) {
    playbackStatus.textContent = statusMessage;
  }
}

function buildTrackDetails(track, points) {
  const pointCount = Array.isArray(points) ? points.length : 0;
  const startTime = track.start_time || 'N/A';
  const endTime = track.end_time || 'N/A';
  const distance = track.distance_meters != null ? `${track.distance_meters} m` : 'N/A';
  const description = track.description || 'No description available.';

  return `
    <div class="track-detail-card">
      <strong>${track.name || 'Untitled Track'} (ID: ${track.id})</strong>
      <p>${description}</p>
      <p><strong>Distance:</strong> ${distance}</p>
      <p><strong>Start:</strong> ${startTime}</p>
      <p><strong>End:</strong> ${endTime}</p>
      <p><strong>Points:</strong> ${pointCount}</p>
    </div>
  `;
}

function renderTrackDetailsBox(track, points) {
  const detailsBox = document.getElementById('track-details-box');
  if (!detailsBox) return;
  detailsBox.innerHTML = buildTrackDetails(track, points);
}

function setInputValue(id, value) {
  const element = document.getElementById(id);
  if (!element) return;
  element.value = value;
}

function populateTrackDetailsForm(track, points) {
  currentTrackId = track.id;
  setInputValue('track-name', track.name || '');
  setInputValue('track-start', track.start_time || '');
  setInputValue('track-end', track.end_time || '');
  setInputValue('track-distance', track.distance_meters ?? '');
  setInputValue('track-points', JSON.stringify(points, null, 2));
  formMessage.innerHTML = `<div class="message success">Loaded details for ${track.name} (#${track.id}).</div>`;
}

function clearTrackDetails() {
  currentTrackId = null;
  setInputValue('track-name', '');
  setInputValue('track-start', '');
  setInputValue('track-end', '');
  setInputValue('track-distance', '');
  setInputValue('track-points', '');
  const detailsBox = document.getElementById('track-details-box');
  if (detailsBox) {
    detailsBox.innerHTML = 'Select a track to view its details here.';
  }
}

function parseCsvPoints(text) {
  const lines = text.trim().split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) {
    throw new Error('CSV file must include a header row and at least one data row.');
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const latIndex = headers.findIndex((h) => ['latitude', 'lat'].includes(h));
  const lonIndex = headers.findIndex((h) => ['longitude', 'lon', 'lng'].includes(h));
  const timeIndex = headers.findIndex((h) => ['timestamp', 'time', 'datetime'].includes(h));

  if (latIndex === -1 || lonIndex === -1) {
    throw new Error('CSV file must contain latitude and longitude columns.');
  }

  return lines.slice(1).map((line) => {
    const values = line.split(',').map((value) => value.trim());
    return {
      latitude: parseFloat(values[latIndex]) || null,
      longitude: parseFloat(values[lonIndex]) || null,
      timestamp: timeIndex !== -1 ? values[timeIndex] || null : null,
    };
  }).filter((point) => point.latitude != null && point.longitude != null);
}

function parseGpxPoints(text) {
  const parser = new DOMParser();
  const xml = parser.parseFromString(text, 'application/xml');
  const trackPoints = Array.from(xml.getElementsByTagName('trkpt'));
  if (trackPoints.length === 0) {
    throw new Error('No track points found in GPX file.');
  }

  const getDescendantText = (parent, localName) => {
    if (!parent) return null;
    const nodes = parent.getElementsByTagName('*');
    for (const node of nodes) {
      if (node.localName === localName) {
        return node.textContent;
      }
    }
    return null;
  };

  const getChildElement = (parent, localName) => {
    if (!parent) return null;
    for (const child of parent.childNodes) {
      if (child.nodeType === 1 && child.localName === localName) {
        return child;
      }
    }
    return null;
  };

  return trackPoints.map((trkpt) => {
    const speedText = getDescendantText(trkpt, 'speed');
    const courseText = getDescendantText(trkpt, 'course') || getDescendantText(trkpt, 'heading');
    const extensions = getChildElement(trkpt, 'extensions');
    const windSpeedText = getDescendantText(extensions, 'windSpeed');
    const windDirectionText = getDescendantText(extensions, 'windDirection');

    return {
      latitude: parseFloat(trkpt.getAttribute('lat')),
      longitude: parseFloat(trkpt.getAttribute('lon')),
      timestamp: getDescendantText(trkpt, 'time') || null,
      speed: speedText != null ? parseFloat(speedText) : null,
      heading: courseText != null ? parseFloat(courseText) : null,
      wind_speed: windSpeedText != null ? parseFloat(windSpeedText) : null,
      wind_direction: windDirectionText != null ? parseFloat(windDirectionText) : null,
    };
  }).filter((point) => !Number.isNaN(point.latitude) && !Number.isNaN(point.longitude));
}

function parseKmlPoints(text) {
  const parser = new DOMParser();
  const xml = parser.parseFromString(text, 'application/xml');
  const coordinateElements = Array.from(xml.querySelectorAll('coordinates'));
  if (coordinateElements.length === 0) {
    throw new Error('No coordinates found in KML file.');
  }

  const points = [];
  coordinateElements.forEach((el) => {
    const coords = el.textContent.trim().split(/\s+/);
    coords.forEach((coordText) => {
      const [lon, lat] = coordText.split(',').map((v) => parseFloat(v));
      if (!Number.isNaN(lat) && !Number.isNaN(lon)) {
        points.push({ latitude: lat, longitude: lon, timestamp: null });
      }
    });
  });

  return points;
}

function parseGeoJsonPoints(text) {
  const data = JSON.parse(text);
  const extractPointsFromGeometry = (geometry) => {
    if (!geometry) return [];
    if (geometry.type === 'Point') {
      const [lon, lat] = geometry.coordinates;
      return [{ latitude: lat, longitude: lon, timestamp: null }];
    }
    if (geometry.type === 'LineString' || geometry.type === 'MultiPoint') {
      return geometry.coordinates.map(([lon, lat]) => ({ latitude: lat, longitude: lon, timestamp: null }));
    }
    if (geometry.type === 'MultiLineString') {
      return geometry.coordinates.flatMap((line) => line.map(([lon, lat]) => ({ latitude: lat, longitude: lon, timestamp: null })));
    }
    return [];
  };

  if (Array.isArray(data)) {
    return data.filter((item) => item && item.latitude != null && item.longitude != null);
  }

  if (data.track?.points) {
    return data.track.points;
  }

  if (data.points) {
    return data.points;
  }

  if (data.type === 'FeatureCollection') {
    return data.features.flatMap((feature) => extractPointsFromGeometry(feature.geometry));
  }

  if (data.type === 'Feature') {
    return extractPointsFromGeometry(data.geometry);
  }

  if (data.type && data.coordinates) {
    return extractPointsFromGeometry(data);
  }

  throw new Error('GeoJSON file does not contain valid point or line geometries.');
}

async function parseGpsFile(file) {
  const text = await file.text();
  const name = file.name.toLowerCase();
  if (name.endsWith('.gpx')) {
    return parseGpxPoints(text);
  }
  if (name.endsWith('.kml')) {
    return parseKmlPoints(text);
  }
  if (name.endsWith('.csv')) {
    return parseCsvPoints(text);
  }
  if (name.endsWith('.geojson') || name.endsWith('.json')) {
    return parseGeoJsonPoints(text);
  }
  throw new Error('Unsupported file type. Use GPX, KML, GeoJSON, JSON, or CSV.');
}

async function loadGpsFile() {
  const file = trackFileInput.files?.[0];
  if (!file) {
    fileStatus.textContent = 'Please select a GPS file to load.';
    return;
  }

  try {
    const points = await parseGpsFile(file);
    if (points.length === 0) {
      throw new Error('No valid GPS points were parsed from the file.');
    }

    document.getElementById('track-points').value = JSON.stringify(points, null, 2);
    if (!document.getElementById('track-name').value) {
      document.getElementById('track-name').value = file.name.replace(/\.[^/.]+$/, '');
    }
    fileStatus.textContent = `Loaded ${points.length} points from ${file.name}.`;
    renderMap([{ name: file.name, points }]);
  } catch (error) {
    fileStatus.textContent = `File load error: ${error.message}`;
  }
}

function getSpeedColor(speed) {
  const value = Number(speed);
  if (Number.isNaN(value)) {
    return '#6b7280'; // gray for unknown speed
  }

  const clamped = Math.max(0, Math.min(40, value));
  const ratio = clamped / 40;
  const red = Math.round(255 * ratio);
  const green = Math.round(200 * (1 - ratio));
  const blue = 40;
  return `rgb(${red}, ${green}, ${blue})`;
}

function formatPointTooltip(point) {
  const timeString = point.timestamp
    ? new Date(point.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    : 'N/A';
  const speedString = point.speed != null && point.speed !== '' ? `${Number(point.speed).toFixed(1)} m/s` : 'N/A';
  const headingString = point.heading != null && point.heading !== '' ? `${Number(point.heading).toFixed(0)}°` : 'N/A';

  return `Time: ${timeString}\nSpeed: ${speedString}\nHeading: ${headingString}`;
}

function findClosestTrackPoint(points, latlng) {
  let closest = null;
  let minDistance = Infinity;
  points.forEach((point) => {
    const distance = Math.pow(point.latlng[0] - latlng.lat, 2) + Math.pow(point.latlng[1] - latlng.lng, 2);
    if (distance < minDistance) {
      minDistance = distance;
      closest = point;
    }
  });
  return closest;
}

function initMap() {
  if (!MAPBOX_ACCESS_TOKEN) {
    console.error('Mapbox access token is missing. Set window.MAPBOX_ACCESS_TOKEN in index.html.');
  }
  if (window.mapboxgl) {
    window.mapboxgl.accessToken = MAPBOX_ACCESS_TOKEN;
  }

  if (map) {
    map.remove();
  }

  mapLoaded = false;
  map = new mapboxgl.Map({
    container: mapContainer,
    style: EFFECTIVE_MAP_STYLE,
    center: [0, 20],
    zoom: 2,
    projection: 'globe',
  });

  window.sailboatMap = map;
  let fallbackAttempted = false;

  map.on('error', (event) => {
    const err = event.error || event;
    const message = err && err.message ? err.message.toLowerCase() : '';
    const shouldFallback = !fallbackAttempted && EFFECTIVE_MAP_STYLE !== DEFAULT_MAP_STYLE && (
      message.includes('unauthorized') ||
      message.includes('token') ||
      message.includes('style') ||
      message.includes('failed to load')
    );
    if (shouldFallback) {
      fallbackAttempted = true;
      console.warn('Map style load failed, switching to fallback public style:', err);
      map.setStyle(DEFAULT_MAP_STYLE);
    }
  });

  map.on('load', () => {
    mapLoaded = true;

    map.addSource(trackSourceId, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    map.addLayer({
      id: trackLineLayerId,
      type: 'line',
      source: trackSourceId,
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: {
        'line-join': 'round',
        'line-cap': 'round',
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 4,
        'line-opacity': 0.9,
      },
    });

    map.addLayer({
      id: trackStartLayerId,
      type: 'circle',
      source: trackSourceId,
      filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'pointType'], 'start']],
      paint: {
        'circle-color': ['get', 'color'],
        'circle-radius': 6,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    });

    map.addLayer({
      id: trackEndLayerId,
      type: 'circle',
      source: trackSourceId,
      filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'pointType'], 'end']],
      paint: {
        'circle-color': '#ffffff',
        'circle-radius': 5,
        'circle-stroke-color': ['get', 'color'],
        'circle-stroke-width': 2,
      },
    });

    map.addSource(playbackPathSourceId, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    map.addLayer({
      id: playbackPathLayerId,
      type: 'line',
      source: playbackPathSourceId,
      layout: {
        'line-join': 'round',
        'line-cap': 'round',
      },
      paint: {
        'line-color': '#facc15',
        'line-width': 4,
        'line-opacity': 0.85,
      },
    });

    add3DMapLayers();
    if (pendingTrackData) {
      updateTrackSource(pendingTrackData);
    }
  });

  map.on('zoom', () => {
    if (playbackMarker) {
      refreshPlaybackMarkerAppearance();
    }
  });

  setTimeout(() => {
    if (map) {
      map.resize();
    }
  }, 100);
}

function add3DMapLayers() {
  if (!map.getSource('mapbox-dem')) {
    map.addSource('mapbox-dem', {
      type: 'raster-dem',
      url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
      tileSize: 512,
      maxzoom: 14,
    });
    map.setTerrain({ source: 'mapbox-dem', exaggeration: 1.25 });
  }

  if (!map.getLayer('sky')) {
    map.addLayer({
      id: 'sky',
      type: 'sky',
      paint: {
        'sky-type': 'atmosphere',
        'sky-atmosphere-sun': [0.0, 0.0],
        'sky-atmosphere-sun-intensity': 15,
      },
    });
  }

  const style = map.getStyle();
  const labelLayer = style.layers && style.layers.find((layer) => layer.type === 'symbol' && layer.layout && layer.layout['text-field']);
  const beforeLayer = labelLayer ? labelLayer.id : undefined;

  if (!map.getLayer('3d-buildings')) {
    map.addLayer({
      id: '3d-buildings',
      source: 'composite',
      'source-layer': 'building',
      filter: ['==', ['get', 'extrude'], 'true'],
      type: 'fill-extrusion',
      minzoom: 15,
      paint: {
        'fill-extrusion-color': '#aaa',
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': ['get', 'min_height'],
        'fill-extrusion-opacity': 0.6,
      },
    }, beforeLayer);
  }
}

function updateTrackSource(data) {
  if (!mapLoaded || !map.getSource(trackSourceId)) {
    pendingTrackData = data;
    return;
  }
  pendingTrackData = null;
  map.getSource(trackSourceId).setData(data);
}

function getTrackHeading(point, nextPoint) {
  const heading = point.heading != null && !Number.isNaN(Number(point.heading))
    ? Number(point.heading)
    : null;

  if (heading != null) {
    return heading;
  }

  if (nextPoint && point.latitude != null && point.longitude != null && nextPoint.latitude != null && nextPoint.longitude != null) {
    const lat1 = Number(point.latitude);
    const lon1 = Number(point.longitude);
    const lat2 = Number(nextPoint.latitude);
    const lon2 = Number(nextPoint.longitude);
    const y = lon2 - lon1;
    const x = lat2 - lat1;
    const bearing = Math.atan2(y, x) * (180 / Math.PI);
    return (bearing + 360) % 360;
  }

  return 0;
}

function getPlaybackMarkerScale() {
  if (!map) {
    return 1.0;
  }
  const zoom = map.getZoom();
  return Math.max(0.95, Math.min(1.5, 0.85 + zoom * 0.06));
}

function createPlaybackMarker(point, rotation) {
  const scale = getPlaybackMarkerScale();
  const markerEl = document.createElement('div');
  markerEl.className = 'playback-marker-icon';
  markerEl.style.width = '48px';
  markerEl.style.height = '48px';
  markerEl.style.display = 'flex';
  markerEl.style.alignItems = 'center';
  markerEl.style.justifyContent = 'center';
  markerEl.style.transform = `rotate(${rotation}deg) scale(${scale})`;
  markerEl.style.transformOrigin = 'center center';
  markerEl.style.filter = 'drop-shadow(0 6px 10px rgba(0, 0, 0, 0.24))';
  const img = document.createElement('img');
  img.src = 'sailboat-icon.svg';
  img.alt = 'Sailboat';
  img.style.width = '100%';
  img.style.height = '100%';
  img.style.display = 'block';
  img.style.pointerEvents = 'none';
  markerEl.appendChild(img);
  return new mapboxgl.Marker(markerEl, { anchor: 'bottom' }).setLngLat([Number(point.longitude), Number(point.latitude)]);
}

function refreshPlaybackMarkerAppearance() {
  if (!playbackMarker) return;
  const element = playbackMarker.getElement();
  if (!element) return;
  const rotation = Number(element.dataset.rotation || 0);
  const scale = getPlaybackMarkerScale();
  element.style.transform = `rotate(${rotation}deg) scale(${scale})`;
}

function updatePlaybackMarker(point, nextPoint) {
  if (!map || !point) return;
  const rotation = getTrackHeading(point, nextPoint);

  if (!playbackMarker) {
    playbackMarker = createPlaybackMarker(point, rotation);
    const element = playbackMarker.getElement();
    if (element) {
      element.dataset.rotation = String(rotation);
    }
    playbackMarker.addTo(map);
  } else {
    playbackMarker.setLngLat([Number(point.longitude), Number(point.latitude)]);
    const element = playbackMarker.getElement();
    if (element) {
      const scale = getPlaybackMarkerScale();
      element.style.transform = `rotate(${rotation}deg) scale(${scale})`;
      element.dataset.rotation = String(rotation);
    }
  }
}

function resetPlayback() {
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
  playbackIsPlaying = false;
  playbackIndex = 0;
  playbackPoints = [];
  if (playbackMarker) {
    playbackMarker.remove();
    playbackMarker = null;
  }
  if (mapLoaded && map.getSource(playbackPathSourceId)) {
    map.getSource(playbackPathSourceId).setData({ type: 'FeatureCollection', features: [] });
  }
  enablePlaybackControls(false, 'Select a track to enable playback.');
}

function updatePlaybackPath(index) {
  if (!mapLoaded || playbackPoints.length === 0) return;
  const pathPoints = playbackPoints.slice(0, Math.max(1, index + 1)).map((point) => [Number(point.longitude), Number(point.latitude)]);
  const geojson = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: pathPoints,
        },
      },
    ],
  };
  if (map.getSource(playbackPathSourceId)) {
    map.getSource(playbackPathSourceId).setData(geojson);
  }
}

function startPlayback() {
  if (playbackPoints.length === 0 || playbackIsPlaying) return;

  playbackIsPlaying = true;
  enablePlaybackControls(true, 'Playing track...');
  playbackTimer = setInterval(() => {
    if (playbackIndex >= playbackPoints.length) {
      stopPlayback();
      return;
    }

    const point = playbackPoints[playbackIndex];
    const nextPoint = playbackPoints[playbackIndex + 1] || null;
    updatePlaybackMarker(point, nextPoint);
    updatePlaybackPath(playbackIndex);
    if (point.latitude != null && point.longitude != null) {
      map.easeTo({ center: [Number(point.longitude), Number(point.latitude)], duration: 800 });
    }
    playbackIndex += 1;
  }, 500);
}

function pausePlayback() {
  if (!playbackIsPlaying) return;
  playbackIsPlaying = false;
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
  enablePlaybackControls(true, 'Playback paused.');
}

function stopPlayback() {
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
  playbackIsPlaying = false;
  playbackIndex = 0;
  if (playbackMarker) {
    playbackMarker.remove();
    playbackMarker = null;
  }
  enablePlaybackControls(true, 'Playback stopped.');
}

function setPlaybackTrack(points) {
  const validPlayPoints = points
    .filter((point) => point.latitude != null && point.longitude != null)
    .map((point) => ({
      latitude: Number(point.latitude),
      longitude: Number(point.longitude),
      timestamp: point.timestamp || null,
      speed: point.speed != null ? Number(point.speed) : null,
      heading: point.heading != null ? Number(point.heading) : null,
    }));

  playbackPoints = validPlayPoints;
  playbackIndex = 0;
  if (playbackPoints.length > 0) {
    enablePlaybackControls(true, 'Ready to play track.');
    updatePlaybackMarker(playbackPoints[0]);
    if (mapLoaded && map.getSource(playbackPathSourceId)) {
      map.getSource(playbackPathSourceId).setData({ type: 'FeatureCollection', features: [] });
    }
  } else {
    enablePlaybackControls(false, 'No valid points available for playback.');
  }
}

function renderMap(tracks) {
  if (!map) {
    initMap();
  }

  const bounds = new mapboxgl.LngLatBounds();
  const colors = ['#007bff', '#dc2626', '#0f9d58', '#f59e0b'];
  const features = [];

  tracks.forEach((track, index) => {
    const validPoints = track.points
      .filter((point) => point.latitude != null && point.longitude != null)
      .map((point) => ({
        longitude: Number(point.longitude),
        latitude: Number(point.latitude),
        speed: point.speed != null ? Number(point.speed) : null,
        heading: point.heading != null ? Number(point.heading) : null,
        timestamp: point.timestamp || null,
      }))
      .filter((point) => !Number.isNaN(point.latitude) && !Number.isNaN(point.longitude));

    if (validPoints.length === 0) {
      return;
    }

    const color = colors[index % colors.length];
    const coordinates = validPoints.map((point) => [point.longitude, point.latitude]);

    if (coordinates.length > 0) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates },
        properties: { color, name: track.name, trackId: track.id },
      });
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: coordinates[0] },
        properties: { pointType: 'start', color, name: track.name, trackId: track.id },
      });
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: coordinates[coordinates.length - 1] },
        properties: { pointType: 'end', color, name: track.name, trackId: track.id },
      });
      coordinates.forEach((coord) => bounds.extend(coord));
    }

    if (tracks.length === 1) {
      setPlaybackTrack(validPoints);
    }
  });

  updateTrackSource({ type: 'FeatureCollection', features });

  if (!bounds.isEmpty()) {
    const ne = bounds.getNorthEast();
    const sw = bounds.getSouthWest();
    const isSinglePoint = ne.lng === sw.lng && ne.lat === sw.lat;
    if (isSinglePoint) {
      map.jumpTo({ center: bounds.getCenter(), zoom: 13 });
    } else {
      map.fitBounds(bounds, { padding: 40, maxZoom: 15 });
    }
  }
}

function buildCompareDetails(track, otherTrack, points) {
  const trackA = points.filter((p) => p.track_id === track.id);
  const trackB = points.filter((p) => p.track_id === otherTrack.id);
  return `
    <div class="track-card">
      <strong>Compare Tracks</strong>
      <p>${track.name} (#${track.id}) vs ${otherTrack.name} (#${otherTrack.id})</p>
      <p>${trackA.length} points in first track</p>
      <p>${trackB.length} points in second track</p>
      <pre>${JSON.stringify(points.slice(0, 20), null, 2)}${points.length > 20 ? '\n...more points...' : ''}</pre>
    </div>
  `;
}

async function fetchTracks() {
  const response = await fetch('/api/tracks');
  const tracks = await response.json();
  trackList.innerHTML = '';
  if (tracks.length === 0) {
    trackList.innerHTML = '<p>No tracks recorded yet.</p>';
    return;
  }

  tracks.forEach((track) => {
    const card = document.createElement('div');
    card.className = 'track-card';
    card.innerHTML = `
      <strong>${track.name} (ID: ${track.id})</strong>
      <p>${track.description || 'No description'}</p>
      <p>Distance: ${track.distance_meters ?? 'N/A'} m</p>
      <p>Start: ${track.start_time || 'N/A'}</p>
      <p>End: ${track.end_time || 'N/A'}</p>
      <div class="track-card-actions">
        <button data-id="${track.id}" class="view-track">View Details</button>
        <button data-id="${track.id}" class="delete-track">Delete</button>
      </div>
    `;
    trackList.appendChild(card);
  });
}

trackList.addEventListener('click', async (event) => {
  const target = event.target;
  const button = target instanceof Element ? target.closest('button') : null;
  if (!button || !trackList.contains(button)) return;

  if (button.matches('.delete-track')) {
    await deleteTrack(button.dataset.id);
    return;
  }

  if (!button.matches('.view-track')) return;
  const id = button.dataset.id;
  const response = await fetch(`/api/tracks/${id}`);
  const data = await response.json();
  if (response.ok) {
    renderTrackDetailsBox(data.track, data.points);
    compareResult.innerHTML = '';
    populateTrackDetailsForm(data.track, data.points);
    renderMap([{ name: data.track.name, points: data.points }]);
    setPlaybackTrack(data.points);
  } else {
    compareResult.innerHTML = `<div class="message error">${data.error || 'Unable to load track details.'}</div>`;
  }
});

async function deleteTrack(trackId) {
  if (!trackId || Number.isNaN(Number(trackId))) {
    compareResult.innerHTML = '<div class="message error">Invalid track ID for deletion.</div>';
    return;
  }

  if (!confirm('Delete this track? This cannot be undone.')) {
    return;
  }

  const response = await fetch(`/api/tracks/${trackId}`, {
    method: 'DELETE',
  });

  if (response.ok || response.status === 204) {
    compareResult.innerHTML = '<div class="message success">Track deleted successfully.</div>';
    clearTrackDetails();
    renderMap([]);
    await fetchTracks();
    return;
  }

  let errorMessage = 'Unable to delete track.';
  try {
    const data = await response.json();
    errorMessage = data.error || errorMessage;
  } catch (err) {
    errorMessage = `${errorMessage} (${err.message})`;
  }
  compareResult.innerHTML = `<div class="message error">${errorMessage}</div>`;
}

trackForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  formMessage.textContent = '';
  const name = document.getElementById('track-name').value.trim();
  const descriptionElement = document.getElementById('track-description');
  const description = descriptionElement ? descriptionElement.value.trim() : null;
  const start_time = document.getElementById('track-start').value;
  const end_time = document.getElementById('track-end').value;
  const distance_meters = parseFloat(document.getElementById('track-distance').value) || null;
  const pointsText = document.getElementById('track-points').value.trim();

  let points;
  try {
    points = JSON.parse(pointsText);
    if (!Array.isArray(points) || points.length === 0) {
      throw new Error('Points must be a non-empty array');
    }
  } catch (error) {
    formMessage.innerHTML = `<div class="message error">Invalid points JSON: ${error.message}</div>`;
    return;
  }

  const response = await fetch('/api/tracks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description, start_time, end_time, distance_meters, points })
  });
  const data = await response.json();

  if (response.ok) {
    formMessage.innerHTML = '<div class="message success">Track saved successfully.</div>';
    trackForm.reset();
    currentTrackId = null;
    fetchTracks();
  } else {
    formMessage.innerHTML = `<div class="message error">${data.error || 'Unable to save track.'}</div>`;
  }
});

compareForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const track1 = document.getElementById('compare-track-1').value;
  const track2 = document.getElementById('compare-track-2').value;
  const response = await fetch(`/api/tracks/${track1}/compare/${track2}`);
  const data = await response.json();

  if (response.ok) {
    compareResult.innerHTML = buildCompareDetails(data.track, data.otherTrack, data.points);
    const pointsA = data.points.filter((p) => p.track_id === data.track.id);
    const pointsB = data.points.filter((p) => p.track_id === data.otherTrack.id);
    renderMap([
      { name: data.track.name, points: pointsA },
      { name: data.otherTrack.name, points: pointsB }
    ]);
  } else {
    compareResult.innerHTML = `<div class="message error">${data.error || 'Unable to compare tracks.'}</div>`;
  }
});

loadTrackFileButton.addEventListener('click', loadGpsFile);
trackFileInput.addEventListener('change', () => {
  fileStatus.textContent = 'Ready to load the selected GPS file.';
});
playbackPlayBtn.addEventListener('click', startPlayback);
playbackPauseBtn.addEventListener('click', pausePlayback);
playbackStopBtn.addEventListener('click', stopPlayback);

initMap();
enablePlaybackControls(false);
fetchTracks();
