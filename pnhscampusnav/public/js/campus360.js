import * as maplibregl from "/vendor/maplibre/maplibre-gl.mjs";

export function initCampus360(map) {
  const dialog = document.getElementById("campus360Dialog");
  const closeButton = document.getElementById("campus360Close");
  const openButton = document.getElementById("campus360Open");
  const title = document.getElementById("campus360Title");
  const description = document.getElementById("campus360Description");
  const status = document.getElementById("campus360Status");
  const viewerElement = document.getElementById("campus360Viewer");
  const markers = new Map();
  let panoramas = [];
  let loaded = false;
  let viewer = null;
  let loadError = "";
  let activeRequest = 0;
  let returnFocus = null;

  function setStatus(message) {
    status.textContent = message;
  }

  function destroyViewer() {
    activeRequest += 1;
    if (viewer) {
      viewer.destroy();
      viewer = null;
    }
    viewerElement.replaceChildren();
  }

  function close() {
    destroyViewer();
    dialog.classList.add("hidden-form");
    dialog.setAttribute("aria-hidden", "true");
    setStatus("");
    if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
  }

  function show(panorama, trigger) {
    returnFocus = trigger || openButton;
    destroyViewer();
    title.textContent = panorama.title;
    description.textContent = panorama.description || "";
    dialog.classList.remove("hidden-form");
    dialog.setAttribute("aria-hidden", "false");
    setStatus("Loading panorama…");
    closeButton.focus();
    const request = activeRequest;

    window.requestAnimationFrame(() => {
      if (request !== activeRequest || dialog.classList.contains("hidden-form")) return;
      if (!window.pannellum || typeof window.pannellum.viewer !== "function") {
        setStatus("The Campus 360 viewer could not load. Check your internet connection and try again.");
        return;
      }

      try {
        const instance = window.pannellum.viewer(viewerElement, {
          type: "equirectangular",
          panorama: `/api/panoramas/${encodeURIComponent(panorama.id)}/image`,
          autoLoad: true,
          showZoomCtrl: true,
          compass: true,
          hfov: 100
        });
        viewer = instance;
        instance.on("load", () => {
          if (viewer === instance) setStatus("");
        });
        instance.on("error", () => {
          if (viewer === instance) setStatus("This panorama could not be displayed.");
        });
      } catch (error) {
        console.error("Campus 360 viewer failed to initialize:", error);
        setStatus("This panorama could not be displayed.");
      }
    });
  }

  async function load() {
    loadError = "";
    let response;
    try {
      response = await fetch("/api/panoramas");
    } catch (error) {
      loadError = "Could not connect to the Campus 360 service.";
      throw new Error(loadError, { cause: error });
    }

    if (!response.ok) {
      loadError = `Campus 360 could not be loaded (HTTP ${response.status}).`;
      throw new Error(loadError);
    }

    let result;
    try {
      result = await response.json();
    } catch (error) {
      loadError = "The Campus 360 service returned invalid JSON.";
      throw new Error(loadError, { cause: error });
    }
    if (!result || !Array.isArray(result.panoramas)) {
      loadError = "The Campus 360 service returned an invalid response.";
      throw new Error(loadError);
    }
    panoramas = result.panoramas;
    loaded = true;

    markers.forEach((marker) => marker.remove());
    markers.clear();

    panoramas.forEach((panorama) => {
      const element = document.createElement("button");
      element.type = "button";
      element.className = "campus360-marker";
      element.textContent = "360";
      element.setAttribute("aria-label", `Open Campus 360 panorama: ${panorama.title}`);
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        show(panorama, element);
      });

      const marker = new maplibregl.Marker({ element })
        .setLngLat([Number(panorama.lng), Number(panorama.lat)])
        .addTo(map);
      markers.set(String(panorama.id), marker);
    });

    return panoramas;
  }

  async function openLatest() {
    if (!loaded) {
      returnFocus = openButton;
      title.textContent = "Campus 360";
      description.textContent = "";
      dialog.classList.remove("hidden-form");
      dialog.setAttribute("aria-hidden", "false");
      setStatus("Loading Campus 360 panoramas…");
      closeButton.focus();
      try {
        await load();
      } catch (error) {
        console.error("Campus 360 panoramas could not be loaded:", error);
        setStatus(loadError);
        return;
      }
      if (dialog.classList.contains("hidden-form")) return;
    }
    if (loadError) {
      dialog.classList.remove("hidden-form");
      dialog.setAttribute("aria-hidden", "false");
      title.textContent = "Campus 360";
      description.textContent = "";
      setStatus(loadError);
      closeButton.focus();
      return;
    }
    if (!panoramas.length) {
      dialog.classList.remove("hidden-form");
      dialog.setAttribute("aria-hidden", "false");
      title.textContent = "Campus 360";
      description.textContent = "";
      setStatus("No Campus 360 panoramas are available yet.");
      closeButton.focus();
      return;
    }
    show(panoramas[0], openButton);
  }

  openButton.addEventListener("click", openLatest);
  closeButton.addEventListener("click", close);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !dialog.classList.contains("hidden-form")) close();
  });

  return { load, open: show };
}
