// Training page: a person's training runs and how each checkpoint did on every course.
// Reads the files of contracts/training-run.md from a Hugging Face dataset (`?hub=user/name`),
// any base URL (`?runs=https://.../`) or the bundled sample, and computes nothing but layout.
import { $, copy } from './shared'
import { enterDuck } from './arena'
import {
  datasetOf,
  explain,
  finishSignIn,
  framed,
  endIfDead,
  publishBest,
  session,
  signIn,
  stopTraining,
} from './hub'
import { DATASET, myRuns, rememberRuns } from './my-runs'
import type { Replay, World } from '../render/types'

type Level = {
  points: number
  finished: number
  runs: number
  outcome: string
  finish_time_s: number | null
  stuck_on: string | null
  replay?: string
}
type Row = {
  checkpoint: number
  steps: number
  at: string
  mean_points: number
  finished: number
  levels: Record<string, Level>
}
type Summary = {
  id: string
  name: string
  method: string
  status: string
  started_at: string
  updated_at: string
  checkpoints: number
  best: { checkpoint: number; mean_points: number; finished: number } | null
  levels: number
}
type Run = Omit<Summary, 'levels'> & {
  senses: string[]
  config?: { skill?: string; skills?: string[]; pilot?: string; from_duck?: string }
  hub: string | null
  job: { id: string; url: string; flavor: string } | null
  levels: { id: string; title: string; obstacles: string[]; reference_points: number | null }[]
}

// Returning from Hugging Face restores this page's query, so it comes before anything reads it.
const signInProblem = await finishSignIn().then(
  () => '',
  (error) => explain(error),
)
const params = new URLSearchParams(location.search)
const chosen = params.has('hub') || params.has('runs')
const hub = chosen ? params.get('hub') : await myRuns()
if (hub) params.set('hub', hub)
const base = new URL(
  params.get('runs') ?? (hub ? `https://huggingface.co/datasets/${hub}/resolve/main/` : 'training-sample/'),
  location.href,
)
const svg = (name: string, attrs: Record<string, string | number> = {}) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}
const el = (name: string, text = '') => Object.assign(document.createElement(name), { textContent: text })
const read = (path: string) =>
  fetch(new URL(path, base), { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw Error(r.status === 404 ? 'not found' : 'refused (' + r.status + ')')
    return r.text()
  })
const words = (outcome: string) => outcome.replaceAll('_', ' ')
// Datasets and URL parameters supply arguments for commands people paste into a shell.
const shellArg = (s: string) => (/^[\w./-]+$/.test(s) ? s : "'" + s.replaceAll("'", "'\\''") + "'")
const live = (r: Summary | Run) => r.status === 'queued' || r.status === 'running'
// Only the owner's sign-in can ask Hugging Face about a job, so everyone else sees that it went quiet.
const QUIET_MS = 45 * 60_000
const stateOf = (r: Summary | Run) =>
  live(r) && Date.now() - Date.parse(r.updated_at) > QUIET_MS ? 'no reports' : r.status

let selected = params.get('run')
let shown = ''
let playing = ''
let request = 0
let renderer: ReturnType<typeof import('../render/renderer').createRenderer> | undefined
const ghost = $<HTMLInputElement>('ghost')
const seek = $<HTMLInputElement>('seek')
const prev = $<HTMLButtonElement>('prev')
const next = $<HTMLButtonElement>('next')
const drawer = $<HTMLDialogElement>('drawer')
$('manageRuns').onclick = () => drawer.showModal()

async function createPlayer() {
  const [{ createRenderer }, { default: world }] = await Promise.all([
    import('../render/renderer'),
    import('../worlds/pool-party/world.json'),
  ])
  const app = await createRenderer(document.querySelector('canvas')!, { world: world as World })
  app.setCamera('auto')
  function sync() {
    seek.value = String(app.time)
    $('time').textContent = app.time.toFixed(1) + ' s'
    $('toggle').textContent = app.playing ? 'Pause' : app.time >= app.duration ? 'Replay' : 'Play'
  }
  seek.oninput = () => {
    app.seek(+seek.value)
    sync()
  }
  $('toggle').onclick = () => {
    app.playing ? app.pause() : app.play()
    sync()
  }
  setInterval(() => {
    if (!$('transport').hidden) sync()
  }, 100)
  return app
}

function clearStage() {
  request++
  $('view').classList.remove('ready')
  $('transport').hidden = true
  $('compareNote').textContent = ''
  $('tip').hidden = true
  void renderer?.then(
    (app) => app.pause(),
    () => {},
  )
}

function controls(run: Run, rows: Row[], i: number, level: Run['levels'][number]) {
  const result = rows[i].levels[level.id]
  prev.disabled = i === 0
  next.disabled = i === rows.length - 1
  prev.onclick = () => play(run, rows, i - 1, level)
  next.onclick = () => play(run, rows, i + 1, level)
  const baseline = rows[0].levels[level.id].replay
  ghost.disabled = !baseline || !result.replay || baseline === result.replay
  if (ghost.disabled) ghost.checked = false
  ghost.onchange = () => play(run, rows, i, level)
}

async function play(run: Run, rows: Row[], i: number, level: Run['levels'][number]) {
  clearStage()
  const key = request
  const row = rows[i],
    result = row.levels[level.id]
  playing = row.checkpoint + '/' + level.id
  document.querySelectorAll<SVGElement>('#levels circle').forEach((c) => {
    c.classList.toggle('on', c.dataset.key === playing)
    c.setAttribute('aria-pressed', String(c.dataset.key === playing))
  })
  $('clipTitle').textContent = level.title
  $('clipWhen').textContent = 'Checkpoint ' + row.checkpoint + ' · ' + row.steps.toLocaleString() + ' steps'
  $('clipResult').textContent = result.points + ' pts · ' + result.finished + '/' + result.runs + ' finished'
  $('recording').textContent = 'First race'
  $('outcome').textContent = words(result.outcome)
  controls(run, rows, i, level)
  const baseline = rows[0].levels[level.id].replay
  if (!result.replay) {
    $('notice').textContent = 'No replay was saved for this checkpoint. Choose another point to watch.'
    return
  }
  // A checkpoint can point back to a previously retained race.
  const recorded = rows.find((r) => r.levels[level.id].replay === result.replay)!
  $('notice').textContent = 'Loading replay…'
  const fetchReplay = async (path: string): Promise<Replay> => JSON.parse(await read(run.id + '/' + path))
  try {
    renderer ??= createPlayer()
    const [app, clip, first] = await Promise.all([
      renderer,
      fetchReplay(result.replay),
      ghost.checked && baseline ? fetchReplay(baseline).catch(() => null) : null,
    ])
    if (key !== request) return
    const compare = first && JSON.stringify(first.course) === JSON.stringify(clip.course)
    if (ghost.checked && !compare) {
      ghost.checked = false
      $('compareNote').textContent = 'The starting replay is unavailable for this course.'
    }
    if (compare) {
      first.ducks = first.ducks.map((d) => ({ ...d, ghost: true, label: 'Checkpoint 0', color: 'purple' }))
      clip.ducks = clip.ducks.map((d) => ({ ...d, label: 'Checkpoint ' + recorded.checkpoint }))
    }
    app.load(compare ? [clip, first] : [clip])
    if (recorded !== row) $('recording').textContent = 'Replay from checkpoint ' + recorded.checkpoint
    $('outcome').textContent = words(String(clip.results?.[0]?.outcome ?? recorded.levels[level.id].outcome))
    app.seek(0)
    seek.max = String(app.duration)
    app.play()
    $('view').classList.add('ready')
    $('transport').hidden = false
  } catch {
    if (key !== request) return
    $('notice').textContent = 'Replay unavailable. Choose another checkpoint or check the dataset.'
  }
}

function chart(run: Run, rows: Row[], level: Run['levels'][number]) {
  const W = 260,
    H = 115,
    left = 30,
    right = 8,
    top = 8,
    bottom = 20
  const results = rows.map((r) => r.levels[level.id])
  const max = Math.max(180, level.reference_points ?? 0, ...results.map((r) => r.points))
  const x = (i: number) =>
    left + (rows.length > 1 ? (i / (rows.length - 1)) * (W - left - right) : (W - left - right) / 2)
  const y = (p: number) => top + (1 - p / max) * (H - top - bottom)
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group' })
  root.setAttribute('aria-label', `${level.title}: points at each of ${rows.length} checkpoints`)
  for (const tick of [0, 100]) {
    root.append(
      svg('line', { x1: left, x2: W - right, y1: y(tick), y2: y(tick), class: tick ? 'finish' : 'grid' }),
    )
    const label = svg('text', { x: left - 5, y: y(tick) + 4, 'text-anchor': 'end' })
    label.textContent = String(tick)
    root.append(label)
  }
  if (level.reference_points != null)
    root.append(
      svg('line', {
        x1: left,
        x2: W - right,
        y1: y(level.reference_points),
        y2: y(level.reference_points),
        class: 'reference',
      }),
    )
  for (const [i, anchor] of [
    [0, 'start'],
    [rows.length - 1, 'end'],
  ] as const) {
    if (rows.length < 2 && anchor === 'end') continue
    const label = svg('text', { x: x(i), y: H - 4, 'text-anchor': anchor })
    label.textContent = i ? 'checkpoint ' + rows[i].checkpoint : 'start'
    root.append(label)
  }
  root.append(
    svg('polyline', { class: 'series', points: results.map((r, i) => x(i) + ',' + y(r.points)).join(' ') }),
  )
  results.forEach((r, i) => {
    const dot = svg('circle', { cx: x(i), cy: y(r.points), r: 4.5, tabindex: 0, role: 'button' })
    dot.dataset.key = rows[i].checkpoint + '/' + level.id
    dot.classList.toggle('full', r.finished === r.runs)
    dot.classList.toggle('on', dot.dataset.key === playing)
    dot.setAttribute('aria-pressed', String(dot.dataset.key === playing))
    const text =
      `Checkpoint ${rows[i].checkpoint} · ${rows[i].steps.toLocaleString()} steps\n` +
      `${r.points} points · finished ${r.finished} of ${r.runs}` +
      (r.stuck_on ? ` · fails on ${words(r.stuck_on)}` : '') +
      (level.reference_points == null ? '' : '\nDodger v2 · ' + level.reference_points + ' points') +
      (r.replay ? '\nSelect to watch' : '\nNo replay saved')
    dot.setAttribute('aria-label', text.replaceAll('\n', '. '))
    const tip = $('tip')
    const hit = svg('g')
    const width = Math.min(22, (W - left - right) / Math.max(1, rows.length - 1))
    hit.append(
      svg('rect', { x: x(i) - width / 2, y: y(r.points) - 11, width, height: 22, fill: 'transparent' }),
      dot,
    )
    hit.onpointerenter = dot.onfocus = () => {
      const box = dot.getBoundingClientRect()
      tip.textContent = text
      tip.hidden = false
      tip.style.left = Math.min(box.left, innerWidth - 250) + 'px'
      tip.style.top =
        (box.top < tip.offsetHeight + 8 ? box.bottom + 8 : box.top - tip.offsetHeight - 8) + 'px'
    }
    hit.onpointerleave = dot.onblur = () => (tip.hidden = true)
    hit.onclick = () => {
      play(run, rows, i, level)
      if (matchMedia('(max-width: 960px)').matches) $('stage').scrollIntoView({ block: 'start' })
    }
    dot.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        play(run, rows, i, level)
      }
    }
    root.append(hit)
  })
  const figure = el('figure')
  const caption = el('figcaption')
  const last = results.at(-1)!
  caption.append(el('span', level.title), el('strong', last.points + ' pts'))
  const detail = el(
    'small',
    last.finished +
      '/' +
      last.runs +
      ' finished' +
      (last.stuck_on ? ' · fails on ' + words(last.stuck_on) : ''),
  )
  figure.append(caption, detail, root)
  return figure
}

function commands(run: Run) {
  $('manage').replaceChildren()
  const where = run.hub ? ' --hub ' + shellArg(run.hub) : ''
  const id = shellArg(run.id)
  function add(label: string, command: string) {
    const block = el('div')
    block.className = 'command'
    const button = el('button', 'Copy')
    button.onclick = () => copy(button, command)
    block.append(el('code', command), button)
    $('manage').append(el('h3', label), block)
  }
  if (live(run)) add('Stop this run', 'python starter/wipeout.py stop ' + id + where)
  else add('Continue this run', 'python starter/wipeout.py train --resume ' + id + where)
  if (run.best)
    add(
      'Publish the best duck',
      'python starter/wipeout.py publish runs/' + id + '/best --repo <you>/<duck-name>',
    )
}

/** Stop and race buttons on runs started from the site, for the person whose account they run on. */
async function ownerControls(run: Run) {
  const box = $('owner')
  const note = (text: string) => ($('ownerNote').textContent = text)
  const [user] = (hub ?? '').split('/')
  const s = session()
  if (live(run) && run.job && s?.user === user && (await endIfDead(s, run.id).catch(() => false))) {
    refresh()
    return
  }
  if (selected !== run.id) return
  box.replaceChildren()
  box.hidden = !hub || hub !== datasetOf(user) || !(live(run) ? run.job : run.best)
  if (box.hidden) return
  function add(label: string, act: () => Promise<void>) {
    const button = el('button', label) as HTMLButtonElement
    button.onclick = async () => {
      button.disabled = true
      try {
        await act()
      } catch (error) {
        note(explain(error))
      }
      button.disabled = false
    }
    box.append(button)
    return button
  }
  if (framed || !s) {
    // Hugging Face's sign-in page does not open inside a frame.
    add(live(run) ? 'Your run? Sign in to stop it' : 'Your run? Sign in to race this duck', async () => {
      if (framed)
        window.open(location.pathname + '?' + new URLSearchParams({ hub: hub!, run: run.id }), '_blank')
      else await signIn()
    })
    return
  }
  if (s.user !== user) {
    box.hidden = true
    return
  }
  const race = () => {
    if (!run.best) return
    add('Race this duck', async () => {
      const repo = s.user + '/' + run.id
      if (
        !confirm(`Publish the best checkpoint as the public model ${repo} and race it on the hidden courses?`)
      )
        return
      note('Publishing the duck…')
      await publishBest(s, run.id)
      note('Entering the race…')
      location.href = 'duck.html?id=' + encodeURIComponent(await enterDuck(repo))
    }).className = 'gold'
  }
  if (!live(run)) return race()
  add('Stop this run', async () => {
    if (!confirm('Stop this run? Its checkpoints are kept, and Hugging Face stops charging for it.')) return
    note('Stopping…')
    await stopTraining(s, run.id)
    note('Stopped.')
    shown = ''
    refresh()
  })
}

async function show(id: string) {
  const run: Run = JSON.parse(await read(id + '/run.json'))
  const rows: Row[] = run.checkpoints
    ? (await read(id + '/progress.jsonl'))
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : []
  if (selected !== id) return
  const stamp = JSON.stringify([id, stateOf(run), run.updated_at, rows.length])
  if (stamp === shown) {
    if (live(run) && session()) void ownerControls(run) // the job may have ended without a word
    return
  }
  shown = stamp
  $('run').hidden = false
  $('name').textContent = run.name
  $('facts').textContent = [
    run.config?.skill
      ? 'Motor skill · ' + run.config.skill
      : run.method === 'ppo-pilot'
        ? 'Pilot · PPO'
        : run.method,
    ...(run.config?.pilot ? ['Pilot · ' + run.config.pilot] : []),
    ...(run.config?.skills?.length ? ['Custom motors · ' + run.config.skills.join(', ')] : []),
    ...(run.config?.from_duck ? ['Remixed from ' + run.config.from_duck.split('@')[0]] : []),
    'Senses ' + run.senses.join(', '),
    run.job ? 'Hugging Face · ' + run.job.flavor : 'Local training',
    ...(live(run) ? ['Last report ' + new Date(run.updated_at).toLocaleString()] : []),
  ].join(' · ')
  $('runState').textContent = $('runState').dataset.state = stateOf(run)
  commands(run)
  $('ownerNote').textContent =
    signInProblem ||
    (run.status === 'failed' && run.job
      ? 'The Hugging Face job was cut off by an error or its time limit. Every checkpoint so far is kept.'
      : '')
  void ownerControls(run)
  const last = rows.at(-1)
  $('count').textContent = String(run.checkpoints)
  $('mean').textContent = last ? String(last.mean_points) : '—'
  $('cleared').textContent = last ? last.finished + ' / ' + run.levels.length : '—'
  $('progress').hidden = $('tableCard').hidden = !last
  if (!last) {
    $('summary').textContent = live(run)
      ? 'Waiting for the first checkpoint. This page refreshes every 20 seconds.'
      : 'This run ended before its first checkpoint.'
    return
  }
  $('summary').textContent =
    rows.length === 1
      ? 'Checkpoint 0 shows your duck before training.'
      : `Mean points went from ${rows[0].mean_points} to ${last.mean_points} after ${last.steps.toLocaleString()} steps.`
  $('latest').textContent = '#' + last.checkpoint + ' · ' + last.steps.toLocaleString() + ' steps'
  $('levels').replaceChildren(...run.levels.map((l) => chart(run, rows, l)))
  $('rows').replaceChildren(
    ...run.levels.map((l) => {
      const now = last.levels[l.id],
        first = rows[0].levels[l.id]
      const tr = el('tr')
      const change = Math.round((now.points - first.points) * 10) / 10
      for (const cell of [
        l.title,
        now.finished + ' of ' + now.runs,
        String(now.points),
        now.finish_time_s == null ? '—' : now.finish_time_s + ' s',
        now.stuck_on ? words(now.stuck_on) : '—',
        (change > 0 ? '+' : '') + change,
      ])
        tr.append(el('td', cell))
      return tr
    }),
  )
  if (!playing) {
    const pick =
      run.levels.find((l) => last.levels[l.id].replay?.includes(String(last.checkpoint).padStart(4, '0'))) ??
      run.levels[0]
    play(run, rows, rows.length - 1, pick)
  } else {
    // A poll can add checkpoints while an older replay is playing.
    const course = run.levels.find((l) => playing.endsWith('/' + l.id))
    const i = rows.findIndex((r) => playing.startsWith(r.checkpoint + '/'))
    if (course && i >= 0) controls(run, rows, i, course)
  }
}

let poll: number | undefined
let revision = 0
async function refresh() {
  clearTimeout(poll)
  const version = ++revision
  let again = false
  try {
    const index = JSON.parse(await read('index.json')) as { runs: Summary[] }
    if (version !== revision) return
    again = index.runs.some(live)
    selected ??= index.runs[0]?.id ?? null
    $('message').textContent = index.runs.length ? '' : 'No runs yet. Open Runs & commands to start training.'
    $('runs').replaceChildren(
      ...index.runs.map((r) => {
        const button = el('button')
        button.setAttribute('aria-current', String(r.id === selected))
        const state = el('span', stateOf(r))
        state.className = 'state'
        state.dataset.state = stateOf(r)
        const title = el('strong', r.name)
        title.append(state)
        button.append(
          title,
          el(
            'small',
            r.checkpoints +
              ' checkpoints' +
              (r.best ? ` · Best ${r.best.mean_points} pts · ${r.best.finished}/${r.levels} cleared` : ''),
          ),
          el(
            'small',
            'Started ' +
              new Date(r.started_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
          ),
        )
        button.onclick = () => {
          drawer.close()
          if (selected === r.id && shown) return
          clearStage()
          $('run').hidden = true
          $('manage').replaceChildren()
          $('message').textContent = 'Loading run…'
          selected = r.id
          playing = shown = ''
          ghost.checked = false
          params.set('run', r.id)
          history.replaceState(null, '', '?' + params)
          refresh()
        }
        const item = el('li')
        item.append(button)
        return item
      }),
    )
    if (selected) await show(selected)
  } catch {
    if (version !== revision) return
    $('message').textContent =
      'Could not read this run. Check the dataset name, public access and training files.'
  }
  if (again && version === revision) poll = window.setTimeout(refresh, 20000)
}
$<HTMLFormElement>('open').onsubmit = (e) => {
  e.preventDefault()
  const typed = $<HTMLInputElement>('hub')
    .value.trim()
    .replace(/^https:\/\/huggingface\.co\/(datasets\/)?|\/$/g, '')
  if (!typed) return
  const dataset = typed.includes('/') ? typed : typed + '/' + DATASET
  rememberRuns(dataset)
  location.search = '?' + new URLSearchParams({ hub: dataset })
}
// The island keeps this page loaded. Coming back to the sample after starting a run shows the run.
if (!chosen && !hub) addEventListener('resume', async () => (await myRuns()) && location.reload())
if (hub) {
  $<HTMLInputElement>('hub').value = hub
  $('source').textContent = hub
} else if (params.has('runs')) $('source').textContent = base.href
$('howto').textContent =
  'python starter/wipeout.py train --courses island --name my-duck --hub ' +
  shellArg(hub || 'your-name/wipeout-training')
$('copy').onclick = () => copy($('copy'), $('howto').textContent!.trim())
refresh()
