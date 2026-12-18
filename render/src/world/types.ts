// The world pack: everything a theme may change. A world changes how a course looks and
// sounds; no field here can move, resize or re-time anything the physics knows about.
// `world.schema.json` (next to package.json) is the JSON Schema for this file's WorldPack.

export interface MaterialDef {
  color: string
  roughness?: number
  metalness?: number
  clearcoat?: number
  /** Soft cloth-like edge glow, for vinyl and foam. 0 to 1. */
  sheen?: number
  sheen_color?: string
  /** Albedo texture, projected in metres (no UVs needed). */
  map?: string
  /** Height texture for fine surface relief. */
  bump_map?: string
  bump_scale?: number
  /** Edge length of one texture tile, metres. */
  tile_m?: number
  opacity?: number
  emissive?: string
}

/** A material name from `materials`, or a list cycled per step, pad or block. */
export type MaterialRef = string
export type MaterialCycle = string | string[]

export interface ModelRef {
  /** Path to a .glb inside the pack. glTF axes (y up), metres. */
  model: string
}

export interface SkyDef {
  zenith: string
  horizon: string
  /** Colour of the lower hemisphere, seen only in reflections and under the horizon. */
  ground: string
  sun: { azimuth_deg: number; elevation_deg: number; color: string; intensity: number }
  /** Strength of sky light on shaded surfaces. */
  ambient: number
  /** Distance haze: colour and the distance at which it reaches about 63 %. */
  haze?: { color: string; distance_m: number }
  clouds?: number
}

export interface WaterDef {
  shallow: string
  deep: string
  /** Material of the pool floor, or omit for open water with no visible floor. */
  floor?: MaterialRef
  depth_m?: number
  /** Wave height in metres at the surface (visual only; the duck never touches water). */
  wave_m?: number
  /** 0 to 1. */
  caustics?: number
  foam?: number
  /** Planar reflection of the course in the surface. Off on the low preset. */
  reflection?: boolean
  foam_color?: string
  /** A walled pool around the course. Without it the water runs to the horizon. */
  pool?: { half_width_m: number; margin_x_m: number; coping: MaterialRef; surround: MaterialRef; wall?: MaterialRef }
}

export interface DeckDef {
  top: MaterialRef
  side: MaterialRef
  /** Stripe along both edges of every walkable surface. */
  edge?: MaterialRef
  /** Lane arrows and distance marks. */
  marks?: MaterialRef
  /** Corner rounding of deck blocks, metres. Kept small so skins still match collisions. */
  bevel_m?: number
}

export interface SegmentSkins {
  flat?: { top?: MaterialRef }
  steps: { treads: MaterialCycle; nosing?: MaterialRef }
  ramp: { slope: MaterialRef; top: MaterialRef; grip?: MaterialRef }
  rubble: { blocks: MaterialCycle }
  slick: { top: MaterialRef; streaks?: MaterialRef }
  bouncy: { pads: MaterialCycle; rings?: MaterialRef }
  beam: { top?: MaterialRef; side?: MaterialRef }
  sweeper: {
    high: MaterialRef | ModelRef
    low: MaterialRef | ModelRef
    post: MaterialRef
    cap?: MaterialRef
    bands?: MaterialRef
  }
  swing_ball: { ball: MaterialRef | ModelRef; frame: MaterialRef; beam?: MaterialRef; rope: MaterialRef }
  turntable: { top: MaterialRef; side: MaterialRef; marks?: MaterialRef; hub?: MaterialRef }
  pusher: { paddle: MaterialRef | ModelRef; housing: MaterialRef; rod: MaterialRef }
}

export interface GateDef {
  line: MaterialRef
  /** Arch or gantry model. Its local origin sits on the deck centre line at the gate's x. */
  model?: string
}

export interface SetPiece {
  model: string
  /** One placement: x from the named anchor, y from the centre line, z from the water. */
  at?: { anchor: 'start' | 'finish' | 'middle'; x: number; y: number; z?: number; yaw_deg?: number; scale?: number }
  /** Repeat down the course on one or both sides. */
  along?: {
    y: number
    every_m: number
    sides?: 'both' | 'left' | 'right'
    offset_m?: number
    z?: number
    yaw_deg?: number
    scale?: number
    /** Seeded scatter of position (metres), heading (degrees) and scale (fraction). */
    jitter?: { x?: number; y?: number; yaw_deg?: number; scale?: number }
  }
  /** Bobs on the water. */
  floats?: boolean
  /** Recolours the model's material named `tint` per copy, cycling through these. */
  tints?: string[]
}

export interface EffectsDef {
  splash?: { color: string; foam: string }
  hit?: { colors: string[] }
  finish?: { colors: string[] }
  land?: { color: string }
}

export interface AudioDef {
  ambience?: string
  events?: Partial<Record<'start' | 'jump' | 'land' | 'hit' | 'fall' | 'splash' | 'finish' | 'timeout', string[]>>
}

export interface WorldPack {
  version: 1
  name: string
  title: string
  description: string
  sky: SkyDef
  exposure?: number
  materials: Record<string, MaterialDef>
  water: WaterDef
  deck: DeckDef
  start: GateDef
  finish: GateDef
  segments: SegmentSkins
  set?: SetPiece[]
  effects?: EffectsDef
  audio?: AudioDef
}
