// Colour variants of the Microduck. The palettes are Pollen Robotics' (the four printed robots
// in their simulator's variants.js, Apache-2.0; see render/LICENSES.md), keyed here by the mesh
// names of the model the replays are recorded with.

export interface PlasticSpec {
  /** Linear-space RGB. */
  color: [number, number, number]
  roughness: number
  metalness: number
  /** Fine FDM layer lines in the normal, for printed shells. */
  printed?: boolean
  clearcoat?: number
}

const printed = (color: [number, number, number], roughness: number): PlasticSpec => ({ color, roughness, metalness: 0, printed: true })

const AMBER_YELLOW = printed([1.0, 0.413, 0.007], 0.5)
const BRIGHT_ORANGE = printed([1.0, 0.144, 0.008], 0.55)
const CLEAN_YELLOW = printed([1.0, 0.608, 0.021], 0.5)
const CREAM = printed([0.888, 0.86, 0.798], 0.5)
const WARM_GRAY = printed([0.328, 0.312, 0.283], 0.5)
const CHARCOAL = printed([0.028, 0.028, 0.033], 0.55)
const CHARCOAL_BODY = printed([0.017, 0.017, 0.019], 0.55)
const PURPLE_RING = printed([0.443, 0.308, 0.663], 0.5)
const PURPLE_SOLE = printed([0.221, 0.134, 0.465], 0.6)
const LAVENDER_SHELL = printed([0.462, 0.367, 0.688], 0.5)
const SOFT_PURPLE = printed([0.36, 0.23, 0.48], 0.6)
const PALE_BLUE = printed([0.441, 0.613, 0.723], 0.5)
const DARK: PlasticSpec = { color: [0.012, 0.012, 0.014], roughness: 0.55, metalness: 0.3 }
const GRAY: PlasticSpec = { color: [0.256, 0.256, 0.279], roughness: 0.5, metalness: 0.35 }
const STEEL: PlasticSpec = { color: [0.55, 0.57, 0.6], roughness: 0.3, metalness: 0.9 }
const LENS: PlasticSpec = { color: [0.01, 0.012, 0.02], roughness: 0.05, metalness: 0, clearcoat: 1 }

export type Slot =
  | 'headDome' | 'facePlate' | 'trim' | 'beakUpper' | 'beakLower' | 'tongue' | 'eyeRing' | 'lens'
  | 'bodyShell' | 'sideShells' | 'legShells' | 'feet' | 'soles' | 'hips'
  | 'mechDark' | 'mechGray' | 'steel'

export type Variant = Record<Slot, PlasticSpec>

const MECHANICS = { lens: LENS, hips: GRAY, mechDark: DARK, mechGray: GRAY, steel: STEEL }

export const VARIANTS: Record<string, Variant> = {
  classic: {
    ...MECHANICS, headDome: CREAM, facePlate: WARM_GRAY, trim: BRIGHT_ORANGE, beakUpper: AMBER_YELLOW,
    beakLower: BRIGHT_ORANGE, tongue: AMBER_YELLOW, eyeRing: AMBER_YELLOW, bodyShell: CREAM,
    sideShells: CREAM, legShells: CREAM, feet: BRIGHT_ORANGE, soles: CLEAN_YELLOW,
  },
  charcoal: {
    ...MECHANICS, headDome: CHARCOAL, facePlate: WARM_GRAY, trim: CLEAN_YELLOW, beakUpper: SOFT_PURPLE,
    beakLower: CLEAN_YELLOW, tongue: SOFT_PURPLE, eyeRing: PURPLE_RING, bodyShell: CHARCOAL_BODY,
    sideShells: CHARCOAL_BODY, legShells: CHARCOAL_BODY, feet: CLEAN_YELLOW, soles: PURPLE_SOLE,
  },
  purple: {
    ...MECHANICS, headDome: LAVENDER_SHELL, facePlate: WARM_GRAY, trim: CLEAN_YELLOW, beakUpper: SOFT_PURPLE,
    beakLower: CLEAN_YELLOW, tongue: SOFT_PURPLE, eyeRing: PALE_BLUE, bodyShell: LAVENDER_SHELL,
    sideShells: LAVENDER_SHELL, legShells: LAVENDER_SHELL, feet: CLEAN_YELLOW, soles: PURPLE_SOLE,
  },
  blue: {
    ...MECHANICS, headDome: PALE_BLUE, facePlate: WARM_GRAY, trim: BRIGHT_ORANGE, beakUpper: AMBER_YELLOW,
    beakLower: BRIGHT_ORANGE, tongue: AMBER_YELLOW, eyeRing: AMBER_YELLOW, bodyShell: PALE_BLUE,
    sideShells: PALE_BLUE, legShells: PALE_BLUE, feet: BRIGHT_ORANGE, soles: CLEAN_YELLOW,
  },
}

/** Replay colour names (`ducks[].color`) to variants. Unknown names fall back to classic. */
const REPLAY_COLORS: Record<string, string> = { yellow: 'classic', gray: 'charcoal', grey: 'charcoal' }

export function variantFor(color: string | undefined): Variant {
  const name = color ?? 'classic'
  return VARIANTS[REPLAY_COLORS[name] ?? name] ?? VARIANTS.classic
}

const MESH_SLOTS: Record<string, Slot> = {
  'top_head_shell.stl': 'headDome',
  'bottom_head_shell.stl': 'trim',
  'face_part.stl': 'facePlate',
  'eye.stl': 'eyeRing',
  'flash_lens.stl': 'lens',
  'soft_mouth_top.stl': 'beakUpper',
  'jaw.stl': 'beakLower',
  'jaw_soft.stl': 'tongue',
  'trunk_base.stl': 'bodyShell',
  'left_shell.stl': 'sideShells',
  'right_shell.stl': 'sideShells',
  'upper_leg_left.stl': 'legShells',
  'upper_leg_right.stl': 'legShells',
  'hip_l.stl': 'hips',
  'foot_left.stl': 'feet',
  'foot_right.stl': 'feet',
  'ankle_left.stl': 'feet',
  'ankle_right.stl': 'feet',
  'sole_left__insert_molding.stl': 'soles',
  'sole_right__insert_molding.stl': 'soles',
  'xl330_pg.stl': 'mechDark',
  'xl330_mg.stl': 'mechDark',
  'yaw2roll.stl': 'mechDark',
  'np_f550_f570_3200mah.stl': 'mechDark',
  'prt0001.stl': 'mechDark',
  'cable_guide.stl': 'mechDark',
  'yaw_bearing_surface.stl': 'mechDark',
  'th_6p_l5_8_w5_8_p2_00_ls4_5_tl.stl': 'mechDark',
  'shaft_sleeve.stl': 'mechDark',
  '22x16x4_bearing__configuration__22x16x4_sealed.stl': 'steel',
  'bearing_f6700.stl': 'steel',
}

/** Material slot of a mesh; small unnamed hardware is gray mechanics. */
export function slotFor(mesh: string): Slot {
  return MESH_SLOTS[mesh] ?? 'mechGray'
}
