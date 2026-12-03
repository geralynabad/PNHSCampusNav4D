const IMAGERY_SOURCE = "esri-world-imagery-source";
const IMAGERY_LAYER = "esri-world-imagery";
const IMAGERY_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

export function initMapViewControls(map) {
  const controls = document.getElementById("mapViewSwitch");
  if (!controls) return;

  const buttons = Array.from(controls.querySelectorAll("[data-map-view]"));
  let mode = "3d";
  let baseLayers = [];
  let appliedMode = null;

  const setMode = (nextMode) => {
    mode = nextMode;
    buttons.forEach((button) => {
      const active = button.dataset.mapView === mode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });

    if (!map.isStyleLoaded() || !map.getSource(IMAGERY_SOURCE)) return;
    if (appliedMode === mode) return;

    baseLayers.forEach(({ id, visibility }) => {
      if (map.getLayer(id)) {
        const nextVisibility = mode === "satellite" ? "none" : visibility;
        if (map.getLayoutProperty(id, "visibility") !== nextVisibility) {
          map.setLayoutProperty(id, "visibility", nextVisibility);
        }
      }
    });
    const imageryVisibility = mode === "satellite" ? "visible" : "none";
    if (map.getLayoutProperty(IMAGERY_LAYER, "visibility") !== imageryVisibility) {
      map.setLayoutProperty(IMAGERY_LAYER, "visibility", imageryVisibility);
    }

    const buildingsLayer = map.getLayer("campus-buildings-3d");
    if (buildingsLayer) {
      const buildingsVisibility = mode === "satellite" ? "none" : "visible";
      if (map.getLayoutProperty(buildingsLayer.id, "visibility") !== buildingsVisibility) {
        map.setLayoutProperty(buildingsLayer.id, "visibility", buildingsVisibility);
      }
    }

    appliedMode = mode;
  };

  buttons.forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mapView));
  });

  map.on("load", () => {
    baseLayers = map.getStyle().layers.map((layer) => ({
      id: layer.id,
      visibility: map.getLayoutProperty(layer.id, "visibility") || "visible",
    }));

    map.addSource(IMAGERY_SOURCE, {
      type: "raster",
      tiles: [IMAGERY_TILES],
      tileSize: 256,
      attribution: "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    });
    map.addLayer({
      id: IMAGERY_LAYER,
      type: "raster",
      source: IMAGERY_SOURCE,
      layout: { visibility: "none" },
    });
    setMode(mode);
  });
}
