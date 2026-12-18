# Fixtures

Recorded courses and replays the renderer is built and checked against. **Not yet added**:
they are produced by the platform sim once it writes `Replay` files (milestone 0).

Planned set, each a `<name>.replay.json` that validates against `contracts/replay.schema.json`:

| Name | Shows |
| --- | --- |
| `clean-finish` | A full course finished without a fall |
| `sweeper-hit` | Knocked down by a sweeper arm |
| `ball-knockoff` | A swing ball pushes the duck into the water |
| `pusher-splash` | A paddle punches the duck off the deck |
| `beam-slip` | Falls off the narrow beam |
| `steps-trip` | Trips on steps and falls on the deck |
| `jump-gap` | Jumps and lands |
| `sprint` | Fast run on flat deck |
| `turntable-ride` | Carried round a turntable and walks off |
| `rollers-run` | The wheeled body |
| `stilts-run` | The stilts body |
| `three-duck-race` | Three ducks and two ghosts on one course |
