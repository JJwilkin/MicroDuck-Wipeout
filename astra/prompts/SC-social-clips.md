# Run SC: social clips for X

## Goal
The clips and stills for the first three weeks of X posts, rendered from fixture replays in the
Pool Party world, ready to upload without further editing.

## Read first
`astra/AGENTS.md`, `astra/context/social.md` (the plan, the calendar and the rules every clip
follows), `astra/context/vision.md`, `astra/prompts/TR-trailer.md`.

## Build
A scripted, re-runnable edit (like the trailer's) that renders each item below with the
renderer itself. Output goes in `media/social/<name>/` as `<name>-16x9.mp4` (1920 x 1080) and
`<name>-9x16.mp4` (1080 x 1920), H.264, 30 or 60 fps, each file under 15 MB, plus a
`cover.jpg` (1600 x 900) taken from the clip's best frame.

| Name | Length | Content |
| --- | --- | --- |
| `teaser` | 8 to 12 s | Three splashes back to back: `sweeper-splash`, `ball-knockoff`, `pusher-splash`. No end card. |
| `launch` | 20 to 30 s | `three-duck-race` opening, three wipeouts, one clean finish, end card. May share shots with task TR. |
| `skills` | 4 shorts, 5 to 8 s each | `sprint` next to `clean-finish` (split screen, same course clock), `jump-and-finish`, `double-jump-splash`, `hits-but-finishes`. One clip per thread post. |
| `turntable` | 10 to 15 s | `turntable-ride` and `turntable-spinout` side by side, captioned "rides the disc" / "spins out". |
| `splash-montage` | 25 to 35 s | Every splash and knockdown fixture, fastest cuts, end card. For the year-end post. |
| `world` | 10 to 15 s | Pool Party flyover with the director cameras, then a clean run. Plus `world/poll.jpg`: the three concept heroes from `astra/art-board/` side by side, labelled. |

If a new fixture lands in `astra/fixtures/` that `astra/context/social.md` marks as "fixture
needed", add a clip for it in the same style.

## Done when
Every clip in the table exists in both shapes, you have watched each one, the HUD or caption
reads on a phone at 9:16, end cards carry the credit line, and the script that renders them is
in the pull request so any clip can be re-cut.

## Hand back
One pull request from `graphics/social-clips`, with the cover images shown in its description.
