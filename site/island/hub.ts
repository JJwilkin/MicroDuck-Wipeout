import type { Replay } from '../../render/types'
import { playerBuild } from './builder'
import {
  drive,
  prepareTrails,
  gates,
  islandMedia,
  layouts,
  setLayout,
  leaveCourse,
  openBoard,
  selectedGate,
} from '../../render/island/island'
import { $, copy, manualPlay } from '../shared'
import { badges, loadSeason, element, profile, remix } from '../season'
import { bindEntry, isReplay } from '../arena'
import prompt from '../../starter/PROMPT.md?raw'
import controls from '../../sim/web/index.html?raw'
import { duckPortrait, liveChoice, openPicker } from './picker'
import { leaders, breakdown, scoreRow } from './rankings'

const panel = $('driver')
const driveButton = $<HTMLButtonElement>('drive')
const challenge = document.body.dataset.challenge
if (challenge) {
  panel.dataset.challenge = challenge
  driveButton.textContent = 'Play'
}
const train = $<HTMLButtonElement>('train')
driveButton.hidden = !manualPlay
train.disabled = driveButton.disabled = false
const copyButton = $<HTMLButtonElement>('copyPrompt')
$('prompt').textContent = prompt
copyButton.onclick = () => copy(copyButton, prompt)
const board = $<HTMLDialogElement>('board')
const scores = $('scores')
scores.setAttribute('aria-label', 'Leaderboard')
scores.querySelector('span')!.textContent = 'Leaderboard'
scores.append(element('span', challenge ? 'Leaders' : 'Ranks'))
$('worldTab').after(scores)
const heading = board.querySelector('h2')!
heading.textContent = 'Leaderboard'
const training = $<HTMLDetailsElement>('training')
const local = element('details')
local.append(element('summary', 'Local replays'), $('benchmark'))
board.append($('competition'), local)
heading.id = 'boardTitle'
board.setAttribute('aria-labelledby', heading.id)
const workspace = $<HTMLDialogElement>('workspace')
const duckPicker = $<HTMLDialogElement>('picker')
const arena = new URLSearchParams(location.search).get('arena')
const dock = $('dock')
const tabs = Array.from(dock.querySelectorAll('button'))
const pages = tabs.filter((button) => button.dataset.page)
const driving = () => document.body.dataset.mode === 'drive'

// Keep the same controls and open tools when a phone rotates.
const compact = matchMedia('(max-width: 760px), (max-width: 960px) and (max-height: 540px)')
const more = $('more')
const extra = $('moreTools')
const tools = pages.filter((button) => button.id !== 'replays')
function layoutDock() {
  extra.hidePopover()
  more.hidden = !compact.matches
  train.classList.toggle('onMap', !compact.matches)
  $('trainingTab').querySelector('span')!.textContent = compact.matches ? 'Training progress' : 'Training'
  if (compact.matches) {
    extra.append(...tools, train)
  } else {
    more.before(...tools)
    $('tools').append(train)
  }
}
$('mission').append(driveButton)
layoutDock()
compact.onchange = layoutDock
extra.onclick = () => extra.hidePopover()

// A native modal makes the rest of the page inert. Move the same navigation
// into the top dialog so its controls stay usable by pointer and keyboard.
function syncDock() {
  const host = workspace.open ? workspace : duckPicker.open ? duckPicker : board.open ? board : document.body
  const active = workspace.open ? workspace.dataset.tab : board.open ? board.dataset.tab : 'worldTab'
  if (dock.parentElement !== host) host.append(dock)
  for (const tab of [...tabs, train]) {
    if (tab.id === active) tab.setAttribute('aria-current', 'page')
    else tab.removeAttribute('aria-current')
  }
  if (driving()) panel.hidden = host !== document.body
}
for (const modal of [board, workspace, duckPicker]) modal.addEventListener('toggle', syncDock)
dock.onkeydown = (e) => {
  if (extra.matches(':popover-open')) {
    e.stopPropagation()
    return
  }
  const visible = tabs.filter((tab) => !tab.hidden && tab.parentElement === dock)
  const index = visible.indexOf(e.target as HTMLButtonElement)
  if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  e.stopPropagation()
  const next =
    e.key === 'Home' ? 0 : e.key === 'End' ? visible.length - 1 : index + (e.key === 'ArrowRight' ? 1 : -1)
  visible[(next + visible.length) % visible.length].focus()
}

function menu(register: boolean) {
  workspace.close()
  duckPicker.close()
  board.dataset.tab = register ? 'train' : 'scores'
  heading.textContent = register ? 'Train your duck' : 'Leaderboard'
  $('standings').hidden = register
  $('registration').hidden = !register
  local.hidden = register || driving()
  training.open = register
  if (!board.open) openBoard()
  else if (!register) refresh()
  board.scrollTop = 0
  syncDock()
}
$('leaders').onclick = scores.onclick = () => menu(false)
train.onclick = () => menu(true)
$('openBuild').onclick = () => {
  board.close()
  openPicker('skills')
}
function returnWorld() {
  workspace.close()
  duckPicker.close()
  board.close()
  syncDock()
}
$('returnWorld').onclick = returnWorld
$('worldTab').onclick = () => {
  returnWorld()
  if (!driving() && document.body.dataset.mode !== 'map') $('back').click()
}

// Keep drafts and the current replay when changing tabs.
function hidePage() {
  const frame = workspace.querySelector<HTMLIFrameElement>('iframe:not([hidden])')
  if (!frame) return
  if (!frame.dataset.keep) return frame.remove()
  frame.hidden = true
  frame.contentWindow?.dispatchEvent(new Event('suspend'))
}
workspace.onclose = () => {
  if (!workspace.open) hidePage()
}
function showTool(url: URL, direct = false) {
  if (arena) url.searchParams.set('arena', arena)
  const tab = pages.find((button) => new URL(button.dataset.page!, location.href).pathname === url.pathname)
  const studio = url.pathname === new URL('../', location.href).pathname
  const id = tab?.id ?? (studio ? 'replays' : url.pathname.endsWith('/train.html') ? 'trainingTab' : 'scores')
  const fromTV = studio && !!workspace.querySelector('iframe[data-keep="replays"]:not([hidden])')
  const back = $('returnPanel')
  back.hidden = direct || (!fromTV && !board.open && !duckPicker.open && !driving())
  back.onclick = () => (fromTV ? $('replays').click() : workspace.close())
  back.title =
    'Back to ' +
    (fromTV ? 'Duck TV' : duckPicker.open ? 'ducks' : board.open ? heading.textContent : 'your run')
  back.setAttribute('aria-label', back.title)
  if (direct) {
    duckPicker.close()
    board.close()
  }
  const previous = tab && workspace.querySelector<HTMLIFrameElement>('iframe[data-keep="' + id + '"]')
  const reuse = previous && (direct || previous.src === url.href)
  hidePage()
  const title = $('panelTitle')
  workspace.dataset.tab = id
  if (reuse) {
    previous.hidden = false
    previous.contentWindow?.dispatchEvent(new Event('resume'))
    title.textContent = previous.title
  } else {
    previous?.remove()
    const frame = element('iframe')
    if (id === 'replays') Object.assign(frame, { islandMedia })
    if (tab) frame.dataset.keep = id
    title.textContent = frame.title = 'Loading…'
    frame.onload = () => {
      const doc = frame.contentDocument
      if (!doc) return
      doc.body.classList.add('embedded')
      frame.title = url.pathname.endsWith('/train.html') ? 'Training guide' : doc.title.split(' · ')[0]
      if (!frame.hidden) title.textContent = frame.title
      doc.addEventListener('click', navigate)
      doc.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) workspace.close()
      })
    }
    frame.src = url.href
    workspace.append(frame)
  }
  if (!workspace.open) workspace.showModal()
  syncDock()
}
for (const button of pages)
  button.onclick = () => {
    if (
      workspace.open &&
      workspace.dataset.tab === button.id &&
      workspace.querySelector('iframe:not([hidden])')?.getAttribute('data-keep') === button.id
    )
      return
    showTool(new URL(button.dataset.page!, location.href), true)
  }

function navigate(e: MouseEvent) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
  const link = (e.target as Element).closest<HTMLAnchorElement>('a[href]')
  if (!link || link.hasAttribute('download') || link.getAttribute('href')?.startsWith('#')) return
  const url = new URL(link.href)
  if (url.origin !== location.origin) {
    link.target = '_blank'
    link.rel = 'noopener'
    return
  }
  if (link.target === '_blank') return
  e.preventDefault()
  if (url.pathname === new URL('../play/', location.href).pathname) {
    returnWorld()
    // Practice links name original courses.
    setLayout()
    startDrive(url.searchParams.get('course') ?? undefined)
  } else if (url.hash === '#ducks') {
    workspace.close()
    duckPicker.close()
    scores.click()
  } else showTool(url)
}
board.addEventListener('click', navigate)
duckPicker.addEventListener('click', navigate)
$('layoutMenu').addEventListener('click', (e) => {
  if (!(e.target as Element).closest('a')) return
  $('layoutMenu').hidePopover()
  navigate(e)
})
bindEntry('../duck.html', (path) => showTool(new URL(path, location.href)))

let timer = 0
let loading = false
async function refresh() {
  if (loading || document.hidden) return
  clearTimeout(timer)
  loading = true
  const season = await loadSeason(true).catch(() => null)
  loading = false
  const racing = season?.ducks.some((duck) => ['found', 'checking', 'racing'].includes(duck.status))
  timer = window.setTimeout(refresh, racing && !season?._note ? 10000 : 60000)
  if (!season) {
    $('podium').textContent = 'Scores unavailable'
    $('seasonTitle').textContent = ''
    $('seasonNote').textContent = 'The race server is unavailable. Try again shortly.'
    $('entries').replaceChildren()
    $('rules').hidden = true
    return
  }
  const { ducks, rankings } = leaders(season)
  if (!board.open || $('standings').hidden) return
  const sample = !!season._note
  const count = season.season.courses
  $('seasonTitle').textContent =
    season.season.name + (sample ? ' · Preview' : ' · ' + count + (count === 1 ? ' course' : ' courses'))
  $('rules').hidden = !season.overall
  $('raceRule').textContent = season.season.races
    ? 'Ranks come from ' + season.season.races + ' races on hidden courses. The course table and replays show the public showcase courses, which do not count.'
    : 'Each duck gets one run per course.'
  $('seasonNote').textContent = season.overall ? 'Score / 100' : 'Points'
  const previous = new Map(
    Array.from(board.querySelectorAll<HTMLDetailsElement>('.competitor'), (row) => [row.dataset.duck, row]),
  )
  const rows = ducks.map((duck) => {
    const record = rankings.get(duck.id)
    const row = scoreRow(duck, duckPortrait(duck), record)
    const prior = previous.get(duck.id)
    row.open = prior?.open ?? false
    const actions = element('div', '', 'raceActions')
    const link = element('a', 'Profile')
    link.href = '../' + profile(duck.id)
    actions.append(link)
    const training = remix(duck, sample)
    if (training) {
      const make = element('a', 'Remix')
      make.href = '../' + training
      make.target = '_blank'
      make.setAttribute('aria-label', 'Train a new duck on top of ' + duck.name)
      actions.append(make)
    }
    const run = duck.best_run ?? duck.worst_run
    const practice = !driving() && duck.status === 'scored' && liveChoice(duck, sample)
    if (run && isReplay(run.replay)) {
      const replay = element('a', duck.best_run ? '▶ Best run' : '▶ Replay')
      replay.href = '../?run=' + encodeURIComponent(run.replay)
      replay.setAttribute('aria-label', 'Replay Studio · ' + duck.name)
      actions.append(replay)
    }
    if (practice) {
      const button = element('button', 'Race duck')
      button.setAttribute('aria-label', 'Race ' + duck.name + ' on this course')
      button.onclick = () => {
        board.close()
        openPicker()
        practice()
      }
      actions.append(button)
    }
    row.append(actions)
    if (record && season.overall) {
      const [totals, details] = breakdown(duck, record, season.overall.courses)
      details.open = !!prior?.querySelector('.comparison[open]')
      row.append(totals, badges(duck), details)
    } else {
      if (duck.status === 'scored')
        row.append(element('p', duck.finished + '/' + duck.progress.total + ' finished'))
      row.append(badges(duck))
    }
    return row
  })
  $('entries').replaceChildren(...rows)
  if (!rows.length) $('entries').textContent = 'Waiting for the first duck.'
}
refresh()
document.addEventListener('visibilitychange', refresh)
board.addEventListener('toggle', () => {
  if (board.open) {
    if (!$('standings').hidden) refresh()
  }
})
if (location.hash === '#ducks') scores.click()
if (location.hash === '#tv') {
  history.replaceState(null, '', location.search)
  $('replays').click()
}
board.addEventListener('close', () => {
  if (board.open) return
  training.open = false
  if (location.hash === '#ducks') history.replaceState(null, '', location.search)
})

async function startDrive(course?: string) {
  driveButton.disabled = true
  driveButton.textContent = 'Loading…'
  try {
    if (!panel.shadowRoot) {
      // Keep the Play HUD and its controls isolated from the spectator controls.
      const hud = panel.attachShadow({ mode: 'open' })
      const page = new DOMParser().parseFromString(controls, 'text/html')
      hud.append(page.querySelector('link')!, page.querySelector('style')!, page.querySelector('.game')!)
      const layout = element(
        'style',
        `
        .hud,.runs,.meter,.pad { margin-bottom: var(--dock-height); }
        #intro, #result { translate: 0 calc(-1 * var(--dock-height)); }
        @media(min-width:961px) and (min-height:641px) {
          #intro { translate: 0 -28px; }
        }
        @media(max-height:640px) {
          .card#intro,.card#result { max-height:calc(100dvh - 88px - var(--dock-height)); }
        }
      `,
      )
      hud.append(layout)
      hud.getElementById('map')!.onclick = leaveCourse
      hud.querySelector('nav a')!.remove()
      hud.querySelector<HTMLAnchorElement>('.brand')!.onclick = (e) => {
        e.preventDefault()
        leaveCourse()
      }
      const replay = hud.getElementById('watch3d')!
      replay.textContent = 'Replay Studio'
      replay.onclick = navigate
    }
    const path = new URL('../play/app.js', location.href).href
    const [{ game }, ghost] = await Promise.all([
      import(/* @vite-ignore */ path),
      challenge
        ? import('../../astra/fixtures/training/island-skater/drill-sweeper-d3-c11.replay.json').then(
            (m) => m.default as Replay,
          )
        : undefined,
      // A bookmarked practice run can start outside the current world.
      course !== undefined ? prepareTrails() : undefined,
    ])
    if (document.body.dataset.mode === 'flight' || board.open || workspace.open || duckPicker.open) return
    if (course === '') {
      try {
        course = localStorage.getItem('splash-course') || undefined
      } catch {}
    }
    const name = course || gates[selectedGate()].id
    const rival = ghost?.course.name === name ? ghost : undefined
    const show = () =>
      game.show(
        name,
        gates.some((t) => t.id === name) ? gates : [],
        rival?.results?.[0]?.finish_time_s,
        playerBuild,
        layouts,
      )
    show()
    // Play only lists drills, random courses and gauntlets. Offer the mountain
    // route for custom courses and keep the simulator in charge of Next and retry.
    const hud = panel.shadowRoot!
    if (challenge) {
      const retry = hud.getElementById('restart') ?? element('button', 'Retry')
      retry.id = 'restart'
      retry.onclick = show
      hud.append(retry)
    }
    const picker = hud.querySelector<HTMLSelectElement>('#course')!
    let mountain = hud.querySelector<HTMLSelectElement>('#mountainCourse')
    if (!mountain) {
      mountain = document.createElement('select')
      mountain.id = 'mountainCourse'
      mountain.setAttribute('aria-label', 'Snow Peak course')
      picker.after(mountain)
      mountain.onchange = () => game.show(mountain!.value, gates, undefined, playerBuild, layouts)
    }
    let current = ''
    drive(() => {
      const replay = game.frame
      const snow = replay.course.world === 'snow-peak'
      if (current !== replay.course.name) {
        current = replay.course.name
        picker.hidden = snow
        mountain.hidden = !snow
        hud.getElementById('map')!.textContent = challenge ? '← World' : snow ? '← Snow Peak' : '← Island map'
        if (snow) {
          mountain.replaceChildren(...gates.map((t) => new Option(t.name, t.id)))
          mountain.value = current
          hud.getElementById('practice')!.textContent =
            'Snow Peak · Course ' + (mountain.selectedIndex + 1) + ' / ' + gates.length
        }
      }
      if (snow && hud.getElementById('verdict')!.textContent === 'Splash!')
        hud.getElementById('verdict')!.textContent = 'Drop!'
      return replay
    }, rival)
  } catch (err) {
    $('detail').textContent = 'Could not load driving controls. Reload to try again.'
    console.error(err)
  } finally {
    driveButton.disabled = false
    driveButton.textContent = challenge ? 'Play' : 'Play course'
  }
}
driveButton.onclick = () => startDrive()
const query = new URLSearchParams(location.search)
if (query.has('drive')) startDrive(query.get('drive')!)
