// Ducks tab: the season board from the race server, a duck's live race progress and its replays,
// and the "Race my duck" form in the training dialog. Shapes follow contracts/ducks-board.md.

type Outcome = 'finished' | 'fell' | 'splashed' | 'timed_out' | string
type RunLink = { course: string; title?: string; outcome: Outcome; points: number; replay: string }
type Duck = {
  id: string
  house: boolean
  author: string
  name: string
  about?: string
  commit?: string
  senses?: string[]
  drives?: string
  status: 'found' | 'checking' | 'racing' | 'scored' | 'rejected'
  progress?: { done: number; total: number }
  rejected_reason?: string | null
  rank?: number | null
  points?: number
  finished?: number
  fell?: number
  splashed?: number
  timed_out?: number
  weak_spots?: { obstacle: string; runs: number; failed: number }[]
}
type DuckBoard = { season: { name: string; courses: number; baseline: string }; queue: string[]; ducks: Duck[] }
type DuckDetail = {
  duck: Duck
  queue_position: number | null
  runs: (RunLink & { n: number; time_s: number })[]
}

/** Where the race server lives; `?arena=<url>` points the page at another one. */
export const ARENA = new URL(
  new URLSearchParams(location.search).get('arena') ?? 'https://jjwilkin-microduck-wipeout-arena.hf.space/',
)

const WAKING =
  'The race server is waking up. It sleeps when nobody has visited for a while, so give it a minute and try again.'

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(new URL(path, ARENA), init)
  } catch {
    throw new Error(WAKING)
  }
  const type = response.headers.get('content-type') ?? ''
  if (!type.includes('json')) throw new Error(WAKING)
  const body = await response.json()
  if (!response.ok) throw new Error(body.detail ?? 'The race server said no (' + response.status + ').')
  return body as T
}

const STATUS: Record<Duck['status'], string> = {
  found: 'In the queue',
  checking: 'Checking the duck file',
  racing: 'Racing',
  scored: 'Scored',
  rejected: 'Rejected',
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag)
  node.textContent = text
  if (className) node.className = className
  return node
}

/**
 * Wires the Ducks tab and the entry form.
 * @param root The tab panel to fill.
 * @param watch Plays a replay URL with a caption.
 * @param showTab Brings the Ducks tab to the front.
 * @return `open(id)` to show one duck's page in the tab.
 */
export function ducksTab(
  root: HTMLElement,
  watch: (url: string, title: string) => void,
  showTab: () => void,
): { open: (id: string, run?: number) => void; refresh: () => void } {
  let selected: string | null = null
  let timer = 0

  function schedule(ms: number) {
    clearTimeout(timer)
    timer = window.setTimeout(() => (selected ? openDuck(selected) : refresh()), ms)
  }

  async function refresh() {
    selected = null
    root.replaceChildren(el('p', 'Loading the ducks…', 'note'))
    let board: DuckBoard
    try {
      board = await api<DuckBoard>('api/board')
    } catch (e) {
      root.replaceChildren(el('p', (e as Error).message, 'note'), retry(refresh))
      return
    }
    if (selected) return
    const heading = el('h2', board.season.name)
    const info = el(
      'p',
      board.season.courses + ' hidden courses · Ranked by average points · House ducks set the bar',
      'note',
    )
    const enter = el('button', 'Race your duck', 'gold')
    enter.onclick = () => (document.getElementById('training') as HTMLDialogElement).showModal()
    root.replaceChildren(heading, info)
    for (const duck of board.ducks) {
      const button = el('button', '', 'build')
      button.innerHTML = '<b></b><span><strong></strong><small></small></span><span class="points"><strong></strong><small></small></span>'
      button.querySelector('b')!.textContent = duck.rank ? String(duck.rank) : '·'
      button.querySelector('strong')!.textContent = duck.name
      button.querySelector('small')!.textContent = duck.house ? 'House duck' : 'by ' + duck.author
      const points = button.querySelector('.points strong')!
      const detail = button.querySelector('.points small')!
      if (duck.status === 'scored') {
        points.textContent = duck.points + ' pts'
        detail.textContent = duck.finished + '/' + board.season.courses + ' finished'
      } else {
        points.textContent = STATUS[duck.status]
        detail.textContent =
          duck.status === 'racing' && duck.progress ? duck.progress.done + '/' + duck.progress.total : ''
      }
      button.title = duck.about ?? ''
      button.onclick = () => openDuck(duck.id)
      root.append(button)
    }
    root.append(enter)
    if (board.ducks.some((d) => d.status !== 'scored' && d.status !== 'rejected')) schedule(5000)
  }

  async function openDuck(id: string, run?: number) {
    const first = selected !== id
    selected = id
    if (first) root.replaceChildren(el('p', 'Loading ' + id + '…', 'note'))
    let page: DuckDetail
    try {
      page = await api<DuckDetail>('api/duck/' + id)
    } catch (e) {
      if (selected !== id) return
      root.replaceChildren(back(), el('p', (e as Error).message, 'note'), retry(() => openDuck(id)))
      return
    }
    if (selected !== id) return
    const { duck } = page
    const head = el('h2', duck.name)
    const by = el('p', '', 'note')
    if (duck.house) by.textContent = 'House duck · ' + (duck.about ?? '')
    else {
      const link = el('a', duck.id)
      link.href = 'https://huggingface.co/' + duck.id
      link.target = '_blank'
      link.rel = 'noopener'
      by.append('by ' + duck.author + ' · ', link, duck.commit ? ' @ ' + duck.commit.slice(0, 7) : '')
    }
    const senses = el('p', '', 'note')
    if (duck.senses?.length) senses.textContent = 'Senses: ' + duck.senses.join(', ') + ' · drives ' + duck.drives
    const status = el('p', STATUS[duck.status])
    status.className = 'status ' + duck.status
    if (duck.status === 'found' && page.queue_position)
      status.textContent = 'In the queue, number ' + page.queue_position
    if (duck.status === 'racing' && duck.progress) {
      status.textContent = 'Racing · ' + duck.progress.done + ' of ' + duck.progress.total + ' courses'
      const bar = el('progress')
      bar.max = duck.progress.total
      bar.value = duck.progress.done
      status.append(bar)
    }
    if (duck.status === 'rejected') status.textContent = 'Rejected: ' + (duck.rejected_reason ?? '')
    if (duck.status === 'scored')
      status.textContent =
        'Rank ' + duck.rank + ' · ' + duck.points + ' pts · ' + duck.finished + ' finished, ' +
        duck.fell + ' fell, ' + duck.splashed + ' splashed, ' + duck.timed_out + ' timed out'
    const parts: Node[] = [back(), head, by, senses, status]
    const weak = duck.weak_spots?.slice(0, 3) ?? []
    if (weak.length)
      parts.push(
        el('p', 'Weak spots: ' + weak.map((w) => w.obstacle.replaceAll('_', ' ') + ' ' + w.failed + '/' + w.runs).join(' · '), 'note'),
      )
    const list = el('div', '', 'breakdown')
    for (const r of page.runs) {
      const row = el('div', '', 'run')
      const play = el('button')
      play.innerHTML = '<strong></strong><span></span><b></b>'
      play.querySelector('strong')!.textContent = '▶ ' + (r.title ?? 'Hidden course')
      const outcome = play.querySelector('span')!
      outcome.textContent = r.outcome === 'finished' ? '✓ ' + r.time_s + ' s' : r.outcome.replaceAll('_', ' ')
      outcome.className = r.outcome
      play.querySelector('b')!.textContent = r.points + ' pts'
      const url = new URL(r.replay, ARENA).toString()
      play.dataset.replay = url
      play.onclick = () => watch(url, duck.name + ' · ' + (r.title ?? 'Hidden course'))
      row.append(play)
      list.append(row)
    }
    if (!page.runs.length && duck.status !== 'rejected')
      list.append(el('p', 'Replays appear here as each course finishes.', 'note'))
    parts.push(list)
    root.replaceChildren(...parts)
    if (first) {
      const pick = page.runs.find((r) => r.n === run) ?? (run === undefined ? undefined : page.runs[0])
      if (pick) watch(new URL(pick.replay, ARENA).toString(), duck.name + ' · ' + (pick.title ?? 'Hidden course'))
    }
    if (duck.status !== 'scored' && duck.status !== 'rejected') schedule(4000)
  }

  function back() {
    const b = el('button', '← All ducks')
    b.onclick = () => refresh()
    return b
  }
  function retry(again: () => void) {
    const b = el('button', 'Try again')
    b.onclick = again
    return b
  }

  const form = document.getElementById('enter') as HTMLFormElement
  const input = form.querySelector('input')!
  const message = form.querySelector('output')!
  form.onsubmit = async (e) => {
    e.preventDefault()
    const submit = form.querySelector('button')!
    submit.disabled = true
    message.textContent = 'Checking ' + input.value.trim() + ' on Hugging Face…'
    try {
      const { duck } = await api<{ duck: Duck }>('api/enter', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ repo: input.value.trim() }),
      })
      message.textContent = ''
      ;(document.getElementById('training') as HTMLDialogElement).close()
      showTab()
      openDuck(duck.id, -1)
    } catch (err) {
      message.textContent = (err as Error).message
    } finally {
      submit.disabled = false
    }
  }

  return { open: (id, run) => (showTab(), openDuck(id, run ?? -1)), refresh }
}
