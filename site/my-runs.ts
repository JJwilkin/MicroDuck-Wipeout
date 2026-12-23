// Remembers whose training runs this browser should show.
//
// On Hugging Face the site runs in a frame, but signing in and starting a run need a tab of their
// own, and the two share no storage. So the frame gives itself a random key, passes it to that tab
// in the link, and the run's dataset lists it in browsers.json, where the frame can find it.
export const DATASET = 'wipeout-site-training'
const HUB = 'training-hub',
  KEY = 'training-browser'

const get = (name: string) => {
  try {
    return localStorage.getItem(name)
  } catch {
    return null // storage is blocked in this browser
  }
}

export function rememberRuns(hub: string) {
  try {
    localStorage.setItem(HUB, hub)
  } catch {
    // Only the shortcut is lost.
  }
}

/** The link to the page that starts a run. */
export function launchLink(plan: { name?: string; courses?: unknown[]; duck?: string }) {
  let browser = get(KEY)
  if (!browser) {
    browser = crypto.randomUUID()
    try {
      localStorage.setItem(KEY, browser)
    } catch {
      browser = null
    }
  }
  return 'launch.html#' + encodeURIComponent(JSON.stringify({ ...plan, browser }))
}

/** The dataset with the runs started from this browser, or null. */
export async function myRuns(): Promise<string | null> {
  const known = get(HUB),
    browser = get(KEY)
  if (known || !browser) return known
  try {
    const signal = AbortSignal.timeout(8000)
    const list: { id: string }[] = await fetch(
      `https://huggingface.co/api/datasets?search=${DATASET}&sort=lastModified&direction=-1&limit=20`,
      { signal, cache: 'no-store' },
    ).then((r) => r.json())
    const mine = await Promise.all(
      list
        .filter((d) => d.id.endsWith('/' + DATASET))
        .map(async ({ id }) => {
          const url = `https://huggingface.co/datasets/${id}/resolve/main/browsers.json`
          const r = await fetch(url, { signal, cache: 'no-store' })
          return r.ok && ((await r.json()) as string[]).includes(browser) ? id : null
        })
        .map((found) => found.catch(() => null)),
    )
    const hub = mine.find(Boolean) ?? null
    if (hub) rememberRuns(hub)
    return hub
  } catch {
    return null
  }
}
