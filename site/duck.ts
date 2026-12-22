import { $, copy } from './shared'
import { duckRuns, isReplay, arenaReplay } from './arena'
import { loadSeason, element, avatar, badges, profile, remix, type Duck } from './season'
import badge from './badge.svg?no-inline'
import type { World } from '../render/types'

const id = new URLSearchParams(location.search).get('id')
const message = $('message')
async function show() {
  const board = await loadSeason().catch(() => undefined)
  const duck = board?.ducks.find((d) => d.id === id)
  if (!board || !duck) {
    message.textContent =
      board === undefined
        ? 'Could not load standings. Reload to try again.'
        : !board
          ? 'The season board hasn’t opened yet.'
          : 'Duck not found. Check the model ID or choose a duck from the standings.'
    return
  }
  message.hidden = true
  $('profile').hidden = false
  const sample = !!board._note
  document.title = duck.name + ' · MicroDuck Wipeout'
  $('season').textContent =
    board.season.name + (sample ? ' · Sample profile' : '') + (duck.house ? ' · Reference duck' : '')
  $('name').textContent = duck.name
  const model = $<HTMLAnchorElement>('model')
  model.textContent = duck.id + ' ↗'
  if (duck.house) {
    model.href = 'https://github.com/JJwilkin/MicroDuck-Wipeout/tree/main/sim/python'
    model.textContent = 'House pilots ↗'
  } else if (/^[\w.-]+\/[\w.-]+$/.test(duck.id) && !duck.id.includes('..'))
    model.href = 'https://huggingface.co/' + duck.id
  $('owner').prepend(avatar(duck, sample), element('span', '@' + duck.author))
  $('owner').append(element('code', duck.commit))
  $('about').textContent = duck.about
  $('sensors').replaceChildren(badges(duck))
  const training = remix(duck, sample)
  $('remix').hidden = !training
  if (training) $<HTMLAnchorElement>('remix').href = training
  const url = new URL(profile(duck.id), location.href)
  $('share').onclick = () => copy($('share'), url.href)
  $('badge').onclick = () =>
    copy($('badge'), '[![MicroDuck Wipeout](' + new URL(badge, location.href).href + ')](' + url.href + ')')

  const rejected = duck.status === 'rejected'
  const states = rejected ? ['found', 'checking', 'rejected'] : ['found', 'checking', 'racing', 'scored']
  let current = true
  const timeline = $('status')
  for (const state of states) {
    const step = element('li', state, current ? 'done' : '')
    if (state === 'racing' && duck.status === 'racing')
      step.append(element('small', duck.progress.done + ' of ' + duck.progress.total))
    if (state === duck.status) {
      step.setAttribute('aria-current', 'step')
      current = false
    }
    timeline.append(step)
  }
  const messages = {
    found: 'Your model is in the queue. Next up is a check of the duck file.',
    checking: 'Checking the manifest, network inputs and outputs, and a short test run.',
    racing: 'Your duck is racing the hidden courses. Scores appear after the last run.',
    rejected: duck.rejected_reason || 'Check the manifest and model, then publish an update.',
    scored: sample
      ? 'Sample standings with real Pool Party Cup replays.'
      : 'All courses complete. Share your result or add a badge to your model card.',
  }
  $('explain').textContent = messages[duck.status]
  if (rejected) {
    $('explain').className = 'fix'
    const help = element('a', 'Check the duck file requirements ↗')
    help.href = 'https://github.com/JJwilkin/MicroDuck-Wipeout/blob/main/contracts/duck-file.md'
    $('explain').append(element('br'), help)
  }
  if (duck.status !== 'scored') {
    if (duck.status !== 'rejected' && !sample) await live(duck)
    return
  }

  $('performance').hidden = false
  $('points').textContent = '#' + duck.rank + ' · ' + duck.points + ' pts'
  const base = board.ducks.find((d) => d.id === board.season.baseline)
  if (base?.points != null)
    $('baseline').textContent = 'Baseline · ' + base.name + ' · ' + base.points + ' pts'
  for (const key of ['finished', 'fell', 'splashed', 'timed_out'] as const) {
    const count = element('div')
    count.append(element('dt', key.replace('_', ' ')), element('dd', String(duck[key])))
    $('counts').append(count)
  }
  const skills = duck.skill_results?.length ? duck.skill_results : null
  if (skills) {
    $('weakTitle').textContent = 'Hidden test by skill'
    $('weakNote').textContent = 'Hidden races finished'
  }
  const bars = skills
    ? skills.map((s) => ({ name: s.skill, value: s.finished, runs: s.runs, label: ' finishes' }))
    : duck.weak_spots.map((s) => ({ name: s.obstacle, value: s.failed, runs: s.runs, label: ' failures' }))
  for (const { name: id, value, runs, label } of bars) {
    const row = element('div')
    const name = id.replaceAll('_', ' ')
    const bar = element('progress')
    bar.setAttribute('aria-label', name + label)
    bar.max = runs || 1
    bar.value = value
    row.append(element('span', name), bar, element('strong', value + ' / ' + runs))
    $('weak').append(row)
  }
  if (!bars.length) $('weak').textContent = 'No weak spots recorded.'
  await highlights(duck)
}

// While a duck races, list each finished run as a link to the Watch page and refresh.
async function live(duck: Duck) {
  const page = await duckRuns(duck.id).catch(() => null)
  if (page?.queue_position && duck.status === 'found')
    $('explain').append(element('br'), 'Place in the queue: ' + page.queue_position + '.')
  if (page?.runs.length) {
    const list = element('ol', '', 'runs')
    for (const run of page.runs) {
      const link = element(
        'a',
        (run.title ?? 'Hidden course') +
          ' · ' +
          run.outcome.replaceAll('_', ' ') +
          ' · ' +
          run.points +
          ' pts',
      )
      link.href = './?run=' + encodeURIComponent(arenaReplay(run.replay))
      const item = element('li')
      item.append(link)
      list.append(item)
    }
    $('explain').append(list)
  }
  setTimeout(() => location.reload(), 6000)
}

async function highlights(duck: Duck) {
  const toggle = $<HTMLButtonElement>('toggle')
  const clips = $('clips')
  const detail = $('detail')
  const runs = [duck.best_run, duck.worst_run]
  if (!runs.some(Boolean)) {
    detail.textContent = 'No replays available.'
    $('view').hidden = true
    return
  }
  const [{ createRenderer }, { default: world }] = await Promise.all([
    import('../render/renderer'),
    import('../worlds/pool-party/world.json'),
  ])
  const app = await createRenderer(document.querySelector('canvas')!, { world: world as World })
  toggle.onclick = () => {
    if (app.playing) app.pause()
    else app.play()
    update()
  }
  function update() {
    const label = app.playing ? 'Pause' : app.time >= app.duration ? 'Replay' : 'Play'
    if (toggle.textContent !== label) toggle.textContent = label
    if (app.playing) requestAnimationFrame(update)
  }
  let active = 0
  runs.forEach((run, i) => {
    if (!run) return
    const button = element('button', i ? 'Worst wipeout' : 'Best run')
    clips.append(button)
    button.onclick = async () => {
      const token = ++active
      for (const b of clips.children) b.setAttribute('aria-pressed', String(b === button))
      app.pause()
      toggle.disabled = true
      $('view').style.visibility = 'hidden'
      $('links').hidden = true
      $('course').textContent = run.title || 'Hidden course'
      detail.textContent = 'Loading replay…'
      try {
        if (!isReplay(run.replay)) throw Error('Invalid replay path')
        const replay = await fetch(run.replay).then((r) => r.json())
        if (token !== active) return
        app.load([replay])
        $('view').style.visibility = 'visible'
        app.play()
        update()
        detail.textContent = run.outcome.replaceAll('_', ' ') + ' · ' + run.points + ' pts'
        $<HTMLAnchorElement>('watch').href = './?run=' + encodeURIComponent(run.replay)
        $<HTMLAnchorElement>('download').href = run.replay
        $('links').hidden = false
        toggle.disabled = false
      } catch {
        if (token === active) detail.textContent = 'Replay unavailable. Choose another run or try again.'
      }
    }
  })
  clips.querySelector('button')?.click()
}
show().catch(() => {
  $('detail').textContent = 'Could not start the 3D viewer.'
})
