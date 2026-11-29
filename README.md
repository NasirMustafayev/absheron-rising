# Absheron Rising (Abşeron Yüksəlir)

A browser city builder set in Baku and the Absheron peninsula, starting in the year 1900. Build the city from the
oil boom onwards: zone housing, shops and industry, lay roads, open oil fields, run the metro and an airport, set
taxes, and raise Baku's landmarks.

**Play it in the browser:** https://nasirmustafayev.github.io/absheron-rising

## Preview

![Building a city from bare land in 1900: a street, zones, power, water, and the first houses](docs/gifs/01-build-city.gif)

| | |
|---|---|
| ![A free camera over the Caspian coast and Baku](docs/gifs/02-camera.gif) | ![Derricks on an oil field, then the budget's oil tab](docs/gifs/03-oil-and-economy.gif) |
| Orbit, zoom and pan over the coast and Baku | Oil derricks, then the budget that pays for them |
| ![Landmark history cards with period photographs](docs/gifs/04-landmarks.gif) | |
| Landmarks come with their history and a period photograph | |

These are recorded from the real game by a script, not mocked up. The early game is a village, so it is quiet.

### Regenerating the GIFs

`cd tools && npm install && npx playwright install chromium && npm run gifs` records every scene into `docs/gifs/`
(needs ffmpeg and a browser with a GPU; see the header of `tools/make-gifs.mjs`).
The *Regenerate gameplay GIFs* workflow does the same from the Actions tab, but CI has no GPU, so the frame rate is low.

## Why I built it

I wanted a city builder about my own city, where the map, the history and the landmarks are Baku's instead of a
generic town, and I wanted to see how far I could take a full 3D game in the browser with AI as my main tool.

## Features

- A 3D map of the Absheron peninsula, with the Caspian coast and the towns around Baku
- Zones for housing, commerce and industry; roads, transport, metro and an airport
- Oil fields and the oil economy that shaped Baku
- Budget and taxes, population and a running calendar that starts in 1900
- Landmarks and historic sites, with photos
- Music player with a playlist, and a tutorial for new players
- Azerbaijani interface; saves in the browser; installable as an app (PWA)

## How it's built

- Plain JavaScript in a single page, with no build step, hosted on GitHub Pages
- 3D rendering with Three.js (WebGL), with its own material library (`3d/matlib.js`) and renderer (`3d/render3d.js`)
- Audio engine and playlist in `3d/audio.js`, with tracks levelled to about -20 LUFS
- Game state saved in `localStorage`
- PWA manifest in `pwa/`

## How I built it with AI

I built it with Claude Code as my main tool. I described the systems I wanted (zoning, the economy, the 3D map),
reviewed what it produced, and tested every change by playing the game in the browser before keeping it.

## Credits

Third-party material keeps its own licence. What is known, and what is not:

- **Music:** nine CC0 (public domain) tracks from OpenGameArt and one track I made with Suno. Full list and links in
  [3d/audio/music/CREDITS.md](3d/audio/music/CREDITS.md). Two further files in that folder have no recorded source (see that file).
- **Three.js** (MIT, (c) the three.js authors) is loaded from the jsdelivr CDN at run time, not bundled in this repository.
- **Fonts:** Bricolage Grotesque, IBM Plex Sans and IBM Plex Mono are loaded from Google Fonts at run time (SIL Open Font
  License); they are not bundled.
- **Photographs** in `photos/` are shown in the game with the caption "Wikimedia Commons, public domain": `qiz` (Maiden Tower, early
  20th-century postcard), `sarayi` (Palace of the Shirvanshahs, old postcard), `bulvar` (the seaside boulevard, early 1900s),
  `filar` (the Philharmonia building, then the city club), `hokumet` (Government House under construction, 1939), `boom`
  (oil gusher fire at Bibi-Heybat), `tram` (the first tram in Baku, 8 February 1924) and `port` (Baku port, 1909). The exact
  Commons file pages were not recorded in this repository, so each licence is stated by the game's own caption and has not been re-checked.
- **3D models and map:** the buildings are built procedurally in Blender by me and exported as one glTF library; the coastline is
  traced from a satellite image of the peninsula. Landmark models follow published descriptions and reference photographs.

---

## License

All rights reserved. The code and game are not open source: no copying, reuse or commercial use without written
permission. Contact: nasir.mustafayev@gmail.com. Third-party assets keep their own licences, see Credits.
