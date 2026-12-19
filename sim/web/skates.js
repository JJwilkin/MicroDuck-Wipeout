// Skates, as sim/python/duck_rl/skates.py builds them: a blade holder on a 15 mm slide joint
// at each foot, latched up or down by its joint stops, carrying three 12 mm wheels on free
// hinges. The wheels touch the course only through contact pairs whose grip and rolling drag
// depend on the surface, so the duck glides on ice and barely rolls on the deck.

const TRAVEL = 0.015
const WHEEL_RADIUS = 0.012
const WHEEL_X = [-0.012, 0.008, 0.028]
const RAISED_CLEARANCE = 0.003
const SIDES = { left: 'l', right: 'r' }
const WHEELS = Object.values(SIDES).flatMap((s) => WHEEL_X.map((_, k) => `skate_${s}_w${k}_geom`))

function holder(side, pos, quat) {
  const s = SIDES[side], z = WHEEL_RADIUS + RAISED_CLEARANCE
  const wheels = WHEEL_X.map((x, k) =>
    `<body name="skate_${s}_w${k}" pos="${x} 0 ${z}">` +
    // frictionloss="0": Pollen's joint defaults would otherwise hold the wheels still.
    `<joint name="skate_${s}_w${k}_spin" type="hinge" axis="0 1 0" limited="false" damping="2e-6" armature="1e-6" frictionloss="0"/>` +
    `<geom name="skate_${s}_w${k}_geom" type="sphere" size="${WHEEL_RADIUS}" mass="0.004" contype="0" conaffinity="0" group="3"/></body>`,
  ).join('')
  return (
    `<body name="skate_${s}" pos="${pos}" quat="${quat}">` +
    `<joint name="skate_${s}_slide" type="slide" axis="0 0 -1" limited="true" range="0 ${TRAVEL}" solreflimit="0.01 1" damping="1"/>` +
    `<geom name="skate_${s}_holder" type="box" pos="0.008 0 ${z}" size="0.026 0.0015 0.006" mass="0.008" rgba="0.75 0.78 0.82 1" contype="0" conaffinity="0"/>` +
    `${wheels}</body>`
  )
}

/** The duck's robot.xml with a skate holder mounted at each foot site. */
export function skatesRobotXml(robotXml) {
  let xml = robotXml
  for (const side of Object.keys(SIDES)) {
    const site = xml.match(new RegExp(`<site name="${side}_foot" pos="([^"]+)" quat="([^"]+)"[^>]*/>`))
    if (!site) throw Error(`robot.xml has no ${side}_foot site to mount a skate on`)
    xml = xml.replace(site[0], site[0] + holder(side, site[1], site[2]))
  }
  return xml
}

/** Blade grip and rolling drag on a surface of this friction: ice, packed snow, deck. */
function bladeContact(friction) {
  if (friction < 0.3) return [0.8, 0.0001]
  if (friction < 0.7) return [0.6, 0.002]
  return [0.8, 0.01]
}

/** A course scene for a duck on skates: the skates robot, plus a pair per wheel and course geom. */
export function skatesScene(sceneXml) {
  const pairs = []
  for (const [geom] of sceneXml.matchAll(/<geom\b[^>]*>/g)) {
    const name = geom.match(/name="([^"]+)"/)
    if (!name || geom.includes('contype="0"')) continue
    const [grip, drag] = bladeContact(+(geom.match(/friction="([\d.]+)/)?.[1] ?? 1))
    const soft = geom.match(/solref="[^"]+" solimp="[^"]+"/)
    for (const wheel of WHEELS)
      pairs.push(`<pair geom1="${wheel}" geom2="${name[1]}" condim="6" friction="${grip} ${grip} 0.005 ${drag} ${drag}"${soft ? ' ' + soft[0] : ''}/>`)
  }
  return sceneXml
    .replace('<include file="robot.xml"', '<include file="robot_skates.xml"')
    .replace('</mujoco>', `<contact>${pairs.join('')}</contact></mujoco>`)
}

/** Lowers and raises a duck's blades by closing the holders' stops on one end. */
export class Blades {
  constructor(mujoco, model) {
    this.model = model
    this.joints = Object.values(SIDES).map((s) => mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_JOINT.value, `skate_${s}_slide`))
    if (Math.min(...this.joints) < 0) throw Error('this model has no skates')
    this.set(false)
  }

  set(down) {
    this.down = down
    const range = this.model.jnt_range
    for (const j of this.joints) range.set(down ? [TRAVEL, TRAVEL] : [0, 0], 2 * j)
  }
}
