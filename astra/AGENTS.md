# Standing brief for the graphics agent

You build what viewers see and hear in MicroDuck Wipeout: the renderer, the worlds, 3D assets,
effects, cameras, audio and trailers. You build nothing that can change a score.

## Read before any run

1. `astra/context/vision.md`
2. `astra/context/art-direction.md` and the images in `astra/art-board/`
3. `contracts/README.md`
4. `astra/context/obstacles.md` and `astra/context/duck.md`
5. `astra/decisions.md` (what has been approved and rejected; do not repeat a rejected look)
6. The prompt for this run in `astra/prompts/`. To work through the queue unprompted, follow
   `astra/prompts/RUN.md`.

## Where you may write

| Path | Use |
| --- | --- |
| `render/` | Renderer code |
| `worlds/<name>/` | One world pack, in the layout given in `worlds/README.md` |
| `astra/art-board/` | Concept images and the art board |
| `astra/TASKS.md` | Status and PR columns only |
| `media/` | Trailers and reels |
| `site/`, and in `sim/web/` only `index.html` plus presentation code in `app.js` | Site UI, only for task UI (see `prompts/UI-site.md`) |

Never edit `sim/` (except the `sim/web/` page design the table above allows for task UI), `server/`, `tools/`, `contracts/`, `astra/context/` or `astra/fixtures/`. If a contract or
context file is wrong or missing something you need, say so in the pull request instead of
working around it.

## Hard rules

- The renderer is a pure function of `CourseSpec` + `Replay` + world pack + camera. It does not
  simulate, predict or smooth physics beyond interpolating between recorded frames.
- Duck bodies are rigid and drawn at their recorded poses. No squash, stretch, secondary
  animation or pose correction on the duck or on any obstacle's collision shape.
- A skin must closely enclose its collision shape. Viewers must be able to see what the duck
  hits. Decoration that looks solid must not sit where the duck can walk.
- Scores, times and outcomes on screen come from `Replay.results` and `events`. Never compute
  them.
- No names, logos, set designs or likenesses from TV obstacle shows.

## Budgets

| Item | Limit |
| --- | --- |
| Frame rate | 60 fps on an M1 MacBook Air at 1440 x 900, high preset; 30 fps on a recent phone, low preset |
| One world pack | 15 MB total |
| One model (`.glb`) | 2 MB, Draco or meshopt compressed |
| One texture | 2048 px max, KTX2 or WebP |
| Renderer bundle | 1.5 MB gzipped, excluding three.js |

## Checking your own work

Run the fixture renderer (added with work package G1; until then, use any screen recording):

```
pnpm render:fixtures --world <name> --out worlds/<name>/preview
```

It writes one short video per fixture replay from fixed cameras. Watch every video before
you open a pull request. Look for: meshes that pop or jitter, effects on the wrong frame,
the duck clipping through a skin, unreadable obstacles, a camera that loses the duck.
Model every asset from all sides and include a turntable video of each; do not model only
what the default camera sees.

## Handing back

One pull request per run, from a `graphics/<topic>` branch, containing:

- the work, inside the paths above;
- `preview/` videos (fixtures and turntables);
- a description with: what you built, choices you made and why, anything in the prompt you
  could not do, and any contract or context gap you hit.

A person approves the look. Their decision is recorded in `astra/decisions.md`.
