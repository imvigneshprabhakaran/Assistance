(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const form = $("#route-form");
  const originInput = $("#origin");
  const destinationInput = $("#destination");
  const formMessage = $("#form-message");
  const planButton = $("#plan-button");
  const suggestButton = $("#suggest-button");
  const results = $("#results");
  const navigationCard = $("#navigation-card");
  const navigationButton = $("#navigation-button");
  const voiceButton = $("#voice-button");
  const threeDButton = document.getElementById("3d-button");
  const suggestions = $("#suggestions");
  const suggestionMessage = $("#suggestion-message");
  const suggestionList = $("#suggestion-list");
  const mapStatus = $("#map-status");
  const modeButtons = [...document.querySelectorAll(".mode-button")];
  const effortButtons = [...document.querySelectorAll(".effort-button")];
  const effortCopy = {
    low: "An easy, relaxed pace",
    medium: "A steady, comfortable pace",
    high: "A brisk, challenging pace",
  };
  const effortSpecs = {
    cycling: {
      low: { speed: 10, met: 4 },
      medium: { speed: 15, met: 6.8 },
      high: { speed: 20, met: 10 },
    },
    walking: {
      low: { speed: 3, met: 2.8 },
      medium: { speed: 4.5, met: 3.5 },
      high: { speed: 6, met: 5 },
    },
  };
  const weatherDescriptions = {
    0: ["Clear sky", "☀"], 1: ["Mostly clear", "🌤"], 2: ["Partly cloudy", "⛅"],
    3: ["Overcast", "☁"], 45: ["Foggy", "〰"], 48: ["Rime fog", "〰"],
    51: ["Light drizzle", "🌦"], 53: ["Drizzle", "🌦"], 55: ["Heavy drizzle", "🌧"],
    56: ["Freezing drizzle", "🌧"], 57: ["Freezing drizzle", "🌧"],
    61: ["Light rain", "🌦"], 63: ["Rain", "🌧"], 65: ["Heavy rain", "🌧"],
    66: ["Freezing rain", "🌧"], 67: ["Freezing rain", "🌧"],
    71: ["Light snow", "🌨"], 73: ["Snow", "🌨"], 75: ["Heavy snow", "❄"],
    77: ["Snow grains", "🌨"], 80: ["Rain showers", "🌦"], 81: ["Rain showers", "🌧"],
    82: ["Heavy showers", "🌧"], 85: ["Snow showers", "🌨"], 86: ["Heavy snow showers", "❄"],
    95: ["Thunderstorm", "⛈"], 96: ["Thunderstorm", "⛈"], 99: ["Thunderstorm", "⛈"],
  };
  const streetStyleUrl = "https://tiles.openfreemap.org/styles/liberty";
  const map = new maplibregl.Map({
    container: "map",
    style: streetStyleUrl,
    center: [-0.09, 51.505],
    zoom: 12,
    attributionControl: false,
    maxPitch: 60,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), "bottom-right");
  map.on("style.load", renderMapOverlays);

  let mode = "cycling";
  let effort = "medium";
  let originCoordinates = null;
  let routeGeometry = null;
  let routeStart = null;
  let routeFinish = null;
  let routeRoundTrip = false;
  let suggestedRides = [];
  let operationId = 0;
  let lastNominatimRequestAt = 0;
  let locationWatchId = null;
  let navigationWakeLock = null;
  let wakeLockRequestPending = false;
  let userLocationMarker = null;
  let isNavigating = false;
  let isRerouting = false;
  let voiceGuidanceEnabled = true;
  let navigationProgressKm = 0;
  let navigationSegmentIndex = 0;
  let navigationCumulativeKm = [];
  let navigationManeuvers = [];
  let spokenManeuverIndex = -1;
  let offRouteReadings = 0;
  let activeMapStyle = "streets";
  let mapStyleChangeId = 0;
  let is3DEnabled = false;
  let mapRouteEndpoints = [];
  let signalCoordinates = [];
  let userLocationCoordinates = null;
  let userLocationHeading = null;
  let userLocationAccuracy = null;
  let mapMarkers = [];

  modeButtons.forEach((button) => button.addEventListener("click", () => {
    const previousMode = mode;
    mode = button.dataset.mode;
    selectModeButton(mode);
    if (routeGeometry && routeStart && routeFinish) {
      rerouteForMode(previousMode);
    } else {
      $("#legend-mode").textContent = `${mode === "cycling" ? "Cycling" : "Walking"} route`;
    }
  }));

  effortButtons.forEach((button) => button.addEventListener("click", () => {
    effort = button.dataset.effort;
    effortButtons.forEach((item) => {
      const selected = item === button;
      item.classList.toggle("selected", selected);
      item.setAttribute("aria-pressed", String(selected));
    });
    $("#effort-hint").textContent = effortCopy[effort];
    if (routeGeometry) updateRouteStats(routeGeometry, routeGeometry.coordinates);
    if (suggestedRides.length) {
      suggestedRides.forEach((ride) => {
        ride.estimate = estimateRoute(ride.geometry.coordinates, "cycling");
      });
      renderSuggestions(suggestedRides);
    }
  }));

  $("#locate-button").addEventListener("click", locateUser);
  $("#map-locate-button").addEventListener("click", locateUser);
  $("#clear-button").addEventListener("click", clearRoute);
  document.querySelectorAll(".map-style-button").forEach((button) => {
    button.addEventListener("click", () => changeMapStyle(button.dataset.mapStyle));
  });
  threeDButton.addEventListener("click", toggle3DView);
  suggestButton.addEventListener("click", suggestNearbyRides);
  navigationButton.addEventListener("click", () => {
    if (isNavigating) stopNavigation("Navigation paused");
    else startNavigation();
  });
  voiceButton.addEventListener("click", toggleVoiceGuidance);
  document.addEventListener("visibilitychange", () => {
    if (isNavigating && document.visibilityState === "visible") requestNavigationWakeLock();
  });
  suggestionList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-suggestion-index]");
    if (!button) return;
    const ride = suggestedRides[Number(button.dataset.suggestionIndex)];
    if (ride) showSuggestedRide(ride);
  });
  originInput.addEventListener("input", () => { originCoordinates = null; });
  form.addEventListener("submit", planRoute);
  $("#weight").addEventListener("input", () => {
    if (routeGeometry) updateRouteStats(routeGeometry, routeGeometry.coordinates);
  });

  async function planRoute(event) {
    event.preventDefault();
    stopNavigation("Navigation stopped");
    const destinationText = destinationInput.value.trim();
    const originText = originInput.value.trim();
    if (!destinationText) {
      showMessage("Enter a destination to plan your route.");
      destinationInput.focus();
      return;
    }
    if (!originCoordinates && !originText) {
      showMessage("Enter a starting point or use the location button.");
      originInput.focus();
      return;
    }

    const requestId = ++operationId;
    setLoading(true);
    showMessage("");
    try {
      const start = originCoordinates || await geocode(originText);
      const finish = await geocode(destinationText);
      mapStatus.textContent = `Route to ${destinationText}`;
      const geometry = await getRoute(start, finish);
      if (requestId !== operationId) return;
      if (!geometry.coordinates || geometry.coordinates.length < 2) {
        throw new Error("The routing service returned an empty route. Try different locations.");
      }
      routeStart = start;
      routeFinish = finish;
      routeRoundTrip = false;
      routeGeometry = geometry;
      prepareNavigationRoute(geometry.coordinates);
      drawRoute(geometry, start, finish);
      updateRouteStats(geometry, geometry.coordinates);
      results.hidden = false;
      navigationCard.hidden = false;
      $("#route-summary").textContent = destinationText;
      mapStatus.textContent = `${originText || "Your location"} → ${destinationText}`;
      $("#weather-description").textContent = "Checking forecast…";
      $("#signals-value").textContent = "Checking…";
      fetchWeather(finish, requestId).catch((error) => {
        if (requestId !== operationId) return;
        $("#weather-description").textContent = "Weather unavailable right now";
        console.warn("Weather lookup failed:", error);
      });
      fetchTrafficSignals(geometry.coordinates, requestId).catch((error) => {
        if (requestId !== operationId) return;
        $("#signals-value").textContent = "Unavailable";
        console.warn("Traffic signal lookup failed:", error);
      });
    } catch (error) {
      if (requestId === operationId) {
        showMessage(error.message || "We couldn't plan that route. Please try again.");
        mapStatus.textContent = "Your next adventure starts here";
      }
    } finally {
      if (requestId === operationId) setLoading(false);
    }
  }

  function setLoading(isLoading, label = "Finding your route…") {
    planButton.disabled = isLoading;
    suggestButton.disabled = isLoading;
    modeButtons.forEach((button) => { button.disabled = isLoading; });
    effortButtons.forEach((button) => { button.disabled = isLoading; });
    planButton.querySelector("span:first-child").textContent = isLoading ? label : "Plan my route";
  }

  function selectModeButton(selectedMode) {
    modeButtons.forEach((button) => {
      const selected = button.dataset.mode === selectedMode;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    $("#legend-mode").textContent = `${selectedMode === "cycling" ? "Cycling" : "Walking"} route`;
  }

  async function rerouteForMode(previousMode) {
    const requestId = ++operationId;
    setLoading(true);
    modeButtons.forEach((button) => { button.disabled = true; });
    showMessage("");
    try {
      let geometry = await getRoute(routeStart, routeFinish);
      if (requestId !== operationId) return;
      if (routeRoundTrip) geometry = makeRoundTrip(geometry);
      routeGeometry = geometry;
      prepareNavigationRoute(geometry.coordinates);
      drawRoute(geometry, routeStart, routeFinish, routeRoundTrip);
      updateRouteStats(geometry, geometry.coordinates);
      $("#signals-value").textContent = "Checking…";
      fetchTrafficSignals(geometry.coordinates, requestId).catch((error) => {
        if (requestId !== operationId) return;
        $("#signals-value").textContent = "Unavailable";
        console.warn("Traffic signal lookup failed:", error);
      });
    } catch (error) {
      if (requestId === operationId) {
        mode = previousMode;
        selectModeButton(mode);
        showMessage(error.message || "We couldn't update the route for that mode.");
      }
    } finally {
      if (requestId === operationId) {
        modeButtons.forEach((button) => { button.disabled = false; });
        setLoading(false);
      }
    }
  }

  async function suggestNearbyRides() {
    stopNavigation("Navigation stopped");
    const requestId = ++operationId;
    mode = "cycling";
    selectModeButton(mode);
    setLoading(true, "Finding nearby rides…");
    suggestions.hidden = false;
    suggestionMessage.textContent = "Finding nearby parks and places…";
    suggestionList.replaceChildren();
    suggestedRides = [];
    showMessage("");

    try {
      const start = await getCurrentLocation();
      if (requestId !== operationId) return;
      originCoordinates = start;
      originInput.value = "My current location";
      map.easeTo({ center: start, zoom: 13 });

      const destinations = await fetchNearbyDestinations(start);
      if (requestId !== operationId) return;
      const speed = effortSpecs.cycling[effort].speed;
      const picks = selectNearbyDestinations(destinations, speed);
      if (!picks.length) {
        throw new Error("No nearby parks or places were found. Try planning a route to a destination instead.");
      }

      const rides = [];
      for (let index = 0; index < picks.length; index += 1) {
        if (requestId !== operationId) return;
        const destination = picks[index];
        suggestionMessage.textContent = `Routing ride ${index + 1} of ${picks.length}…`;
        try {
          const outbound = await getRoute(start, destination.coordinates);
          if (requestId !== operationId) return;
          const geometry = makeRoundTrip(outbound);
          rides.push({
            name: destination.name,
            category: destination.category,
            start,
            coordinates: destination.coordinates,
            geometry,
            estimate: estimateRoute(geometry.coordinates, "cycling"),
          });
        } catch (error) {
          console.warn(`Couldn't route to ${destination.name}:`, error);
        }
        if (index < picks.length - 1) await new Promise((resolve) => setTimeout(resolve, 750));
      }
      if (requestId !== operationId) return;
      if (!rides.length) {
        throw new Error("We couldn't route to the nearby places. Please try again shortly.");
      }
      suggestedRides = rides;
      renderSuggestions(rides);
      suggestionMessage.textContent = "Round-trip estimates from your current location. Choose a ride to see it on the map.";
      mapStatus.textContent = "Nearby cycling rides from your location";
    } catch (error) {
      if (requestId === operationId) {
        suggestionMessage.textContent = error.message || "We couldn't find nearby rides. Please try again.";
      }
    } finally {
      if (requestId === operationId) setLoading(false);
    }
  }

  function renderSuggestions(rides) {
    const cards = rides.map((ride, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "suggestion-card";
      card.dataset.suggestionIndex = String(index);
      card.setAttribute("aria-label", `View round-trip cycling route to ${ride.name}`);

      const icon = document.createElement("span");
      icon.className = "suggestion-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "↗";
      const copy = document.createElement("span");
      copy.className = "suggestion-copy";
      const title = document.createElement("strong");
      title.textContent = ride.name;
      const detail = document.createElement("span");
      detail.textContent = `${ride.category} · ${ride.estimate.distanceKm.toFixed(1)} km · about ${formatDuration(ride.estimate.durationHours * 60)}`;
      const arrow = document.createElement("span");
      arrow.className = "suggestion-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "→";
      copy.append(title, detail);
      card.append(icon, copy, arrow);
      return card;
    });
    suggestionList.replaceChildren(...cards);
  }

  function selectNearbyDestinations(destinations, speedKmh) {
    const candidates = destinations
      .filter((destination) => destination.distanceKm >= 0.6 && destination.distanceKm <= 6.5)
      .sort((left, right) => left.distanceKm - right.distanceKm);
    const targetDistances = [
      speedKmh * 0.15,
      speedKmh * 0.3,
      Math.min(6, speedKmh * 0.45),
    ];
    const picks = [];
    for (const target of targetDistances) {
      const candidate = candidates
        .filter((item) => !picks.some((pick) =>
          pick.id === item.id || haversine(pick.coordinates[1], pick.coordinates[0], item.coordinates[1], item.coordinates[0]) < 0.25,
        ))
        .sort((left, right) => Math.abs(left.distanceKm - target) - Math.abs(right.distanceKm - target))[0];
      if (candidate) picks.push(candidate);
    }
    return picks;
  }

  async function fetchNearbyDestinations([longitude, latitude]) {
    const radius = 7000;
    const latitudePadding = radius / 111320;
    const longitudePadding = latitudePadding / Math.max(0.01, Math.cos(latitude * Math.PI / 180));
    const viewbox = [
      longitude - longitudePadding,
      latitude + latitudePadding,
      longitude + longitudePadding,
      latitude - latitudePadding,
    ].join(",");
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.search = new URLSearchParams({
      q: "park",
      format: "jsonv2",
      limit: "30",
      bounded: "1",
      viewbox,
    });
    const response = await fetchNominatim(url);
    if (!response.ok) throw new Error("Nearby park search is unavailable. Please try again.");
    const places = await response.json();
    const seenNames = new Set();
    return places.flatMap((place) => {
      const name = place.name;
      const placeLongitude = Number(place.lon);
      const placeLatitude = Number(place.lat);
      if (place.category !== "leisure" || place.type !== "park" || !name || !Number.isFinite(placeLongitude) || !Number.isFinite(placeLatitude)) return [];
      const normalizedName = name.trim().toLocaleLowerCase();
      if (!normalizedName || seenNames.has(normalizedName)) return [];
      seenNames.add(normalizedName);
      return [{
        id: `${place.osm_type}/${place.osm_id}`,
        name: name.trim(),
        category: "Park",
        coordinates: [placeLongitude, placeLatitude],
        distanceKm: haversine(latitude, longitude, placeLatitude, placeLongitude),
      }];
    });
  }

  async function fetchNominatim(url) {
    const wait = Math.max(0, 1000 - (Date.now() - lastNominatimRequestAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    lastNominatimRequestAt = Date.now();
    return fetch(url);
  }

  async function queryOverpass(query) {
    let lastError;
    for (const endpoint of [
      "https://overpass.kumi.systems/api/interpreter",
      "https://overpass.private.coffee/api/interpreter",
    ]) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: new URLSearchParams({ data: query }),
        });
        if (!response.ok) throw new Error(`OpenStreetMap search returned HTTP ${response.status}`);
        return await response.json();
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("OpenStreetMap search is unavailable.");
  }

  function showMessage(message) {
    formMessage.textContent = message;
  }

  async function geocode(query) {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.search = new URLSearchParams({ q: query, format: "jsonv2", limit: "1" });
    const response = await fetchNominatim(url);
    if (!response.ok) throw new Error("Place search is unavailable. Please try again in a moment.");
    const matches = await response.json();
    if (!matches.length) throw new Error(`Couldn't find “${query}”. Try a nearby town or address.`);
    return [Number(matches[0].lon), Number(matches[0].lat)];
  }

  async function getRoute(start, finish) {
    const profile = mode === "cycling" ? "fastbike" : "trekking";
    const url = new URL("https://brouter.de/brouter");
    url.search = new URLSearchParams({
      lonlats: `${start[0]},${start[1]}|${finish[0]},${finish[1]}`,
      profile,
      alternativeidx: "0",
      format: "geojson",
      trackname: "Wayfarer route",
    });
    let response;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      response = await fetch(url);
      if (response.ok) break;
      const errorText = await response.text();
      const retryable = response.status === 429 || response.status >= 500 || errorText.includes("thread-priority-watchdog");
      if (!retryable || attempt === 1) {
        throw new Error(response.status === 400
          ? "No route was found for those places and travel mode."
          : "The route service is unavailable. Please try again shortly.");
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    const data = await response.json();
    const feature = data.type === "FeatureCollection" ? data.features?.[0] : data;
    if (!feature?.geometry || feature.geometry.type !== "LineString") {
      throw new Error("No suitable route was found between those places.");
    }
    return feature.geometry;
  }

  async function changeMapStyle(styleName) {
    const changeId = ++mapStyleChangeId;
    const previousStyle = activeMapStyle;
    if (!["streets", "satellite", "terrain"].includes(styleName)) return;
    activeMapStyle = styleName;
    document.querySelectorAll(".map-style-button").forEach((button) => {
      const selected = button.dataset.mapStyle === styleName;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });

    try {
      if (styleName === "streets") {
        map.setStyle(streetStyleUrl, { diff: false });
        $("#map-attribution").innerHTML = '<a href="https://openfreemap.org/" target="_blank" rel="noreferrer">© OpenFreeMap</a> · © OpenMapTiles · © OpenStreetMap · <a href="https://brouter.de/" target="_blank" rel="noreferrer">BRouter</a>';
        return;
      }

      const response = await fetch(streetStyleUrl);
      if (!response.ok) throw new Error(`Map style request returned HTTP ${response.status}`);
      const style = await response.json();
      if (changeId !== mapStyleChangeId) return;
      style.sources = { ...style.sources };
      style.layers = style.layers.filter((layer) =>
        layer.id !== "background" && (layer.type === "symbol" || layer.type === "line" || layer.id === "building-3d"),
      );
      style.sources.wayfarerRaster = {
        type: "raster",
        tileSize: 256,
        tiles: [styleName === "satellite"
          ? "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
          : "https://a.tile.opentopomap.org/{z}/{x}/{y}.png"],
      };
      style.layers.unshift({
        id: "wayfarer-raster-base",
        type: "raster",
        source: "wayfarerRaster",
        paint: { "raster-opacity": 1 },
      });
      map.setStyle(style, { diff: false });
      $("#map-attribution").innerHTML = styleName === "satellite"
        ? 'Imagery © <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri, Maxar, Earthstar Geographics</a> · Map data © OpenStreetMap · <a href="https://brouter.de/" target="_blank" rel="noreferrer">BRouter</a>'
        : '<a href="https://opentopomap.org/" target="_blank" rel="noreferrer">© OpenTopoMap (CC-BY-SA)</a> · © OpenStreetMap · <a href="https://brouter.de/" target="_blank" rel="noreferrer">BRouter</a>';
    } catch (error) {
      if (changeId !== mapStyleChangeId) return;
      activeMapStyle = previousStyle;
      document.querySelectorAll(".map-style-button").forEach((button) => {
        const selected = button.dataset.mapStyle === previousStyle;
        button.classList.toggle("selected", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
      mapStatus.textContent = `Couldn't load ${styleName} map tiles. Please try another map layer.`;
      console.error("Map style change failed:", error);
    }
  }

  function toggle3DView() {
    is3DEnabled = !is3DEnabled;
    const button = threeDButton;
    button.classList.toggle("selected", is3DEnabled);
    button.setAttribute("aria-pressed", String(is3DEnabled));
    button.title = is3DEnabled ? "Return to a flat map view" : "Show extruded buildings in a tilted view";
    map.easeTo({
      pitch: is3DEnabled ? 55 : 0,
      zoom: is3DEnabled ? Math.max(map.getZoom(), 15) : map.getZoom(),
      duration: 500,
    });
  }

  function renderMapOverlays() {
    if (!map.isStyleLoaded()) return;
    for (const layerId of ["wayfarer-accuracy-fill", "wayfarer-route-line", "wayfarer-signals"]) {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
    }
    for (const sourceId of ["wayfarer-accuracy", "wayfarer-route", "wayfarer-signals"]) {
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    }
    mapMarkers.forEach((marker) => marker.remove());
    mapMarkers = [];
    if (userLocationMarker) userLocationMarker.remove();
    userLocationMarker = null;

    if (userLocationCoordinates && Number.isFinite(userLocationAccuracy)) {
      map.addSource("wayfarer-accuracy", {
        type: "geojson",
        data: locationAccuracyPolygon(userLocationCoordinates, userLocationAccuracy),
      });
      map.addLayer({
        id: "wayfarer-accuracy-fill",
        type: "fill",
        source: "wayfarer-accuracy",
        paint: {
          "fill-color": "#367de0",
          "fill-opacity": 0.12,
          "fill-outline-color": "#367de0",
        },
      });
    }
    if (routeGeometry) {
      map.addSource("wayfarer-route", {
        type: "geojson",
        data: { type: "Feature", properties: {}, geometry: routeGeometry },
      });
      map.addLayer({
        id: "wayfarer-route-line",
        type: "line",
        source: "wayfarer-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#39845b", "line-width": 5, "line-opacity": 0.95 },
      });
    }
    if (signalCoordinates.length) {
      map.addSource("wayfarer-signals", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: signalCoordinates.map(([longitude, latitude]) => ({
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: [longitude, latitude] },
          })),
        },
      });
      map.addLayer({
        id: "wayfarer-signals",
        type: "circle",
        source: "wayfarer-signals",
        paint: {
          "circle-radius": 4,
          "circle-color": "#e2a247",
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 1.5,
        },
      });
    }

    for (const endpoint of mapRouteEndpoints) {
      const element = document.createElement("span");
      element.className = `custom-marker ${endpoint.kind}`;
      const marker = new maplibregl.Marker({ element, anchor: "center" })
        .setLngLat(endpoint.coordinates)
        .addTo(map);
      marker.getElement().title = endpoint.title;
      mapMarkers.push(marker);
    }
    if (userLocationCoordinates) {
      const element = document.createElement("span");
      element.className = "user-location-marker";
      element.innerHTML = '<span class="user-location-arrow" aria-hidden="true">▲</span>';
      userLocationMarker = new maplibregl.Marker({ element, anchor: "center" })
        .setLngLat(userLocationCoordinates)
        .addTo(map);
      const arrow = userLocationMarker.getElement().querySelector(".user-location-arrow");
      if (Number.isFinite(userLocationHeading)) arrow.style.transform = `rotate(${userLocationHeading}deg)`;
    }
  }

  function locationAccuracyPolygon([longitude, latitude], radiusMeters) {
    const coordinates = [];
    const longitudeScale = 111320 * Math.max(0.01, Math.cos(latitude * Math.PI / 180));
    for (let index = 0; index <= 64; index += 1) {
      const angle = index / 64 * Math.PI * 2;
      coordinates.push([
        longitude + Math.cos(angle) * radiusMeters / longitudeScale,
        latitude + Math.sin(angle) * radiusMeters / 111320,
      ]);
    }
    return {
      type: "Feature",
      properties: {},
      geometry: { type: "Polygon", coordinates: [coordinates] },
    };
  }

  function drawRoute(geometry, start, finish) {
    signalCoordinates = [];
    mapRouteEndpoints = [
      { coordinates: start, kind: "start", title: "Starting point" },
      { coordinates: finish, kind: "end", title: routeRoundTrip ? "Ride destination" : "Destination" },
    ];
    renderMapOverlays();
    const coordinates = geometry.coordinates;
    const bounds = coordinates.reduce((result, [longitude, latitude]) => ({
      west: Math.min(result.west, longitude),
      south: Math.min(result.south, latitude),
      east: Math.max(result.east, longitude),
      north: Math.max(result.north, latitude),
    }), { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity });
    map.fitBounds([[bounds.west, bounds.south], [bounds.east, bounds.north]], { padding: 55, maxZoom: 15 });
  }

  function makeRoundTrip(geometry) {
    const outbound = geometry.coordinates;
    return {
      ...geometry,
      coordinates: [...outbound, ...outbound.slice(0, -1).reverse()],
    };
  }

  function showSuggestedRide(ride) {
    const requestId = ++operationId;
    mode = "cycling";
    routeStart = ride.start;
    routeFinish = ride.coordinates;
    routeRoundTrip = true;
    routeGeometry = ride.geometry;
    prepareNavigationRoute(routeGeometry.coordinates);
    originCoordinates = ride.start;
    originInput.value = "My current location";
    destinationInput.value = ride.name;
    selectModeButton(mode);
    drawRoute(routeGeometry, routeStart, routeFinish);
    updateRouteStats(routeGeometry, routeGeometry.coordinates);
    results.hidden = false;
    navigationCard.hidden = false;
    $("#route-summary").textContent = `${ride.name} · round trip`;
    mapStatus.textContent = `Your location → ${ride.name} → back`;
    $("#weather-description").textContent = "Checking forecast…";
    $("#signals-value").textContent = "Checking…";
    showMessage("");
    fetchWeather(ride.coordinates, requestId).catch((error) => {
      if (requestId !== operationId) return;
      $("#weather-description").textContent = "Weather unavailable right now";
      console.warn("Weather lookup failed:", error);
    });
    fetchTrafficSignals(routeGeometry.coordinates, requestId).catch((error) => {
      if (requestId !== operationId) return;
      $("#signals-value").textContent = "Unavailable";
      console.warn("Traffic signal lookup failed:", error);
    });
  }

  function prepareNavigationRoute(coordinates) {
    navigationCumulativeKm = [0];
    for (let index = 1; index < coordinates.length; index += 1) {
      const [previousLon, previousLat] = coordinates[index - 1];
      const [longitude, latitude] = coordinates[index];
      navigationCumulativeKm.push(
        navigationCumulativeKm[index - 1] + haversine(previousLat, previousLon, latitude, longitude),
      );
    }
    navigationManeuvers = buildNavigationManeuvers(coordinates, navigationCumulativeKm);
    navigationProgressKm = 0;
    navigationSegmentIndex = 0;
    spokenManeuverIndex = -1;
    offRouteReadings = 0;
    $("#navigation-progress-fill").style.width = "0%";
    $("#navigation-remaining").textContent = `${navigationCumulativeKm.at(-1).toFixed(1)} km`;
    $("#navigation-eta").textContent = `about ${formatDuration(navigationCumulativeKm.at(-1) / effortSpecs[mode][effort].speed * 60)}`;
    $("#navigation-instruction").textContent = "Start navigation for live directions";
    $("#navigation-turn-distance").textContent = "GPS updates while this page is open";
    $("#navigation-turn-icon").textContent = "↑";
    $("#navigation-status").textContent = "Route ready";
    navigationButton.textContent = "Start live navigation";
    navigationButton.classList.remove("is-active");
  }

  function buildNavigationManeuvers(coordinates, cumulativeKm) {
    const maneuvers = [];
    let previousManeuverKm = -1;
    for (let index = 1; index < coordinates.length - 1; index += 1) {
      let beforeIndex = index - 1;
      while (beforeIndex > 0 && cumulativeKm[index] - cumulativeKm[beforeIndex] < 0.02) beforeIndex -= 1;
      let afterIndex = index + 1;
      while (afterIndex < coordinates.length - 1 && cumulativeKm[afterIndex] - cumulativeKm[index] < 0.02) afterIndex += 1;
      if (cumulativeKm[index] - previousManeuverKm < 0.07) continue;

      const incomingBearing = bearingBetween(coordinates[beforeIndex], coordinates[index]);
      const outgoingBearing = bearingBetween(coordinates[index], coordinates[afterIndex]);
      const change = ((outgoingBearing - incomingBearing + 540) % 360) - 180;
      if (Math.abs(change) < 38) continue;

      const side = change > 0 ? "right" : "left";
      const strength = Math.abs(change) >= 125 ? "sharp " : Math.abs(change) >= 70 ? "" : "slight ";
      maneuvers.push({
        distanceKm: cumulativeKm[index],
        direction: side,
        instruction: `Turn ${strength}${side}`,
      });
      previousManeuverKm = cumulativeKm[index];
    }
    return maneuvers;
  }

  function bearingBetween(from, to) {
    const radians = (degrees) => degrees * Math.PI / 180;
    const longitudeDifference = radians(to[0] - from[0]);
    const latitudeFrom = radians(from[1]);
    const latitudeTo = radians(to[1]);
    const y = Math.sin(longitudeDifference) * Math.cos(latitudeTo);
    const x = Math.cos(latitudeFrom) * Math.sin(latitudeTo)
      - Math.sin(latitudeFrom) * Math.cos(latitudeTo) * Math.cos(longitudeDifference);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function startNavigation() {
    if (!routeGeometry || !navigationCumulativeKm.length) {
      showMessage("Plan a route before starting live navigation.");
      return;
    }
    if (!window.isSecureContext && location.hostname !== "localhost") {
      $("#navigation-status").textContent = "Open this app over HTTPS to use live location";
      return;
    }
    if (!navigator.geolocation) {
      $("#navigation-status").textContent = "Location isn't supported by this browser";
      return;
    }

    isNavigating = true;
    isRerouting = false;
    requestNavigationWakeLock();
    navigationButton.textContent = "Stop navigation";
    navigationButton.classList.add("is-active");
    navigationStatus("Waiting for GPS location…");
    planButton.disabled = true;
    suggestButton.disabled = true;
    modeButtons.forEach((button) => { button.disabled = true; });
    effortButtons.forEach((button) => { button.disabled = true; });
    speak("Navigation started. Follow the route.");
    locationWatchId = navigator.geolocation.watchPosition(
      handleNavigationPosition,
      handleNavigationError,
      { enableHighAccuracy: true, maximumAge: 1500, timeout: 20000 },
    );
  }

  function stopNavigation(status = "Navigation stopped") {
    if (locationWatchId !== null) {
      navigator.geolocation.clearWatch(locationWatchId);
      locationWatchId = null;
    }
    if (!isNavigating) return;
    isNavigating = false;
    isRerouting = false;
    if (navigationWakeLock) {
      const wakeLock = navigationWakeLock;
      navigationWakeLock = null;
      wakeLock.release().catch((error) => console.warn("Couldn't release navigation screen wake lock:", error));
    }
    planButton.disabled = false;
    suggestButton.disabled = false;
    modeButtons.forEach((button) => { button.disabled = false; });
    effortButtons.forEach((button) => { button.disabled = false; });
    navigationButton.textContent = "Resume navigation";
    navigationButton.classList.remove("is-active");
    navigationStatus(status);
    if (status !== "You have arrived" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  function navigationStatus(message) {
    $("#navigation-status").textContent = message;
  }

  async function requestNavigationWakeLock() {
    if (!("wakeLock" in navigator) || navigationWakeLock || wakeLockRequestPending || !isNavigating) return;
    wakeLockRequestPending = true;
    try {
      const wakeLock = await navigator.wakeLock.request("screen");
      if (!isNavigating) {
        await wakeLock.release();
        return;
      }
      navigationWakeLock = wakeLock;
      navigationWakeLock.addEventListener("release", () => {
        navigationWakeLock = null;
      }, { once: true });
    } catch (error) {
      console.warn("Couldn't keep the screen awake during navigation:", error);
    } finally {
      wakeLockRequestPending = false;
    }
  }

  function handleNavigationError(error) {
    const message = error.code === 1
      ? "Location permission denied. Allow location access to navigate."
      : error.code === 3
        ? "GPS is taking too long. Checking again…"
        : "GPS signal unavailable. Move to a clearer area.";
    navigationStatus(message);
    if (error.code === 1) stopNavigation(message);
  }

  function handleNavigationPosition(position) {
    if (!isNavigating || !routeGeometry) return;
    const { latitude, longitude, accuracy, heading } = position.coords;
    const safeAccuracy = Number.isFinite(accuracy) ? accuracy : 999;
    showUserLocation(latitude, longitude, safeAccuracy, heading);
    if (safeAccuracy > 80) {
      navigationStatus(`Waiting for a better GPS signal · ±${Math.round(safeAccuracy)} m`);
      return;
    }

    const progress = findRouteProgress(longitude, latitude);
    if (!progress) {
      navigationStatus("Could not match your GPS location to this route");
      return;
    }
    const offRouteLimit = Math.max(45, Math.min(90, safeAccuracy * 1.4));
    if (progress.distanceMeters > offRouteLimit) {
      offRouteReadings += 1;
      if (offRouteReadings >= 3 && !isRerouting) {
        rerouteFromCurrentLocation([longitude, latitude]).catch((error) => {
          isRerouting = false;
          navigationStatus(`Couldn't reroute: ${error.message}`);
        });
      } else {
        navigationStatus(`You appear off route · checking GPS (${Math.round(progress.distanceMeters)} m away)`);
      }
      return;
    }

    offRouteReadings = 0;
    navigationSegmentIndex = Math.max(navigationSegmentIndex, progress.segmentIndex);
    navigationProgressKm = Math.max(navigationProgressKm, progress.distanceKm);
    navigationStatus(`GPS connected · ±${Math.round(safeAccuracy)} m accuracy`);
    updateNavigationGuidance();
  }

  function showUserLocation(latitude, longitude, accuracy, heading) {
    userLocationCoordinates = [longitude, latitude];
    userLocationHeading = heading;
    userLocationAccuracy = accuracy;
    if (userLocationMarker) userLocationMarker.setLngLat(userLocationCoordinates);
    if (map.getSource("wayfarer-accuracy")) {
      map.getSource("wayfarer-accuracy").setData(locationAccuracyPolygon(userLocationCoordinates, accuracy));
    }
    const arrow = userLocationMarker?.getElement().querySelector(".user-location-arrow");
    if (arrow && Number.isFinite(heading)) arrow.style.transform = `rotate(${heading}deg)`;
    if (isNavigating) map.easeTo({ center: userLocationCoordinates, duration: 350 });
  }

  function findRouteProgress(longitude, latitude) {
    if (routeGeometry.coordinates.length < 2) return null;
    const scaleX = 111320 * Math.cos(latitude * Math.PI / 180);
    const scaleY = 111320;
    const pointX = longitude * scaleX;
    const pointY = latitude * scaleY;
    let best = { distanceMeters: Infinity, distanceKm: navigationProgressKm, segmentIndex: navigationSegmentIndex };
    const firstSegment = Math.max(0, navigationSegmentIndex - 2);

    for (let index = firstSegment; index < routeGeometry.coordinates.length - 1; index += 1) {
      const [startLon, startLat] = routeGeometry.coordinates[index];
      const [endLon, endLat] = routeGeometry.coordinates[index + 1];
      const startX = startLon * scaleX;
      const startY = startLat * scaleY;
      const deltaX = (endLon - startLon) * scaleX;
      const deltaY = (endLat - startLat) * scaleY;
      const lengthSquared = deltaX * deltaX + deltaY * deltaY;
      const fraction = lengthSquared
        ? Math.max(0, Math.min(1, ((pointX - startX) * deltaX + (pointY - startY) * deltaY) / lengthSquared))
        : 0;
      const distanceMeters = Math.hypot(pointX - (startX + fraction * deltaX), pointY - (startY + fraction * deltaY));
      if (distanceMeters < best.distanceMeters) {
        const segmentLength = navigationCumulativeKm[index + 1] - navigationCumulativeKm[index];
        best = {
          distanceMeters,
          distanceKm: navigationCumulativeKm[index] + segmentLength * fraction,
          segmentIndex: index,
        };
      }
    }
    return best;
  }

  function updateNavigationGuidance() {
    const totalKm = navigationCumulativeKm.at(-1) || 0;
    const remainingKm = Math.max(0, totalKm - navigationProgressKm);
    const speed = effortSpecs[mode][effort].speed;
    const remainingMinutes = remainingKm / speed * 60;
    const progressPercent = totalKm ? Math.min(100, navigationProgressKm / totalKm * 100) : 0;
    $("#navigation-progress-fill").style.width = `${progressPercent.toFixed(1)}%`;
    $("#navigation-remaining").textContent = `${remainingKm.toFixed(1)} km`;
    $("#navigation-eta").textContent = `about ${formatDuration(remainingMinutes)}`;

    const upcoming = navigationManeuvers.findIndex((maneuver) => maneuver.distanceKm > navigationProgressKm + 0.012);
    if (upcoming === -1) {
      $("#navigation-turn-icon").textContent = "✓";
      $("#navigation-instruction").textContent = routeRoundTrip ? "Continue back to your starting point" : "Continue to your destination";
      $("#navigation-turn-distance").textContent = `${remainingKm.toFixed(2)} km remaining`;
    } else {
      const maneuver = navigationManeuvers[upcoming];
      const metersToTurn = Math.max(0, Math.round((maneuver.distanceKm - navigationProgressKm) * 1000));
      $("#navigation-turn-icon").textContent = maneuver.direction === "left" ? "↰" : "↱";
      $("#navigation-instruction").textContent = maneuver.instruction;
      $("#navigation-turn-distance").textContent = metersToTurn <= 35 ? "Turn now" : `In ${metersToTurn} m`;
      if (metersToTurn <= 120 && upcoming !== spokenManeuverIndex) {
        speak(`In ${metersToTurn} metres, ${maneuver.instruction}.`);
        spokenManeuverIndex = upcoming;
      }
    }

    if (remainingKm <= 0.025) {
      $("#navigation-progress-fill").style.width = "100%";
      speak("You have arrived at your destination.");
      stopNavigation("You have arrived");
      $("#navigation-instruction").textContent = "You have arrived at your destination";
      $("#navigation-turn-icon").textContent = "✓";
      $("#navigation-turn-distance").textContent = "";
      $("#navigation-remaining").textContent = "0 km";
      $("#navigation-eta").textContent = "Arrived";
    }
  }

  async function rerouteFromCurrentLocation(start) {
    isRerouting = true;
    offRouteReadings = 0;
    navigationStatus("Off route · finding a new route…");
    speak("You are off route. Finding a new route.");
    try {
      let geometry = await getRoute(start, routeFinish);
      if (!isNavigating) return;
      if (routeRoundTrip) geometry = makeRoundTrip(geometry);
      routeStart = start;
      routeGeometry = geometry;
      prepareNavigationRoute(geometry.coordinates);
      drawRoute(geometry, start, routeFinish, routeRoundTrip);
      updateRouteStats(geometry, geometry.coordinates);
      navigationStatus("New route found · continue when ready");
      speak("A new route is ready.");
    } finally {
      isRerouting = false;
    }
  }

  function toggleVoiceGuidance() {
    voiceGuidanceEnabled = !voiceGuidanceEnabled;
    voiceButton.textContent = voiceGuidanceEnabled ? "Voice on" : "Voice off";
    voiceButton.setAttribute("aria-pressed", String(voiceGuidanceEnabled));
    voiceButton.setAttribute("aria-label", `Voice guidance ${voiceGuidanceEnabled ? "on" : "off"}`);
    if (!voiceGuidanceEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  function speak(message) {
    if (!voiceGuidanceEnabled || !("speechSynthesis" in window) || !isNavigating) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(message));
  }

  function estimateRoute(coordinates, travelMode = mode) {
    const distanceKm = calculateDistance(coordinates);
    const elevations = coordinates.map((point) => point[2]).filter(Number.isFinite);
    const ascent = elevations.length > 1 ? sumElevationChange(elevations, true) : null;
    const descent = elevations.length > 1 ? sumElevationChange(elevations, false) : null;
    const spec = effortSpecs[travelMode][effort];
    const weight = Math.max(30, Math.min(200, Number($("#weight").value) || 70));
    const durationHours = distanceKm / spec.speed * (ascent === null ? 1 : 1 + Math.min(ascent / Math.max(1, distanceKm * 1000) * 2, 0.35));
    return {
      distanceKm,
      ascent,
      descent,
      durationHours,
      calories: Math.round(spec.met * weight * durationHours),
    };
  }

  function updateRouteStats(geometry, coordinates) {
    const estimate = estimateRoute(coordinates);
    const { distanceKm, ascent, descent, calories, durationHours } = estimate;
    const elevations = coordinates.map((point) => point[2]).filter(Number.isFinite);
    const roundedDistance = distanceKm < 10 ? distanceKm.toFixed(1) : Math.round(distanceKm).toLocaleString();
    $("#distance-value").textContent = roundedDistance;
    $("#calories-value").textContent = calories.toLocaleString();
    $("#time-value").textContent = formatDuration(durationHours * 60);
    $("#ascent-value").textContent = ascent === null ? "—" : `${Math.round(ascent)} m`;
    $("#descent-value").textContent = descent === null ? "—" : `${Math.round(descent)} m`;
    if (elevations.length > 1) {
      const min = Math.min(...elevations);
      const max = Math.max(...elevations);
      $("#elevation-range").textContent = `${Math.round(min)}–${Math.round(max)} m`;
      renderElevationChart(elevations);
    } else {
      $("#elevation-range").textContent = "Not available";
      $("#elevation-chart").innerHTML = "<p>Elevation data unavailable for this route</p>";
    }
  }

  function calculateDistance(coordinates) {
    let distance = 0;
    for (let index = 1; index < coordinates.length; index += 1) {
      const [lon1, lat1] = coordinates[index - 1];
      const [lon2, lat2] = coordinates[index];
      distance += haversine(lat1, lon1, lat2, lon2);
    }
    return distance;
  }

  function haversine(lat1, lon1, lat2, lon2) {
    const radians = (degrees) => degrees * Math.PI / 180;
    const dLat = radians(lat2 - lat1);
    const dLon = radians(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function sumElevationChange(elevations, uphill) {
    let total = 0;
    for (let index = 1; index < elevations.length; index += 1) {
      const difference = elevations[index] - elevations[index - 1];
      total += uphill ? Math.max(0, difference) : Math.max(0, -difference);
    }
    return total;
  }

  function formatDuration(minutes) {
    const total = Math.max(1, Math.round(minutes));
    const hours = Math.floor(total / 60);
    const remainder = total % 60;
    if (!hours) return `${remainder} min`;
    return remainder ? `${hours} hr ${remainder} min` : `${hours} hr`;
  }

  function renderElevationChart(elevations) {
    const width = 300;
    const height = 56;
    const min = Math.min(...elevations);
    const range = Math.max(...elevations) - min || 1;
    const points = elevations.map((elevation, index) => {
      const x = index / (elevations.length - 1) * width;
      const y = height - 4 - ((elevation - min) / range) * (height - 12);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    const polygon = `0,${height} ${points} ${width},${height}`;
    $("#elevation-chart").innerHTML = `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Elevation profile"><polygon points="${polygon}" fill="#dcebdc"></polygon><polyline points="${points}" fill="none" stroke="#6b9b71" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"></polyline></svg>`;
  }

  async function fetchWeather([longitude, latitude], requestId) {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: "temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m",
      timezone: "auto",
    });
    const response = await fetch(url);
    if (!response.ok) throw new Error("Weather unavailable");
    const data = await response.json();
    if (requestId !== operationId) return;
    const current = data.current;
    const [description, icon] = weatherDescriptions[current.weather_code] || ["Conditions unavailable", "☁"];
    $("#weather-temperature").textContent = `${Math.round(current.temperature_2m)}°`;
    $("#weather-description").textContent = description;
    $("#weather-icon").textContent = icon;
    $("#weather-wind").textContent = `${Math.round(current.wind_speed_10m)} km/h`;
    $("#weather-rain").textContent = `${Number(current.precipitation).toFixed(1)} mm`;
  }

  async function fetchTrafficSignals(coordinates, requestId) {
    const longitudes = coordinates.map(([longitude]) => longitude);
    const latitudes = coordinates.map(([, latitude]) => latitude);
    const meanLatitude = (Math.min(...latitudes) + Math.max(...latitudes)) / 2;
    const latitudePadding = 35 / 111320;
    const longitudePadding = latitudePadding / Math.max(0.01, Math.cos(meanLatitude * Math.PI / 180));
    const bounds = [
      Math.min(...latitudes) - latitudePadding,
      Math.min(...longitudes) - longitudePadding,
      Math.max(...latitudes) + latitudePadding,
      Math.max(...longitudes) + longitudePadding,
    ];
    const query = `[out:json][timeout:15];node["highway"="traffic_signals"](${bounds.join(",")});out body;`;
    const data = await queryOverpass(query);
    if (requestId !== operationId) return;
    const signals = (data.elements || []).filter((signal) =>
      distanceToRouteMeters(signal.lon, signal.lat, coordinates) <= 35,
    );
    $("#signals-value").textContent = String(signals.length);
    signalCoordinates = signals.map((signal) => [signal.lon, signal.lat]);
    renderMapOverlays();
  }

  function distanceToRouteMeters(longitude, latitude, coordinates) {
    const radians = (degrees) => degrees * Math.PI / 180;
    const scaleX = 111320 * Math.cos(radians(latitude));
    const scaleY = 111320;
    const pointX = longitude * scaleX;
    const pointY = latitude * scaleY;
    let nearest = Infinity;
    for (let index = 1; index < coordinates.length; index += 1) {
      const [startLon, startLat] = coordinates[index - 1];
      const [endLon, endLat] = coordinates[index];
      const startX = startLon * scaleX;
      const startY = startLat * scaleY;
      const deltaX = (endLon - startLon) * scaleX;
      const deltaY = (endLat - startLat) * scaleY;
      const segmentLengthSquared = deltaX * deltaX + deltaY * deltaY;
      const projection = segmentLengthSquared
        ? Math.max(0, Math.min(1, ((pointX - startX) * deltaX + (pointY - startY) * deltaY) / segmentLengthSquared))
        : 0;
      const distanceX = pointX - (startX + projection * deltaX);
      const distanceY = pointY - (startY + projection * deltaY);
      nearest = Math.min(nearest, Math.hypot(distanceX, distanceY));
    }
    return nearest;
  }

  async function getCurrentLocation() {
    if (!navigator.geolocation) {
      throw new Error("Location isn't supported by this browser.");
    }
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => resolve([coords.longitude, coords.latitude]),
        () => reject(new Error("We couldn't access your location. Check your browser permission and try again.")),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
      );
    });
  }

  async function locateUser() {
    showMessage("");
    mapStatus.textContent = "Finding your location…";
    try {
      originCoordinates = await getCurrentLocation();
      originInput.value = "My current location";
      map.easeTo({ center: originCoordinates, zoom: 14 });
      mapStatus.textContent = "Starting point set to your location";
    } catch (error) {
      mapStatus.textContent = "Your next adventure starts here";
      showMessage(error.message);
    }
  }

  function clearRoute() {
    operationId += 1;
    stopNavigation();
    routeGeometry = null;
    routeStart = null;
    routeFinish = null;
    routeRoundTrip = false;
    mapRouteEndpoints = [];
    signalCoordinates = [];
    userLocationCoordinates = null;
    userLocationHeading = null;
    userLocationAccuracy = null;
    renderMapOverlays();
    modeButtons.forEach((button) => { button.disabled = false; });
    setLoading(false);
    results.hidden = true;
    navigationCard.hidden = true;
    suggestions.hidden = true;
    $("#signals-value").textContent = "Checking…";
    $("#weather-description").textContent = "Checking forecast…";
    mapStatus.textContent = "Your next adventure starts here";
  }
})();
