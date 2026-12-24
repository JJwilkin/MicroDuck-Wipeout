// Splash course: drive the Microduck through the pilots' courses.
// Physics is MuJoCo (WebAssembly) with Pollen's walking policy, in ducksim.js.
// This file is the island's driving controls, HUD and run recording.
import loadMujoco from './mujoco.js'
import { DuckSim, installRobot, CONTROL_HZ } from './ducksim.js'
import { crashed, layout, pathSample, scoreRun, trackFall, verdict } from './scoring.js'
import { defaultSkates, equipped, motors } from './skills.js'
import { ReplayRecorder } from './replay.js'
import { sceneXml } from './scene.js'

const panel = document.getElementById('driver')
const $ = (id) => panel.shadowRoot.getElementById(id)
const challenge = panel.hasAttribute('data-challenge')
const RIVAL = 'dodge-v2'
let ghostTime, policies, jumpEquipped = true
const SAMPLE_EVERY = 5, STEP = 1 / CONTROL_HZ
const TRACK_COLORS = {
  flat: '#f7c531', steps: '#e2553f', ramp: '#e2553f', rubble: '#8c8377', slick: '#bfeaff',
  bouncy: '#ff6fb1', beam: '#b9824a', sweeper: '#e8402a', swing_ball: '#b3261a',
  turntable: '#3fbf6a', pusher: '#2a62e8', snowball: '#dfe9f5', bend: '#f7c531', slope: '#e2553f', gap: '#1b8fd8',
}
const NAMES = {
  steps: 'steps', ramp: 'ramp', rubble: 'rubble', slick: 'slick pad', bouncy: 'bouncy pads',
  beam: 'beam', sweeper: 'sweeper', swing_ball: 'swinging balls', turntable: 'turntable',
  pusher: 'punch paddles', snowball: 'snowballs', bend: 'turns', slope: 'hill', gap: 'gap',
}
// The island reads the same poses and events that Watch will receive on finish.
let preview, frame, route = []
function display(recorder) {
  frame = recorder.replay({ id: 'player', label: 'You', color: 'yellow' })
  delete frame.results
  frame.events = recorder === preview ? [] : recorder.events
}

// ---------- input ----------
const held = new Set()
// A short tap can start and end between two 50 Hz input samples.
const taps = new Set()
const stick = $('stick')
let pointer = null, forward = 0, turn = 0
function moveStick(e) {
  if (pointer !== e.pointerId) return
  const rect = stick.getBoundingClientRect(), radius = rect.width * 0.32
  const x = (e.clientX - rect.left - rect.width / 2) / radius
  const y = (e.clientY - rect.top - rect.height / 2) / radius
  const scale = Math.max(1, Math.hypot(x, y))
  forward = Math.abs(y / scale) > 0.16 ? -y / scale : 0
  turn = Math.abs(x / scale) > 0.18 ? -x / scale : 0
  stick.firstElementChild.style.transform = `translate(${radius * x / scale}px,${radius * y / scale}px)`
  stick.classList.toggle('sprint', forward >= 0.85 && !sim?.blades?.down)
}
function centerStick() {
  pointer = null
  forward = turn = 0
  stick.firstElementChild.style.transform = ''
  stick.classList.remove('sprint')
}
stick.onpointerdown = (e) => {
  if (pointer !== null || e.button !== 0) return
  device = 'touch'
  pointer = e.pointerId
  stick.setPointerCapture(pointer)
  moveStick(e)
}
stick.onpointermove = moveStick
stick.onlostpointercapture = (e) => {
  if (pointer !== e.pointerId) return
  centerStick()
}
function resetInput() { held.clear(); taps.clear(); centerStick() }

let device = 'keyboard'
const DRIVE = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']
/** What the driver asks for this step: a walker command, and whether to sprint or jump. */
function command() {
  const on = (...codes) => codes.some((c) => held.has(c))
  let sprint = on('ShiftLeft', 'ShiftRight') && on('KeyW', 'ArrowUp'), jump = on('Space'), blades = on('KeyB')
  // The walker only backs up for a firm command.
  let vx = on('KeyW', 'ArrowUp') ? 0.35 : on('KeyS', 'ArrowDown') ? -0.5 : 0
  let wz = (on('KeyA', 'ArrowLeft') ? 1 : 0) - (on('KeyD', 'ArrowRight') ? 1 : 0)
  let vy = (on('KeyQ') ? 0.3 : 0) - (on('KeyE') ? 0.3 : 0)
  if (pointer !== null) {
    vx = forward * (forward >= 0 ? 0.5 : 0.6)
    wz = turn
    sprint = forward >= 0.85
  }
  const pad = !challenge && [...(navigator.getGamepads?.() ?? [])].find(Boolean)
  if (pad) {
    const axis = (i) => (Math.abs(pad.axes[i] ?? 0) > 0.15 ? pad.axes[i] : 0)
    const fwd = -axis(1), turn = -axis(0), slide = -axis(2)
    const pressed = (...buttons) => buttons.some((i) => pad.buttons[i]?.pressed)
    if (fwd || turn || slide || pressed(0, 5, 7)) {
      device = 'gamepad'
      vx = fwd > 0 ? fwd * 0.5 : fwd * 0.6
      wz = turn
      vy = slide * 0.3
      sprint = pressed(5, 7) && fwd > 0.3
      jump = pressed(0)
      blades ||= pressed(3)
    }
  }
  // A first tap can start a run before the feet settle on the deck.
  if (taps.has('Space') && (sim.t >= 0.14 || sim.grounded())) {
    taps.delete('Space')
    jump = true
  }
  if (taps.delete('KeyB')) blades = true
  // The trail policy tops out near a 0.8 command and does not sidestep.
  if (sprint) [vx, vy] = [0.8, 0]
  return { vx, vy, wz, sprint, jump, blades }
}

// ---------- game state ----------
let mujoco = null, duck = null, scenes = null
let courses = [], index = 0, sim = null, phase = 'loading', speed = 1, clock = 0, carry = 0
// The run in progress: its samples so far and how it ended.
let run = null
/** Whether the duck wears skates. Kept between visits. */
let skates, build
let runs = [], db = null, downloads = null
/** The last finished run as a Replay (contracts/replay.schema.json), for the renderer and re-simulation. */
let lastReplay = null
const best = () => {
  const map = {}
  for (const r of runs) if (!map[r.run] || r.points > map[r.run].points) map[r.run] = r
  return map
}
const label = (c) => {
  if (c.title) return c.title
  const what = c.segments.filter((s) => s.type !== 'flat').map((s) => NAMES[s.type])
  if (c.kind === 'drill') return `${what[0]}, level ${c.difficulty}`
  return `${c.kind === 'gauntlet' ? 'Gauntlet' : 'Course'} ${c.seed}, level ${c.difficulty}`
}
function fillPicker() {
  const done = best(), select = $('course')
  select.replaceChildren()
  for (const [kind, title] of [['drill', 'Drills'], ['random', 'Random courses'], ['gauntlet', 'Gauntlets']]) {
    const group = document.createElement('optgroup')
    group.label = title
    courses.forEach((c, i) => {
      if (c.kind !== kind) return
      const o = document.createElement('option')
      o.value = i
      const gate = route.find((lane) => lane.id === c.name)
      o.textContent = (done[c.name]?.finished ? '✓ ' : '') + (gate?.name ?? label(c))
      group.append(o)
    })
    select.append(group)
  }
  select.value = index
}

function newRun() {
  run = {
    steps: 0, path: [], commands: [], skills: [], jumps: [], sprinted: false, sealed: false, fall: null, score: null, linger: 0,
    cmd: [0, 0, 0], jump: null, jumpHeld: false, bladesHeld: false, skates: !!sim?.blades,
  }
}

function load(i) {
  index = (i + courses.length) % courses.length
  const course = courses[index]
  resetInput()
  if (course.name !== panel.dataset.challenge) ghostTime = undefined
  if (!challenge) try { localStorage.setItem('splash-course', course.name) } catch {}
  sim?.dispose()
  sim = new DuckSim(mujoco, duck, policies, course, scenes[course.name] ?? sceneXml(course), { skates })
  showGear()
  preview = new ReplayRecorder(sim)
  display(preview)
  newRun()
  phase = 'ready'
  carry = 0
  $('course').value = index
  $('track').replaceChildren(...[{ type: 'flat', length: 0.35 }, ...course.segments].map((s) => {
    const el = document.createElement('i')
    el.style.width = (100 * s.length) / course.finish_x + '%'
    el.style.background = TRACK_COLORS[s.type]
    return el
  }))
  const [outcome, time, progress] = course.bot ?? []
  $('rival').textContent = !outcome ? '' : outcome === 'finished'
    ? `${RIVAL} finished in ${time.toFixed(1)} s` : `${RIVAL} got ${Math.round(progress * 100)}% of the way`
  if (ghostTime) $('rival').textContent = 'Ghost · ' + ghostTime.toFixed(2) + ' s'
  $('botpin').style.left = 100 * (progress ?? 0) + '%'
  $('botpin').hidden = !outcome
  const what = course.segments.filter((s) => s.type !== 'flat').map((s) => NAMES[s.type])
  const gate = route.findIndex((lane) => lane.id === course.name)
  $('skillNow').textContent = 'Ready'
  $('practice').textContent = gate < 0 ? 'Practice run' : 'Island course ' + (gate + 1) + ' / ' + route.length
  $('courseTitle').textContent = $('resultCourse').textContent = route[gate]?.name ?? course.title ?? course.name
  $('brief').textContent = [...new Set(what), course.time_limit_s + ' s limit'].join(' · ')
  $('go').disabled = false
  $('go').textContent = matchMedia('(pointer: coarse)').matches ? 'Start run' : 'Start (Enter)'
  $('intro').hidden = false
  $('result').hidden = true
  draw(0)
}

function start() {
  if (phase !== 'ready' && phase !== 'over') return
  // A fresh seed per run; it is saved with the run so the servo-lag noise can be reproduced.
  const seed = Math.floor(Math.random() * 2 ** 32)
  sim.reset(0, 0, 0, seed)
  showGear()
  newRun()
  run.seed = seed
  run.recorder = new ReplayRecorder(sim, { seed })
  display(run.recorder)
  phase = 'run'
  carry = 0
  $('intro').hidden = true
  $('result').hidden = true
}

function sample(pose) {
  run.path.push(pathSample(pose))
  run.commands.push(run.cmd)
  run.skills.push(sim.skill.name)
}

/**
 * Picks the skill and command for this step. A jump takes over from a press until the duck has
 * left the deck and landed again (or two seconds pass), as duck_rl.jump.jump_take does, because
 * the jump policy falls over if it is left in charge.
 */
function drive({ vx, vy, wz, sprint, jump, blades }) {
  if (sim.blades && blades && !run.bladesHeld && !run.jump) {
    sim.blades.set(!sim.blades.down)
    showGear()
  }
  run.bladesHeld = blades
  if (sim.blades?.down) {
    // The trained skate gait follows the pilot command on wheels.
    vx = Math.min(vx, 0.5)
    sprint = jump = false
  }
  if (jumpEquipped && jump && !run.jumpHeld && !run.jump && sim.grounded()) {
    run.jump = { started: sim.t, flightMs: 0, flown: false }
    run.jumps.push(+sim.t.toFixed(2))
  }
  run.jumpHeld = jump
  if (run.jump) [vx, vy, wz] = [0, 0, 0]
  // Trail walks and runs; velstand stands, turns on the spot and sidesteps, which trail cannot.
  sim.use(run.jump ? 'jump' : sim.blades?.down ? 'skate' : Math.abs(vx) >= 0.2 ? 'trail' : 'walk')
  if (sprint && !run.jump) run.sprinted = true
  run.cmd = [+vx.toFixed(3), +vy.toFixed(3), +wz.toFixed(3)]
  const active = sim.skill.name
  const label = policies[active] === duck.policies[active] ? motors[active].stock : policies[active].source
  if ($('skillNow').textContent !== label) $('skillNow').textContent = label
  sim.setCommand(vx, vy, wz)
}

/** Shows whether the duck wears skates and where its blades are. */
function showGear() {
  const down = !!sim?.blades?.down
  $('equip').textContent = skates ? 'Skates equipped ✓' : 'Equip skates'
  $('equip').setAttribute('aria-pressed', String(skates))
  $('skate').hidden = !skates
  $('skate').textContent = down ? motors.walk.title : motors.skate.title
  $('jump').textContent = motors.jump.title
  $('jumpHelp').hidden = $('jumpKey').hidden = !jumpEquipped
  $('bladeHelp').hidden = $('bladeKey').hidden = !skates
  $('padL').dataset.hint = 'WASD · Shift to sprint' + (jumpEquipped ? ' · Space to jump' : '') + (skates ? ' · B for skates' : '')
  $('gamepadHelp').textContent = 'Steer with the left stick, sidestep with the right and hold the right bumper to sprint.'
    + (jumpEquipped ? ' Press A to jump.' : '') + (skates ? ' Press Y to toggle blades.' : '')
  $('touchHelp').textContent = 'Drag to steer. Push all the way up to sprint.' + (skates && jumpEquipped ? ' Raise blades to jump.' : '')
  $('skate').setAttribute('aria-pressed', String(down))
  $('jump').hidden = !jumpEquipped
  $('jump').disabled = down
  $('motorList').replaceChildren()
  for (const [slot, info] of Object.entries(motors)) {
    if ((slot === 'skate' && !skates) || (slot === 'jump' && !jumpEquipped)) continue
    const chip = document.createElement('span')
    chip.textContent = info.icon + ' ' + (policies[slot] === duck.policies[slot] ? info.stock : policies[slot].source)
    $('motorList').append(chip)
  }
  stick.classList.toggle('sprint', forward >= 0.85 && !down)
  $('gear').textContent = !sim?.blades ? '' : sim.blades.down ? 'Skates: blades down' : 'Skates: blades up'
}

/** Puts skates on or takes them off between runs; the duck changes, so the course reloads. */
function toggleSkates() {
  if (phase !== 'ready' && phase !== 'over') return
  build.skates = skates = !skates
  try { localStorage.setItem('splash-skates', skates ? '1' : '0') } catch {}
  load(index)
}

function trackJump(t) {
  const j = run.jump
  if (!sim.grounded()) j.flightMs += 1000 * STEP
  else {
    if (j.flightMs >= 60) j.flown = true
    j.flightMs = 0
    if (j.flown || t - j.started >= 2) run.jump = null
  }
}

/** One 50 Hz step of the run, ending it the way duck_rl.run.run_course does. */
function controlStep() {
  if (!run.sealed) drive(command())
  sim.step()
  run.recorder?.step(run.sealed ? [0, 0, 0] : run.cmd, run.sealed)
  const pose = sim.pose()
  if (run.jump) trackJump(pose.t)
  if (run.sealed) {
    if ((run.linger -= STEP) <= 0) finish()
    return
  }
  const segs = layout(sim.course), at = pathSample(pose), down = verdict(sim.course, segs, ...at.slice(1, 4))
  const before = run.fall
  run.fall = trackFall(before, down, at)
  const over = pose.x >= sim.course.finish_x || Math.abs(pose.y) > 0.4 ||
    (down === 'splashed' && verdict(sim.course, segs, pose.x, 0, pose.z) !== null) ||
    crashed(run.fall, at[0])
  if (run.steps % SAMPLE_EVERY === 0 || over || run.fall !== before) sample(pose)
  run.steps++
  if (over || run.steps >= sim.course.time_limit_s * CONTROL_HZ) {
    run.sealed = true
    run.score = scoreRun(sim.course, run.path)
    run.linger = 1.4
    run.jump = null
    sim.use('walk')
    sim.setCommand(0, 0, 0)
  }
}

function finish() {
  resetInput()
  phase = 'over'
  const course = courses[index], score = run.score
  const [botOutcome, botTime, botProgress] = course.bot ?? []
  const beat = !botOutcome ? null : score.finished
    ? botOutcome !== 'finished' || score.finish_time_s < botTime
    : botOutcome !== 'finished' && score.progress > botProgress
  const row = {
    run_id: 'h-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    run: course.name, kind: course.kind, difficulty: course.difficulty,
    obstacles: course.segments.filter((s) => s.type !== 'flat').map((s) => s.type).join(', '),
    pilot: 'human', ...score,
    rival: RIVAL, rival_outcome: botOutcome ?? null, rival_finish_time_s: botTime ?? null,
    rival_progress: botProgress ?? null, beat_rival: beat,
    input: device, game_speed: speed, sim: 'mujoco-wasm-4.2.0', control_hz: CONTROL_HZ, sample_hz: 10,
    policies: Object.fromEntries(Object.entries(policies)
      .filter(([k]) => (k !== 'skate' || skates) && (k !== 'jump' || jumpEquipped))
      .map(([k, p]) => [k, p.source])),
    jump_count: run.jumps.length, sprinted: run.sprinted, seed: run.seed ?? null,
    played_at: new Date().toISOString(),
    course: { ...course, kind: undefined, bot: undefined },
    path: run.path, commands: run.commands, skills: run.skills, jumps: run.jumps,
  }
  $('result').dataset.outcome = score.outcome
  $('recorded').textContent = ''
  $('watch3d').hidden = true
  $('verdict').textContent = { finished: 'Finished!', splashed: 'Splash!', fell: 'Fell over', timed_out: 'Out of time' }[score.outcome]
  $('rTime').textContent = (score.finish_time_s ?? score.duration_s).toFixed(challenge ? 2 : 1) + ' s'
  $('rPoints').textContent = Math.round(score.points)
  $('rCleared').textContent = `${score.obstacles_cleared}/${score.obstacles_total}`
  $('versus').textContent = beat === null ? '' : beat
    ? `You beat ${RIVAL}` + (botOutcome === 'finished' ? ` by ${(botTime - score.finish_time_s).toFixed(1)} s.` : ', which never made it.')
    : botOutcome === 'finished'
      ? `${RIVAL} finished this one in ${botTime.toFixed(1)} s.`
      : `${RIVAL} got ${Math.round(botProgress * 100)}% of the way. You got ${Math.round(score.progress * 100)}%.`
  $('result').hidden = false
  lastReplay = run.recorder?.replay({
    id: row.run_id, label: 'human', color: 'yellow',
    build: { body: skates ? 'skates' : 'stock', pilot: 'human', skills: row.policies },
  }, score) ?? null
  $('replay').hidden = !lastReplay
  if (challenge) {
    if (ghostTime) {
      $('versus').textContent = 'Ghost · ' + ghostTime.toFixed(2) + ' s'
      if (score.finished) $('verdict').textContent = score.finish_time_s < ghostTime ? 'You win!' :
        score.finish_time_s === ghostTime ? 'Dead heat!' : 'Ghost wins'
    }
    return
  }
  if (score.duration_s < 1) { $('recorded').textContent = 'Too short to record.'; return }
  keepForWatchPage(course, score, lastReplay)
  runs.push(row)
  keep(row)
  fillPicker()
}

// ---------- Watch page hand-off ----------
/** Keeps the last replay and the best run per course in this browser, for the Watch page ("Your runs"). */
function keepForWatchPage(course, score, replay) {
  const courseName = course.name
  try {
    const bests = JSON.parse(localStorage.getItem('wipeout-human-bests') ?? '{}')
    const old = bests[courseName]
    if (!old || score.points > old.points) {
      bests[courseName] = {
        course: courseName, title: course.title, outcome: score.outcome, points: score.points,
        time_s: score.finish_time_s ?? score.duration_s, at: new Date().toISOString(),
      }
      localStorage.setItem('wipeout-human-bests', JSON.stringify(bests))
    }
    if (replay) localStorage.setItem('wipeout-last-replay', JSON.stringify(replay))
    $('watch3d').hidden = !replay
  } catch { $('watch3d').hidden = true }
}

// ---------- recording ----------
const HEAVY = ['course', 'path', 'commands', 'skills', 'jumps', 'policies']
const STORE = 'splash-runs-v2'
function countRuns(note) {
  $('saved').textContent = runs.length ? `${runs.length} run${runs.length > 1 ? 's' : ''} recorded` : 'No runs recorded yet'
  if (note) $('recorded').textContent = note
}
async function keep(row) {
  try {
    localStorage.setItem(STORE, JSON.stringify(runs.slice(-120)))
  } catch {
    try { localStorage.setItem(STORE, JSON.stringify(runs.slice(-30))) } catch {}
  }
  countRuns(`Run ${runs.length} recorded in this browser.`)
  if (!db) return
  // The page's database keeps the big arrays as one JSON string per run.
  const light = Object.fromEntries(Object.entries(row).filter(([k]) => !HEAVY.includes(k)))
  light.data = JSON.stringify(Object.fromEntries(HEAVY.map((k) => [k, row[k]])))
  try {
    await db.doc('runs/' + row.run_id).set(light)
    countRuns(`Run ${runs.length} recorded and saved with this page.`)
  } catch {
    countRuns(`Run ${runs.length} recorded in this browser. Saving it with the page failed.`)
  }
}
function merge(rows) {
  const known = new Set(runs.map((r) => r.run_id))
  // Runs from the first, arcade version of this page were not real physics, so they are left out.
  for (const r of rows) if (r?.run_id && !known.has(r.run_id) && r.sim?.startsWith('mujoco')) runs.push(r)
  runs.sort((a, b) => (a.played_at < b.played_at ? -1 : 1))
  countRuns()
  if (courses.length) fillPicker()
}
try { merge(JSON.parse(localStorage.getItem(STORE) ?? '[]')) } catch {}
window.claude?.use?.('db').then(async (store) => {
  if (!store) return
  db = store
  try {
    const snap = await store.collection('runs').limit(1000).get()
    merge(snap.docs.map((d) => {
      const { data, ...light } = d.data()
      return { ...light, ...JSON.parse(data) }
    }))
  } catch {}
})
window.claude?.use?.('downloads').then((d) => {
  downloads = d
  $('download').hidden = !d
})
$('download').onclick = async () => {
  if (!runs.length) return countRuns()
  try {
    await downloads.save({ filename: 'duck-human-runs.json', data: JSON.stringify(runs) })
  } catch (e) {
    $('saved').textContent = e?.code === 'declined' ? 'Download cancelled' : 'Download is not available here'
  }
}
$('replay').onclick = async () => {
  if (!lastReplay) return
  const filename = `${lastReplay.course.name}-${lastReplay.id}.replay.json`, text = JSON.stringify(lastReplay)
  try {
    if (downloads) await downloads.save({ filename, data: text })
    else {
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: filename })
      link.click()
      URL.revokeObjectURL(link.href)
    }
  } catch (e) {
    $('saved').textContent = e?.code === 'declined' ? 'Download cancelled' : 'Download is not available here'
  }
}
$('copy').onclick = async () => {
  if (!runs.length) return countRuns()
  try {
    await navigator.clipboard.writeText(runs.map((r) => JSON.stringify(r)).join('\n'))
    $('saved').textContent = `Copied ${runs.length} runs`
  } catch {
    $('saved').textContent = 'Copying was blocked'
  }
}

// ---------- frame ----------
function draw(dt) {
  clock += dt
  if (sim) {
    const { data } = sim
    if (phase === 'ready') {
      sim.obstacles.update(data, clock)
      sim.mujoco.mj_kinematics(sim.model, data)
      // A single preview sample, independent of the recording started by Start.
      preview.obstacleFrames[0] = preview.poses(preview.obstacles)
    }
    const pose = sim.pose()
    const shown = phase === 'ready' ? 0 : run.sealed ? run.score.duration_s : pose.t
    $('time').textContent = shown.toFixed(challenge ? 2 : 1)
    $('mepin').style.left = 100 * Math.max(0, Math.min(1, pose.x / sim.course.finish_x)) + '%'
    const q = data.xquat, b = sim.trunk
    const upright = 1 - 2 * (q[4 * b + 1] ** 2 + q[4 * b + 2] ** 2)
    $('wobble').style.width = Math.min(100, (Math.acos(Math.max(-1, Math.min(1, upright))) / 0.9) * 100) + '%'
  }
}

function advance(dt) {
  if (phase === 'ready' && ((challenge && (pointer !== null || taps.size)) || DRIVE.some((c) => held.has(c)))) start()
  if (phase === 'run') {
    carry = Math.min(carry + Math.min(dt, 0.1) * speed, 0.2)
    while (carry >= STEP && phase === 'run') {
      controlStep()
      carry -= STEP
    }
  }
  draw(dt)
}

function nextCourse() {
  const gate = route.findIndex((lane) => lane.id === courses[index].name)
  if (gate < 0) return load(index + 1)
  load(courses.findIndex((c) => c.name === route[(gate + 1) % route.length].id))
}

addEventListener('keydown', (e) => {
  if (panel.hidden) return
  const target = e.composedPath()[0]
  if (target.tagName === 'SELECT' || (target.tagName === 'BUTTON' && e.code === 'Enter')) return
  held.add(e.code)
  if (target.tagName === 'BUTTON' && e.code === 'Space') target.blur()
  if (DRIVE.includes(e.code)) { device = 'keyboard'; e.preventDefault() }
  if (e.repeat || phase === 'loading') return
  if (e.code === 'Enter') start()
  if (challenge) return
  if (e.code === 'KeyR') { phase = 'ready'; start() }
  if (e.code === 'KeyN') nextCourse()
  if (e.code === 'KeyK') toggleSkates()
})
addEventListener('keyup', (e) => held.delete(e.code))
addEventListener('blur', resetInput)
document.addEventListener('visibilitychange', () => { if (document.hidden) resetInput() })
$('equip').onclick = toggleSkates
for (const b of panel.shadowRoot.querySelectorAll('.pad button')) {
  b.onclick = () => {
    device = 'touch'
    taps.add(b.dataset.key)
  }
}
$('go').onclick = start
$('retry').onclick = start
$('next').onclick = $('next2').onclick = () => phase !== 'loading' && nextCourse()
$('course').onchange = (e) => {
  if (phase !== 'loading') {
    route = []
    load(+e.target.value)
    fillPicker()
  }
  e.target.blur()
}
$('speed').onclick = () => {
  speed = speed === 1 ? 2 : 1
  $('speed').textContent = speed + 'x speed'
}

export const game = {
  get frame() { return frame },
  /** Opens course `name`. `layouts` are the CourseSpecs of random layouts that are not in courses.json. */
  show(name, gates, target, selection = {}, layouts = []) {
    for (const course of layouts)
      if (!courses.some((c) => c.name === course.name)) courses.push(course)
    build = selection
    policies = equipped(duck.policies, build.motors)
    skates = build.skates ?? defaultSkates(challenge)
    jumpEquipped = build.jump ?? true
    ghostTime = target
    resetInput()
    route = gates
    fillPicker()
    load(Math.max(0, courses.findIndex((c) => c.name === name)))
  },
  manual: false, advance, start, load, controlStep,
  get sim() { return sim }, get run() { return run }, get runs() { return runs }, get phase() { return phase },
  get replay() { return lastReplay },
}
window.splashGame = game
let last = performance.now()
function loop(now) {
  requestAnimationFrame(loop)
  if (!panel.hidden && !game.manual) advance(Math.min((now - last) / 1000, 0.1))
  last = now
}
requestAnimationFrame(loop)

const json = (file) => fetch(new URL(file, import.meta.url)).then((r) => r.json())
;[mujoco, duck, scenes, courses] = await Promise.all([
  loadMujoco(), json('duck.json'), json('scenes.json'), json('courses.json'),
])
installRobot(mujoco, duck)
