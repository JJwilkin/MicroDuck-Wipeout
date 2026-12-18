import { drive, gates, leaveCourse, openBoard, selectedGate } from '../../render/island/island'
import { $, copy } from '../shared'
import { entry, loadSeason } from '../season'
import { bindEntry } from '../arena'
import prompt from '../../starter/PROMPT.md?raw'
import controls from '../../sim/web/index.html?raw'

const panel = $('driver')
const driveButton = $<HTMLButtonElement>('drive')
$('mission').append(driveButton)
const train = $<HTMLButtonElement>('train')
$('tools').append(train)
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
train.onclick = () => {
  heading.textContent = 'Train your duck'
  training.open = true
  board.classList.add('training')
  openBoard()
}
const local = document.createElement('details')
local.innerHTML = '<summary>Island benchmark · Local replays</summary>'
local.append($('benchmark'))
board.append($('competition'), local)
bindEntry('../duck.html')

let timer = 0
async function refresh() {
  const season = await loadSeason().catch(() => null)
  if (!board.open) return
  if (!season) {
    $('seasonNote').textContent = 'The race server is unavailable. Try again shortly.'
    return
  }
  const sample = !!season._note
  $('seasonTitle').textContent = season.season.name + (sample ? ' · Preview' : ' · Duck standings')
  $('seasonNote').textContent = season.season.courses + ' courses · Ranked by average points'
  const rows = season.ducks.map((duck) => entry(duck, sample, '../'))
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
    refresh()
  }
})
if (location.hash === '#ducks') openBoard()
board.addEventListener('close', () => {
  clearTimeout(timer)
  board.classList.remove('training')
  heading.textContent = 'Leaderboard'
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
    }
    const path = new URL('../play/app.js', location.href).href
    const { game } = await import(/* @vite-ignore */ path)
    if (document.body.dataset.mode !== 'map' || board.open) return
    if (course === '') {
      try {
        course = localStorage.getItem('splash-course') || undefined
      } catch {}
    }
    game.show(course || gates[selectedGate()].id, course ? [] : gates)
    drive(() => game.frame)
  } catch (err) {
    $('detail').textContent = 'Could not load driving controls. Reload to try again.'
    console.error(err)
  } finally {
    driveButton.disabled = false
    driveButton.textContent = 'Drive yourself'
  }
}
driveButton.onclick = () => startDrive()
const query = new URLSearchParams(location.search)
if (query.has('drive')) startDrive(query.get('drive')!)
