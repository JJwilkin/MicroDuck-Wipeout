import { $ } from './shared'
// The race server (server/arena.py on a Hugging Face Space): season board, a duck's runs,
// entering a duck by link. `?arena=<url>` points the pages at another server.

/** Base URL of the race server. */
export const ARENA = new URL(
  new URLSearchParams(location.search).get('arena') ?? 'https://jjwilkin-microduck-wipeout-arena.hf.space/',
)

const WAKING =
  'The race server is waking up. It sleeps when nobody has visited for a while; try again in a minute.'

/** Calls the race server; throws an Error whose message can be shown to the visitor. */
export async function arena<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(new URL(path, ARENA), { cache: 'no-cache', ...init })
  } catch {
    throw Error(WAKING)
  }
  if (!(response.headers.get('content-type') ?? '').includes('json')) throw Error(WAKING)
  const body = await response.json()
  if (!response.ok) throw Error(body.detail ?? 'The race server refused (' + response.status + ').')
  return body as T
}

/** Turns a server replay path (`api/replay/...`) into an absolute URL. */
export function arenaReplay(path: string) {
  return new URL(path, ARENA).href
}

/** True for replays this site may load: its own files or the race server's. */
export function isReplay(path: string) {
  if (path.includes('..')) return false
  if (/^replays\/[\w./-]+\.replay\.json$/.test(path)) return true
  return (
    path.startsWith(ARENA.href) && /^api\/replay\/[\w.-]+\/[\w.-]+\/\d+$/.test(path.slice(ARENA.href.length))
  )
}

export type ArenaRun = {
  n: number
  title?: string
  outcome: string
  points: number
  time_s: number
  replay: string
}

/** One duck's live record and the runs finished so far. */
export function duckRuns(id: string) {
  return arena<{ queue_position: number | null; runs: ArenaRun[] }>('api/duck/' + id)
}

/** Enters a duck by its Hugging Face link or id; returns the duck id. */
export async function enterDuck(repo: string) {
  const { duck } = await arena<{ duck: { id: string } }>('api/enter', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ repo }),
  })
  return duck.id
}

// Public model references only. Never persist local weights or credentials.
export function savedDucks(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem('island-ducks') ?? '[]')
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}
export function rememberDuck(id: string) {
  try {
    localStorage.setItem(
      'island-ducks',
      JSON.stringify([id, ...savedDucks().filter((x) => x !== id)].slice(0, 20)),
    )
  } catch {}
}

export function bindEntry(page: string, navigate = (path: string) => location.assign(path)) {
  const form = $<HTMLFormElement>('enter')
  form.onsubmit = async (e) => {
    e.preventDefault()
    const repo = $<HTMLInputElement>('duckRepo').value.trim()
    const submit = form.querySelector('button')!
    submit.disabled = true
    $('enterStatus').textContent = 'Checking ' + repo + ' on Hugging Face…'
    try {
      const id = await enterDuck(repo)
      rememberDuck(id)
      submit.disabled = false
      $('enterStatus').textContent = 'Entered ' + id + '.'
      navigate(page + '?id=' + encodeURIComponent(id) + location.search.replace(/^\?/, '&'))
    } catch (err) {
      $('enterStatus').textContent = (err as Error).message
      submit.disabled = false
    }
  }
}
