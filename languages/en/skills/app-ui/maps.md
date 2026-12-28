# Maps in an app

The app says which area it shows, and Aina downloads the map of that area itself. There is nothing to install and nothing to list under `sites`. All projects share one copy, and whoever looks at the map connects to no map provider.

## Declare the area

```json
{ "read": [], "write": [], "maps": { "area": { "bbox": [135.72, 34.95, 135.79, 35.02] } } }
```

- `bbox` is `[west, south, east, north]`, **longitude before latitude**. Leaflet writes a place as `[latitude, longitude]`, the other way round.
- Take the box from the places you mark, with about a tenth of room on each side. Zoomed in, there is no map outside the box.
- Without `maxzoom` it is 15, which shows lanes and is the most there is. Each level less makes the file about half as large. Use 12 to 14 for a whole country.
- A version takes at most 5 areas, named in English letters.
- Size and waiting time: a square of 7 km is about 3 MB and under half a minute; Taipei is about 26 MB; all of Taiwan about 250 MB. An area over 1 GB is refused.

## Write the page

The attached [map.tsx](map.tsx) is a whole page that works as `apps/<name>/src/App.tsx`, with the preparing, failed and ready states. Install first:

```sh
pnpm add leaflet@1.9.4 protomaps-leaflet@5.1.0 pmtiles@3.2.1
pnpm add -D @types/leaflet@1.9.23
```

- Keep these versions. `protomaps-leaflet` uses `pmtiles` 3, and the types of 4 do not match.
- Don't use MapLibre GL: it starts a worker, which the page of an app may not.
- Under `aina-dev` the page gets the `maps` of the version pushed last, so push once after adding a map.
- The download starts when you push. Until it is done `useMap()` is `preparing`, so the page must have that state; on `failed`, show `message`.
- `© OpenStreetMap` in the corner has to stay visible. It is a condition of the licence of the map data.
- In a map of your own, always set `layer.labelers.maxLabeledTiles = 1024` after `leafletLayer()` and before `addTo`. The default of 16 is too few for a larger view, and zooming in and out then freezes the whole tab. `levelDiff: 0` makes it more likely.
- For smooth zooming, take the whole `smoothZoom()` from the example, together with `gliding` and the three `L.*.include()` above it, and call it after `L.map(…, { zoomSnap: 0 })`. Without it, the wheel jumps a whole level at a time. When a user says an older map zooms in steps, add these two. A map that shakes while zooming lacks the `gliding` part: Leaflet rounds positions to whole pixels in every frame.
- Mark places with `L.circleMarker`. The default icon of `L.marker` is a separate picture file and does not show up.
- `lang` is the language of the place names: `zh-Hant`, `zh-Hans`, `en`, `ja`.
- The map is as it was when downloaded. After a month, a map in use is replaced in the background. A shop that has just opened may be missing.
- This map is only for looking at: there is no address search and no routing. Only for those, reach an outside service through `sites`.

## When there is no map

- “This Aina has no tool to cut maps with” or “An admin switched the built-in maps off”: tell the user, who can ask the admin of the server.
- “The site of the map data can’t be reached”: the server cannot connect out. Reload a little later.
- The whole tab stops responding while zooming: the `maxLabeledTiles` line is missing.
- The map is blank or out at sea: longitude and latitude are swapped, in `bbox` or in a place.
