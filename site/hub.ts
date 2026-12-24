// A visitor's Hugging Face sign-in, and what the site does with it: start a training job on their
// account, stop it, and publish the duck it made. Everything goes straight from the browser to
// Hugging Face; the site has no server that sees the token. The run's files follow
// contracts/training-run.md, and starter/train_level.py does the training inside the job.
import {
  cancelJob,
  commit,
  createRepo,
  getJob,
  HubApiError,
  oauthHandleRedirectIfPresent,
  oauthLoginUrl,
  runJob,
} from '@huggingface/hub'
import { download, modelRoot } from './duck-files'
import { DATASET, rememberRuns } from './my-runs'

export type Course = {
  name: string
  title?: string
  time_limit_s: number
  segments: { type: string }[]
}
export type Session = { token: string; expires: number; user: string }
export type Hardware = {
  name: string
  prettyName: string
  cpu: string
  ram: string
  unitCostUSD: number
}

const KEY = 'hf-session'
// The sign-in may only touch repos it created itself, so runs started here get their own dataset
// (DATASET) instead of the one the command-line trainer writes to.
const TAG = 'microduck-wipeout'
const REPO = 'https://github.com/JJwilkin/MicroDuck-Wipeout'
const REF = import.meta.env.VITE_WIPEOUT_REF ?? 'main'

/** A published duck to train on top of, at the commit it was read at. */
export type Base = { source: string; name: string; senses: string[]; gear: string[]; skills: string[] }

/** Reads a public duck's manifest and refuses, with the reason, one the trainer cannot start from. */
export async function readBase(id: string): Promise<Base> {
  const signal = AbortSignal.timeout(20_000)
  const root = await modelRoot(id, signal)
  const manifest = JSON.parse(
    new TextDecoder().decode(await download(root + 'manifest.json', signal, 512 * 1024)),
  )
  const { senses, drives, gear = [], skills = [], memory } = manifest?.wipeout ?? {}
  if (!Array.isArray(senses)) throw Error(id + ' is not a Wipeout duck.')
  if (drives !== 'skills')
    throw Error(id + ' moves its own joints. Only ducks that pick skills can be trained here.')
  if (senses.some((s) => !['course', 'terrain', 'body', 'surface'].includes(s)) || memory)
    throw Error(id + ' uses a camera or a memory, which this trainer cannot train.')
  const commit = root.match(/resolve\/([a-f0-9]{40})\/$/)![1]
  return { source: id + '@' + commit, name: String(manifest.name ?? id), senses, gear, skills }
}

/** Hugging Face refuses to show its sign-in page inside a frame, and the Space page is one. */
export const framed = window !== window.top

export const datasetOf = (user: string) => user + '/' + DATASET

/** The signed-in person, or null. Kept for this tab only. */
export function session(): Session | null {
  try {
    const saved: Session = JSON.parse(sessionStorage.getItem(KEY) ?? 'null')
    return saved?.expires > Date.now() ? saved : null
  } catch {
    return null
  }
}

/** Leaves for Hugging Face's sign-in page, which returns to this same page and query. */
export async function signIn() {
  location.href = await oauthLoginUrl({
    redirectUrl: location.origin + location.pathname,
    state: location.search,
  })
}

/** Call first on a page that signs in: keeps the token Hugging Face sent back and restores the URL. */
export async function finishSignIn() {
  const back = new URLSearchParams(location.search)
  if (!back.has('state') || !(back.has('code') || back.has('error'))) return
  let search = ''
  try {
    search = JSON.parse(back.get('state')!).state ?? ''
  } catch {
    // Not a state this site wrote; the library refuses it below.
  }
  try {
    const result = await oauthHandleRedirectIfPresent()
    if (result)
      sessionStorage.setItem(
        KEY,
        JSON.stringify({
          token: result.accessToken,
          expires: result.accessTokenExpiresAt.getTime(),
          user: result.userInfo.preferred_username,
        } satisfies Session),
      )
  } finally {
    history.replaceState(null, '', location.pathname + (search.startsWith('?') ? search : ''))
  }
}

/** What went wrong, in words for the visitor. */
export function explain(error: unknown) {
  if (error instanceof HubApiError) {
    if (error.statusCode === 401) return 'Your Hugging Face sign-in has expired. Sign in again.'
    if (error.statusCode === 402)
      return 'Hugging Face needs credits on your account to run a job. Add some at huggingface.co/settings/billing.'
    return 'Hugging Face refused: ' + error.message
  }
  return error instanceof Error ? error.message : String(error)
}

/** The CPU machines Hugging Face rents by the minute, cheapest first. Pilots train on CPUs only. */
export async function cpuHardware(): Promise<Hardware[]> {
  const response = await fetch('https://huggingface.co/api/jobs/hardware')
  if (!response.ok) throw Error('Could not read the hardware prices from Hugging Face.')
  const all: (Hardware & { accelerator: unknown; unitLabel: string })[] = await response.json()
  return all
    .filter((h) => !h.accelerator && h.unitLabel === 'minute')
    .sort((a, b) => a.unitCostUSD - b.unitCostUSD)
}

const text = (value: unknown) =>
  new Blob([typeof value === 'string' ? value : JSON.stringify(value, null, 1)])
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z')
export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'duck'

type RunFile = {
  id: string
  status: string
  started_at: string
  updated_at: string
  levels: unknown[]
  job: { id: string; url: string; flavor: string } | null
  [key: string]: unknown
}

async function readJson<T>(user: string, path: string): Promise<T | null> {
  const response = await fetch(`https://huggingface.co/datasets/${datasetOf(user)}/resolve/main/${path}`, {
    cache: 'no-store',
  })
  if (response.status === 404) return null
  if (!response.ok) throw Error('Could not read ' + path + ' from your training dataset.')
  return response.json()
}

/** Saves a run's `run.json` and its line in `index.json`, with any other files given. */
async function saveRun(s: Session, run: RunFile, title: string, files: Record<string, unknown> = {}) {
  run.updated_at = now()
  const index =
    (await readJson<{ runs: { id: string; started_at: string }[] }>(s.user, 'index.json'))?.runs ?? []
  const keys = 'id name method senses drives status started_at updated_at checkpoints best job'.split(' ')
  const line = {
    ...Object.fromEntries(keys.map((k) => [k, run[k] ?? null])),
    levels: run.levels.length,
  }
  const runs = [line as unknown as (typeof index)[number], ...index.filter((r) => r.id !== run.id)].sort(
    (a, b) => b.started_at.localeCompare(a.started_at),
  )
  await commit({
    repo: { type: 'dataset', name: datasetOf(s.user) },
    accessToken: s.token,
    title,
    operations: Object.entries({
      ...files,
      [run.id + '/run.json']: run,
      'index.json': { version: 1, runs },
    }).map(([path, content]) => ({
      operation: 'addOrUpdate' as const,
      path,
      content: text(content),
    })),
  })
}

/**
 * Starts a pilot training job on the signed-in person's account and returns the run's id.
 *
 * The run is saved first, because the job opens it from the dataset, and so the Training page
 * shows it as queued straight away.
 */
export async function startTraining(
  s: Session,
  plan: {
    name: string
    set: string
    courses: Course[]
    iterations: number
    flavor: string
    minutes: number
    base: Base | null
    /** The key of the browser that opened the launch page; see my-runs.ts. */
    browser?: string
  },
) {
  const dataset = datasetOf(s.user)
  try {
    await createRepo({
      repo: { type: 'dataset', name: dataset },
      visibility: 'public',
      accessToken: s.token,
    })
  } catch (error) {
    if (!(error instanceof HubApiError && error.statusCode === 409)) throw error // 409: already there
  }
  await endDeadRuns(s).catch(() => {}) // tidying must not keep a new run from starting
  const started = now()
  const id = slug(plan.name) + '-' + started.replace(/[-:Z]/g, '').replace('T', '-')
  const run: RunFile = {
    version: 1,
    id,
    name: plan.name,
    method: 'ppo-pilot',
    senses: plan.base?.senses ?? ['course'],
    drives: 'skills',
    status: 'queued',
    started_at: started,
    updated_at: started,
    host: null,
    pid: null,
    hub: dataset,
    job: null,
    levels: plan.courses.map((c) => ({
      id: c.name,
      title: c.title ?? c.name,
      obstacles: c.segments.map((p) => p.type).filter((t) => t !== 'flat'),
      time_limit_s: c.time_limit_s,
      reference_points: null,
    })),
    config: {
      iterations: plan.iterations,
      course_set: plan.set,
      ...(plan.base && {
        from_duck: plan.base.source,
        gear: plan.base.gear.join(','),
        ...(plan.base.skills.length && { skills: plan.base.skills }),
      }),
    },
    checkpoints: 0,
    best: null,
  }
  const browsers = (await readJson<string[]>(s.user, 'browsers.json')) ?? []
  await saveRun(s, run, 'Start ' + id, {
    ...(plan.browser && {
      'browsers.json': [plan.browser, ...browsers.filter((b) => b !== plan.browser)].slice(0, 20),
    }),
    [id + '/courses.json']: plan.courses,
    [id + '/progress.jsonl']: '',
    ['sets/' + slug(plan.set) + '.courses.json']: plan.courses,
  })
  let job
  try {
    job = await runJob({
      namespace: s.user,
      accessToken: s.token,
      dockerImage: 'ghcr.io/astral-sh/uv:python3.12-bookworm',
      // The same steps as launch_job in starter/train_level.py.
      command: [
        'bash',
        '-c',
        'git clone --depth 1 -b "$WIPEOUT_REF" "$WIPEOUT_REPO" wipeout && cd wipeout && bash starter/setup.sh && ' +
          'source .venv/bin/activate && export MICRODUCK_RL_DIR=$PWD/.pollen/microduck_rl && ' +
          'python starter/wipeout.py train --resume "$RUN_ID" --hub "$RUN_HUB"',
      ],
      environment: {
        WIPEOUT_REPO: REPO,
        WIPEOUT_REF: REF,
        RUN_ID: id,
        RUN_HUB: dataset,
      },
      secrets: { HF_TOKEN: s.token },
      flavor: plan.flavor as Parameters<typeof runJob>[0]['flavor'],
      timeoutSeconds: plan.minutes * 60,
    })
  } catch (error) {
    run.status = 'failed'
    await saveRun(s, run, 'Could not start ' + id)
    throw error
  }
  run.job = {
    id: job.id,
    url: `https://huggingface.co/jobs/${s.user}/${job.id}`,
    flavor: plan.flavor,
  }
  await saveRun(s, run, 'Job for ' + id)
  rememberRuns(dataset)
  return id
}

const isLive = (run: { status: string }) => run.status === 'queued' || run.status === 'running'

/**
 * Marks a run as over when its job is, and says whether it did. A job that is cut off, at its time
 * limit or for running out of memory, never writes its own last status.
 */
export async function endIfDead(s: Session, id: string) {
  const { job } = (await readJson<RunFile>(s.user, id + '/run.json')) ?? {}
  if (!job) return false
  const { status } = await getJob({ namespace: s.user, jobId: job.id, accessToken: s.token })
  const stage = status.stage as string
  if (['RUNNING', 'SCHEDULING', 'UPDATING'].includes(stage)) return false
  // Read after the job ended, so this is the last thing it wrote.
  const run = await readJson<RunFile>(s.user, id + '/run.json')
  if (!run || !isLive(run)) return false
  run.status = stage === 'ERROR' ? 'failed' : 'stopped'
  await saveRun(s, run, 'End ' + id)
  return true
}

async function endDeadRuns(s: Session) {
  const index = await readJson<{ runs: { id: string; status: string }[] }>(s.user, 'index.json')
  for (const run of index?.runs.filter(isLive) ?? []) await endIfDead(s, run.id)
}

/** Cancels a run's job and marks the run stopped. Its checkpoints stay in the dataset. */
export async function stopTraining(s: Session, id: string) {
  const before = await readJson<RunFile>(s.user, id + '/run.json')
  if (!before?.job) throw Error('This run has no Hugging Face job to stop.')
  await cancelJob({
    namespace: s.user,
    jobId: before.job.id,
    accessToken: s.token,
  })
  // The job may have saved a checkpoint while it was being cancelled.
  const run = (await readJson<RunFile>(s.user, id + '/run.json')) ?? before
  run.status = 'stopped'
  await saveRun(s, run, 'Stop ' + id)
}

/** Publishes a run's best checkpoint as a public model the race server can enter; returns its id. */
export async function publishBest(s: Session, id: string) {
  const base = `https://huggingface.co/datasets/${datasetOf(s.user)}/resolve/main/${id}/best/`
  const read = async (file: string) => {
    const response = await fetch(base + file, { cache: 'no-store' })
    if (!response.ok) throw Error('Could not read the best duck of this run.')
    return [file, await response.blob()] as const
  }
  const [, manifest] = await read('manifest.json')
  const { name, wipeout } = JSON.parse(await manifest.text())
  const packs: string[] = wipeout.skills ?? []
  const files = await Promise.all(['duck.onnx', ...packs.map((slot) => slot + '.skill.json')].map(read))
  const run = await readJson<{ config?: { from_duck?: string } }>(s.user, id + '/run.json')
  const from = run?.config?.from_duck?.match(/^([\w-]+\/[\w.-]+)@/)?.[1]
  const repo = s.user + '/' + id
  try {
    await createRepo({
      repo: { type: 'model', name: repo },
      visibility: 'public',
      accessToken: s.token,
    })
  } catch (error) {
    if (!(error instanceof HubApiError && error.statusCode === 409)) throw error
  }
  // The same card as cmd_publish in starter/wipeout.py; the race server looks for the tag.
  const card = `---
tags:
- ${TAG}
- microduck
- onnx
- robotics
library_name: onnx
${from ? `base_model: ${from}\nbase_model_relation: finetune\n` : ''}---

# ${name}

A duck for [MicroDuck Wipeout](https://huggingface.co/spaces/jjwilkin/microduck-wipeout). Senses: ${wipeout.senses.join(', ')}. Drives: ${wipeout.drives}.${from ? ` Remixed from [${from}](https://huggingface.co/${from}).` : ''}
`
  await commit({
    repo: { type: 'model', name: repo },
    accessToken: s.token,
    title: 'Publish duck for MicroDuck Wipeout',
    operations: [['README.md', text(card)] as const, ['manifest.json', manifest] as const, ...files].map(
      ([path, content]) => ({ operation: 'addOrUpdate' as const, path, content }),
    ),
  })
  return repo
}
