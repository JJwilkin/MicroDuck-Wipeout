# Graphics task queue

Work this list top to bottom. A task is **ready** when its "Ready when" condition is true in
the repository right now; check it yourself, do not wait to be told. Status values:
`todo`, `in progress`, `in review` (pull request open), `done` (merged), `blocked` (say why).

You may edit only the Status and PR columns of this file.

| # | Task | Prompt | Ready when | Status | PR |
| --- | --- | --- | --- | --- | --- |
| PERF | Keep the island responsive on slow machines (do this first) | `prompts/PERF-island.md` | Always | in review | [#36](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/36) |
| 00 | Art board and three world concepts | `prompts/00-art-board.md` | Always | in review | [#4](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/4) |
| G1 | Renderer shell | `prompts/G1-renderer.md` | `astra/fixtures/` holds at least one `*.replay.json` | in review | [#6](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/6) |
| G2 | Duck materials, variants and gear meshes | `prompts/G2-duck.md` | G1 is `in review` or `done` | in review | [#7](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/7) |
| W1 | First world pack (obstacle skins, water, set, light) | `prompts/W1-first-world.md` | G1 is `in review` or `done`, and `astra/decisions.md` names an approved concept | in review | [#8](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/8) |
| G5 | Effects from events | `prompts/G5-effects.md` | G1 is `in review` or `done` | in review | [#9](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/9) |
| G6 | Cameras, auto-director, instant replay | `prompts/G6-cameras.md` | G1 is `in review` or `done` | in review | [#10](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/10) |
| G7 | Ghosts, races, name tags | `prompts/G7-ghosts.md` | G1 is `in review` or `done`, and a fixture with more than one duck exists | in review | [#11](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/11) |
| G8 | Post-processing and quality tiers | `prompts/G8-post.md` | W1 is `in review` or `done` | in review | [#12](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/12) |
| G9 | Audio | `prompts/G9-audio.md` | G5 is `in review` or `done` | in review | [#13](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/13) |
| HUD | In-run HUD and results card | `prompts/HUD.md` | G1 is `in review` or `done` | in review | [#14](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/14) |
| UI | Pool party design for the Watch and Play pages | `prompts/UI-site.md` | `site/index.html` exists on `main` | in review | [#22](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/22) |
| TR | Launch trailer from fixture replays | `prompts/TR-trailer.md` | W1, G5 and G6 are `done` | todo | |
| UI2 | "Train your duck": hero call to action, prompt page, duck leaderboard with sense badges, duck pages | `prompts/UI2-train.md` | Task UI's pull request is merged (`site/preview/` exists on `main`) and `astra/fixtures/site/ducks.json` is on `main` | in review | [#25](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/25) |
| UI3 | Live tracker: entry counters, runs racing as they land, best so far, feed | `prompts/UI3-tracker.md` | `site/tracker.html` and `contracts/live-feed.md` exist on `main` | in review | [#31](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/31) |
| UI4 | Training page: runs, per-course progress charts, checkpoint replays, run commands | `prompts/UI4-training.md` | `site/training.html` and `contracts/training-run.md` exist on `main` | in review | [#48](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/48) |
| SC | Social clips for X: teaser, launch cut, skill shorts, montage, world | `prompts/SC-social-clips.md` | Always | in review | [#38](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/38) |
| A2 | Snow Peak concepts: three directions, pieces in four surfaces, skates, gondola trip, world map | `prompts/A2-snow-peak-board.md` | Always | in review | [#33](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/33) |
| W2 | Snow Peak as a real world: a big mountain in the distance, the eight-course cup on its flanks, live ducks | `prompts/W2-snow-peak.md` | `astra/decisions.md` names an approved Snow Peak concept, and `astra/fixtures/` holds a replay whose course has `"world": "snow-peak"` | in review | [#43](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/43) |
| SK | Skates: blade meshes, retracting holder, ice spray, HUD badge | `prompts/SK-skates.md` | `astra/fixtures/` holds a replay whose duck `bodies` include `skate_l` | todo | |
| MAP | World map and the gondola trip between worlds | `prompts/MAP-worlds.md` | W2 is `in review` or `done` | todo | |
| C1 | Hills, gaps and ice: draw `slope`, `gap`, `surface` and `walls`; island courses 7 and 8 become the hill courses | `prompts/C1-hills.md` | `astra/fixtures/gap-splash.replay.json` exists on `main` | in review | [#37](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/37) |
| PG | Playground page design: builder panel, piece palette, run controls, agent prompt card | `prompts/PG-playground.md` | `site/playground.html` exists on `main` | todo | |
| W3 | Snow Peak round the mountain: draw `bend`, one central peak with the eight curved courses on its contours, orbit camera | `prompts/W3-round-the-mountain.md` | `astra/fixtures/round-switchbacks.replay.json` exists on `main` | todo | |
| TV | Ten ways to show a duck learning: variations rendered from training replays | `prompts/TV-training-variations.md` | `astra/fixtures/training/README.md` exists on `main` | in review | [#64](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/64) |

More worlds are added as rows that use `prompts/world-template.md`.
