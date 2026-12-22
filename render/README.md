# MicroDuck replay renderer

Run from this folder with Node 22.12+ and pnpm. Chrome and FFmpeg must be on the machine for tests and capture.

```sh
pnpm install
pnpm dev
pnpm build
pnpm test
pnpm test --gl
pnpm render:fixtures --world default --out preview
pnpm render:turntable --out preview
```

## Pool Party Island

For the full site, run `tools/build_site.sh` from the repository root and serve `dist/site`. The home page and shared challenge follow an automatic race from the first frame. A labelled replay runs while the local simulator starts. Use the arrows to switch courses or **Map** to explore the island. Open `/island/?map` to start on the map. Choose a gate and **Watch duck** for live practice or **Play course** to drive the route yourself. Selecting a practice course switches Next to the practice list. Other practice layouts use the final straight while you drive. **Island map** or Escape returns to the map. The site loads Play’s HUD and simulation from `play/` on demand. The renderer reads the current recording for the player and the worker feeds for the surrounding lanes.

**Switch pilot** opens **Top pilots**. Selecting a ranked pilot loads the version that earned its score and follows it on the current course. The same pilot drives all eight live lanes and stays selected when you travel. Under **Skills**, select **You** for manual controls. Pick a built-in pilot, a compatible leaderboard duck, or load a public Hugging Face repo ID or local `manifest.json` and `duck.onnx` (up to 25 MB). The browser remembers public IDs you try or submit. Local files stay in the tab. Models using body, course and terrain inputs run in the exhibition worker. Camera models need the arena and can be watched in replays. Recent practice runs show the latest outcome per duck and course. Practice never submits scores.

For the standalone spectator view, open `/island/` on the dev server. Each track runs a separate unranked time trial on this device. The simulation worker in `sim/web/island-worker.js` streams new poses and events from MuJoCo. Each attempt starts with a fresh seed. The island pauses drawing and local races when the tab is hidden or a dialog covers the world. On phones, manual play also pauses the other eight races until you return to the map. The player keeps the same physics rate. Phones use simplified duck meshes, smaller shadows and animated water without mirror reflections. On sustained slow frames it reduces resolution and disables shadows. Software WebGL starts at half resolution with simplified duck meshes, animated water without reflections, and no shadows. If the worker fails, **Recorded demo** identifies the fallback.

Every visit lays out new courses. `render/island/layouts.ts` builds them from a layout number: each level keeps its obstacles and gains turns, inside the open space around its lane (`plot`). On Snow Peak the courses wind round their mountain (`trails.ts`), and `peak.ts` builds the rock, trees and lamps round each layout. `/island/?layout=4821` opens one layout and `/island/?layout=classic` the original courses. On the map, the shuffle button picks another layout and the link button shares it or opens the selected course in the Playground. Layouts are public practice courses with their own names (`drill-sweeper-d3-v4821`), so they never mix with ranked results. Recorded demos, the tour and manual play use the original courses.

Drag to orbit the map. Pick a gate and select **Race duck**. Drag to orbit the duck as it runs. Pinch or scroll to zoom. The arrows switch tracks. Use `/island/?course=8` to select the finale. The logo resets the map. On the full site, the leaders on the map and **Leaderboard** open the overall ranking. Expand **Course results** for a duck’s times and outcomes alongside the field averages. The badges show the model’s inputs, controls and gear. **Used in races** shows what its replays recorded. The original season points remain visible alongside each overall score. **Best run** opens a recording in **Replay Studio**. **Watch live** follows a compatible pilot on the selected practice course. The dock’s **Replays** tab opens **Duck TV**. Swipe or use the arrows to skip between highlights. Choose **Fast finishes** or **Wipeouts** to filter the reel. **Full run** opens the original recording in Replay Studio. Duck TV pauses while hidden and keeps your spot. Playground keeps your draft. **World** returns to the same camera and pilot or resumes your practice run. Reduced motion skips flights.

**Snow Peak** is World 02. Select the gondola button or the mountain, or open `/island/?world=snow-peak&course=8` for Summit Run. Switch between Bluebird Club by day and Lantern Vale at night. Each world runs eight local MuJoCo lanes while active. Pick a gate to follow a live duck or drive the course yourself. The leaderboard includes the selected world's recorded runs under **Course results**. Use **Pool Party** or Escape on the mountain map to travel back. **Skip trip** and reduced motion bypass the four-second crossing.

Replay Studio selects the snow pack for recordings with `course.world` set to `snow-peak`. An off-course drop retains the simulator's `splash` event and score. The camera widens and a powder cloud marks the drop. The recording ends just below the deck, so the renderer never animates a further fall. Wind, snow crunches and ice skids are part of replay audio.

On desktop, **Free camera** or **F** releases the camera. Drag to look, use **WASD** to fly, **Q/E** to descend or rise, and **Shift** to move faster. Select a deck or press **F** to follow again. **Escape** returns to the map.

**Benchmark** lists the recorded results by track. Select a pilot or choose **Tour all eight**. **Open my run** accepts one scored stock duck in a matching `.replay.json` file. The comparison stays in the tab and does not verify or submit scores. Run `node island/check.mjs` to check the map, course transition and local comparison.

## Replay viewer

Use the replay selector to load a recording. Try **hits-but-finishes** from the side for slopes and **steps-trip** for risers. Append `?gl` to force WebGL2. Capture uses the same renderer, sampling recorded time at 30 fps. Pass `--only beam-slip` for one fixture.

```ts
import {createRenderer} from './renderer'
import world from '../worlds/default/world.json'

const view = await createRenderer(canvas, {world})
view.load([replay])
const unsubscribe = view.on('hit', event => console.log(event))
view.setCamera('chase')
view.setSpeed(1)
view.seek(0)
view.play()
// On teardown
view.pause()
unsubscribe()
view.dispose()
```

The canvas needs a CSS size. Load validated v1 replays of the same course. The first replay supplies moving obstacle poses. Seeking redraws without dispatching events. For live input load the first sample, then append increasing times via `pushFrame({t, ducks, obstacles, skill, events})`. It extends that replay in place. Each duck row and the obstacle row are flat sequences of seven values per body in the recorded order.

Rubble follows the platform's integer-seeded Python random stream in segment, x, y order. A ramp rises over the first third, holds level, then descends. Steps and slopes always return to deck height in CourseSpec v1.

The viewer opens Pool Party by default. Use `?world=default` for the plain deck or `?fixture=hits-but-finishes&camera=side&t=3.5` for the ramp. **Edges** overlays the generated geometry in Pool Party. The follow cameras use a fixed viewing height and a centered 0.8 s window of recorded horizontal positions. Robot and obstacle poses still use only the adjacent frames.

For short review clips run `pnpm render:fixtures --world pool-party --out ../worlds/pool-party/preview --short`. This captures three seconds around the first major event. Omit `--short` for full runs.

Effects sample replay time directly so pausing and seeking preserve the impact frame. Use `view.setEffects(0)` to disable them or pass a level from zero to one. The optional second argument enables brief impact shake. The default camera stays steady.

Choose **auto** for event cuts and half-speed overhead inserts after a fall or splash. **Photo** pauses playback, gives orbit control and focuses at the orbit target. Use **Save PNG** for a still. Run `node capture.mjs reels --world pool-party --out preview/reels` for one minute per fixture at 15 fps. Short runs repeat the directed sequence to fill the minute.

For races place the canvas in a positioned container and load several same-course replays, or one multi-duck replay. The top row identifies competitors by number, with diamonds for ghosts. Each bottom lane shows recorded trunk position relative to the finish. Ducks may overlap because the race fixture combines independent runs.

The quality selector benchmarks the first scene and lets you override it with low, medium or high. Use `?quality=high` for a direct link. High adds half-resolution ambient occlusion, warmth and highlight bloom. Medium and low reduce the draw buffer while leaving labels at CSS resolution. Playback adjusts resolution in response to sustained frame times. Photo mode focuses at the orbit target.

Sound starts muted. Use **Sound off** to enable playback and the volume slider to adjust it. Event times and obstacle positions drive the mix. The renderer omits footsteps because v1 has no foot contacts. Run `node capture.mjs sound --world pool-party --out preview/sound` to mix full-length preview/effects videos with the same soundtrack and a short tail.

The HUD uses the current recorded skill, horizontal trunk speed between adjacent samples and obstacle boundaries from the course. Final values are copied from the scorer. Focus the replay and press Space to toggle playback or Left and Right to seek by one second. The end card is announced as a status update. On narrow screens, use Settings for sound, quality, photo export and effects.

Run `node capture.mjs desktop --world pool-party --out preview/desktop` or replace both instances of desktop with phone for the last 4.6 seconds of each run and its results.
