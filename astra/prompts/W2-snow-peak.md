# Run W2: Snow Peak world pack

## Goal
Build `worlds/snow-peak/` in the concept that `astra/decisions.md` approves for Snow Peak.

## Read first
Everything `prompts/world-template.md` lists, plus `astra/context/snow-peak.md`, the approved
concept in `astra/art-board/snow-peak/`, and the Snow Peak fixtures in `astra/fixtures/`. This
run follows the world template; the points below add to it.

## Build
- Everything in the template's Build list, for every segment type a Snow Peak fixture uses.
- Four surface materials (`rock`, `packed`, `powder`, `ice`) that a viewer tells apart instantly.
  Ice: glassy, with reflections and a blue tint. Powder: soft, with footprints if the duck's feet
  touch it in the replay (decals placed at recorded foot positions; no simulation).
- The mountain set: the course built on a mountainside, peaks and cloud beyond, pines, a start
  hut and a finish flag line. The drop off each edge must look deep.
- Effects for `drop`, `slip`, `land`, `hit`, `fall`, `finish` and `blades`: powder bursts, ice
  spray, snow puffs. Light falling snow as ambience.
- Ambience (wind, distant chimes) and event sounds (crunch, skid, blade click).
- Moving parts (snowballs) drawn at their recorded poses; a rolling snowball can leave a trail.

## Done when
The template's checks pass, every Snow Peak fixture renders, and a side-by-side of the approved
`gameplay.png` and a renderer frame is attached.

## Hand back
One pull request from `graphics/world-snow-peak` against `main`.
