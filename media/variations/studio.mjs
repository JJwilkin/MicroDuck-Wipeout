// Runs in Chromium. One renderer per simultaneous viewpoint, one shared 30 Hz edit clock.
export async function setup({ id, length, root }) {
  const { createRenderer, trackingPoint } = await import('/renderer.ts')
  const { mix } = await import('/sound.ts')
  const { default: pool } = await import('/@fs' + root + '/worlds/pool-party/world.json')
  const { default: snow } = await import('/@fs' + root + '/worlds/snow-peak/world.json')
  const n = Number(id.slice(1, 3)),
    vertical = n === 10,
    W = vertical ? 1080 : 1920,
    H = vertical ? 1920 : 1080
  const navy = '#092e49',
    paper = '#fffdf5',
    gold = '#ffda50',
    green = '#71f3bd',
    coral = '#ff927b',
    sky = '#abeafa'
  const files = new Set()
  async function data(file) {
    files.add(file)
    const res = await fetch('/@fs' + root + '/astra/fixtures/training/' + file)
    if (!res.ok) throw Error(file)
    return res
  }
  const rows = (await (await data('skate-walker/progress.jsonl')).text())
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  const rounds = rows.map((r) => r.steps)
  const ice = (r) => 'skate-walker/glacier-slide-r' + String(r).padStart(3, '0')
  const levels = [
    'drill-turntable-d1',
    'drill-steps-d1',
    'drill-sweeper-d3',
    'drill-swing_ball-d2',
    'course-d1-s100',
    'drill-pusher-d3',
    'hill-gap',
    'ice-slide',
  ]
  const titles = [
    'Spin Pier',
    'Coral Steps',
    'The Sweeper',
    'Pendulum Point',
    'Spring Run',
    'Paddle Alley',
    'Hilltop Leap',
    'Glacier Slide',
  ]
  const island = (i, c) => 'island-skater/' + levels[i] + '-c' + c
  const courseNames = (c) => levels.map((_, i) => island(i, c))
  const reel = [
    island(3, '00'),
    ice(0),
    'skate-walker/frozen-chute-r000',
    'long-jump/hilltop-leap-v4-c0',
    ice(50),
    ice(400),
  ]
  const needed = {
    1: [0, 250, 499].map(ice),
    3: rounds.slice(0, 9).map(ice),
    4: reel,
    6: [...courseNames('00'), ...courseNames('11')],
    7: [island(2, '00'), island(2, '11')],
    9: rounds.slice(0, 9).concat(499).map(ice),
    10: [0, 250, 499].map(ice),
  }
  const all = new Map()
  for (const name of needed[n] || rounds.map(ice)) {
    const run = await (await data(name + '.replay.json')).json()
    // This presentation pack changes scenery only. Preserve every replay frame and event.
    if (run.course.name === 'ice-slide')
      run.course = { ...run.course, world: 'snow-peak', title: 'Glacier Slide' }
    const result = run.results[0]
    const event = run.events.find(
      (e) =>
        e.type ===
        { fell: 'fall', splashed: 'splash', timed_out: 'timeout', finished: 'finish' }[result.outcome],
    )
    if ((!event && !Number.isFinite(result.duration_s)) || run.events.find((e) => e.type === 'start').t !== 0)
      throw Error('Unexpected clock or result: ' + name)
    if (run.course.name === 'hill-gap' && result.finished) throw Error('Never show a Hilltop Leap clear')
    all.set(name, { run, result, end: event?.t ?? result.duration_s })
  }
  const g = (r) => all.get(ice(r))
  const stamps = { fell: 'Fell', timed_out: 'Timed out', splashed: 'Splashed', finished: 'Finished' }
  const colors = [
    '#79c4ff',
    '#429aff',
    '#537fff',
    '#6a69ec',
    '#9e77ff',
    '#c77bdd',
    '#ef77b8',
    '#ff738a',
    '#ff784f',
    '#ff982c',
    '#ffcc27',
  ]
  const font = new FontFace('Lilita', 'url(/design/lilita-one.woff2)')
  document.fonts.add(await font.load())
  const logo = new Image()
  logo.src = '/design/pilot-0.webp'
  await logo.decode()
  const surface = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h })
  const frame = surface(W, H),
    ctx = frame.getContext('2d')
  function box(x, y, w, h, color, r = 0) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    ctx.fill()
  }
  function text(s, x, y, size, color = paper, align = 'center', max = W - 64) {
    ctx.font = size + 'px Lilita'
    ctx.textBaseline = 'middle'
    ctx.textAlign = align
    ctx.fillStyle = color
    ctx.fillText(s, x, y, max)
  }
  function chip(s, x, y, size = 55, fg = paper, bg = navy) {
    ctx.font = size + 'px Lilita'
    const w = Math.min(W - 46, ctx.measureText(s).width + size * 0.95)
    box(x - w / 2, y - size * 0.81, w, size * 1.55, bg, size * 0.35)
    text(s, x, y, size, fg, 'center', w - size * 0.65)
  }
  function line(x, y, X, Y, color, width = 6) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(X, Y)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  function arrow(x, y, X, Y, color) {
    const a = Math.atan2(Y - y, X - x)
    line(x, y, X, Y, color, 11)
    for (const d of [-0.6, 0.6]) line(X, Y, X - 36 * Math.cos(a + d), Y - 36 * Math.sin(a + d), color, 11)
  }
  function card() {
    box(0, 0, W, H, navy)
    const y = H / 2
    ctx.drawImage(logo, W / 2 - 108, y - 452, 216, 250)
    text('MICRODUCK', W / 2, y - 126, 132)
    text('WIPEOUT', W / 2, y + 19, 187, gold)
    text('Train your duck', W / 2, y + 173, 68)
    text('huggingface.co/spaces/jjwilkin/microduck-wipeout', W / 2, y + 294, 49, gold)
    text('Robot: Pollen Robotics Microduck', W / 2, y + 388, 40, sky)
  }
  const pcm = new Int16Array((length + 2.5) * 48000)
  let index = 0
  async function sound(r, t, gain = 1, rate = 1) {
    if (!gain || !rate || t >= r.run.frames.t.at(-1)) return
    const track = (r.track ??= await mix(r.run, r.run.course.world === 'snow-peak' ? snow : pool))
    for (let c = 0; c < 2; c++) {
      const src = track.getChannelData(c)
      for (let i = 0; i < 800; i++) {
        const j = index * 1600 + i * 2 + c
        const sample = src[Math.floor(t * 24000 + i * rate)] || 0
        pcm[j] = Math.max(-32000, Math.min(32000, pcm[j] + Math.round(sample * gain * 29800)))
      }
    }
  }
  window.audio = () => {
    const bytes = new Uint8Array(pcm.buffer)
    let s = ''
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768))
    return btoa(s)
  }
  const slots = []
  const best = n === 2 ? rounds.reduce((a, b) => (g(a).result.points >= g(b).result.points ? a : b)) : null
  const full = [0, 0, W, H]
  async function draw(r, t, { slot = 0, rect = full, cam = 'side', gain = 1, rate = 1 } = {}) {
    const [x, y, w, h] = rect
    if (!slots[slot]) {
      const canvas = surface(w, h)
      canvas.style.cssText = 'position:fixed;left:-4000px;width:' + w + 'px;height:' + h + 'px'
      document.body.append(canvas)
      slots[slot] = { canvas, app: await createRenderer(canvas, { world: pool }) }
    }
    const s = slots[slot],
      app = s.app
    if (s.current !== r) {
      s.current = r
      if (n === 2) {
        const ordered = [best, ...rounds.filter((a) => a !== best)]
        app.load(
          ordered.map((a) => ({
            ...g(a).run,
            ducks: g(a).run.ducks.map((d) => ({ ...d, ghost: a !== best })),
          })),
        )
        for (const [i, a] of ordered.entries()) {
          const color = colors[rounds.indexOf(a)]
          for (const mesh of app.bodies[i]) {
            if (!mesh.geometry.getAttribute('_slot')) continue
            const mat = mesh.material
            if (a !== best) {
              mat.vertexColors = false
              mat.color.set(color)
              mat.opacity = 0.22
            } else {
              const slots = mesh.geometry.getAttribute('_slot'),
                attrs = mesh.geometry.getAttribute('color')
              const tint = mat.color.clone().set(color)
              for (let j = 0; j < slots.count; j++)
                if ([0, 8, 9, 10].includes(slots.getX(j))) attrs.setXYZ(j, tint.r, tint.g, tint.b)
              attrs.needsUpdate = true
            }
          }
        }
      } else app.load([r.run])
      s.cam = null
    }
    const mode = typeof cam === 'string' ? cam : 'orbit'
    if (s.cam !== mode) {
      app.setCamera(mode)
      s.cam = mode
    }
    if (mode === 'orbit') {
      const [target, offset] = cam(t, r)
      app.orbit.target.copy(target)
      app.camera.position.copy(target).add(offset)
      app.orbit.update()
    }
    app.seek(t)
    ctx.drawImage(s.canvas, x, y, w, h)
    await sound(r, t, gain, rate)
    return app
  }
  const vec = (...a) => slots[0].app.camera.position.clone().set(...a)
  const follow = (dx, dy, dz) => (t, r) => [trackingPoint(r.run, t, 0), vec(dx, dy, dz)]
  const fixed = (x, y, z, dx, dy, dz) => () => [vec(x, y, z), vec(dx, dy, dz)]
  const time = (t) => t.toFixed(2) + ' s'
  function outcome(r, t, x, y, size = 55) {
    if (t >= r.end) chip(stamps[r.result.outcome], x, y, size, navy, r.result.finished ? green : coral)
  }
  function legend(y, active = -1) {
    const w = 149
    text('Round', 119, y, 42, sky)
    rounds.forEach((a, i) => {
      const x = 281 + i * w
      box(x - 62, y - 34, 124, 65, colors[i], 16)
      if (i === active) {
        ctx.lineWidth = 6
        ctx.strokeStyle = paper
        ctx.stroke()
      }
      text(a, x, y, 42, navy)
    })
  }
  const shots = {
    async 1(t) {
      const clock = t < 11 ? t + 1.5 : t - 11 + g(250).end - 1
      for (const [i, a] of [0, 250, 499].entries()) {
        const r = g(a),
          x = i * 640
        await draw(r, clock, {
          slot: i,
          rect: [x + 5, 148, 630, 932],
          cam: follow(-0.35, 0.32, 0.735),
          gain: 0.5,
        })
        chip(a ? 'Round ' + a : 'Start', x + 320, 222, 58, navy, paper)
        outcome(r, clock, x + 320, 950, 63)
      }
      text('Glacier Slide', 55, 79, 79, paper, 'left')
      text(t < 11 ? 'Shared clock' : 'Later on the same clock', 1450, 80, 46, sky, 'right')
      text(time(clock), 1860, 80, 67, gold, 'right')
    },
    async 2(t) {
      const bunch = (u, r) => {
        const x = trackingPoint(r.run, u, 0).x
        const tail = trackingPoint(g(250).run, u, 0).x
        const spread = Math.abs(x - tail)
        return [vec((x + tail) / 2, 0.24, 0), vec(-0.12, 0.43 + spread * 0.28, 0.93 + spread * 0.63)]
      }
      await draw(g(best), t, { cam: bunch })
      box(0, 0, W, 123, navy)
      box(0, 960, W, 120, navy)
      text('Eleven checkpoints', 56, 65, 75, paper, 'left')
      text(
        'Solid duck   /   Round ' + best + '   /   ' + g(best).result.points + ' pts',
        1860,
        66,
        49,
        gold,
        'right',
      )
      legend(1020, rounds.indexOf(best))
    },
    async 3(t) {
      const at = g(0).end,
        first = rounds.findIndex((a) => g(a)?.result.finished)
      const start = 3.5,
        hold = (first + 1) * 0.41
      const dt = t - (at - start)
      const i = dt < 0 ? 0 : Math.min(first, Math.floor(dt / 0.41))
      const clock = dt < 0 ? t + start : at + Math.max(0, dt - hold)
      const r = g(rounds[i])
      await draw(r, clock, { cam: follow(-0.13, 0.25, 0.76), rate: dt >= 0 && dt < hold ? 0 : 1 })
      chip(
        'Round ' + rounds[i] + (dt >= 0 && i < first ? '   /   ' + stamps[r.result.outcome] : ''),
        960,
        100,
        76,
        gold,
      )
      box(0, 868, W, 212, navy)
      text(
        dt >= 0 && dt < hold ? 'Clock held at ' + time(at) : 'Glacier Slide   /   ' + time(clock),
        960,
        922,
        50,
      )
      legend(1011, i)
      outcome(r, clock, 960, 773)
    },

    async 4(t) {
      const i = Math.min(5, Math.floor(t / 2))
      const r = all.get(reel[i])
      const u = t - i * 2
      // Start at full speed, then linger on the impact. Keep the last captured pose when a recording ends.
      const slow = i !== 5 && u >= 0.78
      const clock = i === 5 ? r.end - 2.73 + u : r.end - 1.05 + (slow ? 0.78 + (u - 0.78) * 0.45 : u)
      await draw(r, clock, {
        cam: i === 0 || i === 2 || i === 3 ? 'side' : follow(-0.21, 0.235, 0.73),
        rate: slow ? 0.45 : 1,
      })
      const level = [
        'Pendulum Point',
        'Glacier Slide',
        'Frozen Chute',
        'Hilltop Leap',
        'Glacier Slide',
        'Glacier Slide',
      ][i]
      chip(level, 960, 99, 58)
      if (i === 5) {
        chip('Round ' + rounds.find((a) => g(a)?.result.finished), 960, 206, 45, navy, green)
        if (clock < r.end) chip('…then it learned', 960, 938, 79, gold)
        else outcome(r, clock, 960, 924, 80)
      } else {
        chip(
          (clock >= r.end
            ? ['Bonk', 'Slip', 'Tumble', 'Splash', 'Timeout']
            : ['Pendulum', 'Ice', 'Chute', 'Gap', 'Stall'])[i],
          960,
          932,
          88,
          gold,
        )
        if (slow) chip('Slow motion', 1723, 93, 40, navy, paper)
      }
    },
    async 5(t) {
      const u = Math.min(rows.length - 1, t / 1.13)
      const i = Math.round(u)
      await draw(g(rounds[i]), t, { rect: [0, 0, W, 704], cam: follow(-0.22, 0.24, 0.77) })
      chip('Round ' + rounds[i], 960, 93, 67)
      box(0, 704, W, 376, navy)
      text('Mean points', 63, 797, 63, paper, 'left')
      text('3 ice courses', 65, 863, 46, sky, 'left')
      text(rows[i].mean_points.toFixed(2), 64, 972, 88, gold, 'left')
      const x = (j) => 501 + j * 132,
        y = (j) => 966 - (rows[j].mean_points - 55) * 2.23
      for (const score of [60, 100, 140]) {
        const h = 966 - (score - 55) * 2.23
        line(488, h, 1856, h, '#34647c', 3)
        text(score, 462, h, 33, sky, 'right')
      }
      for (let j = 0; j < rows.length; j++) {
        if (j) line(x(j - 1), y(j - 1), x(j), y(j), j <= i ? green : '#50758a', 8)
        text(rounds[j], x(j), 1025, 38, i === j ? gold : sky)
      }
      line(x(i), 735, x(i), 989, gold, 4)
      rows.forEach((_, j) => {
        const d = j === i ? 34 : 18
        box(x(j) - d / 2, y(j) - d / 2, d, d, j === i ? gold : j < i ? paper : '#86b1c6', d / 2)
      })
    },
    async 6(t) {
      const heat = t >= 7.5 ? 1 : 0,
        local = t - heat * 7.5
      const sets = ['00', '11'].map((c) => courseNames(c).map((key) => all.get(key)))
      const totals = sets.map((set) => set.filter((r) => r.result.finished).length)
      let wins = 0
      for (const [j, r] of sets[heat].entries()) {
        const x = (j % 4) * 474 + 18,
          y = Math.floor(j / 4) * 413 + 162
        // Excerpts at 1x, staggered so that each verdict arrives on its own event.
        const clock = Math.max(0, r.end - 3.8 - j * 0.37) + local
        const done = clock >= r.end
        const fill = done ? (r.result.finished ? green : coral) : '#204e69'
        if (done && r.result.finished) wins++

        ctx.save()
        if (heat && local < 0.37) {
          const mid = y + 196
          ctx.translate(0, mid)
          ctx.scale(1, Math.sin(((local / 0.37) * Math.PI) / 2))
          ctx.translate(0, -mid)
        }
        box(x, y, 462, 400, fill, 17)
        await draw(r, clock, { slot: j, rect: [x + 7, y + 58, 448, 280], gain: 0.22 })
        text(titles[j], x + 231, y + 31, 42, done ? navy : paper)
        text(done ? stamps[r.result.outcome] : 'Racing', x + 231, y + 371, 40, done ? navy : sky)
        ctx.restore()
      }
      text('Island Skater', 43, 77, 79, paper, 'left')
      chip('Checkpoint ' + (heat ? '11' : '00'), 960, 79, 59, navy, gold)
      text(
        (heat && local >= 3.8 + 7 * 0.37 ? totals[0] + '/8   →   ' : 'Finished   ') + wins + '/8',
        1870,
        81,
        72,
        green,
        'right',
      )
      text('Closing seconds of each run', 960, 1030, 42, sky)
    },
    async 7(t) {
      const left = all.get(island(2, '00')),
        right = all.get(island(2, '11'))
      const edge =
        W *
        (0.5 +
          0.32 *
            Math.cos((t * Math.PI) / 3) *
            (t > 4 && t < 8 ? 0.55 + 0.45 * Math.cos(((t - 4) * Math.PI) / 2) : 1))
      const cam = fixed(0.69, 0.14, 0, 0, 0.53, 1.23)
      await draw(left, t, { cam, gain: 0.62 })
      ctx.save()
      ctx.beginPath()
      ctx.rect(edge, 0, W - edge, H)
      ctx.clip()
      await draw(right, t, { slot: 1, cam, gain: 0.62 })
      ctx.restore()
      line(edge, 0, edge, H, navy, 13)
      line(edge, 0, edge, H, paper, 6)
      chip('‹  ›', edge, 790, 58, navy, paper)
      box(0, 0, W, 124, navy)
      text('Before   /   00', 59, 65, 56, coral, 'left')
      text('The Sweeper', 960, 63, 72)
      text('After   /   11', 1855, 65, 56, green, 'right')
      outcome(left, t, 270, 965)
      outcome(right, t, 1650, 965)
      chip(time(t), 960, 968, 47)
    },

    async 8(t) {
      if (t >= 11.5) {
        const clock = g(499).end - 1.95 + t - 11.5
        await draw(g(499), clock, { cam: follow(0.23, 0.2, 0.61) })
        chip('Round 499', 960, 108, 65, gold)
        outcome(g(499), clock, 960, 935)
        return
      }
      // Use the renderer's camera to project the exact trunk positions. The leading
      // duck stays on replay time; the eleven strokes are revealed oldest first.
      const cam = fixed(1.44, 0.12, 0, 0, 2.53, 0.001)
      const app = await draw(g(499), t, { cam })
      const tip = vec(0, 0, 0)
      ctx.save()
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      const active = Math.min(10, Math.floor(t / 0.92))
      for (let j = 0; j <= active; j++) {
        const { run, end } = g(rounds[j])
        const frames = run.frames
        const k = run.ducks[0].bodies.indexOf('trunk_base') * 7
        const count = frames.t.findIndex((time) => time >= end)
        const last = Math.floor(count * Math.min(1, (t - j * 0.92) / 1.55))
        ctx.beginPath()
        for (let i = 0; i <= last; i++) {
          const p = frames.ducks[0][i]
          tip.set(p[k], p[k + 2], -p[k + 1]).project(app.camera)
          ctx.lineTo(((tip.x + 1) * W) / 2, ((1 - tip.y) * H) / 2)
        }
        const x = ((tip.x + 1) * W) / 2,
          y = ((1 - tip.y) * H) / 2
        ctx.lineWidth = 11
        ctx.strokeStyle = navy
        ctx.stroke()
        ctx.strokeStyle = ctx.shadowColor = colors[j]
        ctx.shadowBlur = 17
        ctx.lineWidth = 6
        ctx.stroke()
        box(x - 11, y - 11, 22, 22, colors[j], 11)
        ctx.shadowBlur = 0
      }
      ctx.restore()
      box(0, 0, W, 143, navy)
      box(0, 940, W, 140, navy)
      text('Glacier Slide', 55, 75, 76, paper, 'left')
      text('Trunk paths   /   Round ' + rounds[active], 1852, 76, 55, gold, 'right')
      legend(1010, active)
    },
    async 9(t) {
      const first = rounds.find((a) => g(a)?.result.finished)
      const replay = t >= 3.5 && t < 7.5
      const a = t >= 7.5 ? 499 : 0,
        r = g(a)
      const clock =
        a === 499
          ? r.end - 6.95 + t - 7.5
          : replay
            ? r.end - 0.72 + (Math.min(t, 6) - 3.5) * 0.36
            : r.end - 2.61 + t
      const app = await draw(r, clock, {
        cam: replay ? follow(0.04, 0.18, 0.68) : 'side',
        rate: replay ? (t < 6 ? 0.36 : 0) : 1,
      })
      box(54, 52, 523, 89, navy, 15)
      text('SNOW PEAK', 192, 98, 44, gold)
      box(327, 52, 250, 89, replay ? coral : green, 14)
      text(replay ? 'REPLAY' : 'ICE DESK', 452, 98, 43, navy)
      box(60, 837, 905, 172, navy, 22)
      box(60, 837, 17, 172, gold, 7)
      text('Glacier Slide', 110, 895, 68, paper, 'left')
      text('Round ' + a + '     /     ' + time(clock), 112, 965, 49, sky, 'left')
      if (replay) {
        const target = app.bodies[0][r.run.ducks[0].bodies.indexOf('trunk_base')]
          .getWorldPosition(vec(0, 0, 0))
          .project(app.camera)
        const x = (W / 2) * (1 + target.x),
          y = (H / 2) * (1 - target.y)
        ctx.lineCap = 'round'
        for (const sign of [-1, 1]) {
          arrow(x + sign * 277, y - 165, x + sign * 110, y - 25, navy)
          arrow(x + sign * 277, y - 174, x + sign * 110, y - 34, gold)
        }
        chip(t < 6 ? 'Slow motion' : 'Freeze frame', 1510, 931, 57, gold)
      } else {
        box(1250, 52, 610, 159, navy, 20)
        text('First clean Glacier Slide', 1555, 100, 47, sky)
        text('Round ' + first, 1555, 164, 66, gold)
        outcome(r, clock, 1490, 919, 67)
      }
    },
    async 10(t) {
      const beat = Math.min(2, Math.floor(t / 3.5)),
        a = [0, 250, 499][beat],
        r = g(a)
      const clock = r.end - 2.42 + t - 3.5 * beat
      await draw(r, clock, { cam: follow(-0.25, 0.35, 0.905) })
      box(0, 0, W, 325, navy)
      text('Learning to skate', 540, 113, 101)
      text('500 training rounds', 540, 232, 79, gold)
      chip(a ? 'Round ' + a : 'Start', 540, 461, 77, navy, paper)
      if (clock >= r.end) outcome(r, clock, 540, 1465, 90)
      else chip(['On the ice', 'Stalled', 'Final checkpoint'][beat], 540, 1465, 71)
      box(0, 1610, W, 310, navy)
      text('Glacier Slide', 540, 1703, 72)
      for (let j = 0; j < 3; j++) {
        box(96 + j * 300, 1794, 282, 21, '#456780', 10)
        const fill = 282 * Math.max(0, Math.min(1, t / 3.5 - j))
        if (fill > 0) box(96 + j * 300, 1794, fill, 21, gold, 10)
      }
    },
  }
  window.paint = async (f, bestFrame) => {
    index = f
    box(0, 0, W, H, navy)
    if (f >= length * 30) card()
    else await shots[n](f / 30)
    const image = frame.toDataURL('image/jpeg', 0.94).split(',')[1]
    if (!bestFrame) return { image }
    const poster = surface(1600, 900),
      p = poster.getContext('2d')
    p.imageSmoothingQuality = 'high'
    if (vertical) {
      p.fillStyle = navy
      p.fillRect(0, 0, 1600, 900)
      p.drawImage(frame, 1010, 0, 506, 900)
      p.textAlign = 'center'
      p.font = '100px Lilita'
      p.fillStyle = paper
      p.fillText('Learning to skate', 496, 381)
      p.fillStyle = gold
      p.font = '82px Lilita'
      p.fillText('Round ' + rounds.at(-1), 496, 505)
    } else p.drawImage(frame, 0, 0, 1600, 900)
    return { image, poster: poster.toDataURL('image/jpeg', 0.94).split(',')[1] }
  }
  return [...files]
}
