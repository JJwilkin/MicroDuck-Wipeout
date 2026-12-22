import { motors } from '../sim/web/skills.js'
import { $ } from './shared'
import { arena, arenaReplay } from './arena'

type Highlight = { title?: string; replay: string; outcome: string; points: number }
export type Duck = {
  id: string
  name: string
  author: string
  house: boolean
  about: string
  commit: string
  senses: string[]
  drives: string
  camera?: 'rgb' | 'depth' | null
  gear?: string[]
  skills?: Record<string, string>
  used?: string[]
  status: 'found' | 'checking' | 'racing' | 'rejected' | 'scored'
  progress: { done: number; total: number }
  rejected_reason: string | null
  rank: number | null
  points: number | null
  finished: number | null
  fell: number | null
  splashed: number | null
  timed_out: number | null
  skill_results?: { skill: string; runs: number; finished: number }[]
  weak_spots: { obstacle: string; runs: number; failed: number }[]
  best_run: Highlight | null
  worst_run: Highlight | null
}
type Stats = {
  attempts: number
  completion_pct: number
  avg_finish_s: number | null
  total_finish_s: number | null
  falls: number
  falls_per_run: number
}
export type Ranking = Stats & {
  id: string
  rank: number
  score: number
  results: { outcome: string; time_s: number }[]
}
export type CourseStats = Stats & { title: string }
export type Season = {
  season: { name: string; baseline: string; courses: number; races?: number }
  ducks: Duck[]
  overall?: { rankings: Ranking[]; courses: CourseStats[] }
  _note?: string
}

export async function loadSeason(overall = false): Promise<Season | null> {
  // The live board comes from the race server; the bundled sample covers it being unreachable.
  const live =
    (overall && (await arena<Season>('api/overall').catch(() => null))) ||
    (await arena<Season>('api/board').catch(() => null))
  if (live) {
    for (const d of live.ducks)
      for (const run of [d.best_run, d.worst_run]) if (run) run.replay = arenaReplay(run.replay)
    return live
  }
  const r = await fetch('/data/ducks.json', { cache: 'no-cache' })
  if (r.status === 404) return null
  if (!r.ok) throw Error('Unable to load standings')
  return r.json()
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

export type Capabilities = Pick<Duck, 'senses' | 'drives' | 'gear' | 'camera' | 'used'> & {
  house?: boolean
  skills?: Record<string, string> | string[]
}
export function badges(d: Capabilities) {
  const group = element('span', '', 'badges')
  const labels: Record<string, string> = {
    body: d.senses.length === 1 ? 'Blind · body only' : 'Body sensors',
    camera: d.camera === 'depth' ? 'Depth camera' : d.camera === 'rgb' ? 'RGB camera' : 'Camera',
    course: 'Course data',
    surface: 'Surface grip',
    terrain: 'Height map',
  }
  for (const sense of d.senses) group.append(element('span', labels[sense] ?? sense))
  if (d.drives === 'joints') group.append(element('strong', 'Direct control · 14 joints'))
  if (d.drives === 'skills') {
    group.append(element('strong', 'Pilot'))
    for (const [slot, info] of Object.entries(motors)) {
      if ((d.house && slot !== 'walk') || (slot === 'skate' && !d.gear?.includes('skates'))) continue
      const custom = Array.isArray(d.skills) ? (d.skills.includes(slot) ? 'Custom' : '') : d.skills?.[slot]
      group.append(element('strong', info.icon + ' ' + info.title + (custom ? ' · ' + custom : '')))
    }
  }
  if (d.gear?.includes('skates')) group.append(element('strong', 'Gear · Skates'))
  if (d.used?.length) {
    const used = d.used.map((skill) =>
      skill === 'duck' ? 'joint control' : skill === 'skates' ? 'blades down' : skill,
    )
    group.append(element('span', 'Used in races · ' + used.join(', '), 'observed'))
  }
  return group
}

export function profile(id: string) {
  return 'duck.html?id=' + encodeURIComponent(id)
}

/** The page that trains a new duck on top of this one, or null when the trainer cannot start from it. */
export function remix(d: Duck, sample: boolean) {
  if (sample || d.house || d.status !== 'scored' || d.drives !== 'skills' || d.senses.includes('camera'))
    return null
  return 'launch.html#' + encodeURIComponent(JSON.stringify({ duck: d.id }))
}

export function avatar(d: Duck, sample: boolean) {
  const circle = element('span', d.author.slice(0, 1).toUpperCase(), 'avatar')
  // Fixture names are fictional. Don't associate them with real Hub users.
  if (sample || !/^[a-zA-Z0-9_-]+$/.test(d.author)) return circle
  fetch('https://huggingface.co/api/users/' + d.author + '/overview')
    .then((r) => (r.ok ? r.json() : null))
    .then((user) => {
      if (!user?.avatarUrl || new URL(user.avatarUrl).origin !== 'https://cdn-avatars.huggingface.co') return
      const img = new Image()
      img.alt = ''
      img.onload = () => circle.replaceChildren(img)
      img.src = user.avatarUrl
    })
    .catch(() => {}) // Initials also work offline.
  return circle
}

export function progress(d: Duck) {
  return d.status === 'racing' ? 'Racing · ' + d.progress.done + '/' + d.progress.total : d.status
}

export function entry(d: Duck, sample: boolean) {
  const link = element('a', '', 'entry')
  link.href = profile(d.id)
  const name = element('span')
  name.append(element('strong', d.name), element('small', (d.house ? 'Reference · ' : '') + '@' + d.author))
  const score = element('span', '', 'points')
  if (d.status === 'scored') {
    const place = String(d.rank)
    const rank = element('b', place)
    rank.dataset.rank = place
    link.append(rank)
    score.append(
      element('strong', d.points + ' pts'),
      element('small', d.finished + '/' + d.progress.total + ' finished'),
    )
  } else {
    link.classList.add('pending')
    score.append(element('small', progress(d)))
  }
  link.append(avatar(d, sample), name, score, badges(d))
  return link
}

export async function standings() {
  const select = $<HTMLSelectElement>('sense'),
    note = $('seasonNote')
  select.disabled = true
  const season = await loadSeason().catch(() => {
    note.textContent = 'Could not load the season. Reload to try again.'
  })
  if (!season?.ducks.length) {
    if (season !== undefined)
      note.textContent = season
        ? 'No ducks have entered yet.'
        : 'Season standings open when ranked races begin.'
    return
  }
  const sample = !!season._note
  const title = season.season.name + (sample ? ' · Preview' : '')
  $('seasonTitle').textContent = title
  const sorted = season.ducks.toSorted(
    (a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER),
  )
  note.textContent =
    (sample ? 'Sample standings · ' : '') + season.season.courses + ' hidden courses · Overall ranks'
  function filter() {
    const value = select.value
    const ducks = sorted.filter((d) =>
      value === 'no-course'
        ? !d.senses.includes('course')
        : value === 'camera-only'
          ? d.senses.length === 1 && d.senses[0] === 'camera'
          : !value || d.senses.includes(value),
    )
    const rows = $('entries')
    rows.replaceChildren()
    if (!ducks.length) rows.append(element('p', 'No ducks match this filter.', 'note'))
    for (const d of ducks.filter((d) => d.status === 'scored')) rows.append(entry(d, sample))
    const pending = ducks.filter((d) => d.status !== 'scored')
    if (pending.length) {
      rows.append(element('h3', 'Racing now'))
      const strip = element('div', '', 'strip')
      for (const d of pending) strip.append(entry(d, sample))
      rows.append(strip)
    }
  }
  select.disabled = false
  select.onchange = filter
  filter()
  if (!sample && !location.hash && !location.search)
    document.querySelector<HTMLButtonElement>('[data-tab=ducks]')!.click()
}
