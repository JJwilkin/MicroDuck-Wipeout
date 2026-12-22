import type defaults from '../worlds/default/world.json'
import type pool from '../worlds/pool-party/world.json'
import type peak from '../worlds/snow-peak/world.json'
export type World = typeof defaults & { pool?: typeof pool.pool; snow?: typeof peak.snow }
export type Segment = {
  type: Exclude<keyof World['skins'], 'start' | 'finish' | 'deck'> | 'slope' | 'gap' | 'bend'
  length: number
  size?: number
  count?: number
  rate?: number
  surface?: { friction: number }
  walls?: number
}
export type Course = {
  version: 1
  name: string
  title?: string
  kind?: string
  world?: string
  seed: number
  deck: { top_z: number; half_width: number; runup: number; runout: number }
  segments: Segment[]
  water_z: number
  finish_x: number
  time_limit_s: number
}
export type Duck = {
  id: string
  label?: string
  bodies: string[]
  ghost?: boolean
  color?: string
  build?: { body?: string; pilot?: string; skills?: Record<string, string> }
}
export type Event = {
  type: 'start' | 'segment' | 'jump' | 'land' | 'hit' | 'fall' | 'splash' | 'finish' | 'timeout'
  t: number
  duck?: number
  pos?: number[]
  speed?: number
  body?: string
  segment?: number
}
export type Replay = {
  version: 1
  hz: number
  course: Course
  ducks: Duck[]
  obstacles: string[]
  frames: {
    t: number[]
    ducks: number[][][]
    obstacles: number[][]
    skill?: string[][]
    command?: number[][][]
  }
  events: Event[]
  results?: Record<string, unknown>[]
}
export type Frame = { t: number; ducks: number[][]; obstacles: number[]; skill?: string[]; events?: Event[] }
