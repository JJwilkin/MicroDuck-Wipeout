import { $ } from '../shared'
import { element, profile, type CourseStats, type Duck, type Ranking, type Season } from '../season'
import { gates, selectedGate, liveEvents } from '../../render/island/island'

const seconds = (time: number | null) => (time == null ? '—' : time.toFixed(2) + ' s')

export function standings(season: Season | null) {
  const rankings = new Map(season?.overall?.rankings.map((r) => [r.id, r]))
  const rank = (d: Duck) => (season?.overall ? rankings.get(d.id)?.rank : d.rank) ?? Infinity
  const ducks = season?.ducks.toSorted((a, b) => rank(a) - rank(b)) ?? []
  return { ducks, rankings, rank }
}

type Scope = 'overall' | 'world' | 'course'
const scope = $<HTMLSelectElement>('raceScope')
const record = element('button', '', 'courseRecord')
record.setAttribute('aria-haspopup', 'dialog')
$('brief').append(record)
record.hidden = true
let view: Scope = 'overall'
let season: Season | null = null
const world = () => season?.worlds?.find((w) => w.id === document.body.dataset.world)
const names = new Map<string, string>()
const selected = () => gates[selectedGate()]?.id

export function bindScores(open: () => void) {
  $('leaders').onclick = () => {
    showRanks(world() ? 'world' : 'overall')
    open()
  }
  record.onclick = () => {
    showRanks('course')
    open()
  }
  $('overallTab').onclick = () => showRanks('overall')
  $('worldRanks').onclick = () => showRanks('world')
  $('courseRanks').onclick = () => showRanks('course')
  scope.onchange = drawTable
  liveEvents.addEventListener('course', mapLeaders)
}

export function showRanks(next: Scope, retain = false) {
  const worlds = season?.worlds ?? []
  view = worlds.length ? next : 'overall'
  $('rankTabs').hidden = !worlds.length
  $('overallStandings').hidden = view !== 'overall'
  $('mapStandings').hidden = view === 'overall'
  $('overallTab').setAttribute('aria-pressed', String(view === 'overall'))
  $('worldRanks').setAttribute('aria-pressed', String(view === 'world'))
  $('courseRanks').setAttribute('aria-pressed', String(view === 'course'))
  if (view === 'overall') return
  const options = worlds.flatMap((w) =>
    view === 'world'
      ? [new Option(w.name, w.id)]
      : w.courses.map((c) => new Option(w.name + ' · ' + c.title, c.id)),
  )
  const previous = scope.value
  scope.replaceChildren(...options)
  const current = view === 'world' ? world()?.id : selected()
  scope.value = retain && options.some((o) => o.value === previous) ? previous : (current ?? options[0].value)
  if (scope.selectedIndex < 0) scope.selectedIndex = 0
  drawTable()
}

function drawTable() {
  if (!season || view === 'overall') return
  const w = season.worlds?.find((w) => w.id === scope.value || w.courses.some((c) => c.id === scope.value))
  if (!w) return
  const course = w.courses.find((c) => c.id === scope.value)
  const rows = course?.rankings ?? w.rankings
  $('raceNote').textContent = !rows.length
    ? 'Waiting for the first ranked runs.'
    : course
      ? course.rankings.some((r) => r.outcome === 'finished')
        ? 'Ranked by points · Times shown for finishes'
        : 'No finishes yet · Ranked by progress'
      : 'Average points across all ' + w.courses.length + ' courses · Finish times exclude misses'
  if (!rows.length) {
    $('raceList').replaceChildren()
    return
  }
  const table = element('table')
  const header = table.createTHead().insertRow()
  for (const label of ['Duck', course ? 'Result' : 'Finished', 'Points']) header.append(element('th', label))
  const body = table.createTBody()
  for (const place of rows) {
    const row = body.insertRow()
    const link = element('a', names.get(place.id) ?? place.id)
    link.href = '../' + profile(place.id)
    row.insertCell().append(element('b', String(place.rank)), link)
    const result = row.insertCell()
    if ('outcome' in place) {
      const finished = place.outcome === 'finished'
      result.textContent = finished ? seconds(place.time_s) : place.outcome.replace('_', ' ')
      result.className = finished ? 'finish' : 'miss'
    } else {
      result.textContent = place.finished + ' / ' + w.courses.length
      if (place.avg_finish_s != null) result.append(element('small', seconds(place.avg_finish_s) + ' avg'))
    }
    row.insertCell().textContent = place.points.toFixed(2)
  }
  $('raceList').replaceChildren(table)
}

function mapLeaders() {
  const w = world()
  const course = w?.courses.find((c) => c.id === selected())
  const first = course?.rankings[0]
  // Finished runs earn 100 + seconds remaining. The first finisher is the fastest.
  const best = course?.rankings.find((r) => r.outcome === 'finished')
  const leader = best ?? first
  record.hidden = !course
  $('detail').hidden = !!course
  if (course) {
    const name = leader && names.get(leader.id)
    record.replaceChildren(
      element('span', best ? 'Fastest' : first ? 'Best' : 'Course'),
      element('strong', name ?? 'Standings'),
      element('span', best ? seconds(best.time_s) : first ? first.points.toFixed(2) + ' pts' : 'Pending'),
      ' ›',
    )
    record.title = course.title + ' · ' + $('detail').textContent
    record.setAttribute(
      'aria-label',
      course.title +
        ' standings · ' +
        (name ?? 'Pending') +
        (best ? ' finished in ' + seconds(best.time_s) : first ? ' scored ' + first.points + ' points' : ''),
    )
  }
  if (!w) return
  $('rankLabel').textContent = 'World leaders ↗'
  podium(w.rankings.slice(0, 3).map((r) => [r.rank, names.get(r.id) ?? r.id, r.points.toFixed(2)]))
}

function podium(data: [number, string, string][]) {
  const target = $('podium')
  target.replaceChildren()
  for (const [rank, name, score] of data) {
    const row = element('span')
    row.append(element('b', String(rank)), element('strong', name), element('span', score))
    target.append(row)
  }
  if (!data.length) target.textContent = 'Awaiting results'
}

export function leaders(snapshot: Season | null) {
  season = snapshot
  names.clear()
  for (const d of snapshot?.ducks ?? []) names.set(d.id, d.name)
  showRanks(view, true)
  const { ducks, rankings, rank } = standings(season)
  if (!season) {
    mapLeaders()
    $('rankLabel').textContent = 'Leaderboard ↗'
    return { ducks, rankings }
  }
  $('rankLabel').textContent = season._note
    ? 'Preview ↗'
    : season.overall
      ? 'Overall leaders ↗'
      : 'Season leaders ↗'
  podium(
    ducks
      .filter((d) => Number.isFinite(rank(d)))
      .slice(0, 3)
      .map((d) => [rank(d), d.name, rankings.get(d.id)?.score.toFixed(2) ?? d.points + ' pts']),
  )
  mapLeaders()
  return { ducks, rankings }
}

export function breakdown(duck: Duck, record: Ranking, courses: CourseStats[]) {
  const totals = element('dl', '', 'totals')
  for (const [label, value] of [
    ['Finished', record.completion_pct + '%'],
    ['Avg finish', seconds(record.avg_finish_s)],
    ['Falls', String(record.falls)],
    ['Falls / run', String(record.falls_per_run)],
  ]) {
    const metric = element('div')
    metric.append(element('dt', label), element('dd', value))
    totals.append(metric)
  }
  const detail = element('details', '', 'comparison')
  detail.dataset.duck = duck.id
  detail.append(
    element('summary', 'Course results · ' + duck.finished + '/' + record.attempts + ' finished'),
    element(
      'p',
      'Total finish time ' +
        seconds(record.total_finish_s) +
        ' · ' +
        duck.splashed +
        ' splashes · ' +
        duck.timed_out +
        ' timeouts',
    ),
  )
  if (duck.about) detail.append(element('p', duck.about))
  const table = element('table')
  const count = courses[0].attempts
  table.createCaption().textContent =
    duck.name + ' vs. ' + count + (count === 1 ? ' ranked duck' : ' ranked ducks')
  const head = table.createTHead().insertRow()
  for (const label of ['Course', 'Result', 'Finish %', 'Avg finish', 'Falls'])
    head.append(element('th', label))
  const body = table.createTBody()
  courses.forEach((course, i) => {
    const run = record.results[i]
    const row = body.insertRow()
    const title = element('th', course.title.replace(/^Season course /, '#'))
    title.scope = 'row'
    row.append(title)
    const result = row.insertCell()
    result.textContent = run.outcome === 'finished' ? seconds(run.time_s) : run.outcome.replace('_', ' ')
    result.className = run.outcome === 'finished' ? 'finish' : 'miss'
    if (run.score != null) result.append(element('small', run.score.toFixed(2) + ' / 100'))
    row.insertCell().textContent = course.completion_pct + '%'
    row.insertCell().textContent = seconds(course.avg_finish_s)
    row.insertCell().textContent = String(course.falls)
  })
  detail.append(table)
  return [totals, detail]
}
