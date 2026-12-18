# Fixtures

Recorded replays the renderer is built and checked against. Each `<name>.replay.json`
validates against `contracts/replay.schema.json` and embeds its course. They come from the
Python simulation with the stock duck and Pollen's velstand walking policy, at 50 Hz;
`tools/make_fixtures.py` records them again.

| Name | Shows | Events beyond start and segment |
| --- | --- | --- |
| `clean-finish` | A four-obstacle course finished without a fall, 23 s | finish |
| `hits-but-finishes` | A harder course; swing balls clip the duck but it finishes, 26 s | hit, finish |
| `sweeper-knockdown` | A sweeper arm knocks the duck down on the deck | hit, fall |
| `sweeper-splash` | A fast sweeper knocks the duck into the water | hit, splash |
| `ball-knockoff` | A swing ball knocks the duck down, then off the deck | hit, fall, splash |
| `pusher-splash` | Paddles punch the duck off the deck | hit, splash |
| `beam-slip` | The duck walks off the narrow beam | splash |
| `steps-trip` | The duck trips on steps and falls on the deck | fall |
| `turntable-ride` | The duck crosses a fast turntable and finishes | finish |
| `three-duck-race` | Three ducks plus two ghosts on one course, 32 s | finish |

Notes:

- In `three-duck-race` the ducks ran in separate simulations and pass through each other.
- Ducks carry a `color` of `yellow`, `blue`, `purple` or `gray`.
- `frames.skill` is `walk` throughout; skill changes arrive with the fixtures below.

Not yet recorded, because they need skills or bodies the Python recorder does not drive yet:
a jump, a sprint, the rollers body and the stilts body. No fixture has a `jump`, `land` or
`timeout` event yet.
