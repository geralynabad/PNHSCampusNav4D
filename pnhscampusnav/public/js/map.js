import * as maplibregl from "/vendor/maplibre/maplibre-gl.mjs";
import { CAMPUS_CENTER, DEFAULT_VIEW, MAP_STYLE_URL } from "/js/campus-config.js";
import { configBounds, boundsOf, boundaryLatLngs, applyBoundary } from "/js/campus-boundary.js";
import { planRoute, walkMinutes } from "/js/routing.js";
import { initLegend } from "/js/legend.js";
import { attachCompassControl } from "/js/compass-control.js";

const token = localStorage.getItem("pnhs_token");
const userRaw = localStorage.getItem("pnhs_user");
const user = userRaw ? JSON.parse(userRaw) : null;
const isGuest = !user;

const roleChip = document.getElementById("roleChip");
const userLabel = document.getElementById("userLabel");
const logoutBtn = document.getElementById("logoutBtn");
const signInLink = document.getElementById("signInLink");
const trackSection = document.getElementById("trackSection");

if (isGuest) {
  roleChip.textContent = "Guest";
  document.getElementById("mobileRoleChip").textContent = "Guest";
  userLabel.textContent = "Viewing as guest";
  signInLink.classList.remove("hidden-form");
} else {
  roleChip.textContent = user.role;
  roleChip.classList.toggle("admin", user.role === "admin");
  const mobileRoleChip = document.getElementById("mobileRoleChip");
  mobileRoleChip.textContent = user.role;
  mobileRoleChip.classList.toggle("admin", user.role === "admin");
  userLabel.textContent = user.full_name;
  logoutBtn.classList.remove("hidden-form");
  initLogoutConfirmation(logoutBtn, () => {
    localStorage.removeItem("pnhs_token");
    localStorage.removeItem("pnhs_user");
    window.location.href = "/index.html";
  });
}

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[m]));
}

// ---------- Campus-only map setup ----------
// The map is deliberately locked to just the Palo National High School
// grounds — maxBounds stops panning away from campus, minZoom/maxZoom stop
// zooming out to the wider world or in past street level.

const map = new maplibregl.Map({
  container: "map",
  style: MAP_STYLE_URL,
  center: [CAMPUS_CENTER.lng, CAMPUS_CENTER.lat],
  zoom: DEFAULT_VIEW.zoom,
  pitch: DEFAULT_VIEW.pitch,
  bearing: DEFAULT_VIEW.bearing,
  maxBounds: configBounds(),
  minZoom: 15.5,
  maxZoom: 21,
  attributionControl: { compact: true },
});
attachCompassControl(map);
map.dragPan.enable();
map.scrollZoom.enable();
map.touchZoomRotate.enable();

const sidebarToggle = document.getElementById("sidebarToggle");
const shell = document.querySelector(".app-shell");
const savedSidebarState = localStorage.getItem("pnhs_map_sidebar");

function setSidebarCollapsed(collapsed) {
  shell.classList.toggle("sidebar-collapsed", collapsed);
  sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
  sidebarToggle.setAttribute("aria-label", collapsed ? "Expand map panel" : "Collapse map panel");
  sidebarToggle.title = collapsed ? "Expand map panel" : "Collapse map panel";
  const mobile = window.innerWidth <= 760;
  sidebarToggle.querySelector("span").innerHTML = mobile
    ? (collapsed ? "&#x25BC;" : "&#x25B2;")
    : (collapsed ? "&#x203A;" : "&#x2039;");
  localStorage.setItem("pnhs_map_sidebar", collapsed ? "collapsed" : "expanded");
  window.requestAnimationFrame(() => map.resize());
}

setSidebarCollapsed(savedSidebarState === "collapsed" && window.innerWidth > 760);

shell.addEventListener("transitionend", (event) => {
  if (event.target === shell &&
      ["grid-template-columns", "grid-template-rows"].includes(event.propertyName)) {
    map.resize();
  }
});

sidebarToggle.addEventListener("click", () => {
  setSidebarCollapsed(!shell.classList.contains("sidebar-collapsed"));
});

window.addEventListener("resize", () => map.resize());
if ("ResizeObserver" in window) {
  const mapResizeObserver = new ResizeObserver(() => map.resize());
  mapResizeObserver.observe(document.querySelector(".map-wrap"));
}

// ---------- Tilt / rotate controls (the "3D street view" camera) ----------
document.getElementById("zoomIn").addEventListener("click", () => map.zoomIn({ duration: 250 }));
document.getElementById("zoomOut").addEventListener("click", () => map.zoomOut({ duration: 250 }));
document.getElementById("tiltUp").addEventListener("click", () => map.easeTo({ pitch: Math.min(map.getPitch() + 12, 75), duration: 300 }));
document.getElementById("tiltDown").addEventListener("click", () => map.easeTo({ pitch: Math.max(map.getPitch() - 12, 0), duration: 300 }));
document.getElementById("rotateLeft").addEventListener("click", () => map.easeTo({ bearing: map.getBearing() - 30, duration: 300 }));
document.getElementById("rotateRight").addEventListener("click", () => map.easeTo({ bearing: map.getBearing() + 30, duration: 300 }));
let homeBounds = null; // set once the school boundary has loaded
let currentBoundary = null;

function goHome(duration) {
  if (homeBounds) map.fitBounds(homeBounds, { padding: 60, pitch: DEFAULT_VIEW.pitch, bearing: DEFAULT_VIEW.bearing, duration });
  else map.easeTo({ center: [CAMPUS_CENTER.lng, CAMPUS_CENTER.lat], ...DEFAULT_VIEW, duration });
}

function setCampusRouteBounds(route) {
  const boundaryPoints = boundaryLatLngs(currentBoundary) || [];
  if (route && route.passesMainGate) {
    const routePoints = route.coords.map(([lng, lat]) => [lat, lng]);
    map.setMaxBounds(boundsOf([...boundaryPoints, ...routePoints], 100));
    return;
  }
  map.setMaxBounds(boundaryPoints.length >= 3 ? boundsOf(boundaryPoints, 100) : configBounds());
}

document.getElementById("resetView").addEventListener("click", () => goHome(500));

function loadBoundary(data) {
  currentBoundary = data.boundary;
  homeBounds = applyBoundary(map, currentBoundary);
  if (homeBounds) goHome(0);
}

// ---------- 3D campus buildings (flat extruded blocks, no texture) ----------
function footprintToGeoJSON(buildings) {
  return {
    type: "FeatureCollection",
    features: buildings
      .filter((b) => Array.isArray(b.footprint) && b.footprint.length >= 3)
      .map((b) => ({
        type: "Feature",
        properties: { id: b.id, name: b.name, height: b.height_m || 9 },
        geometry: {
          type: "Polygon",
          coordinates: [b.footprint.map(([lat, lng]) => [lng, lat])],
        },
      })),
  };
}

function loadBuildingShapes(data) {
  allBuildings = data.buildings;
  const geojson = footprintToGeoJSON(allBuildings);
  const src = map.getSource("campus-buildings");
  if (src) {
    src.setData(geojson);
  } else {
    map.addSource("campus-buildings", { type: "geojson", data: geojson });
    map.addLayer({
      id: "campus-buildings-3d",
      type: "fill-extrusion",
      source: "campus-buildings",
      paint: {
        "fill-extrusion-color": "#2b6138",
        "fill-extrusion-height": ["get", "height"],
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.92,
      },
    });
  }
}

// ---------- Room markers ----------
const roomMarkers = new Map();
const locationMarkers = new Map();
const routePlaces = new Map();
let selectedRouteStart = "current";
let selectedRouteDestination = "";
let allRooms = [];
let allLocations = [];
let allBuildings = [];
let mainGate = null;
let mainGateMarker = null;
let selfMarker = null;
let startRouteMarker = null;

function makeEl(className, inner) {
  const el = document.createElement("div");
  el.className = className;
  if (inner) el.innerHTML = inner;
  return el;
}

function loadRooms(data) {
  allRooms = data.classrooms;
  roomMarkers.forEach(({ marker }) => marker.remove());
  roomMarkers.clear();
  allRooms.forEach((c) => {
    const key = `room:${c.id}`;
    const place = { ...c, kind: "classroom", key, label: c.name || `Room ${c.room_number}` };
    routePlaces.set(key, place);
    const marker = createPlaceMarker(place, "mk mk-room");
    roomMarkers.set(c.id, { marker, data: c });
  });
  updateRoutePlaceOptions();
}

function placeDescription(place) {
  if (place.kind === "gate") return "Main Gate";
  if (place.kind === "classroom") {
    return `${place.building_name || "Building"} · Room ${place.room_number}${place.floor ? " · " + place.floor : ""}`;
  }
  return place.location_type === "entrance"
    ? `${place.building_name || "Building"} · Building entrance`
    : place.building_name || "Campus location";
}

function createPlaceMarker(place, markerClass) {
  const marker = new maplibregl.Marker({ element: makeEl(markerClass), anchor: "center" })
    .setLngLat([place.lng, place.lat])
    .setPopup(new maplibregl.Popup({ offset: 14, closeButton: false }).setHTML(
      `<div class="popup-room">${escapeHtml(place.label)}</div>
       <div class="popup-building">${escapeHtml(placeDescription(place))}</div>
       <div class="popup-actions">
         <button type="button" class="popup-nav js-set-route-start" data-key="${escapeHtml(place.key)}">Set as start</button>
         <button type="button" class="popup-nav js-set-route-destination" data-key="${escapeHtml(place.key)}">Navigate here</button>
       </div>`
    ))
    .addTo(map);
  return marker;
}

function loadLocations(data) {
  allLocations = data.locations;
  locationMarkers.forEach(({ marker }) => marker.remove());
  locationMarkers.clear();
  allLocations.forEach((location) => {
    const key = `location:${location.id}`;
    const place = {
      ...location,
      kind: "location",
      key,
      building_id: location.route_building_id || location.building_id,
      label: location.name,
    };
    routePlaces.set(key, place);
    const marker = createPlaceMarker(place, location.location_type === "entrance" ? "mk mk-entrance" : "mk mk-location");
    locationMarkers.set(location.id, { marker, data: place });
  });
  updateRoutePlaceOptions();
}

function updateRoutePlaceOptions() {
  const startSelect = document.getElementById("routeStart");
  const destinationSelect = document.getElementById("routeDestination");
  if (!startSelect || !destinationSelect) return;
  const startValue = startSelect.value;
  const destinationValue = destinationSelect.value;
  const options = Array.from(routePlaces.values()).map((place) =>
    `<option value="${escapeHtml(place.key)}">${escapeHtml(place.label)} · ${escapeHtml(placeDescription(place))}</option>`
  ).join("");
  startSelect.innerHTML = '<option value="current">My current location</option>' + options;
  destinationSelect.innerHTML = '<option value="">Choose a destination</option>' + options;
  if (routePlaces.has(startValue)) startSelect.value = startValue;
  if (routePlaces.has(destinationValue)) destinationSelect.value = destinationValue;
}

function loadMainGate(data) {
  mainGate = data.mainGate;
  if (mainGateMarker) { mainGateMarker.remove(); mainGateMarker = null; }
  routePlaces.delete("gate:main");
  if (mainGate) {
    const gatePlace = {
      ...mainGate,
      id: "main",
      kind: "gate",
      key: "gate:main",
      label: "Main Gate",
      building_name: "Main Gate",
    };
    routePlaces.set(gatePlace.key, gatePlace);
    mainGateMarker = createPlaceMarker(gatePlace, "mk mk-main-gate");
  }
  updateRoutePlaceOptions();
}

// ---------- Room search ----------
const searchInput = document.getElementById("searchInput");
const searchResults = document.getElementById("searchResults");

function formatFloor(floor) {
  const value = String(floor || "").trim();
  if (!value) return "";
  const match = value.match(/^(\d+)$/);
  if (!match) return value;
  const number = Number(match[1]);
  const suffix = number % 100 >= 11 && number % 100 <= 13
    ? "th"
    : ({ 1: "st", 2: "nd", 3: "rd" }[number % 10] || "th");
  return `${number}${suffix} Floor`;
}

searchInput.addEventListener("input", () => {
  const q = searchInput.value.trim().toLowerCase();
  searchResults.innerHTML = "";
  if (!q) return;

  const matches = Array.from(routePlaces.values())
    .filter((place) =>
      place.label.toLowerCase().includes(q) ||
      String(place.room_number || "").toLowerCase().includes(q) ||
      String(place.building_name || "").toLowerCase().includes(q) ||
      String(place.floor || "").toLowerCase().includes(q) ||
      formatFloor(place.floor).toLowerCase().includes(q)
    )
    .slice(0, 8);

  matches.forEach((place, i) => {
    const li = document.createElement("li");
    li.style.animationDelay = (i * 22) + "ms";
    const marker = place.kind === "classroom"
      ? roomMarkers.get(place.id)?.marker
      : place.kind === "gate"
        ? mainGateMarker
        : locationMarkers.get(place.id)?.marker;
    li.innerHTML = `${escapeHtml(place.label)}<div class="room-building">${escapeHtml(placeDescription(place))}</div>
      <div class="search-result-actions">
        <button type="button" class="link-btn js-search-set-start" data-key="${escapeHtml(place.key)}">Set as start</button>
        <button type="button" class="link-btn js-search-set-destination" data-key="${escapeHtml(place.key)}">Navigate here</button>
      </div>`;
    li.addEventListener("click", (event) => {
      if (event.target.closest("button")) return;
      if (marker) {
        map.flyTo({ center: marker.getLngLat(), zoom: 19.3, pitch: 60, duration: 700 });
        marker.togglePopup();
      }
    });
    li.querySelector(".js-search-set-start").addEventListener("click", (event) => {
      event.stopPropagation();
      selectedRouteStart = place.key;
      const startSelect = document.getElementById("routeStart");
      if (startSelect) startSelect.value = place.key;
      toast(`Start set to ${place.label}`);
    });
    li.querySelector(".js-search-set-destination").addEventListener("click", (event) => {
      event.stopPropagation();
      selectedRouteDestination = place.key;
      const destinationSelect = document.getElementById("routeDestination");
      if (destinationSelect) destinationSelect.value = place.key;
      startNavigation(place.key);
    });
    searchResults.appendChild(li);
  });
});

// ---------- Route guide (navigation) ----------
const navPanel = document.getElementById("navPanel");
const navDest = document.getElementById("navDest");
const navInfo = document.getElementById("navInfo");
const navNote = document.getElementById("navNote");
const startNavBtn = document.getElementById("startNavBtn");
const arrivedBtn = document.getElementById("arrivedBtn");
const toastEl = document.getElementById("toast");

let walkways = [];
let navStart = null;
let navTarget = null;
let destMarker = null;
let lastPos = null;   // { lat, lng, accuracy }
let needFit = false;

function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.remove("show"), 3500);
}

function fmtDist(m) {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

function loadWalkways(data) {
  walkways = data.walkways || [];
}

function initRouteLayers() {
  const empty = { type: "FeatureCollection", features: [] };
  map.addSource("route", { type: "geojson", data: empty });
  const round = { "line-cap": "round", "line-join": "round" };
  map.addLayer({ id: "route-casing", type: "line", source: "route", layout: round,
    paint: { "line-color": "#ffffff", "line-width": 12, "line-opacity": 0.95 } });
  map.addLayer({ id: "route-line", type: "line", source: "route", layout: round,
    paint: { "line-color": "#2563c9", "line-width": 8 } });
}

function setRouteData(route) {
  const src = map.getSource("route");
  if (!src) return;
  src.setData({
    type: "FeatureCollection",
    features: route
      ? [{ type: "Feature", properties: { mode: route.mode }, geometry: { type: "LineString", coordinates: route.coords } }]
      : [],
  });
}

function updateNavUI() {
  const active = !!navTarget;
  navPanel.classList.toggle("hidden-form", !active);
  if (!active) return;
  startNavBtn.classList.toggle("hidden-form", !!navStart || watchId !== null);
}

function updateRoute() {
  if (!navTarget) return;
  updateNavUI();
  if (!navStart && watchId === null) {
    navInfo.textContent = "Turn on your location to see the route.";
    navNote.textContent = isGuest
      ? "Your location is only used on this device. Nothing is sent to the school."
      : "Your live position is visible to the school while sharing. This destination is saved in your Trail History.";
    setRouteData(null);
    updateNavUI();
    return;
  }
  if (!navStart && !lastPos) {
    navInfo.textContent = "Finding your location…";
    navNote.textContent = "";
    setRouteData(null);
    updateNavUI();
    return;
  }

  const from = navStart || lastPos;
  const route = planRoute({
    walkways,
    from,
    to: navTarget,
    boundary: currentBoundary,
    mainGate,
    buildings: allBuildings,
    locations: allLocations,
  });
  setCampusRouteBounds(route);
  setRouteData(route);
  updateNavUI();

  if (!route) {
    navInfo.textContent = "No walkable route found.";
    navNote.textContent = "The mapped paths, Main Gate, or building entrance may be missing or disconnected.";
    arrivedBtn.classList.remove("near");
    needFit = false;
    return;
  }

  const near = route.distanceM <= 20;
  arrivedBtn.classList.toggle("near", near);
  navInfo.textContent = near ? "You're almost there" : `${fmtDist(route.distanceM)} · about ${walkMinutes(route.distanceM)} min walk`;

  let note = near ? "Tap “I have arrived” when you get there." : "Follow the highlighted blue route along mapped walkable paths.";
  if (lastPos && !navStart && lastPos.accuracy > 40) note += ` GPS is rough right now (about ${Math.round(lastPos.accuracy)} m).`;
  if (route.passesMainGate) note += " This route passes through the Main Gate.";
  if (!isGuest) note += " This destination is saved in your Trail History.";
  navNote.textContent = note;

  if (needFit) {
    needFit = false;
    const lons = route.coords.map((c) => c[0]), lats = route.coords.map((c) => c[1]);
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
      { padding: fitPadding(), maxZoom: 19.3, pitch: 50, duration: 700 });
  }
}

// Leave room around the route so the open legend never covers it.
function fitPadding() {
  const lg = document.getElementById("legend");
  const open = lg && !lg.classList.contains("collapsed") && window.innerWidth > 760;
  return { top: 90, bottom: open ? lg.getBoundingClientRect().height + 60 : 90, left: 70, right: 70 };
}

function startNavigation(destinationKey) {
  const startValue = document.getElementById("routeStart")?.value || selectedRouteStart;
  const destinationValue = destinationKey ||
    document.getElementById("routeDestination")?.value ||
    selectedRouteDestination;
  const destination = routePlaces.get(destinationValue);
  if (!destination) {
    toast("Choose a destination first.");
    return;
  }
  const selectedStart = startValue === "current" ? null : routePlaces.get(startValue);
  if (startValue !== "current" && !selectedStart) {
    toast("Choose a valid start location.");
    return;
  }
  navStart = selectedStart;
  navTarget = destination;
  if (!isGuest && destination.kind !== "gate") saveDestinationHistory(destination);
  if (destMarker) { destMarker.remove(); destMarker = null; }
  if (startRouteMarker) { startRouteMarker.remove(); startRouteMarker = null; }
  destMarker = new maplibregl.Marker({ element: makeEl("mk-dest-wrap", '<span class="mk-dest"></span>'), anchor: "center" })
    .setLngLat([destination.lng, destination.lat]).addTo(map);
  if (selectedStart) {
    startRouteMarker = new maplibregl.Marker({ element: makeEl("mk-route-start"), anchor: "center" })
      .setLngLat([selectedStart.lng, selectedStart.lat]).addTo(map);
  }
  navDest.textContent = `From: ${selectedStart ? selectedStart.label : "My current location"} → To: ${destination.label}`;
  needFit = true;
  updateNavUI();
  updateRoute();
}

async function saveDestinationHistory(destination) {
  try {
    const body = destination.kind === "classroom"
      ? { classroom_id: destination.id }
      : { campus_location_id: destination.id };
    const response = await fetch("/api/locations/destinations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Destination history could not be saved.");
  } catch (error) {
    console.error("Destination history could not be saved:", error);
    toast("Destination could not be added to Trail History.");
  }
}

function endNavigation(arrived) {
  if (!navTarget) return;
  const name = navTarget.label;
  navStart = null;
  navTarget = null;
  needFit = false;
  if (destMarker) { destMarker.remove(); destMarker = null; }
  if (startRouteMarker) { startRouteMarker.remove(); startRouteMarker = null; }
  setRouteData(null);
  arrivedBtn.classList.remove("near");
  navPanel.classList.add("hidden-form");
  if (arrived) toast(`You've arrived at ${name}`);
  setCampusRouteBounds(null);
}

document.addEventListener("click", (e) => {
  const startButton = e.target.closest(".js-set-route-start");
  if (startButton) {
    selectedRouteStart = startButton.dataset.key;
    const startSelect = document.getElementById("routeStart");
    if (startSelect) startSelect.value = selectedRouteStart;
    toast(`Start set to ${routePlaces.get(startButton.dataset.key)?.label || "selected location"}`);
  }
  const destinationButton = e.target.closest(".js-set-route-destination");
  if (destinationButton) {
    selectedRouteDestination = destinationButton.dataset.key;
    const destinationSelect = document.getElementById("routeDestination");
    if (destinationSelect) destinationSelect.value = selectedRouteDestination;
    startNavigation(selectedRouteDestination);
  }
});
document.getElementById("planRouteBtn")?.addEventListener("click", () => startNavigation());
arrivedBtn.addEventListener("click", () => endNavigation(true));
document.getElementById("cancelNavBtn").addEventListener("click", () => endNavigation(false));
startNavBtn.addEventListener("click", () => { if (watchId === null) startTracking(); });

// ---------- Live location ----------
// Signed-in students/staff broadcast their position to the school (admins see it).
// Guests can use their own location for the route guide, but it never leaves
// their device.
let watchId = null;
let socket = null;
let authReady = false;
let pendingPosition = null;
const toggleBtn = document.getElementById("toggleTrack");
const trackDot = document.getElementById("trackDot");
const trackStatusText = document.getElementById("trackStatusText");
const trackCard = document.querySelector(".track-card");
const trackTitle = document.getElementById("trackTitle");

const TXT = isGuest
  ? { title: "Your location", on: "Hide my location", off: "Show my location",
      statusOn: "Showing your location — only on this device", statusOff: "Location is off" }
  : { title: "Live location", on: "Stop sharing my location", off: "Share my live location",
      statusOn: "Broadcasting your live position", statusOff: "Not sharing your location" };
trackTitle.textContent = TXT.title;
startNavBtn.querySelector(".btn-label").textContent = isGuest ? "Use my location & start" : "Share my location & start";

function setTrackingUI(isOn) {
  trackDot.classList.toggle("live", isOn);
  toggleBtn.classList.toggle("on", isOn);
  trackCard.classList.toggle("is-live", isOn);
  toggleBtn.querySelector(".btn-label").textContent = isOn ? TXT.on : TXT.off;
  trackStatusText.textContent = isOn ? TXT.statusOn : TXT.statusOff;
}

function sendLocation(lat, lng, accuracy) {
  if (isGuest) return; // guests are never sent to the server
  if (!authReady) { pendingPosition = { lat, lng, accuracy }; return; }
  socket.emit("location-update", { lat, lng, accuracy });
}

function ensureSocket() {
  if (isGuest || socket) return socket;
  authReady = false;
  socket = window.io();
  socket.on("connect", () => {
    socket.emit("authenticate", token, (res) => {
      if (res && res.ok) {
        authReady = true;
        if (pendingPosition) {
          sendLocation(pendingPosition.lat, pendingPosition.lng, pendingPosition.accuracy);
          pendingPosition = null;
        }
      }
    });
  });
  socket.on("auth-error", (msg) => {
    trackStatusText.textContent = msg;
    stopTracking();
  });
  socket.on("location-error", (msg) => {
    trackStatusText.textContent = msg;
  });
  return socket;
}

function startTracking() {
  if (!navigator.geolocation) {
    trackStatusText.textContent = "Geolocation is not supported on this device/browser.";
    return;
  }
  ensureSocket();
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      lastPos = { lat: latitude, lng: longitude, accuracy };
      trackStatusText.textContent = TXT.statusOn;
      sendLocation(latitude, longitude, accuracy);
      if (!selfMarker) {
        const el = makeEl("mk-self", '<span class="mk-self-ring"></span><span class="mk-self-core"></span>');
        selfMarker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([longitude, latitude])
          .setPopup(new maplibregl.Popup({ offset: 16, closeButton: false }).setText("You are here"))
          .addTo(map);
        if (!navTarget) map.flyTo({ center: [longitude, latitude], zoom: 19.3, pitch: 60, duration: 800 });
      } else {
        selfMarker.setLngLat([longitude, latitude]);
      }
      updateRoute();
    },
    (err) => {
      if (err.code === 1) {
        // Permission denied: stop for real.
        if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
        setTrackingUI(false);
        trackStatusText.textContent = "Location permission was denied. Allow it in your browser settings to continue.";
        updateRoute();
        return;
      }
      // Signal lost or timed out (for example, walking indoors): keep the watch and wait.
      trackStatusText.textContent = "Waiting for a GPS signal…";
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
  );
  setTrackingUI(true);
  updateRoute();
}

function stopTracking() {
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  if (socket && authReady) socket.emit("location-stop");
  pendingPosition = null;
  lastPos = null;
  if (selfMarker) { selfMarker.remove(); selfMarker = null; }
  setTrackingUI(false);
  updateRoute(); // keeps the destination, asks the user to turn location back on
}

toggleBtn.addEventListener("click", () => {
  if (watchId === null) startTracking();
  else stopTracking();
});

// Popup button: add "Navigate here" to every room popup.
initLegend();
setTrackingUI(false);

async function fetchMapResource(url, errorMessage) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(errorMessage);
  return response.json();
}

const mapDataPromise = Promise.all([
  fetchMapResource("/api/classrooms/buildings", "Unable to load building shapes."),
  fetchMapResource("/api/campus/boundary", "Unable to load campus boundary."),
  fetchMapResource("/api/campus/walkways", "Unable to load campus paths."),
  fetchMapResource("/api/classrooms", "Unable to load classrooms."),
  fetchMapResource("/api/locations/places", "Unable to load campus locations."),
  fetchMapResource("/api/campus/main-gate", "Unable to load Main Gate location."),
]).then(
  ([buildings, boundary, walkwaysData, classrooms, locations, mainGateData]) => ({
    data: { buildings, boundary, walkwaysData, classrooms, locations, mainGateData },
  }),
  (error) => ({ error })
);

map.on("load", async () => {
  try {
    const result = await mapDataPromise;
    if ("error" in result) throw result.error;
    loadBuildingShapes(result.data.buildings);
    loadBoundary(result.data.boundary);
    loadWalkways(result.data.walkwaysData);
    initRouteLayers();
    loadRooms(result.data.classrooms);
    loadLocations(result.data.locations);
    loadMainGate(result.data.mainGateData);
  } catch (error) {
    console.error("Campus map data could not be loaded:", error);
    toast("Some campus map data could not be loaded. Please reload the map.");
  }
});
