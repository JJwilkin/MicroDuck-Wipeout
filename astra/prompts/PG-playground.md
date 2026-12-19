# PG: Playground page design

`site/playground.html` and `site/playground.ts` are a working course builder that the platform
side wrote with plain styles. Give the page the Pool Party design, without changing what it does.

What the page does (keep all of it):

- A builder panel: a title, "Start from" any practice course, a palette that adds each of the 13
  segment types, and one card per segment with sliders, move, duplicate and remove.
- A live view: the renderer shows the course as it is edited, and streams the duck's run from
  `sim/web/playground-worker.js` (autopilot at three speeds, or keyboard driving).
- A result line, "Download replay", and two cards: the coding-agent prompt (copy prompt, copy
  JSON, copy link, download, paste and load) and the training command.

Ideas that fit: drag pieces to reorder; a strip map of the course like the Play HUD's track;
piece icons drawn from the world pack's skins; the result as the HUD results card.

Rules: physics, scoring and the CourseSpec come only from the worker and `scene.js`; do not edit
`sim/web/*.js`. `site/check.mjs` must still pass (it loads a pasted course and runs the
autopilot; keep the ids it uses: `paste`, `load`, `length`, `auto`, `result`).
