import { $ } from '../shared'
import { element, progress, type CourseStats, type Duck, type Ranking, type Season } from '../season'

const seconds = (time: number | null) => (time == null ? '—' : time.toFixed(2) + ' s')

export function standings(season: Season | null) {
  const rankings = new Map(season?.overall?.rankings.map((r) => [r.id, r]))
  const rank = (d: Duck) => (season?.overall ? rankings.get(d.id)?.rank : d.rank) ?? Infinity
  const ducks = season?.ducks.toSorted((a, b) => rank(a) - rank(b)) ?? []
  return { ducks, rankings, rank }
}

// The picker uses the same standings that the island refreshes in the background.
export let latestSeason: Season | undefined
export function leaders(season: Season) {
  latestSeason = season
  const { ducks, rankings, rank } = standings(season)
  $('rankLabel').textContent = season._note
    ? 'Preview ↗'
    : season.overall
      ? 'Overall leaders ↗'
      : 'Season leaders ↗'
  const podium = $('podium')
  podium.replaceChildren()
  for (const d of ducks.slice(0, 3)) {
    if (!Number.isFinite(rank(d))) break
    const row = element('span')
    const r = rankings.get(d.id)
    row.append(
      element('b', String(rank(d))),
      element('strong', d.name),
      element('span', r ? r.score.toFixed(2) : d.points + ' pts'),
    )
    podium.append(row)
  }
  if (!podium.childElementCount) podium.textContent = 'Awaiting results'
  return { ducks, rankings }
}

export function scoreRow(duck: Duck, portrait: string, record?: Ranking) {
  const row = element('details', '', 'competitor')
  row.dataset.duck = duck.id
  const summary = element('summary')
  const place = String(record?.rank ?? duck.rank ?? '–')
  const rank = element('b', place)
  rank.dataset.rank = place
  const pic = element('img')
  pic.src = portrait
  pic.alt = ''
  const name = element('span')
  name.append(element('strong', duck.name), element('small', duck.house ? 'House' : '@' + duck.author))
  const score =
    duck.status === 'scored'
      ? element('strong', record ? record.score.toFixed(2) : String(duck.points), 'points')
      : element('small', progress(duck))
  summary.append(rank, pic, name, score)
  row.append(summary)
  return row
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
  detail.append(element('p', 'Season #' + duck.rank + ' · ' + duck.points + ' pts'))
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
    row.insertCell().textContent = course.completion_pct + '%'
    row.insertCell().textContent = seconds(course.avg_finish_s)
    row.insertCell().textContent = String(course.falls)
  })
  detail.append(table)
  return [totals, detail] as const
}
