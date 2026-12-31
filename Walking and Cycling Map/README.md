# Wayfarer — Walking & Cycling Routes

A small, browser-based route planner for walking and cycling. Open `index.html` in a modern browser; no build step or API key is required. An internet connection is needed for the map, routing, geocoding, weather, and traffic-signal data.

## What it shows

- Switchable street, satellite imagery, and topographic map layers, plus a tilted 3D buildings view where building data is available.
- Walking and cycling routes from a typed starting point or the browser's current location.
- Nearby round-trip cycling suggestions to local parks, with estimated ride times from your current location.
- Live, foreground navigation with a GPS position marker, route-following map, inferred turn prompts, optional spoken cues, remaining distance/ETA, and automatic rerouting after repeated off-route GPS readings.
- Distance, estimated travel time, calorie estimate, elevation gain/loss, and an elevation profile.
- Current weather at the destination and mapped traffic signals near the route.
- Easy, steady, and hard effort settings; an editable weight is used for the calorie estimate.

## Data sources and limitations

- Map tiles, place search, and mapped signal locations: [OpenStreetMap](https://www.openstreetmap.org/copyright).
- Interactive map rendering and 3D building geometry: [MapLibre GL JS](https://maplibre.org/) with [OpenFreeMap](https://openfreemap.org/). Satellite imagery: [Esri World Imagery](https://www.esri.com/). Terrain tiles: [OpenTopoMap](https://opentopomap.org/).
- The 3D toggle tilts the map and extrudes mapped buildings; building coverage varies and it is not photorealistic 3D imagery.
- Nearby park suggestions use [Nominatim](https://nominatim.org/) place search and are limited to named parks in the nearby map area.
- Walking/cycling routing: [BRouter](https://brouter.de/), using its `trekking` and `fastbike` profiles.
- Live navigation needs browser location permission and an HTTPS connection. Keep the page open while navigating; turn prompts are inferred from route geometry, and GPS accuracy, browser support, and data coverage can vary. This is not a substitute for paying attention to traffic and surroundings.
- Current destination weather: [Open-Meteo](https://open-meteo.com/).
- Traffic signals are OpenStreetMap features found within about 35 metres of the route. They are not live traffic-light status or a guaranteed complete count.
- Calories use typical activity MET values, selected effort, route distance, estimated pace, and entered weight. This is a rough estimate, not a medical measurement. Time and elevation are also estimates and may be unavailable if route elevation data is missing.
- These public services have their own usage policies and availability limits. No API credentials are stored in the app.
