import { drive, prepareTrails, gates, leaveCourse, openBoard, selectedGate } from '../../render/island/island'
import { $, copy } from '../shared'
import { entry, loadSeason, element } from '../season'
import { bindEntry, isReplay } from '../arena'
import prompt from '../../starter/PROMPT.md?raw'
import controls from '../../sim/web/index.html?raw'
import { liveChoice, tryLive } from './picker'

const panel = $('driver')
const driveButton = $<HTMLButtonElement>('drive')
$('mission').append(driveButton)
const train = $<HTMLButtonElement>('train')
$('tools').append(train, $('more'))
$('go').firstChild!.textContent = 'Watch duck '
train.disabled = driveButton.disabled = false
const copyButton = $<HTMLButtonElement>('copyPrompt')
$('prompt').textContent = prompt
copyButton.onclick = () => copy(copyButton, prompt)
const board = $<HTMLDialogElement>('board')
const scores = $('scores')
scores.setAttribute('aria-label', 'Leaderboard')
scores.querySelector('span')!.textContent = 'Leaderboard'
const heading = board.querySelector('h2')!
heading.textContent = 'Leaderboard'
const training = $<HTMLDetailsElement>('training')
const local = element('details')
local.append(element('summary', 'Course results · Local replays'), $('benchmark'))
board.append($('competition'), local)
heading.id = 'boardTitle'
board.setAttribute('aria-labelledby', heading.id)
function menu(section: string, title: string) {
  heading.textContent = title
  for (const pane of $('competition').children) (pane as HTMLElement).hidden = pane.id !== section
  local.hidden = section !== 'standings'
  training.open = section === 'registration'
  if (!board.open) openBoard()
  else if (section === 'standings') refresh()
}
scores.onclick = () => menu('standings', 'Leaderboard')
train.onclick = () => menu('registration', 'Train your duck')
$('more').onclick = () => menu('destinations', 'World menu')

// Keep the live canvas, camera and any in-memory pilot mounted behind each tool.
const workspace = $<HTMLDialogElement>('workspace')
const duckPicker = $<HTMLDialogElement>('picker')
const arena = new URLSearchParams(location.search).get('arena')
function returnWorld() {
  workspace.close()
  duckPicker.close()
  board.close()
}
$('returnWorld').onclick = () => {
  returnWorld()
  if (document.body.dataset.mode === 'drive') leaveCourse()
}
$('returnPanel').onclick = () => workspace.close()
workspace.onclose = () => workspace.querySelector('iframe')?.remove()

function showTool(url: URL) {
  if (arena) url.searchParams.set('arena', arena)
  const frame = element('iframe')
  const title = $('panelTitle')
  title.textContent = frame.title = 'Loading…'
  $('returnPanel').textContent =
    '← ' + (duckPicker.open ? 'Ducks' : board.open ? heading.textContent : 'Your run')
  frame.onload = () => {
    const doc = frame.contentDocument
    if (!doc) return
    doc.querySelectorAll<HTMLElement>('.mast, .studioIntro').forEach((el) => (el.hidden = true))
    title.textContent = frame.title = doc.title.split(' · ')[0]
    doc.addEventListener('click', navigate)
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented) workspace.close()
    })
  }
  frame.src = url.href
  workspace.querySelector('iframe')?.remove()
  workspace.append(frame)
  if (!workspace.open) workspace.showModal()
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
  e.preventDefault()
  if (url.pathname === new URL('../play/', location.href).pathname) {
    returnWorld()
    startDrive(url.searchParams.get('course') ?? undefined)
  } else if (url.hash === '#ducks') {
    workspace.close()
    duckPicker.close()
    scores.click()
  } else showTool(url)
}
board.addEventListener('click', navigate)
duckPicker.addEventListener('click', navigate)
bindEntry('../duck.html', (path) => showTool(new URL(path, location.href)))

let timer = 0
async function refresh() {
  const season = await loadSeason().catch(() => null)
  if (!board.open || $('standings').hidden) return
  if (!season) {
    $('seasonNote').textContent = 'The race server is unavailable. Try again shortly.'
    return
  }
  const sample = !!season._note
  $('seasonTitle').textContent = season.season.name + (sample ? ' · Preview' : ' · Duck standings')
  $('seasonNote').textContent =
    season.season.courses + ' hidden courses · Ranked by average points. Live practice is unranked.'
  const rows = season.ducks
    .toSorted((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
    .map((duck) => {
      const row = element('div', '', 'competitor')
      row.append(entry(duck, sample, '../'))
      const run = duck.best_run ?? duck.worst_run
      const practice = duck.status === 'scored' && liveChoice(duck, sample)
      if (run && isReplay(run.replay)) {
        const replay = element('a', duck.best_run ? '▶ Best run' : '▶ Replay')
        replay.href = '../?run=' + encodeURIComponent(run.replay)
        replay.setAttribute('aria-label', 'Replay Studio · ' + duck.name)
        row.append(replay)
      }
      if (practice) {
        const button = element('button', 'Try live')
        button.setAttribute('aria-label', 'Try ' + duck.name + ' live')
        button.onclick = () => {
          board.close()
          tryLive(practice)
        }
        row.append(button)
      }
      return row
    })
  $('entries').replaceChildren(...rows)
  if (!rows.length) $('entries').textContent = 'Waiting for the first duck.'
  if (!sample && season.ducks.some((duck) => ['found', 'checking', 'racing'].includes(duck.status))) {
    clearTimeout(timer)
    timer = window.setTimeout(refresh, 10000)
  }
}
board.addEventListener('toggle', () => {
  if (board.open) {
    board.scrollTop = 0
    if (!$('standings').hidden) refresh()
  }
})
if (location.hash === '#ducks') scores.click()
board.addEventListener('close', () => {
  clearTimeout(timer)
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
    const [{ game }] = await Promise.all([import(/* @vite-ignore */ path), prepareTrails()])
    if (document.body.dataset.mode === 'flight' || board.open || workspace.open || duckPicker.open) return
    if (course === '') {
      try {
        course = localStorage.getItem('splash-course') || undefined
      } catch {}
    }
    game.show(course || gates[selectedGate()].id, course && !gates.some((t) => t.id === course) ? [] : gates)
    // Play only lists drills, random courses and gauntlets. Offer the mountain
    // route for custom courses and keep the simulator in charge of Next and retry.
    const hud = panel.shadowRoot!
    const picker = hud.querySelector<HTMLSelectElement>('#course')!
    let mountain = hud.querySelector<HTMLSelectElement>('#mountainCourse')
    if (!mountain) {
      mountain = document.createElement('select')
      mountain.id = 'mountainCourse'
      mountain.setAttribute('aria-label', 'Snow Peak course')
      mountain.style.cssText = 'max-width:min(330px,30vw);font-size:16px'
      picker.after(mountain)
      mountain.onchange = () => game.show(mountain!.value, gates)
    }
    let current = ''
    drive(() => {
      const replay = game.frame
      const snow = replay.course.world === 'snow-peak'
      if (current !== replay.course.name) {
        current = replay.course.name
        picker.hidden = snow
        mountain.hidden = !snow
        hud.getElementById('map')!.textContent = snow ? '← Snow Peak' : '← Island map'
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
    })
  } catch (err) {
    $('detail').textContent = 'Could not load driving controls. Reload to try again.'
    console.error(err)
  } finally {
    driveButton.disabled = false
    driveButton.textContent = 'Play course'
  }
}
driveButton.onclick = () => startDrive()
const query = new URLSearchParams(location.search)
if (query.has('drive')) startDrive(query.get('drive')!)
