import { liveDuck, type LiveDuck } from '../../render/island/island'
import { defaultSkates, motors, readSkill } from '../../sim/web/skills.js'
import { $, manualPlay } from '../shared'
import { element, loadSeason, type Capabilities } from '../season'

type Packs = NonNullable<LiveDuck['motors']>
type Pack = Packs[string]
type Slot = keyof typeof motors
const slots = Object.keys(motors) as Slot[]
const controls = new Map<Slot, HTMLSelectElement>()
const edited = new Map<Slot, string>()
const library = new Map<string, Pack>()
const status = $('pickStatus')
const apply = $<HTMLButtonElement>('applyBuild')
const file = $<HTMLInputElement>('addMotor')
const dialog = $<HTMLDialogElement>('picker')
const manual = $<HTMLButtonElement>('humanPilot')
const auto = $<HTMLButtonElement>('autoPilot')
manual.hidden = !manualPlay
let human = false
let request: AbortController | undefined
export let playerBuild: { motors: Packs; skates?: boolean; jump?: boolean } = { motors: {} }

function remember(pack: Pack, by: string) {
  const select = controls.get(pack.slot as Slot)!
  for (const [key, known] of library)
    if (known.slot === pack.slot && known.name === pack.name && known.weights === pack.weights) return key
  const key = 'loaded-' + library.size
  library.set(key, pack)
  select.add(new Option(pack.name + ' · ' + by, key))
  return key
}

export function takeBuild(model: LiveDuck) {
  const block = (model.manifest as { wipeout: Capabilities } | undefined)?.wipeout
  if (block?.drives === 'joints') return
  playerBuild = { motors: model.motors || {}, skates: block?.gear?.includes('skates') || undefined }
}

function refresh() {
  request?.abort()
  status.textContent = ''
  const block = (liveDuck.manifest as { wipeout: Capabilities } | undefined)?.wipeout
  const direct = block?.drives === 'joints'
  const selected = human ? playerBuild.motors : (liveDuck.motors ?? {})
  manual.setAttribute('aria-pressed', String(human))
  auto.setAttribute('aria-pressed', String(!human))
  auto.textContent = liveDuck.name
  $('motorOptions').inert = false
  apply.disabled = !human && direct
  apply.textContent = human ? 'Play as pilot' : 'Race with these skills'
  $('decision').textContent = human
    ? 'You steer and choose when to jump or skate. Trained motor skills move the legs.'
    : direct
      ? 'This model controls all 14 joints directly. Switch to You to try separate skills.'
      : liveDuck.name + ' chooses the moves. Choose another pilot in Top pilots, House or My ducks.'
  const skate = human
    ? (playerBuild.skates ?? defaultSkates(document.body.dataset.challenge))
    : block?.gear?.includes('skates')
  for (const [slot, select] of controls) {
    const supported =
      human ||
      (!direct &&
        (block ? slot !== 'skate' || skate : liveDuck.kind === 'trail' ? slot === 'trail' : slot === 'walk'))
    select.parentElement!.hidden = !supported
    select.disabled = !supported
    const pack = selected[slot]
    const off = (slot === 'skate' && !skate) || (slot === 'jump' && human && playerBuild.jump === false)
    const none = select.querySelector<HTMLOptionElement>('[value="off"]')
    if (none) none.disabled = !human
    select.value = off ? 'off' : pack ? remember(pack, liveDuck.repo ?? 'Equipped') : 'stock'
    const choice = edited.get(slot)
    if (choice && (human || choice !== 'off')) select.value = choice
    updateSave(select)
  }
  $('motorOptions').hidden = !human && !!direct
  $('pilotActions').hidden = !human && !!direct
}

function updateSave(select: HTMLSelectElement) {
  const save = select.nextElementSibling as HTMLButtonElement
  save.hidden = select.value === 'stock' || select.value === 'off'
}

const touch = matchMedia('(pointer: coarse)').matches
for (const slot of slots) {
  const item = motors[slot]
  const row = element('div')
  const select = element('select')
  select.id = 'skill-' + slot
  select.setAttribute('aria-label', item.title + ' motor skill')
  if (slot === 'skate' || slot === 'jump') select.add(new Option('Unequipped', 'off'))
  select.add(new Option(item.stock + ' · Stock', 'stock'))
  if (slot === 'trail') select.add(new Option('Dash · Lab', '/skills/dash.skill.json'))
  if (slot === 'jump') select.add(new Option('Leap · Lab', '/skills/leap.skill.json'))
  const text = element('span', item.title)
  const hint = touch && (slot === 'jump' || slot === 'skate') ? 'Tap' : item.control
  if (manualPlay) text.append(element('small', hint))
  const save = element('button', '↓')
  save.title = 'Download ' + item.title + ' skill'
  save.setAttribute('aria-label', save.title)
  select.addEventListener('change', () => {
    edited.set(slot, select.value)
    updateSave(select)
  })
  row.append(element('b', item.icon), text, select, save)
  controls.set(slot, select)
  $('motorSlots').append(row)
}
manual.onclick = () => {
  human = true
  refresh()
}
auto.onclick = () => {
  human = false
  refresh()
}
file.onchange = async () => {
  const chosen = file.files?.[0]
  file.value = ''
  if (!chosen) return
  try {
    if (library.size >= 32) throw Error('Reload the island to clear the local skill library.')
    if (chosen.size > 1500000) throw Error('Skill files must be under 1.5 MB.')
    const pack = readSkill(JSON.parse(await chosen.text()))
    const select = controls.get(pack.slot)!
    if (select.disabled) throw Error('This pilot cannot call that skill. Switch to You to use it.')
    select.value = remember(pack, 'Local')
    select.dispatchEvent(new Event('change'))
    status.textContent = pack.name + ' selected for ' + motors[pack.slot as Slot].title + '.'
  } catch (e) {
    status.textContent = (e as Error).message
  }
}

export function openBuilder(
  watch: (duck: LiveDuck) => void,
  download: (path: string, signal: AbortSignal) => Promise<Pack>,
) {
  human = false
  edited.clear()
  refresh()
  const resolve = async (slot: Slot, value: string, signal: AbortSignal) =>
    library.get(value) ?? readSkill(await download(value, signal), slot)
  for (const [slot, select] of controls) {
    const save = select.nextElementSibling as HTMLButtonElement
    save.onclick = async () => {
      request?.abort()
      const current = (request = new AbortController())
      try {
        const pack = await resolve(slot, select.value, current.signal)
        if (current.signal.aborted) return
        const link = element('a')
        link.href = URL.createObjectURL(new Blob([JSON.stringify(pack)], { type: 'application/json' }))
        link.download = slot + '.skill.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      } catch (e) {
        if (!current.signal.aborted) status.textContent = (e as Error).message
      }
    }
  }
  apply.onclick = async () => {
    request?.abort()
    const current = (request = new AbortController())
    const pilot = liveDuck
    const playing = human
    const selected = Array.from(controls)
      .filter(([, select]) => !select.disabled)
      .map(([slot, select]) => [slot, select.value] as const)
    $('motorOptions').inert = true
    apply.disabled = true
    status.textContent = 'Equipping skills…'
    try {
      const packs: Packs = {}
      for (const [slot, value] of selected) {
        if (value === 'off' || value === 'stock') continue
        packs[slot] = await resolve(slot, value, current.signal)
      }
      if (current.signal.aborted || !dialog.open) return
      if (playing) {
        playerBuild = {
          motors: packs,
          jump: controls.get('jump')!.value !== 'off',
          skates: controls.get('skate')!.value !== 'off',
        }
        dialog.close()
        $('drive').click()
      } else watch({ ...pilot, motors: packs })
    } catch (e) {
      if (!current.signal.aborted) status.textContent = (e as Error).message
    } finally {
      if (!current.signal.aborted) {
        apply.disabled = false
        $('motorOptions').inert = false
      }
    }
  }
}

dialog.addEventListener('close', () => request?.abort())
$('duckTabs').addEventListener('click', () => request?.abort(), true)
let loaded = false
export async function communitySkills() {
  if (loaded) return
  const board = await loadSeason().catch(() => null)
  if (loaded || !board || board._note) return
  loaded = true
  for (const d of board.ducks) {
    if (d.status !== 'scored' || !d.skills || d.house) continue
    for (const slot of slots)
      if (d.skills[slot])
        controls
          .get(slot)!
          .add(new Option(d.skills[slot] + ' · @' + d.author, d.id + '@' + d.commit + '/' + slot))
  }
}
