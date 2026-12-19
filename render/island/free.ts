import * as T from 'three/webgpu'

// Keep the spectator upright. Drag changes only the view, and movement is independent of the duck.
export function freeCamera(camera: T.PerspectiveCamera, canvas: HTMLCanvasElement, active: () => boolean) {
  const keys = new Set<string>()
  const speed = new T.Vector3(),
    motion = new T.Vector3()
  const stick = document.getElementById('stick')!
  const axes = new T.Vector2()
  let dragging: number | undefined,
    x = 0,
    y = 0
  camera.rotation.order = 'YXZ'
  function release() {
    keys.clear()
    axes.set(0, 0)
    speed.setScalar(0)
    dragging = undefined
    stick.firstElementChild!.removeAttribute('style')
  }
  window.addEventListener('blur', release)
  window.addEventListener('keydown', (e) => {
    if (!active() || e.altKey || e.metaKey || e.ctrlKey) return
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'].includes(e.code))
      keys.add(e.code)
  })
  window.addEventListener('keyup', (e) => keys.delete(e.code))
  canvas.addEventListener('pointerdown', (e) => {
    if (!active() || dragging !== undefined) return
    canvas.setPointerCapture(e.pointerId)
    dragging = e.pointerId
    x = e.clientX
    y = e.clientY
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!active() || e.pointerId !== dragging) return
    const sensitivity = 3 / Math.min(canvas.clientWidth, canvas.clientHeight)
    camera.rotation.y -= (e.clientX - x) * sensitivity
    camera.rotation.x = T.MathUtils.clamp(camera.rotation.x - (e.clientY - y) * sensitivity, -1.52, 1.52)
    x = e.clientX
    y = e.clientY
  })
  canvas.addEventListener('lostpointercapture', (e) => {
    if (e.pointerId === dragging) dragging = undefined
  })
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!active()) return
      e.preventDefault()
      camera.translateZ(T.MathUtils.clamp(e.deltaY * 0.004, -0.65, 0.65))
    },
    { passive: false },
  )
  function slide(e: PointerEvent) {
    if (!stick.hasPointerCapture(e.pointerId)) return
    const r = stick.getBoundingClientRect()
    axes
      .set(e.clientX - r.x - r.width / 2, e.clientY - r.y - r.height / 2)
      .divideScalar(r.width * 0.33)
      .clampLength(0, 1)
    ;(stick.firstElementChild as HTMLElement).style.transform =
      'translate(' + axes.x * 28 + 'px,' + axes.y * 28 + 'px)'
  }
  stick.onpointerdown = (e) => {
    stick.setPointerCapture(e.pointerId)
    slide(e)
  }
  stick.onpointermove = slide
  stick.onlostpointercapture = () => {
    axes.set(0, 0)
    stick.firstElementChild!.removeAttribute('style')
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-lift]')) {
    const code = button.dataset.lift!
    button.onpointerdown = (e) => {
      button.setPointerCapture(e.pointerId)
      keys.add(code)
    }
    button.onlostpointercapture = () => keys.delete(code)
  }
  const held = (code: string) => Number(keys.has('Key' + code))
  return {
    release,
    update(dt: number, center: T.Vector3) {
      motion
        .set(held('D') - held('A') + axes.x, 0, held('S') - held('W') + axes.y)
        .applyQuaternion(camera.quaternion)
      motion.y += held('E') - held('Q')
      motion.clampLength(0, 1).multiplyScalar(keys.has('ShiftLeft') || keys.has('ShiftRight') ? 5 : 1.65)
      speed.lerp(motion, 1 - Math.exp(-dt * 13))
      const p = camera.position.addScaledVector(speed, dt)
      p.x = T.MathUtils.clamp(p.x, center.x - 12, center.x + 12)
      p.z = T.MathUtils.clamp(p.z, center.z - 11, center.z + 20)
      p.y = T.MathUtils.clamp(p.y, 0.12, 22)
    },
  }
}
