import * as maplibregl from "/vendor/maplibre/maplibre-gl.mjs";
import { CAMPUS_CENTER, DEFAULT_VIEW, MAP_STYLE_URL } from "/js/campus-config.js";
import { configBounds, applyBoundary, boundaryLatLngs, setMaskVisible } from "/js/campus-boundary.js";
import { initLegend } from "/js/legend.js";
import { attachCompassControl } from "/js/compass-control.js";
import { initCampus360 } from "/js/campus360.js";

const token = localStorage.getItem("pnhs_token");
const userRaw = localStorage.getItem("pnhs_user");
const me = userRaw ? JSON.parse(userRaw) : null;

if (!me || me.role !== "admin") {
  window.location.href = "/index.html";
}

document.getElementById("userLabel").textContent = me.full_name;
initLogoutConfirmation(document.getElementById("logoutBtn"), () => {
  localStorage.removeItem("pnhs_token");
  localStorage.removeItem("pnhs_user");
  window.location.href = "/index.html";
});

const $ = (id) => document.getElementById(id);
function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[m]));
}
function makeEl(className, inner) {
  const el = document.createElement("div");
  el.className = className;
  if (inner) el.innerHTML = inner;
  return el;
}

async function api(path, method = "GET", body) {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { localStorage.clear(); window.location.href = "/index.html"; }
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function flash(el, message, ok) {
  el.textContent = message;
  el.className = "form-msg show " + (ok ? "ok" : "err");
  setTimeout(() => el.classList.remove("show"), 4000);
}

// ---------- Campus-only map setup ----------

const map = new maplibregl.Map({
  container: "map",
  style: MAP_STYLE_URL,
  center: [CAMPUS_CENTER.lng, CAMPUS_CENTER.lat],
  zoom: DEFAULT_VIEW.zoom,
  pitch: DEFAULT_VIEW.pitch,
  bearing: DEFAULT_VIEW.bearing,
  maxBounds: configBounds(),
  minZoom: 16.5,
  maxZoom: 20,
  attributionControl: { compact: true },
});
attachCompassControl(map);
const campus360 = initCampus360(map);

window.addEventListener("resize", () => {
  map.resize();
});

document.getElementById("tiltUp").addEventListener("click", () => map.easeTo({ pitch: Math.min(map.getPitch() + 12, 75), duration: 300 }));
document.getElementById("tiltDown").addEventListener("click", () => map.easeTo({ pitch: Math.max(map.getPitch() - 12, 0), duration: 300 }));
document.getElementById("rotateLeft").addEventListener("click", () => map.easeTo({ bearing: map.getBearing() - 30, duration: 300 }));
document.getElementById("rotateRight").addEventListener("click", () => map.easeTo({ bearing: map.getBearing() + 30, duration: 300 }));
document.getElementById("drawTiltUp").addEventListener("click", () => map.easeTo({ pitch: Math.min(map.getPitch() + 12, 75), duration: 300 }));
document.getElementById("drawTiltDown").addEventListener("click", () => map.easeTo({ pitch: Math.max(map.getPitch() - 12, 0), duration: 300 }));
document.getElementById("drawRotateLeft").addEventListener("click", () => map.easeTo({ bearing: map.getBearing() - 30, duration: 300 }));
document.getElementById("drawRotateRight").addEventListener("click", () => map.easeTo({ bearing: map.getBearing() + 30, duration: 300 }));
let homeBounds = null;
let currentBoundary = null;

function goHome(duration) {
  if (homeBounds) map.fitBounds(homeBounds, { padding: 60, pitch: DEFAULT_VIEW.pitch, bearing: DEFAULT_VIEW.bearing, duration });
  else map.easeTo({ center: [CAMPUS_CENTER.lng, CAMPUS_CENTER.lat], ...DEFAULT_VIEW, duration });
}
document.getElementById("resetView").addEventListener("click", () => goHome(500));

function renderBoundaryStatus() {
  const points = boundaryLatLngs(currentBoundary);
  const has = Array.isArray(points) && points.length >= 3;
  if ($("boundaryStatus")) {
    $("boundaryStatus").textContent = has ? `Boundary set (${points.length} corners).` : "No boundary yet — the map shows the surrounding area.";
  }
  $("drawBoundary").textContent = has ? "Edit boundary" : "Draw boundary";
  $("clearBoundary").classList.toggle("hidden-form", !has);
}
async function loadBoundary(fit) {
  const { boundary } = await api("/api/campus/boundary");
  currentBoundary = boundary;
  homeBounds = applyBoundary(map, boundary);
  renderBoundaryStatus();
  if (fit && homeBounds) goHome(0);
}

// ---------- Tabs ----------
let activeTab = "live";
const sidebarToggle = $("sidebarToggle");
const shell = document.querySelector(".app-shell");
const savedSidebarState = localStorage.getItem("pnhs_admin_sidebar");

function setSidebarCollapsed(collapsed) {
  shell.classList.toggle("sidebar-collapsed", collapsed);
  sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
  sidebarToggle.setAttribute("aria-label", collapsed ? "Expand admin panel" : "Collapse admin panel");
  sidebarToggle.title = collapsed ? "Expand admin panel" : "Collapse admin panel";
  const mobile = window.innerWidth <= 760;
  sidebarToggle.querySelector("span").innerHTML = mobile
    ? (collapsed ? "&#x25BC;" : "&#x25B2;")
    : (collapsed ? "&#x203A;" : "&#x2039;");
  localStorage.setItem("pnhs_admin_sidebar", collapsed ? "collapsed" : "expanded");
  window.requestAnimationFrame(() => map.resize());
  window.setTimeout(() => map.resize(), 260);
}

setSidebarCollapsed(savedSidebarState === "collapsed" && window.innerWidth > 760);

sidebarToggle.addEventListener("click", () => {
  setSidebarCollapsed(!shell.classList.contains("sidebar-collapsed"));
});

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.tab === activeTab) return;
    if (isDrawing()) cancelDrawing();
    if (btn.dataset.tab !== "classrooms") cancelPanoramaPick();
    activeTab = btn.dataset.tab;
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
    ["live", "classrooms", "users", "history"].forEach((t) => {
      const panel = $("tab-" + t);
      if (t === activeTab) {
        panel.style.display = "flex";
        panel.classList.remove("panel-enter");
        void panel.offsetWidth;
        panel.classList.add("panel-enter");
      } else {
        panel.style.display = "none";
      }
    });
    const loading = activeTab === "classrooms"
      ? Promise.all([loadBuildings(), loadBuildingList()])
      : activeTab === "users"
        ? loadUsers()
        : activeTab === "history"
          ? loadHistoryUsers()
          : null;
    if (loading) {
      const requestedTab = activeTab;
      loading.catch((error) => {
        if (requestedTab === "history") $("historySummary").textContent = error.message;
        else flash(requestedTab === "users" ? $("userMsg") : $("formMsg"), error.message, false);
      });
    }
    if (activeTab !== "classrooms" && pickMarker) { pickMarker.remove(); pickMarker = null; }
  });
});

// ---------- 3D campus buildings ----------
function footprintToGeoJSON(buildings) {
  return {
    type: "FeatureCollection",
    features: buildings
      .filter((b) => Array.isArray(b.footprint) && b.footprint.length >= 3)
      .map((b) => ({
        type: "Feature",
        properties: { id: b.id, name: b.name, height: b.height_m || 9 },
        geometry: { type: "Polygon", coordinates: [b.footprint.map(([lat, lng]) => [lng, lat])] },
      })),
  };
}
let allBuildings = [];
async function loadBuildingShapes() {
  const { buildings } = await api("/api/classrooms/buildings");
  allBuildings = buildings;
  const data = footprintToGeoJSON(buildings);
  const src = map.getSource("campus-buildings");
  if (src) {
    src.setData(data);
  } else {
    map.addSource("campus-buildings", { type: "geojson", data });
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
  renderBuildingList();
}

// ---------- Room markers + search ----------
const roomMarkers = new Map();
let allRooms = [];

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

async function refreshRooms() {
  const data = await api("/api/classrooms");
  allRooms = data.classrooms;
  roomMarkers.forEach(({ marker }) => marker.remove());
  roomMarkers.clear();
  allRooms.forEach((c) => {
    const el = makeEl("mk mk-room");
    const popup = new maplibregl.Popup({ offset: 14, closeButton: false }).setHTML(
      `<div class="popup-room">${escapeHtml(c.name || c.room_number)}</div>
       <div class="popup-building">${escapeHtml(c.building_name)} &middot; Room ${escapeHtml(c.room_number)}${c.floor ? " &middot; " + escapeHtml(c.floor) : ""}</div>`
    );
    const marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([c.lng, c.lat]).setPopup(popup).addTo(map);
    roomMarkers.set(c.id, { marker, data: c });
  });
  renderRoomList();
}

$("searchInput").addEventListener("input", () => {
  const q = $("searchInput").value.trim().toLowerCase();
  const list = $("searchResults");
  list.innerHTML = "";
  if (!q) return;
  Array.from(roomMarkers.values())
    .filter(({ data }) =>
      data.room_number.toLowerCase().includes(q) ||
      (data.name || "").toLowerCase().includes(q) ||
      data.building_name.toLowerCase().includes(q) ||
      (data.floor || "").toLowerCase().includes(q) ||
      formatFloor(data.floor).toLowerCase().includes(q))
    .slice(0, 8)
    .forEach(({ data, marker }, i) => {
      const li = document.createElement("li");
      li.style.animationDelay = (i * 22) + "ms";
      const floorBadge = data.floor
        ? `<span class="room-floor">${escapeHtml(formatFloor(data.floor))}</span>`
        : "";
      li.innerHTML = `${escapeHtml(data.name || data.room_number)} ${floorBadge}<div class="room-building">${escapeHtml(data.building_name)} &middot; Room ${escapeHtml(data.room_number)}</div>`;
      li.addEventListener("click", () => {
        map.flyTo({ center: marker.getLngLat(), zoom: 19.3, pitch: 60, duration: 700 });
        marker.togglePopup();
        list.innerHTML = "";
        $("searchInput").value = "";
      });
      list.appendChild(li);
    });
});

// ---------- LIVE: active users ----------
const userMarkers = new Map();
let previousActiveIds = new Set();

function userEl(role) {
  const cls = role === "staff" ? "mk-staff" : "mk-user-live";
  return makeEl(`mk-self ${cls}`, '<span class="mk-self-ring"></span><span class="mk-self-core"></span>');
}

function renderActiveUsers(list) {
  $("activeCount").textContent = list.length;
  const seen = new Set();
  list.forEach((u) => {
    seen.add(u.id);
    if (userMarkers.has(u.id)) {
      userMarkers.get(u.id).setLngLat([u.lng, u.lat]);
    } else {
      const popup = new maplibregl.Popup({ offset: 14, closeButton: false }).setHTML(
        `<div class="popup-room">${escapeHtml(u.full_name)}</div><div class="popup-building">${escapeHtml(u.role)}</div>`
      );
      const marker = new maplibregl.Marker({ element: userEl(u.role), anchor: "center" })
        .setLngLat([u.lng, u.lat]).setPopup(popup).addTo(map);
      userMarkers.set(u.id, marker);
    }
  });
  for (const [id, marker] of userMarkers.entries()) {
    if (!seen.has(id)) { marker.remove(); userMarkers.delete(id); }
  }

  const ul = $("activeList");
  ul.innerHTML = "";
  if (list.length === 0) {
    ul.innerHTML = '<li class="empty-note">No one is currently sharing their location.</li>';
    previousActiveIds = seen;
    return;
  }
  list.slice().sort((a, b) => a.full_name.localeCompare(b.full_name)).forEach((u) => {
    const li = document.createElement("li");
    const isNew = !previousActiveIds.has(u.id);
    if (isNew) li.classList.add("just-joined");
    li.innerHTML = `<div class="active-name">${escapeHtml(u.full_name)}</div><div class="active-meta">${escapeHtml(u.role)} &middot; updated ${new Date(u.updated_at).toLocaleTimeString()}</div>`;
    li.addEventListener("click", () => {
      map.flyTo({ center: [u.lng, u.lat], zoom: 19.3, pitch: 60, duration: 700 });
      userMarkers.get(u.id)?.togglePopup();
    });
    ul.appendChild(li);
  });
  previousActiveIds = seen;
}

const socket = window.io();
socket.on("connect", () => socket.emit("authenticate", token));
socket.on("active-users", renderActiveUsers);
socket.on("auth-error", (msg) => { alert(msg); window.location.href = "/index.html"; });

// ---------- ROOMS: manage ----------
let editingId = null;
let pickMarker = null;
let panoramaPickMode = false;
let panoramaPickMarker = null;
let editingPanoramaId = null;
let drawMode = null; // null | { kind: "building", id } | { kind: "boundary" } | { kind: "walkway" }
const isDrawing = () => drawMode !== null;
let drawPoints = []; // [{lat,lng}, ...] while drawing
let drawVertexMarkers = [];

map.on("click", (e) => {
  if (isDrawing()) {
    addDrawPoint(e.lngLat.lat, e.lngLat.lng);
    return;
  }
  if (panoramaPickMode) {
    $("panoramaLat").value = e.lngLat.lat.toFixed(6);
    $("panoramaLng").value = e.lngLat.lng.toFixed(6);
    if (panoramaPickMarker) panoramaPickMarker.setLngLat(e.lngLat);
    else panoramaPickMarker = new maplibregl.Marker({ element: makeEl("mk mk-pick"), anchor: "center" }).setLngLat(e.lngLat).addTo(map);
    panoramaPickMode = false;
    map.getCanvas().style.cursor = "";
    $("panoramaPickLocation").textContent = "Pin location on map";
    return;
  }
  if (activeTab !== "classrooms") return;
  $("roomLat").value = e.lngLat.lat.toFixed(6);
  $("roomLng").value = e.lngLat.lng.toFixed(6);
  if (pickMarker) pickMarker.setLngLat(e.lngLat);
  else pickMarker = new maplibregl.Marker({ element: makeEl("mk mk-pick"), anchor: "center" }).setLngLat(e.lngLat).addTo(map);
});

function cancelPanoramaPick() {
  panoramaPickMode = false;
  map.getCanvas().style.cursor = "";
  $("panoramaPickLocation").textContent = "Pin location on map";
}

$("panoramaPickLocation").addEventListener("click", () => {
  panoramaPickMode = !panoramaPickMode;
  map.getCanvas().style.cursor = panoramaPickMode ? "crosshair" : "";
  $("panoramaPickLocation").textContent = panoramaPickMode ? "Click the map to pin" : "Pin location on map";
});

function resetPanoramaForm() {
  editingPanoramaId = null;
  $("panoramaTitle").value = "";
  $("panoramaDescription").value = "";
  $("panoramaImage").value = "";
  $("panoramaLat").value = "";
  $("panoramaLng").value = "";
  $("panoramaFormTitle").textContent = "Add Campus 360 panorama";
  $("panoramaSave").textContent = "Save panorama";
  $("panoramaCancel").classList.add("hidden-form");
  if (panoramaPickMarker) {
    panoramaPickMarker.remove();
    panoramaPickMarker = null;
  }
  cancelPanoramaPick();
}

function editPanorama(panorama) {
  resetPanoramaForm();
  editingPanoramaId = panorama.id;
  $("panoramaTitle").value = panorama.title;
  $("panoramaDescription").value = panorama.description || "";
  $("panoramaLat").value = Number(panorama.lat).toFixed(6);
  $("panoramaLng").value = Number(panorama.lng).toFixed(6);
  $("panoramaFormTitle").textContent = "Edit Campus 360 panorama";
  $("panoramaSave").textContent = "Update panorama";
  $("panoramaCancel").classList.remove("hidden-form");
  panoramaPickMarker = new maplibregl.Marker({ element: makeEl("mk mk-pick"), anchor: "center" })
    .setLngLat([Number(panorama.lng), Number(panorama.lat)])
    .addTo(map);
}

function renderPanoramaList(panoramas) {
  const list = $("panoramaList");
  list.replaceChildren();
  if (!panoramas.length) {
    const empty = document.createElement("li");
    empty.className = "empty-note";
    empty.textContent = "No Campus 360 panoramas yet.";
    list.appendChild(empty);
    return;
  }

  panoramas.forEach((panorama) => {
    const item = document.createElement("li");
    item.innerHTML = `<div class="item-main"><div class="item-title">${escapeHtml(panorama.title)}</div>
      <div class="item-sub">${Number(panorama.lat).toFixed(5)}, ${Number(panorama.lng).toFixed(5)}</div></div>
      <div class="item-actions"><button class="link-btn" data-act="edit">Edit</button><button class="link-btn danger" data-act="delete">Delete</button></div>`;
    item.querySelector('[data-act="edit"]').addEventListener("click", () => editPanorama(panorama));
    item.querySelector('[data-act="delete"]').addEventListener("click", async () => {
      if (!confirm(`Delete the panorama "${panorama.title}"?`)) return;
      try {
        await api(`/api/panoramas/${panorama.id}`, "DELETE");
        if (String(editingPanoramaId) === String(panorama.id)) resetPanoramaForm();
        await loadPanoramas();
        flash($("panoramaMsg"), "Panorama deleted.", true);
      } catch (error) {
        flash($("panoramaMsg"), error.message, false);
      }
    });
    list.appendChild(item);
  });
}

async function loadPanoramas() {
  try {
    const panoramas = await campus360.load();
    renderPanoramaList(panoramas);
    return panoramas;
  } catch (error) {
    flash($("panoramaMsg"), error.message, false);
    throw error;
  }
}

$("panoramaCancel").addEventListener("click", resetPanoramaForm);
$("panoramaSave").addEventListener("click", async () => {
  const title = $("panoramaTitle").value.trim();
  const description = $("panoramaDescription").value.trim();
  const latValue = $("panoramaLat").value.trim();
  const lngValue = $("panoramaLng").value.trim();
  const lat = Number(latValue);
  const lng = Number(lngValue);
  const image = $("panoramaImage").files[0];
  if (!title || title.length > 150 || description.length > 4000) {
    flash($("panoramaMsg"), "Title is required (maximum 150 characters); description must be 4000 characters or fewer.", false);
    return;
  }
  if (!latValue || !lngValue || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lng) || lng < -180 || lng > 180) {
    flash($("panoramaMsg"), "Pin a valid map location before saving.", false);
    return;
  }
  if (!editingPanoramaId && !image) {
    flash($("panoramaMsg"), "Choose a 360° panorama image to upload.", false);
    return;
  }
  if (image && (!["image/jpeg", "image/png", "image/webp"].includes(image.type) || image.size > 30 * 1024 * 1024)) {
    flash($("panoramaMsg"), "Choose a JPEG, PNG, or WebP image no larger than 30 MB.", false);
    return;
  }

  const formData = new FormData();
  formData.append("title", title);
  formData.append("description", description);
  formData.append("lat", String(lat));
  formData.append("lng", String(lng));
  if (image) formData.append("image", image);

  try {
    const response = await fetch(
      editingPanoramaId ? `/api/panoramas/${editingPanoramaId}` : "/api/panoramas",
      {
        method: editingPanoramaId ? "PUT" : "POST",
        headers: { Authorization: "Bearer " + token },
        body: formData,
      },
    );
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) {
      localStorage.clear();
      window.location.href = "/index.html";
      return;
    }
    if (!response.ok) throw new Error(result.error || "Panorama could not be saved.");
    resetPanoramaForm();
    await loadPanoramas();
    flash($("panoramaMsg"), "Panorama saved.", true);
  } catch (error) {
    flash($("panoramaMsg"), error.message, false);
  }
});

async function loadBuildings() {
  const { buildings } = await api("/api/classrooms/buildings");
  const sel = $("roomBuilding");
  const current = sel.value;
  sel.innerHTML = buildings.length
    ? buildings.map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join("")
    : '<option value="" selected disabled>Add a building first</option>';
  if (current) sel.value = current;
  renderRoomFilterBuildings(buildings);
}

function renderRoomFilterBuildings(buildings) {
  const sel = $("roomFilterBuilding");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = `<option value="">All buildings</option>${buildings.map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join("")}`;
  if (current) sel.value = current;
  renderRoomList();
}

$("roomFilterBuilding").addEventListener("change", renderRoomList);

function resetRoomForm() {
  editingId = null;
  ["roomNumber", "roomFloor", "roomName", "roomLat", "roomLng"].forEach((id) => ($(id).value = ""));
  $("roomFormTitle").textContent = "Add a room";
  $("saveRoom").querySelector(".btn-label").textContent = "Save room";
  $("cancelEdit").classList.add("hidden-form");
  if (pickMarker) { pickMarker.remove(); pickMarker = null; }
}
$("cancelEdit").addEventListener("click", resetRoomForm);

$("saveRoom").addEventListener("click", async () => {
  const latInput = $("roomLat");
  const lngInput = $("roomLng");
  const payload = {
    building_id: Number($("roomBuilding").value),
    room_number: $("roomNumber").value.trim(),
    floor: $("roomFloor").value.trim(),
    name: $("roomName").value.trim(),
    lat: latInput.valueAsNumber,
    lng: lngInput.valueAsNumber,
  };
  if (!Number.isSafeInteger(payload.building_id) || payload.building_id < 1) {
    return flash($("formMsg"), "Select a building before saving the room.", false);
  }
  if (!payload.room_number || payload.room_number.length > 50) {
    return flash($("formMsg"), "Room number is required and must be 50 characters or fewer.", false);
  }
  if (payload.name.length > 150 || payload.floor.length > 50) {
    return flash($("formMsg"), "Room name must be 150 characters or fewer and floor must be 50 characters or fewer.", false);
  }
  if (!Number.isFinite(payload.lat) || payload.lat < -90 || payload.lat > 90 ||
      !Number.isFinite(payload.lng) || payload.lng < -180 || payload.lng > 180) {
    return flash($("formMsg"), "Choose a map location or enter valid latitude and longitude coordinates.", false);
  }
  try {
    if (editingId) await api("/api/classrooms/" + editingId, "PUT", payload);
    else await api("/api/classrooms", "POST", payload);
    flash($("formMsg"), editingId ? "Room updated." : "Room added.", true);
    resetRoomForm();
    await refreshRooms();
  } catch (err) {
    flash($("formMsg"), err.message, false);
  }
});

$("addBuilding").addEventListener("click", async () => {
  const name = $("buildingName").value.trim();
  if (name.length < 2 || name.length > 150) {
    return flash($("formMsg"), "Building name must be between 2 and 150 characters.", false);
  }
  try {
    await api("/api/classrooms/buildings", "POST", { name });
    $("buildingName").value = "";
    await loadBuildings();
    await loadBuildingList();
    flash($("formMsg"), "Building added successfully. A 3D shape is optional.", true);
  } catch (err) {
    flash($("formMsg"), err.message, false);
  }
});

function renderRoomList() {
  const filterBuilding = Number($("roomFilterBuilding").value);
  const select = $("roomList");
  const current = select.value;
  const rooms = allRooms.filter((room) => !filterBuilding || room.building_id === filterBuilding);
  $("roomCount").textContent = rooms.length;
  select.innerHTML = rooms.length ? rooms.map((room) => {
    const label = `${room.name || room.room_number} — Room ${room.room_number}${room.floor ? ` — ${formatFloor(room.floor)}` : ""}`;
    return `<option value="${room.id}">${escapeHtml(label)}</option>`;
  }).join("") : '<option value="" selected disabled>No rooms available</option>';
  if (current) select.value = current;
  if (!select.value && rooms.length) select.value = rooms[0].id;
  const hasRooms = rooms.length > 0;
  $("roomEdit").disabled = !hasRooms;
  $("roomDelete").disabled = !hasRooms;
}

function selectedRoom() {
  const id = Number($("roomList").value);
  return allRooms.find((room) => room.id === id) || null;
}

$("roomEdit").addEventListener("click", () => {
  const room = selectedRoom();
  if (!room) return;
  editingId = room.id;
  $("roomBuilding").value = room.building_id;
  $("roomNumber").value = room.room_number;
  $("roomFloor").value = room.floor || "";
  $("roomName").value = room.name || "";
  $("roomLat").value = room.lat;
  $("roomLng").value = room.lng;
  $("roomFormTitle").textContent = "Edit room";
  $("saveRoom").querySelector(".btn-label").textContent = "Update room";
  $("cancelEdit").classList.remove("hidden-form");
  map.flyTo({ center: [room.lng, room.lat], zoom: 19.3, duration: 600 });
  if (pickMarker) pickMarker.setLngLat([room.lng, room.lat]);
  else pickMarker = new maplibregl.Marker({ element: makeEl("mk mk-pick"), anchor: "center" }).setLngLat([room.lng, room.lat]).addTo(map);
});

$("roomDelete").addEventListener("click", async () => {
  const room = selectedRoom();
  if (!room) return;
  if (!confirm(`Delete ${room.name || room.room_number}?`)) return;
  try {
    await api("/api/classrooms/" + room.id, "DELETE");
    await refreshRooms();
  } catch (err) {
    flash($("formMsg"), err.message, false);
  }
});

// ---------- Drawing tool (building shapes, campus boundary, walkways) ----------
const drawToolbar = $("drawToolbar");
const drawStatus = $("drawStatus");
const drawHeight = $("drawHeight");
const drawFinish = $("drawFinish");

const minPoints = () => (drawMode && drawMode.kind === "walkway" ? 2 : 3);
function refreshDrawUI() {
  const hints = {
    building: "Click the map to place corners",
    boundary: "Click the map to trace the school's outline",
    walkway: "Click along the path to trace it",
  };
  drawStatus.textContent = `${hints[drawMode.kind]} (${drawPoints.length} points)`;
  drawFinish.disabled = drawPoints.length < minPoints();
}

function clearDrawVertices() {
  drawVertexMarkers.forEach((m) => m.remove());
  drawVertexMarkers = [];
  if (map.getLayer("draw-preview-fill")) map.removeLayer("draw-preview-fill");
  if (map.getLayer("draw-preview-line")) map.removeLayer("draw-preview-line");
  if (map.getSource("draw-preview")) map.removeSource("draw-preview");
}

function renderDrawPreview() {
  const coords = drawPoints.map((p) => [p.lng, p.lat]);
  drawVertexMarkers.forEach((m) => m.remove());
  drawVertexMarkers = drawPoints.map((p, index) => {
    const marker = new maplibregl.Marker({
      element: makeEl("mk mk-vertex"),
      anchor: "center",
      draggable: drawMode && drawMode.kind === "boundary",
    }).setLngLat([p.lng, p.lat]).addTo(map);
    if (drawMode && drawMode.kind === "boundary") {
      marker.on("dragend", () => {
        const point = marker.getLngLat();
        drawPoints[index] = { lat: point.lat, lng: point.lng };
        refreshDrawUI();
        renderDrawPreview();
      });
    }
    return marker;
  });

  const asLine = drawMode && drawMode.kind === "walkway";
  const geojson = !asLine && coords.length >= 3
    ? { type: "Feature", geometry: { type: "Polygon", coordinates: [[...coords, coords[0]]] } }
    : { type: "Feature", geometry: { type: "LineString", coordinates: coords } };

  if (map.getSource("draw-preview")) {
    map.getSource("draw-preview").setData(geojson);
  } else if (coords.length > 0) {
    map.addSource("draw-preview", { type: "geojson", data: geojson });
    map.addLayer({
      id: "draw-preview-fill",
      type: "fill",
      source: "draw-preview",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": "#a6392a", "fill-opacity": 0.25 },
    });
    map.addLayer({
      id: "draw-preview-line",
      type: "line",
      source: "draw-preview",
      paint: { "line-color": "#a6392a", "line-width": 2, "line-dasharray": [2, 1] },
    });
  }
}

// Walkways should join cleanly: a new point near an existing walkway point
// (or an earlier point in this drawing) snaps onto it.
function snapToWalkwayPoint(lngLat) {
  const here = map.project(lngLat);
  let best = null;
  const candidates = [...walkways.flat().map(([lat, lng]) => ({ lat, lng })), ...drawPoints];
  candidates.forEach((c) => {
    const px = map.project([c.lng, c.lat]);
    const d = Math.hypot(px.x - here.x, px.y - here.y);
    if (d <= 12 && (!best || d < best.d)) best = { d, c };
  });
  return best ? best.c : null;
}

function addDrawPoint(lat, lng) {
  if (drawMode && drawMode.kind === "walkway") {
    const snap = snapToWalkwayPoint([lng, lat]);
    if (snap) { lat = snap.lat; lng = snap.lng; }
  }
  drawPoints.push({ lat, lng });
  refreshDrawUI();
  renderDrawPreview();
}

function startDrawing(buildingId, existingFootprint, existingHeight) {
  if (isDrawing()) cancelDrawing();
  drawMode = { kind: "building", id: buildingId };
  drawPoints = (existingFootprint || []).map(([lat, lng]) => ({ lat, lng }));
  drawHeight.value = existingHeight || 9;
  $("drawHeightLabel").classList.remove("hidden-form");
  drawToolbar.classList.remove("hidden-form");
  refreshDrawUI();
  renderDrawPreview();
  map.flyTo({ center: [CAMPUS_CENTER.lng, CAMPUS_CENTER.lat], zoom: 18.5, pitch: 30, duration: 500 });
}

function endDrawing() {
  const was = drawMode;
  drawMode = null;
  $("drawHeightLabel").classList.remove("hidden-form");
  if (was && was.kind === "boundary") applyBoundary(map, currentBoundary); // restore the cover + lock
  drawPoints = [];
  clearDrawVertices();
  drawToolbar.classList.add("hidden-form");
}

function cancelDrawing() {
  endDrawing();
}

$("drawUndo").addEventListener("click", () => {
  if (!isDrawing()) return;
  drawPoints.pop();
  refreshDrawUI();
  renderDrawPreview();
});
$("drawCancel").addEventListener("click", cancelDrawing);

function startBoundaryDrawing() {
  if (isDrawing()) cancelDrawing();
  drawMode = { kind: "boundary" };
  drawPoints = (boundaryLatLngs(currentBoundary) || []).map(([lat, lng]) => ({ lat, lng }));
  $("drawHeightLabel").classList.add("hidden-form");
  drawToolbar.classList.remove("hidden-form");
  refreshDrawUI();
  setMaskVisible(map, false);            // show the surroundings while tracing
  map.setMaxBounds(configBounds(4));     // allow room to trace a wider area
  renderDrawPreview();
}
$("drawBoundary").addEventListener("click", startBoundaryDrawing);
$("clearBoundary").addEventListener("click", async () => {
  if (!confirm("Remove the campus boundary? The map will show the surroundings again.")) return;
  try {
    await api("/api/campus/boundary", "DELETE");
    await loadBoundary(false);
  } catch (err) { flash($("formMsg"), err.message, false); }
});

function startWalkwayDrawing() {
  if (isDrawing()) cancelDrawing();
  drawMode = { kind: "walkway" };
  drawPoints = [];
  $("drawHeightLabel").classList.add("hidden-form");
  drawToolbar.classList.remove("hidden-form");
  refreshDrawUI();
  renderDrawPreview();
}
$("drawWalkway").addEventListener("click", startWalkwayDrawing);

$("drawFinish").addEventListener("click", async () => {
  if (!isDrawing() || drawPoints.length < minPoints()) return;
  const mode = drawMode;
  const pts = drawPoints.map((p) => [p.lat, p.lng]);
  const height = drawHeight.valueAsNumber;
  if (mode.kind === "building" && (!Number.isFinite(height) || height < 2 || height > 60)) {
    flash($("formMsg"), "Building height must be between 2 and 60 meters.", false);
    return;
  }
  try {
    if (mode.kind === "boundary") {
      const ring = pts.map(([lat, lng]) => [lng, lat]);
      ring.push(ring[0]);
      const geojson = {
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [ring] },
      };
      await api("/api/campus/boundary", currentBoundary ? "PUT" : "POST", { geojson });
      flash($("formMsg"), "Campus boundary saved.", true);
      endDrawing();
      await loadBoundary(true);
    } else if (mode.kind === "walkway") {
      await api("/api/campus/walkways", "PUT", { walkways: [...walkways, pts] });
      flash($("formMsg"), "Walkway saved.", true);
      endDrawing();
      await loadWalkways();
    } else {
      await api(`/api/classrooms/buildings/${mode.id}`, "PUT", { footprint: pts, height_m: height });
      flash($("formMsg"), "Building shape saved.", true);
      endDrawing();
      await loadBuildingShapes();
    }
  } catch (err) {
    flash($("formMsg"), err.message, false);
  }
});

// ---------- Walkways (the paths the route guide follows) ----------
let walkways = [];

function walkwaysGeoJSON() {
  return {
    type: "FeatureCollection",
    features: walkways.map((w, i) => ({
      type: "Feature",
      properties: { i },
      geometry: { type: "LineString", coordinates: w.map(([lat, lng]) => [lng, lat]) },
    })),
  };
}

function renderWalkways() {
  const data = walkwaysGeoJSON();
  const src = map.getSource("walkways");
  if (src) {
    src.setData(data);
  } else {
    const before = map.getLayer("campus-buildings-3d") ? "campus-buildings-3d" : undefined;
    map.addSource("walkways", { type: "geojson", data });
    map.addLayer({ id: "walkways-casing", type: "line", source: "walkways",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": 6, "line-opacity": 0.9 } }, before);
    map.addLayer({ id: "walkways-line", type: "line", source: "walkways",
      layout: { "line-join": "round" },
      paint: { "line-color": "#4a5547", "line-width": 3, "line-dasharray": [2, 1.2] } }, before);
  }
  renderWalkwayList();
}

async function loadWalkways() {
  const data = await api("/api/campus/walkways");
  walkways = data.walkways || [];
  renderWalkways();
}

function renderWalkwayList() {
  const ul = $("walkwayList");
  if (!ul) return;
  ul.innerHTML = "";
  if (walkways.length === 0) {
    ul.innerHTML = '<li class="empty-note">No walkways yet — students will get a straight line instead of a route along the paths.</li>';
    return;
  }
  walkways.forEach((w, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<div class="item-main"><div class="item-title">Walkway ${i + 1}</div>
      <div class="item-sub">${w.length} points</div></div>
      <div class="item-actions"><button class="link-btn" data-act="show">Show</button><button class="link-btn danger" data-act="del">Delete</button></div>`;
    li.querySelector('[data-act="show"]').addEventListener("click", () => {
      const lons = w.map((p) => p[1]), lats = w.map((p) => p[0]);
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 90, maxZoom: 19.5, duration: 500 });
    });
    li.querySelector('[data-act="del"]').addEventListener("click", async () => {
      if (!confirm(`Delete walkway ${i + 1}?`)) return;
      try {
        await api("/api/campus/walkways", "PUT", { walkways: walkways.filter((_, k) => k !== i) });
        await loadWalkways();
      } catch (err) { flash($("formMsg"), err.message, false); }
    });
    ul.appendChild(li);
  });
}

async function loadBuildingList() {
  const { buildings } = await api("/api/classrooms/buildings");
  allBuildings = buildings;
  renderBuildingList();
}

function renderBuildingList() {
  const select = $("buildingList");
  if (!select) return;
  const current = select.value;
  select.innerHTML = allBuildings.length ? allBuildings.map((building) =>
    `<option value="${building.id}">${escapeHtml(building.name)}</option>`
  ).join("") : '<option value="" selected disabled>No buildings available</option>';
  if (current) select.value = current;
  updateBuildingActions();
}

function selectedBuilding() {
  const id = Number($("buildingList").value);
  return allBuildings.find((building) => building.id === id) || null;
}

function updateBuildingActions() {
  const building = selectedBuilding();
  if (!building) {
    $("buildingDraw").disabled = true;
    $("buildingDelete").disabled = true;
    return;
  }
  const hasShape = Array.isArray(building.footprint) && building.footprint.length >= 3;
  $("buildingDraw").textContent = hasShape ? "Redraw shape" : "Draw shape";
  $("buildingDraw").disabled = false;
  $("buildingDelete").disabled = false;
}

$("buildingList").addEventListener("change", updateBuildingActions);

$("buildingDraw").addEventListener("click", () => {
  const building = selectedBuilding();
  if (building) startDrawing(building.id, building.footprint, building.height_m);
});

$("buildingDelete").addEventListener("click", async () => {
  const building = selectedBuilding();
  if (!building) return;
  if (!confirm(`Delete ${building.name}? This also deletes its rooms.`)) return;
  try {
    await api("/api/classrooms/buildings/" + building.id, "DELETE");
    await loadBuildings();
    await loadBuildingList();
    await loadBuildingShapes();
    await refreshRooms();
  } catch (err) {
    flash($("formMsg"), err.message, false);
  }
});

// ---------- USERS ----------
async function loadUsers() {
  const { users } = await api("/api/users");
  $("userCount").textContent = users.length;
  const ul = $("userList");
  ul.innerHTML = "";
  if (!users.length) {
    ul.innerHTML = '<li class="empty-note">No accounts available.</li>';
    return;
  }
  users.forEach((u) => {
    const isMe = u.id === me.id;
    const pending = u.approval_status === "pending";
    const status = u.approval_status || "approved";
    const li = document.createElement("li");
    li.innerHTML = `<div class="item-main"><div class="item-title">${escapeHtml(u.full_name)}${isMe ? " (you)" : ""}</div>
      <div class="item-sub">@${escapeHtml(u.username)} · ${escapeHtml(u.id_number || "No ID")} · <strong>${escapeHtml(status)}</strong></div></div>
      <div class="item-actions">
        ${pending ? `<button class="link-btn" data-act="approve" type="button">Approve</button><button class="link-btn danger" data-act="reject" type="button">Reject</button>` : ""}
        <select ${isMe ? "disabled" : ""}>
          ${["admin", "staff", "student"].map((r) => `<option value="${r}" ${r === u.role ? "selected" : ""}>${r}</option>`).join("")}
        </select>
        ${isMe ? "" : '<button class="link-btn danger" data-act="delete" type="button">Delete</button>'}
      </div>`;
    li.querySelector('[data-act="approve"]')?.addEventListener("click", async () => {
      try { await api(`/api/users/${u.id}/approval`, "PUT", { status: "approved" }); flash($("userMsg"), "Account approved.", true); await loadUsers(); }
      catch (err) { flash($("userMsg"), err.message, false); }
    });
    li.querySelector('[data-act="reject"]')?.addEventListener("click", async () => {
      try { await api(`/api/users/${u.id}/approval`, "PUT", { status: "rejected" }); flash($("userMsg"), "Account rejected.", true); await loadUsers(); }
      catch (err) { flash($("userMsg"), err.message, false); }
    });
    li.querySelector("select").addEventListener("change", async (e) => {
      try { await api(`/api/users/${u.id}/role`, "PUT", { role: e.target.value }); flash($("userMsg"), "Role updated.", true); }
      catch (err) { flash($("userMsg"), err.message, false); loadUsers(); }
    });
    const del = li.querySelector('[data-act="delete"]');
    if (del) del.addEventListener("click", async () => {
      if (!confirm(`Delete account @${u.username}? Their location history is deleted too.`)) return;
      try { await api("/api/users/" + u.id, "DELETE"); await loadUsers(); }
      catch (err) { flash($("userMsg"), err.message, false); }
    });
    ul.appendChild(li);
  });
}

$("createUser").addEventListener("click", async () => {
  const payload = {
    full_name: $("newFullName").value.trim(),
    username: $("newUsername").value.trim(),
    password: $("newPassword").value,
    role: $("newRole").value,
  };
  if (payload.full_name.length < 2 || payload.full_name.length > 150) {
    return flash($("userMsg"), "Full name must be between 2 and 150 characters.", false);
  }
  if (!/^[A-Za-z0-9._-]{3,50}$/.test(payload.username)) {
    return flash($("userMsg"), "Username must be 3-50 characters using letters, numbers, dots, underscores or hyphens.", false);
  }
  if (payload.password.length < 8 || new TextEncoder().encode(payload.password).length > 72) {
    return flash($("userMsg"), "Password must be at least 8 characters and no more than 72 UTF-8 bytes.", false);
  }
  if (!["admin", "staff", "student"].includes(payload.role)) {
    return flash($("userMsg"), "Select a valid account role.", false);
  }
  try {
    await api("/api/users", "POST", payload);
    ["newFullName", "newUsername", "newPassword"].forEach((id) => ($(id).value = ""));
    flash($("userMsg"), "Account created.", true);
    await loadUsers();
  } catch (err) {
    flash($("userMsg"), err.message, false);
  }
});

// ---------- HISTORY ----------
let trailLineId = null;
async function loadHistoryUsers() {
  const { users } = await api("/api/users");
  const trackedUsers = users
    .filter((u) => u.role !== "admin")
    .map((u) => `<option value="${u.id}">${escapeHtml(u.full_name)} (${u.role})</option>`);
  $("historyUser").innerHTML = trackedUsers.length
    ? trackedUsers.join("")
    : '<option value="" selected disabled>No tracked users available</option>';
  $("showTrail").disabled = trackedUsers.length === 0;
}
function clearTrail() {
  if (map.getLayer("trail-line")) map.removeLayer("trail-line");
  if (map.getLayer("trail-points")) map.removeLayer("trail-points");
  if (map.getSource("trail")) map.removeSource("trail");
  $("historySummary").textContent = "";
}
$("clearTrail").addEventListener("click", clearTrail);
$("showTrail").addEventListener("click", async () => {
  const id = $("historyUser").value;
  if (!id) return;
  clearTrail();
  try {
    const { history } = await api("/api/locations/history/" + id);
    if (history.length === 0) {
      $("historySummary").textContent = "No location history recorded for this user yet.";
      return;
    }
    const points = history.slice().reverse().map((h) => [h.lng, h.lat]);
    map.addSource("trail", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: [
          { type: "Feature", geometry: { type: "LineString", coordinates: points }, properties: {} },
          ...points.map((c, i) => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: { end: i === points.length - 1 ? 1 : 0, start: i === 0 ? 1 : 0 } })),
        ],
      },
    });
    map.addLayer({ id: "trail-line", type: "line", source: "trail", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#b8791a", "line-width": 4, "line-opacity": 0.85 } });
    map.addLayer({
      id: "trail-points", type: "circle", source: "trail", filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 7,
        "circle-color": ["case", ["==", ["get", "start"], 1], "#245e30", ["==", ["get", "end"], 1], "#9c3b2c", "#b8791a"],
        "circle-stroke-width": 2, "circle-stroke-color": "#fff",
      },
    });
    const lons = points.map((p) => p[0]), lats = points.map((p) => p[1]);
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 60, maxZoom: 19.5, duration: 600 });
    $("historySummary").textContent =
      `${history.length} point(s), from ${history[history.length - 1].logged_at} to ${history[0].logged_at}.`;
  } catch (err) {
    $("historySummary").textContent = err.message;
  }
});

initLegend();

map.on("load", async () => {
const errors = [];
for (const load of [loadBuildingShapes, () => loadBoundary(true), loadWalkways, refreshRooms]) {
  try {
    await load();
  } catch (error) {
    errors.push(error.message);
  }
}
await loadPanoramas().catch((error) => {
  errors.push(error.message);
  console.error("Campus 360 panoramas could not be loaded:", error);
});
if (errors.length) flash($("formMsg"), `Some admin map data could not be loaded: ${errors.join(" ")}`, false);
});
