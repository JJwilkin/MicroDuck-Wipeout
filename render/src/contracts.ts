// Types for the two platform contracts (contracts/*.schema.json, version 1) and the world
// pack. The schemas are the authority; these mirror them for the renderer.

export type SegmentType =
  | 'flat' | 'steps' | 'ramp' | 'rubble' | 'slick' | 'bouncy' | 'beam'
  | 'sweeper' | 'swing_ball' | 'turntable' | 'pusher'

export interface Segment {
  type: SegmentType
  length: number
  size?: number
  count?: number
  rate?: number
}

export interface CourseSpec {
  version: 1
  name: string
  kind?: string
  difficulty?: number
  seed: number
  deck: { top_z: number; half_width: number; runup: number; runout: number }
  water_z: number
  segments: Segment[]
  finish_x: number
  time_limit_s: number
}

export interface ReplayDuck {
  id: string
  label?: string
  color?: string
  ghost?: boolean
  build?: { body?: string; skills?: Record<string, string>; pilot?: string }
  bodies: string[]
}

export type ReplayEventType =
  | 'start' | 'segment' | 'jump' | 'land' | 'hit' | 'fall' | 'splash' | 'finish' | 'timeout'

export interface ReplayEvent {
  t: number
  type: ReplayEventType
  duck?: number
  pos?: [number, number, number]
  speed?: number
  body?: string
  segment?: number
}

export interface ReplayFrames {
  t: number[]
  /** [duck][frame] -> 7 numbers per body: x, y, z, qw, qx, qy, qz. */
  ducks: number[][][]
  /** [frame] -> 7 numbers per obstacle body. */
  obstacles: number[][]
  skill?: string[][]
  command?: number[][][]
}

export interface Replay {
  version: 1
  id?: string
  sim?: string
  seed?: number
  verified?: boolean
  hz: number
  course: CourseSpec
  ducks: ReplayDuck[]
  obstacles: string[]
  frames: ReplayFrames
  events: ReplayEvent[]
  results?: Record<string, unknown>[]
}

/** One frame of live play, in the same layout as a column of `Replay.frames`. */
export interface LiveFrame {
  t: number
  ducks: number[][]
  obstacles: number[]
  skill?: string[]
  events?: ReplayEvent[]
}
