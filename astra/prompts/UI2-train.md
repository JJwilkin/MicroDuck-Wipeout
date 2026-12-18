# UI2: "Train your duck" flow on the site

## Goal
A visitor understands in five seconds that they can enter their own duck, and can do it with one
copied prompt. Anyone can train a Microduck however they like (camera, terrain, course senses;
driving joints or the stock skills), publish it on Hugging Face with the `microduck-wipeout`
tag, and it races here automatically. These pages sell that, then show how each duck did.

Build on the design system from task UI. Same tokens, header and components.

## Read first
`astra/AGENTS.md`, `astra/prompts/UI-site.md` and its merged result, `contracts/ducks-board.md`,
the sample data `astra/fixtures/site/ducks.json`, `starter/PROMPT.md`, `starter/README.md` (once
it exists), and the "Participation: submit a duck" section of the plan doc
https://claude.ai/artifact/EdPLr9AGQruoGrq4BoFG3L.

## Where you may write
`site/` only. Read data; never write or compute scores.

## Pages and parts
1. **Hero call to action** at the top of Watch: one headline (yours to write; the idea is
   "Can your duck make it across the pool?"), a primary **Train your duck** action and a
   secondary **Drive one yourself** (opens Play). Beside it the score to beat: the season
   baseline duck (`season.baseline`) and the current leader, with points. It must not push the
   replay below the fold on a laptop; the reel keeps playing behind or beside it.
2. **Train your duck** (`site/train.html`, linked from the hero): the prompt from
   `starter/PROMPT.md` in a box with a Copy button (read the file at build time with a Vite
   `?raw` import; never retype it), then three short steps (train with any method and senses,
   publish to Hugging Face with the tag, it races within minutes), what "senses" and "drives"
   mean in one line each, and links to the starter kit on GitHub and to
   https://huggingface.co/models?other=microduck-wipeout. Mention that the duck model is
   Pollen's (credit) and that a human can follow `starter/README.md` without an agent.
3. **Duck leaderboard** (a tab beside the Pool Party Cup board, or replacing it once a season
   runs): rank, duck name, author with HF avatar, points, finish count, and **sense badges**
   (body, camera, terrain, course) plus a joints/skills mark. **Filters** by sense (for example
   "camera only", "no course senses"). House ducks are labelled as reference ducks.
   Ducks that are not yet scored appear in a "Racing now" strip with their status.
4. **Duck page** (`site/duck.html?id=<repo id>`): name, author, senses, drives, commit and a
   link to the HF repo. A **status timeline** found → checking → racing (n of 50) → scored, or
   rejected with `rejected_reason` shown as what to fix. When scored: rank, points against the
   baseline, finished/fell/splashed, **weak spots** by obstacle (a small chart), and the
   **best run** and **worst wipeout** playing in the renderer. A **Share** link and a
   copyable model-card badge (Markdown image + link; draw the badge as an SVG in `site/`).
5. Empty and loading states for every part, and a page for an unknown id.

The race server is live. A plain working version is already in `site/ducks.ts` (Ducks tab, the
"Race it" form in the training dialog, a duck's progress and runs): redesign it, keep what it
does. Data comes from the server's API, in the shape of `contracts/ducks-board.md`:
`GET {arena}/api/board`, `GET {arena}/api/duck/<owner>/<name>` (adds `queue_position` and
`runs`, each with a `replay` path relative to the server), `POST {arena}/api/enter {"repo": "<link or id>"}`
(400 with `detail` when the repo is not a valid duck). The page takes `?arena=<url>` to point at
another server and `?duck=<owner>/<name>&n=<run>` to open a duck. The free server sleeps when idle,
so a first request can fail or return a waiting page: show a friendly retry. For offline design
work, `astra/fixtures/site/ducks.json` has a duck in every status.

## Done when
Screenshots at 1440 x 900 and 390 x 844 in `site/preview/` of: the hero, the Train page with
the prompt copied, the duck leaderboard with a filter on, a duck page for each status in the
sample data, and a scored duck page mid-replay. `tools/build_site.sh` still builds.

## Hand back
One pull request from `graphics/site-train` against `main`.
