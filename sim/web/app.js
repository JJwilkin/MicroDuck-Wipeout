// Splash course: drive the Microduck through the pilots' courses.
// Physics is MuJoCo (WebAssembly) with Pollen's walking policy, in ducksim.js.
// This file is the three.js view, input, HUD and run recording.
import loadMujoco from './mujoco.js'
import { DuckSim, installRobot, unpack64, DECK_TOP, CONTROL_HZ } from './ducksim.js'
import { layout, scoreRun, verdict } from './scoring.js'
import { ReplayRecorder } from './replay.js'

const THREE = window.THREE
const $ = (id) => document.getElementById(id)
const RIVAL = 'dodge-v2'
const HALF = 0.22, SAMPLE_EVERY = 5, STEP = 1 / CONTROL_HZ
const TRACK_COLORS = {
  flat: '#f7c531', steps: '#e2553f', ramp: '#e2553f', rubble: '#8c8377', slick: '#bfeaff',
  bouncy: '#ff6fb1', beam: '#b9824a', sweeper: '#e8402a', swing_ball: '#b3261a',
  turntable: '#3fbf6a', pusher: '#2a62e8', slope: '#e2553f', gap: '#1b8fd8',
}
const NAMES = {
  steps: 'steps', ramp: 'ramp', rubble: 'rubble', slick: 'slick pad', bouncy: 'bouncy pads',
  beam: 'beam', sweeper: 'sweeper', swing_ball: 'swinging balls', turntable: 'turntable',
  pusher: 'punch paddles', slope: 'hill', gap: 'gap',
}
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

// ---------- scene ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.outputEncoding = THREE.sRGBEncoding
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
const scene = new THREE.Scene()
scene.background = new THREE.Color(0x8fd8ff).convertSRGBToLinear()
scene.fog = new THREE.Fog(scene.background, 6, 16)
const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 40)
scene.add(new THREE.HemisphereLight(0xffffff, 0x6fb6e8, 0.85))
const sun = new THREE.DirectionalLight(0xffffff, 1.1)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
Object.assign(sun.shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, near: 0.1, far: 8 })
sun.shadow.bias = -0.0005
scene.add(sun, sun.target)

/** Sim coordinates (x forward, y left, z up) to three.js (y up). */
const at = (x, y, z) => new THREE.Vector3(x, z, -y)
const tint = (hex) => new THREE.Color(hex).convertSRGBToLinear()
const mat = (color, extra) => new THREE.MeshStandardMaterial({ color: tint(color), roughness: 0.75, ...extra })
function mesh(geometry, color, x, y, z, parent, extra) {
  const m = new THREE.Mesh(geometry, typeof color === 'number' ? mat(color, extra) : color)
  m.position.copy(at(x, y, z))
  m.castShadow = m.receiveShadow = true
  parent.add(m)
  return m
}

const water = new THREE.Mesh(
  new THREE.PlaneGeometry(26, 14, 78, 42),
  new THREE.MeshStandardMaterial({ color: tint(0x1b8fd8), roughness: 0.35, flatShading: true }),
)
water.rotation.x = -Math.PI / 2
water.receiveShadow = true
scene.add(water)
const waterHome = water.geometry.attributes.position.array.slice()
function ripple(time) {
  const p = water.geometry.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = waterHome[i * 3], y = waterHome[i * 3 + 1]
    p.array[i * 3 + 2] = 0.006 * Math.sin(x * 6.2832 + time * 1.6) + 0.005 * Math.cos(y * 6 + time * 1.2) - 0.012
  }
  p.needsUpdate = true
  water.geometry.computeVertexNormals()
}

function dress() {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 9; i++) {
    const side = i % 2 ? 1 : -1, x = -2 + i * 1.7 + rnd(), y = side * (3 + rnd() * 2.5), size = 0.5 + rnd() * 0.7
    mesh(new THREE.ConeGeometry(size * 1.5, 0.12, 9), 0xf3dfa2, x, y, 0.03, scene)
    mesh(new THREE.ConeGeometry(size, size * 0.9, 7), 0x4fb86b, x, y, size * 0.45, scene, { flatShading: true })
  }
  for (let i = 0; i < 12; i++) {
    const cloud = new THREE.Group()
    for (let k = 0; k < 4; k++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.35 + rnd() * 0.3, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }))
      puff.position.set(k * 0.45, rnd() * 0.2, 0)
      cloud.add(puff)
    }
    cloud.position.copy(at(-3 + rnd() * 16, -7 + rnd() * 14, 3 + rnd() * 1.5))
    scene.add(cloud)
  }
}
dress()

// ---------- MuJoCo model to three.js ----------
// Everything under `world` is in MuJoCo's own frame (z up).
const world = new THREE.Group()
world.rotation.x = -Math.PI / 2
scene.add(world)
let courseView = null, followers = [], duckParts = null

function geomMesh(model, g) {
  const [a, b, c] = model.geom_size.subarray(3 * g, 3 * g + 3)
  const type = model.geom_type[g]
  let geometry
  if (type === 6) geometry = new THREE.BoxGeometry(2 * a, 2 * b, 2 * c)
  else if (type === 2) geometry = new THREE.SphereGeometry(a, 24, 16)
  else if (type === 5 || type === 3) geometry = new THREE.CylinderGeometry(a, a, 2 * b, 28).rotateX(Math.PI / 2)
  else return null
  const [r, gr, bl, alpha] = model.geom_rgba.subarray(4 * g, 4 * g + 4)
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(r, gr, bl).convertSRGBToLinear(), roughness: 0.7, transparent: alpha < 1, opacity: alpha,
  })
  const m = new THREE.Mesh(geometry, material)
  if (type === 3)
    for (const end of [-b, b]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(a, 16, 12), material)
      cap.position.z = end
      cap.castShadow = true
      m.add(cap)
    }
  m.position.fromArray(model.geom_pos, 3 * g)
  const q = model.geom_quat.subarray(4 * g, 4 * g + 4)
  m.quaternion.set(q[1], q[2], q[3], q[0])
  m.castShadow = m.receiveShadow = true
  return m
}

function finishFlag(x, parent) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 96
  const g = c.getContext('2d')
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 3; j++) {
      g.fillStyle = (i + j) % 2 ? '#fff' : '#0b2a4a'
      g.fillRect(i * 32, j * 32, 32, 32)
    }
  const map = new THREE.CanvasTexture(c)
  map.encoding = THREE.sRGBEncoding
  const banner = mesh(new THREE.BoxGeometry(0.01, 0.11, 0.6), new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide }), x, 0, 0.5, parent)
  banner.castShadow = false
  for (const side of [-1, 1]) mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.56, 8), 0xffffff, x, side * 0.3, 0.28, parent)
}

function dispose(group) {
  group.parent?.remove(group)
  group.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.() })
}

/** Builds the course's static and moving geoms straight from the compiled model. */
function buildCourse(sim) {
  if (courseView) dispose(courseView)
  courseView = new THREE.Group()
  followers = []
  const { model, mujoco } = sim
  const bodies = new Map()
  for (let g = 0; g < model.ngeom; g++) {
    const body = model.geom_bodyid[g]
    const moving = body !== 0
    if (sim.robotGeom[g] || model.geom_group[g] === 3) continue
    if (mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_GEOM.value, g) === 'water') continue
    const m = geomMesh(model, g)
    if (!m) continue
    if (!bodies.has(body)) {
      const group = new THREE.Group()
      bodies.set(body, group)
      courseView.add(group)
      if (moving) followers.push({ body, group })
    }
    bodies.get(body).add(m)
  }
  world.add(courseView)
  const extras = new THREE.Group()
  finishFlag(sim.course.finish_x, extras)
  for (const side of [-1, 1]) {
    mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.2, 6), 0xffffff, 0.2, side * (HALF - 0.02), DECK_TOP + 0.1, extras)
    mesh(new THREE.BoxGeometry(0.07, 0.045, 0.004), 0xe8402a, 0.235, side * (HALF - 0.02), DECK_TOP + 0.175, extras)
  }
  extras.rotation.x = Math.PI / 2
  courseView.add(extras)
}

/** The duck's own meshes, one per MuJoCo body. */
function buildDuck(manifest, buffer) {
  duckParts = new THREE.Group()
  let offset = 0
  const parts = []
  for (const { body, vertices, triangles } of manifest) {
    const positions = new Float32Array(buffer, offset, vertices * 3)
    offset += vertices * 12
    const rgb = new Uint8Array(buffer, offset, vertices * 3)
    offset += Math.ceil((vertices * 3) / 4) * 4
    const index = new Uint32Array(buffer, offset, triangles * 3)
    offset += triangles * 12
    const colors = new Float32Array(vertices * 3)
    const c = new THREE.Color()
    for (let i = 0; i < vertices; i++) {
      c.setRGB(rgb[3 * i] / 255, rgb[3 * i + 1] / 255, rgb[3 * i + 2] / 255).convertSRGBToLinear()
      c.toArray(colors, 3 * i)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.setIndex(new THREE.BufferAttribute(index, 1))
    geometry.computeVertexNormals()
    const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, flatShading: true, side: THREE.DoubleSide }))
    m.castShadow = m.receiveShadow = true
    duckParts.add(m)
    parts.push({ name: body, group: m })
  }
  world.add(duckParts)
  duckParts.userData.parts = parts
}
function bindDuck(sim) {
  for (const p of duckParts.userData.parts)
    p.body = sim.mujoco.mj_name2id(sim.model, sim.mujoco.mjtObj.mjOBJ_BODY.value, p.name)
}
function place(group, data, body) {
  group.position.fromArray(data.xpos, 3 * body)
  const q = data.xquat
  group.quaternion.set(q[4 * body + 1], q[4 * body + 2], q[4 * body + 3], q[4 * body])
}

// ---------- splashes and confetti ----------
const bits = []
const bitGeometry = new THREE.SphereGeometry(0.012, 6, 5)
function burst(x, y, z, colors, count, lift) {
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(bitGeometry, new THREE.MeshBasicMaterial({ color: tint(colors[i % colors.length]) }))
    m.position.copy(at(x, y, z))
    const a = Math.random() * 6.283, r = 0.15 + Math.random() * 0.45
    bits.push({ m, v: new THREE.Vector3(Math.cos(a) * r, lift * (0.6 + Math.random() * 0.8), Math.sin(a) * r), life: 1.2 })
    scene.add(m)
  }
}
function driftBits(dt) {
  for (let i = bits.length - 1; i >= 0; i--) {
    const b = bits[i]
    b.v.y -= 4 * dt
    b.m.position.addScaledVector(b.v, dt)
    if ((b.life -= dt) <= 0 || b.m.position.y < -0.02) {
      scene.remove(b.m)
      b.m.material.dispose()
      bits.splice(i, 1)
    }
  }
}

// ---------- input ----------
const held = new Set()
let device = 'keyboard'
const DRIVE = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']
/** What the driver asks for this step: a walker command, and whether to sprint or jump. */
function command() {
  const on = (...codes) => codes.some((c) => held.has(c))
  let sprint = on('ShiftLeft', 'ShiftRight') && on('KeyW', 'ArrowUp'), jump = on('Space')
  // The walker only backs up for a firm command.
  let vx = on('KeyW', 'ArrowUp') ? 0.35 : on('KeyS', 'ArrowDown') ? -0.5 : 0
  let wz = (on('KeyA', 'ArrowLeft') ? 1 : 0) - (on('KeyD', 'ArrowRight') ? 1 : 0)
  let vy = (on('KeyQ') ? 0.3 : 0) - (on('KeyE') ? 0.3 : 0)
  const pad = [...(navigator.getGamepads?.() ?? [])].find(Boolean)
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
    }
  }
  // The trail policy tops out near a 0.8 command and does not sidestep.
  if (sprint) [vx, vy] = [0.8, 0]
  return { vx, vy, wz, sprint, jump }
}

// ---------- game state ----------
let mujoco = null, duck = null, scenes = null
let courses = [], index = 0, sim = null, phase = 'loading', speed = 1, clock = 0, carry = 0
// The run in progress: its samples so far and how it ended.
let run = null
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
      o.textContent = (done[c.name]?.finished ? '✓ ' : '') + label(c)
      group.append(o)
    })
    select.append(group)
  }
  select.value = index
}

function newRun() {
  run = {
    steps: 0, path: [], commands: [], skills: [], jumps: [], sprinted: false, sealed: false, score: null, linger: 0, wet: false,
    cmd: [0, 0, 0], jump: null, jumpHeld: false,
  }
}

function load(i) {
  index = (i + courses.length) % courses.length
  const course = courses[index]
  try { localStorage.setItem('splash-course', course.name) } catch {}
  sim?.dispose()
  sim = new DuckSim(mujoco, duck, duck.policies, course, scenes[course.name])
  buildCourse(sim)
  bindDuck(sim)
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
  $('botpin').style.left = 100 * (progress ?? 0) + '%'
  $('botpin').hidden = !outcome
  const what = course.segments.filter((s) => s.type !== 'flat').map((s) => NAMES[s.type])
  $('courseTitle').textContent = $('resultCourse').textContent = course.title ?? course.name
  $('brief').textContent = [...new Set(what), course.time_limit_s + ' s limit'].join(' · ')
  $('go').disabled = false
  $('go').textContent = 'Start (Enter)'
  $('intro').hidden = false
  $('result').hidden = true
  snapCamera()
}

function start() {
  if (phase !== 'ready' && phase !== 'over') return
  // A fresh seed per run; it is saved with the run so the servo-lag noise can be reproduced.
  const seed = Math.floor(Math.random() * 2 ** 32)
  sim.reset(0, 0, 0, seed)
  newRun()
  run.seed = seed
  run.recorder = new ReplayRecorder(sim, { seed })
  phase = 'run'
  carry = 0
  $('intro').hidden = true
  $('result').hidden = true
}

function sample(pose) {
  run.path.push([+pose.t.toFixed(2), +pose.x.toFixed(4), +pose.y.toFixed(4), +pose.z.toFixed(4), +pose.yaw.toFixed(3)])
  run.commands.push(run.cmd)
  run.skills.push(sim.skill.name)
}

/**
 * Picks the skill and command for this step. A jump takes over from a press until the duck has
 * left the deck and landed again (or two seconds pass), as duck_rl.jump.jump_take does, because
 * the jump policy falls over if it is left in charge.
 */
function drive({ vx, vy, wz, sprint, jump }) {
  if (jump && !run.jumpHeld && !run.jump && sim.grounded()) {
    run.jump = { started: sim.t, flightMs: 0, flown: false }
    run.jumps.push(+sim.t.toFixed(2))
  }
  run.jumpHeld = jump
  if (run.jump) [vx, vy, wz] = [0, 0, 0]
  // Trail walks and runs; velstand stands, turns on the spot and sidesteps, which trail cannot.
  sim.use(run.jump ? 'jump' : Math.abs(vx) >= 0.2 ? 'trail' : 'walk')
  if (sprint && !run.jump) run.sprinted = true
  run.cmd = [+vx.toFixed(3), +vy.toFixed(3), +wz.toFixed(3)]
  sim.setCommand(vx, vy, wz)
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
  if (pose.z < -0.03 && !run.wet) {
    run.wet = true
    burst(pose.x, pose.y, 0.02, [0xffffff, 0xbfeaff, 0x7cc8f5], 40, 1.4)
  }
  if (run.sealed) {
    if ((run.linger -= STEP) <= 0) finish()
    return
  }
  const down = verdict(sim.course, layout(sim.course), pose.x, 0, pose.z) !== null
  const over = pose.x >= sim.course.finish_x || down || Math.abs(pose.y) > 0.4
  if (run.steps % SAMPLE_EVERY === 0 || over) sample(pose)
  run.steps++
  if (over || run.steps >= sim.course.time_limit_s * CONTROL_HZ) {
    run.sealed = true
    run.score = scoreRun(sim.course, run.path)
    run.linger = 1.4
    run.jump = null
    sim.use('walk')
    sim.setCommand(0, 0, 0)
    if (run.score.finished) burst(pose.x, pose.y, 0.3, [0xe8402a, 0xffffff, 0x2a62e8, 0xff6fb1, 0x3fbf6a], 70, 1.1)
  }
}

function finish() {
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
    policies: Object.fromEntries(Object.entries(duck.policies).map(([k, p]) => [k, p.source])),
    jump_count: run.jumps.length, sprinted: run.sprinted, seed: run.seed ?? null,
    played_at: new Date().toISOString(),
    course: { ...course, kind: undefined, bot: undefined },
    path: run.path, commands: run.commands, skills: run.skills, jumps: run.jumps,
  }
  $('result').dataset.outcome = score.outcome
  $('recorded').textContent = ''
  $('watch3d').hidden = true
  $('verdict').textContent = { finished: 'Finished!', splashed: 'Splash!', fell: 'Fell over', timed_out: 'Out of time' }[score.outcome]
  $('rTime').textContent = (score.finish_time_s ?? score.duration_s).toFixed(1) + ' s'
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
    build: { body: 'stock', pilot: 'human', skills: row.policies },
  }, score) ?? null
  $('replay').hidden = !lastReplay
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
const eye = new THREE.Vector3(), look = new THREE.Vector3()
function cameraGoal() {
  const tall = innerHeight > innerWidth, p = sim.pose()
  const x = Math.min(p.x, sim.course.finish_x + 0.3), y = Math.max(-0.5, Math.min(0.5, p.y))
  return [at(x - (tall ? 1.1 : 0.8), y * 0.6, tall ? 0.76 : 0.54), at(x + 0.5, y * 0.4, 0.08)]
}
function snapCamera() {
  const [e, l] = cameraGoal()
  eye.copy(e)
  look.copy(l)
}
function draw(dt) {
  clock += dt
  if (!calm) ripple(clock)
  if (sim) {
    const { data } = sim
    if (phase === 'ready') {
      // Show the obstacles moving before the run; the run itself restarts them at t = 0.
      sim.obstacles.update(data, clock)
      sim.mujoco.mj_kinematics(sim.model, data)
    }
    for (const f of followers) place(f.group, data, f.body)
    for (const p of duckParts.userData.parts) place(p.group, data, p.body)
    const pose = sim.pose()
    const [e, l] = cameraGoal(), ease = Math.min(1, dt * 5)
    eye.lerp(e, ease)
    look.lerp(l, ease)
    camera.position.copy(eye)
    camera.lookAt(look)
    sun.position.set(pose.x - 1.2, 3, 1.6)
    sun.target.position.set(pose.x, 0, 0)
    water.position.x = Math.round(pose.x)
    const shown = phase === 'ready' ? 0 : run.sealed ? run.score.duration_s : pose.t
    $('time').textContent = shown.toFixed(1)
    $('mepin').style.left = 100 * Math.max(0, Math.min(1, pose.x / sim.course.finish_x)) + '%'
    const q = data.xquat, b = sim.trunk
    const upright = 1 - 2 * (q[4 * b + 1] ** 2 + q[4 * b + 2] ** 2)
    $('wobble').style.width = Math.min(100, (Math.acos(Math.max(-1, Math.min(1, upright))) / 0.9) * 100) + '%'
  }
  driftBits(dt)
  renderer.render(scene, camera)
}

function advance(dt) {
  if (phase === 'ready' && DRIVE.some((c) => held.has(c))) start()
  if (phase === 'run') {
    carry = Math.min(carry + Math.min(dt, 0.1) * speed, 0.2)
    while (carry >= STEP && phase === 'run') {
      controlStep()
      carry -= STEP
    }
  }
  draw(dt)
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.fov = innerHeight > innerWidth ? 62 : 50
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)
resize()

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT') return
  held.add(e.code)
  if (e.target.tagName === 'BUTTON' && e.code === 'Space') e.target.blur()
  if (DRIVE.includes(e.code)) { device = 'keyboard'; e.preventDefault() }
  if (e.repeat || phase === 'loading') return
  if (e.code === 'Enter') start()
  if (e.code === 'KeyR') { phase = 'ready'; start() }
  if (e.code === 'KeyN') load(index + 1)
})
addEventListener('keyup', (e) => held.delete(e.code))
addEventListener('blur', () => held.clear())
for (const b of document.querySelectorAll('.pad button')) {
  const set = (on) => (e) => {
    e.preventDefault()
    device = 'touch'
    on ? held.add(b.dataset.key) : held.delete(b.dataset.key)
  }
  b.addEventListener('pointerdown', set(true))
  for (const up of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(up, set(false))
}
$('go').onclick = start
$('retry').onclick = start
$('next').onclick = $('next2').onclick = () => phase !== 'loading' && load(index + 1)
$('course').onchange = (e) => { if (phase !== 'loading') load(+e.target.value); e.target.blur() }
$('speed').onclick = () => {
  speed = speed === 1 ? 2 : 1
  $('speed').textContent = speed + 'x speed'
}

const game = {
  manual: false, advance, start, load, controlStep,
  get sim() { return sim }, get run() { return run }, get runs() { return runs }, get phase() { return phase },
  get replay() { return lastReplay },
}
window.splashGame = game
let last = performance.now()
function loop(now) {
  requestAnimationFrame(loop)
  if (!game.manual) advance(Math.min((now - last) / 1000, 0.1))
  last = now
}
requestAnimationFrame(loop)

async function boot(saved) {
  const json = (file) => fetch(file).then((r) => r.json())
  try {
    let meshes
    ;[mujoco, duck, scenes, courses, meshes] = await Promise.all([
      loadMujoco(), json('duck.json'), json('scenes.json'), json('courses.json'), json('duckmesh.json'),
    ])
    installRobot(mujoco, duck)
    let wanted = new URLSearchParams(location.search).get('course') ?? saved?.course
    try { wanted ??= localStorage.getItem('splash-course') } catch {}
    index = Math.max(0, courses.findIndex((c) => c.name === wanted))
    buildDuck(meshes.bodies, unpack64(meshes.data).buffer)
    fillPicker()
    load(index)
    window.claude?.hot?.snapshot?.(() => ({ course: courses[index].name }))
  } catch (error) {
    $('brief').textContent = 'The physics engine could not load here: ' + (error?.message ?? error)
    $('go').textContent = 'Not available'
  }
}
if (window.claude?.hot?.ready) window.claude.hot.ready(boot)
else boot(window.claude?.hot?.data ?? {})
