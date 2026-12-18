# Pool Party clips

Each folder has a landscape and a portrait H.264 export with stereo audio and a 1600 × 900 cover. The [world poll](world/poll.jpg) is a separate still.

From the repository root with Node 22, Chrome and FFmpeg installed, run `pnpm --dir render install --frozen-lockfile`, then `node media/social/render.mjs teaser launch`. Pass any folder names, or omit them to render everything. Re-cut the montage with the [hill renderer](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/37) so the gap and ice fixtures have their correct geometry.

- **Teaser** follows the two-shot content plan. The launch cut adds the pusher, a three-pilot opening and a clean finish.
- **Skills** run in the order `sprint-vs-walk`, `clean-jump`, `double-jump`, `hits-but-finishes`. Sprint and walk share a clock on different tracks.
- **Turntable** compares the same pilot at two disc speeds. **Turntable fix** uses the [original level-three replay](https://github.com/JJwilkin/MicroDuck-Wipeout/blob/da2aa9d6bd6b8591e320d09050b4802184dd2491/astra/fixtures/turntable-ride.replay.json) and the current level-three spinout. Rebuilding it requires that Git history. The old duck walked straight across. Once the disc carried it, it spun into the pool.

Keep the [robot credit](../LICENSES.md) with each post.
