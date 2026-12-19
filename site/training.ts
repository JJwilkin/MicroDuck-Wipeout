// Training page: a person's training runs and how each checkpoint did on every course.
// Reads the files of contracts/training-run.md from a Hugging Face dataset (`?hub=user/name`),
// any base URL (`?runs=https://.../`) or the bundled sample, and computes nothing but layout.
import { $, copy } from './shared'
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
type Row = { checkpoint: number; steps: number; at: string; mean_points: number; finished: number; levels: Record<string, Level> }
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
  hub: string | null
  job: { id: string; url: string; flavor: string } | null
  levels: { id: string; title: string; reference_points: number | null }[]
}

const params = new URLSearchParams(location.search)
const hub = params.get('hub')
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

let selected = params.get('run')
let shown = ''
let playing = ''
let renderer: Promise<{ load(r: Replay[]): void; seek(t: number): void; play(): void; setCamera(c: string): void }> | null = null

async function play(run: Run, row: Row, level: Run['levels'][number]) {
  const result = row.levels[level.id]
  if (!result.replay) return
  playing = row.checkpoint + '/' + level.id
  document.querySelectorAll('#levels circle').forEach((c) => c.classList.toggle('on', (c as SVGElement).dataset.key === playing))
  $('stage').hidden = false
  $('clipTitle').textContent = level.title
  $('clipWhen').textContent = 'Checkpoint ' + row.checkpoint + ' · ' + row.steps.toLocaleString() + ' decisions'
  $('clipResult').textContent = words(result.outcome) + ' · ' + result.points + ' pts'
  renderer ??= Promise.all([import('../render/renderer'), import('../worlds/pool-party/world.json')]).then(
    async ([{ createRenderer }, { default: world }]) => {
      const app = await createRenderer(document.querySelector('canvas')!, { world: world as World })
      app.setCamera('auto')
      return app
    },
  )
  const key = playing
  try {
    const [app, replay] = await Promise.all([renderer, read(run.id + '/' + result.replay).then(JSON.parse)])
    if (key !== playing) return
    app.load([replay as Replay])
    app.seek(0)
    app.play()
    $('view').classList.add('ready')
  } catch (e) {
    $('clipResult').textContent = 'Replay unavailable (' + (e as Error).message + ')'
  }
}

function chart(run: Run, rows: Row[], level: Run['levels'][number]) {
  const W = 260,
    H = 132,
    left = 30,
    right = 8,
    top = 8,
    bottom = 20
  const results = rows.map((r) => r.levels[level.id])
  const max = Math.max(180, level.reference_points ?? 0, ...results.map((r) => r.points))
  const x = (i: number) => left + (rows.length > 1 ? (i / (rows.length - 1)) * (W - left - right) : (W - left - right) / 2)
  const y = (p: number) => top + (1 - p / max) * (H - top - bottom)
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' })
  root.setAttribute('aria-label', `${level.title}: points at each of ${rows.length} checkpoints`)
  for (const tick of [0, 100]) {
    root.append(svg('line', { x1: left, x2: W - right, y1: y(tick), y2: y(tick), class: tick ? 'finish' : 'grid' }))
    const label = svg('text', { x: left - 5, y: y(tick) + 4, 'text-anchor': 'end' })
    label.textContent = String(tick)
    root.append(label)
  }
  if (level.reference_points != null)
    root.append(svg('line', { x1: left, x2: W - right, y1: y(level.reference_points), y2: y(level.reference_points), class: 'reference' }))
  for (const [i, anchor] of [[0, 'start'], [rows.length - 1, 'end']] as const) {
    if (i === 0 && rows.length < 2) continue
    const label = svg('text', { x: x(i), y: H - 4, 'text-anchor': anchor })
    label.textContent = i ? 'checkpoint ' + rows[i].checkpoint : 'start'
    root.append(label)
  }
  root.append(svg('polyline', { class: 'series', points: results.map((r, i) => x(i) + ',' + y(r.points)).join(' ') }))
  results.forEach((r, i) => {
    const dot = svg('circle', { cx: x(i), cy: y(r.points), r: 4.5, tabindex: 0, role: 'button' })
    dot.dataset.key = rows[i].checkpoint + '/' + level.id
    dot.classList.toggle('full', r.finished === r.runs)
    dot.classList.toggle('on', dot.dataset.key === playing)
    const text =
      `Checkpoint ${rows[i].checkpoint} · ${rows[i].steps.toLocaleString()} decisions\n` +
      `${r.points} points · finished ${r.finished} of ${r.runs}` +
      (r.stuck_on ? ` · fails on ${words(r.stuck_on)}` : '') +
      (r.replay ? '\nSelect to watch' : '')
    dot.setAttribute('aria-label', text.replaceAll('\n', '. '))
    const tip = $('tip')
    dot.onpointerenter = dot.onfocus = () => {
      const box = dot.getBoundingClientRect()
      tip.textContent = text
      tip.style.whiteSpace = 'pre-line'
      tip.hidden = false
      tip.style.left = Math.min(box.left, innerWidth - 250) + 'px'
      tip.style.top = box.top - tip.offsetHeight - 8 + 'px'
    }
    dot.onpointerleave = dot.onblur = () => (tip.hidden = true)
    dot.onclick = () => play(run, rows[i], level)
    dot.onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && play(run, rows[i], level)
    root.append(dot)
  })
  const figure = el('figure')
  const caption = el('figcaption')
  const last = results.at(-1)!
  caption.append(el('span', level.title), el('span', last.finished + '/' + last.runs))
  figure.append(caption, el('small', last.points + ' pts' + (last.stuck_on ? ' · fails on ' + words(last.stuck_on) : '')), root)
  return figure
}

async function show(id: string) {
  const [run, rows] = await Promise.all([
    read(id + '/run.json').then((t) => JSON.parse(t) as Run),
    read(id + '/progress.jsonl').then((t) => t.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row)),
  ])
  const stamp = id + run.updated_at + rows.length
  if (stamp === shown) return
  const fresh = !shown.startsWith(id)
  shown = stamp
  $('run').hidden = false
  $('name').textContent = run.name
  $('facts').textContent = [run.method, 'senses ' + run.senses.join(', '), run.job ? 'Hugging Face ' + run.job.flavor : 'local'].join(' · ')
  $('status').textContent = run.status
  $('status').dataset.state = run.status
  const last = rows.at(-1)
  $('summary').textContent = last
    ? `Checkpoint ${last.checkpoint} after ${last.steps.toLocaleString()} decisions: ${last.finished} of ${run.levels.length} courses cleared every time, ${last.mean_points} mean points` +
      (rows.length > 1 ? ` (started at ${rows[0].finished} cleared, ${rows[0].mean_points} points).` : '.')
    : 'No checkpoint yet. The first one lands a minute or two after the run starts.'
  $('levels').replaceChildren(...(last ? run.levels.map((l) => chart(run, rows, l)) : []))
  const live = run.status === 'running' || run.status === 'queued'
  const where = run.hub ? ' --hub ' + run.hub : ''
  $('manage').textContent = live
    ? `Stop it:      python starter/wipeout.py stop ${run.id}${where}`
    : run.status === 'done'
      ? `Race it:      python starter/wipeout.py publish runs/${run.id}/best --repo <you>/<duck-name>`
      : `Continue it:  python starter/wipeout.py train --resume ${run.id}${where}`
  $('tableCard').hidden = !last
  if (last)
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
  if (last && fresh) {
    // Open on the most interesting recent replay: the newest one kept at the latest checkpoint.
    const pick = run.levels.find((l) => last.levels[l.id].replay?.includes(String(last.checkpoint).padStart(4, '0'))) ?? run.levels[0]
    play(run, last, pick)
  }
}

async function refresh() {
  let again = false
  try {
    const index = JSON.parse(await read('index.json')) as { runs: Summary[] }
    $('message').textContent = index.runs.length ? '' : 'No runs here yet. Start one with the command on the left.'
    selected ??= index.runs[0]?.id ?? null
    $('runs').replaceChildren(
      ...index.runs.map((r) => {
        const button = el('button')
        button.setAttribute('aria-current', String(r.id === selected))
        const state = el('span', r.status)
        state.className = 'state'
        state.dataset.state = r.status
        const title = el('strong', r.name + ' ')
        title.append(state)
        button.append(
          title,
          el('small', r.best ? `${r.checkpoints} checkpoints · best ${r.best.finished}/${r.levels} cleared, ${r.best.mean_points} pts` : 'No checkpoint yet'),
          el('small', 'Started ' + new Date(r.started_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })),
        )
        button.onclick = () => {
          selected = r.id
          params.set('run', r.id)
          history.replaceState(null, '', '?' + params)
          refresh()
        }
        const item = el('li')
        item.append(button)
        return item
      }),
    )
    again = index.runs.some((r) => r.status === 'running' || r.status === 'queued')
    if (selected) await show(selected)
  } catch (e) {
    $('message').textContent =
      `Cannot read training runs from ${hub ?? base.href} (${(e as Error).message}). ` +
      'The dataset has to be public and hold an index.json written by `wipeout train --hub`.'
  }
  if (again) setTimeout(refresh, 20_000)
}

if (hub) {
  $<HTMLInputElement>('hub').value = hub
  $('source').textContent = 'Runs mirrored to the dataset ' + hub + '.'
  $('howto').textContent = `python starter/wipeout.py train --courses island --name my-duck --hub ${hub}`
} else if (params.has('runs')) $('source').textContent = 'Runs from ' + base.href
$('copy').onclick = () => copy($('copy'), $('howto').textContent!.trim())
refresh()
