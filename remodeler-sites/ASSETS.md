# Assets: sources and licenses

Nothing in this folder was copied from any template, demo site, stock library or third-party site. The five Framer templates
named in the README were used as **style references only** (layout idea, section order, type mood, colour approach, conversion
patterns). All code, markup, copy, icons and artwork here are original.

Built pages make no external requests: fonts and images are served from the site's own folder.

## Fonts (self-hosted woff2, SIL Open Font License 1.1)

Latin subsets, taken from the open-source Fontsource packages (npm, version 6.0.0 each), which repackage the original Google Fonts
releases. License texts: [src/fonts/LICENSES.txt](src/fonts/LICENSES.txt). The OFL allows use, embedding and redistribution with the license text; the fonts are not sold on their own.

| Template | Family | Files (src/fonts/) | Copyright holder | Source |
|---|---|---|---|---|
| luxury | Cormorant Garamond | cormorant-garamond-latin-500-normal.woff2, cormorant-garamond-latin-400-italic.woff2 | 2015 The Cormorant Project Authors | @fontsource/cormorant-garamond |
| luxury | Jost | jost-latin-400-normal.woff2, jost-latin-500-normal.woff2 | 2020 The Jost Project Authors | @fontsource/jost |
| bold | Barlow Condensed | barlow-condensed-latin-800-normal.woff2, barlow-condensed-latin-700-normal.woff2 | 2017 The Barlow Project Authors | @fontsource/barlow-condensed |
| bold | Barlow | barlow-latin-400-normal.woff2, barlow-latin-600-normal.woff2 | 2017 The Barlow Project Authors | @fontsource/barlow |
| bold | JetBrains Mono | jetbrains-mono-latin-500-normal.woff2 | 2020 The JetBrains Mono Project Authors | @fontsource/jetbrains-mono |
| warm | Fraunces (variable) | fraunces-latin-wght-normal.woff2 (a matching italic file, fraunces-latin-wght-italic.woff2, is included but not currently loaded) | 2018 The Fraunces Project Authors | @fontsource-variable/fraunces |
| warm | Nunito (variable) | nunito-latin-wght-normal.woff2 | 2014 The Nunito Project Authors | @fontsource-variable/nunito |
| minimal | Manrope (variable) | manrope-latin-wght-normal.woff2 | 2018 The Manrope Project Authors | @fontsource-variable/manrope |
| leadgen | Archivo (variable) | archivo-latin-wght-normal.woff2 | 2020 The Archivo Project Authors | @fontsource-variable/archivo |

## Images

Every image in the five sample sites is a **generated placeholder illustration**: simple flat SVG scenes drawn by
[src/shared/art.js](src/shared/art.js) from the site's own colours. They are original to this repository (no photographs, no
traced or copied artwork), so no third-party license applies. They are written into `dist/<site>/assets/` at build time and are not committed as files.

| Placeholder | Used by samples for | Source | License |
|---|---|---|---|
| `placeholder:kitchen` (and `:before`, `:flip`) | hero, services, projects, before/after | Generated SVG, src/shared/art.js | Original, this repo |
| `placeholder:bath` (and `:before`, `:flip`) | services, projects, before/after | Generated SVG, src/shared/art.js | Original, this repo |
| `placeholder:living` (and `:before`, `:flip`) | hero, projects, before/after | Generated SVG, src/shared/art.js | Original, this repo |
| `placeholder:exterior` (and `:flip`) | hero, projects | Generated SVG, src/shared/art.js | Original, this repo |
| `placeholder:deck` (and `:before`, `:flip`) | projects | Generated SVG, src/shared/art.js | Original, this repo |
| `placeholder:basement` (and `:before`) | projects, before/after | Generated SVG, src/shared/art.js | Original, this repo |
| `placeholder:portrait` | warm sample owner card (a faceless illustrated avatar, not a real person) | Generated SVG, src/shared/art.js | Original, this repo |

The scene `:before` variant draws the same room unfinished and desaturated, so before/after sliders have something honest to show without real photos.

## Real client images

A real client's photos must be the client's own (or properly licensed to them). Put the files next to the client JSON (for example
`clients/acme/hero.jpg`) and reference them by relative path. Record each one here with its source and license when a client is added.
Remote image URLs are rejected by the build on purpose.

| Client | File | Source | License |
|---|---|---|---|
| (none yet) | | | |

## Icons

The stars and check marks are small inline SVG paths written for this project. There is no icon font and no icon library.
