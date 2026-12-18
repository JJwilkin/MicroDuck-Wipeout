// Run from the repository root with Node 22, Chrome and ffmpeg after installing render/.
// Pass one or more clip names to re-cut just those, e.g. node media/social/render.mjs teaser
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, stat, writeFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const fromRender = createRequire(resolve("render/package.json"));
const { chromium } = fromRender("playwright");
const { createServer } = fromRender("vite");
const fps = 30;
const output = "media/social";
const cut = (name, start, seconds, title, view = "side", speed = 1) => ({
  name,
  start,
  seconds,
  title,
  view,
  speed,
});
const pair = (name, other, seconds, title, labels, speed = 1) => ({
  ...cut(name, 0, seconds, title, "side", speed),
  other,
  labels,
});
const end = { seconds: 2.8 };
const sweeper = cut("sweeper-splash", 2.2, 4.1, "Duck under it!");
const ball = cut("ball-knockoff", 2.76, 4.1, "Watch the ball…");
const paddle = cut("pusher-splash", 5.25, 4, "One last shove", "chase");
const clean = cut("clean-finish", 16.5, 5.8, "Can you beat the pool?");
const edits = {
  teaser: [sweeper, ball],
  launch: [
    cut("three-duck-race", 1.8, 3.9, "Three pilots. One course.", "auto"),
    sweeper,
    ball,
    paddle,
    clean,
    end,
  ],
  "sprint-vs-walk": [
    pair("sprint", "clean-finish", 5.8, "Same clock. Different tracks.", [
      "Sprint",
      "Walk",
    ]),
  ],
  "clean-jump": [
    cut("jump-and-finish", 0.9, 3.2, "Watch the feet", "side", 0.65),
    cut("jump-and-finish", 5.25, 4.2, "All the way home", "chase"),
  ],
  "double-jump": [cut("double-jump-splash", 0.09, 6.6, "One jump too many?")],
  "hits-but-finishes": [cut("hits-but-finishes", 19, 6.4, "Still standing!")],
  turntable: [
    pair(
      "turntable-ride",
      "turntable-spinout",
      8.2,
      "Two speeds. One pilot.",
      ["Rides the disc", "Spins out"],
      0.75,
    ),
    end,
  ],
  "splash-montage": [
    cut("beam-slip", 2.45, 2.6, "Mind the edge"),
    cut("ball-knockoff", 4.18, 2.6, "Dodge!"),
    cut("sweeper-knockdown", 3.8, 2.6, "Duck!", "chase"),
    cut("steps-trip", 9.6, 2.6, "One more step"),
    cut("ice-slide-fall", 5.97, 2.6, "No brakes"),
    cut("gap-splash", 3.86, 2.6, "Mind the gap", "chase"),
    cut("double-jump-splash", 4.06, 2.6, "Again!"),
    cut("turntable-spinout", 2.02, 2.6, "Hold on", "overhead"),
    cut("pusher-splash", 6.62, 2.6, "Shoved aside"),
    cut("sweeper-splash", 3.62, 2.6, "See you next year!"),
    end,
  ],
  world: [
    cut("clean-finish", 0, 4.4, "Pool Party", "fly"),
    cut("clean-finish", 16.4, 5.9, "Race your duck", "chase"),
    end,
  ],
};
const names = process.argv.slice(2);
for (const name of names)
  assert.equal(Object.hasOwn(edits, name), true, "Unknown clip " + name);
const server = await createServer({
  root: resolve("render"),
  server: { host: "127.0.0.1", port: 0, fs: { allow: [resolve(".")] } },
  logLevel: "error",
});
await server.listen();
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const portrait of [false, true]) {
    const w = portrait ? 1080 : 1920,
      h = portrait ? 1920 : 1080;
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    page.on("pageerror", (e) => console.error(e));
    await page.goto(server.resolvedUrls.local[0] + "?capture&world=pool-party");
    await page.waitForFunction(() => !!window.studio);
    await page.addStyleTag({
      content:
        "@font-face{font-family:Lilita;src:url(/design/lilita-one.woff2)}main{position:fixed!important;inset:0;width:100vw;height:100vh}",
    });
    await page.evaluate(async (root) => {
      await document.fonts.load("48px Lilita");
      const { createRenderer } = await import("/renderer.ts");
      const { default: world } = await import(
        "/@fs" + root + "/worlds/pool-party/world.json"
      );
      const w = innerWidth,
        h = innerHeight,
        vertical = w < h;
      const frame = document.createElement("canvas"),
        ctx = frame.getContext("2d");
      frame.width = w;
      frame.height = h;
      const extra = document.createElement("canvas");
      const wrap = document.createElement("div");
      wrap.style.cssText = "position:fixed;left:-3000px;top:0;";
      wrap.append(extra);
      document.body.append(wrap);
      const second = await createRenderer(extra, { world });
      const sources = [studio.app, second],
        canvases = [studio.canvas, extra];
      const navy = "#0d3352",
        yellow = "#ffda54",
        cream = "#fffdf7";
      const logo = new Image();
      logo.src = "/design/pilot-0.webp";
      await logo.decode();
      function text(line, x, y, size, color, max = w * 0.88) {
        ctx.fillStyle = color;
        ctx.font = size + "px Lilita";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(line, x, y, max);
      }
      function pill(line, x, y, size, fill = navy, color = cream) {
        ctx.font = size + "px Lilita";
        const width = Math.min(
          w * 0.93,
          ctx.measureText(line).width + size * 1.18,
        );
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.roundRect(
          x - width / 2,
          y - size * 0.79,
          width,
          size * 1.49,
          size * 0.4,
        );
        ctx.fill();
        text(line, x, y, size, color, width - size * 0.8);
      }
      function card() {
        ctx.fillStyle = navy;
        ctx.fillRect(0, 0, w, h);
        const mid = h / 2;
        ctx.drawImage(logo, w / 2 - 112, mid - 439, 224, 258);
        text("MICRODUCK", w / 2, mid - 106, 134, cream);
        text("WIPEOUT", w / 2, mid + 39, 186, yellow);
        text("Train your duck. Race the island.", w / 2, mid + 185, 62, cream);
        text(
          "huggingface.co/spaces/jjwilkin/microduck-wipeout",
          w / 2,
          mid + 291,
          49,
          yellow,
        );
        text(
          "Robot: Pollen Robotics Microduck",
          w / 2,
          mid + 382,
          36,
          "#abe7ef",
        );
      }
      let clips = [],
        cw,
        ch;
      window.setup = async (shot) => {
        clips = [];
        if (!shot.name) return "";
        cw = shot.other && !vertical ? w / 2 : w;
        ch = shot.other && vertical ? h / 2 : h;
        for (const [i, name] of [shot.name, shot.other].entries()) {
          if (!name) continue;
          const surface = canvases[i];
          surface.parentElement.style.setProperty(
            "width",
            cw + "px",
            "important",
          );
          surface.parentElement.style.setProperty(
            "height",
            ch + "px",
            "important",
          );
          surface.style.width = cw + "px";
          surface.style.height = ch + "px";
          const replay = (
            await import(
              "/@fs" + root + "/astra/fixtures/" + name + ".replay.json"
            )
          ).default;
          const app = sources[i];
          app.load([replay]);
          app.setCamera(shot.view === "fly" ? "orbit" : shot.view);
          clips.push({ app, surface, replay, track: await studio.mix(replay) });
        }
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const n = Math.round(shot.seconds * 24000),
          pcm = new Int16Array(n * 2);
        for (const { track } of clips) {
          for (let c = 0; c < 2; c++) {
            const src = track.getChannelData(c);
            for (let k = 0; k < n; k++) {
              const sample =
                src[Math.floor(shot.start * 24000 + k * shot.speed)] ?? 0;
              const fade = Math.min(1, k / 350, (n - k) / 350);
              pcm[k * 2 + c] += Math.round(
                (Math.min(1, Math.max(-1, sample)) * fade * 31000) /
                  clips.length,
              );
            }
          }
        }
        let binary = "";
        const bytes = new Uint8Array(pcm.buffer);
        for (let i = 0; i < bytes.length; i += 32768)
          binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return btoa(binary);
      };
      window.paint = (shot, t) => {
        if (!shot.name) card();
        else {
          for (const [i, { app, surface, replay }] of clips.entries()) {
            const time = Math.min(shot.start + t * shot.speed, app.duration);
            if (shot.view === "fly") {
              const x = (t / shot.seconds) * replay.course.finish_x;
              app.orbit.target.set(x, 0.1, 0);
              app.camera.position.set(
                x - 1.45,
                2.23 - t * 0.324,
                vertical ? 0.39 : 1.22,
              );
              app.orbit.update();
            }
            app.seek(time);
            const x = vertical ? 0 : i * cw,
              y = vertical ? i * ch : 0;
            ctx.drawImage(surface, x, y, cw, ch);
            if (shot.other) {
              ctx.fillStyle = navy;
              ctx.fillRect(x, y, vertical ? cw : 7, vertical ? 7 : ch);
              pill(
                shot.labels[i],
                x + cw / 2,
                y + ch * 0.775,
                48,
                i ? navy : yellow,
                i ? cream : navy,
              );
            }
          }
          pill(
            shot.title,
            w / 2,
            h * (vertical ? 0.112 : 0.106),
            vertical ? 64 : 66,
            navy,
            yellow,
          );
          if (!shot.other) {
            const { replay, app } = clips[0],
              result = replay.results[0];
            const finish = result.finish_time_s;
            if (finish != null && app.time >= finish)
              pill(
                "Finish  " + finish.toFixed(2) + " s",
                w / 2,
                h * 0.77,
                57,
                yellow,
                navy,
              );
          }
          pill(
            "Robot: Pollen Robotics Microduck",
            w / 2,
            h * (vertical ? 0.896 : 0.939),
            vertical ? 31 : 29,
          );
        }
        return frame.toDataURL("image/jpeg", 0.92).split(",")[1];
      };
    }, resolve("."));
    const covers = {
      teaser: 3,
      launch: 2,
      "sprint-vs-walk": 3,
      "clean-jump": 2.4,
      "double-jump": 5.05,
      "hits-but-finishes": 2.2,
      turntable: 3.7,
      "splash-montage": 3.4,
      world: 1.5,
    };
    for (const name of names.length ? names : Object.keys(edits)) {
      const dir = output + "/" + name;
      await mkdir(dir, { recursive: true });
      const base = dir + "/" + name + (portrait ? "-9x16" : "-16x9");
      console.log(new Date().toISOString(), base);
      const video = base + ".tmp.mp4",
        sound = base + ".pcm";
      const enc = spawn(
        "ffmpeg",
        [
          "-y",
          "-loglevel",
          "error",
          "-f",
          "image2pipe",
          "-framerate",
          String(fps),
          "-vcodec",
          "mjpeg",
          "-i",
          "-",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-preset",
          "veryfast",
          "-crf",
          "20",
          "-maxrate",
          edits[name].length > 5 ? "3600k" : "7600k",
          "-bufsize",
          "3000k",
          "-threads",
          "4",
          video,
        ],
        { stdio: ["pipe", "inherit", "inherit"] },
      );
      const done = once(enc, "close");
      let total = 0;
      const audio = [];
      try {
        for (const shot of edits[name]) {
          const samples = await page.evaluate(
            (shot) => window.setup(shot),
            shot,
          );
          audio.push(
            samples
              ? Buffer.from(samples, "base64")
              : Buffer.alloc(Math.round(shot.seconds * 24000) * 4),
          );
          for (let i = 0; i < Math.round(shot.seconds * fps); i++) {
            const jpeg = Buffer.from(
              await page.evaluate(
                ([shot, t]) => window.paint(shot, t),
                [shot, i / fps],
              ),
              "base64",
            );
            if (!portrait && total === Math.round(covers[name] * fps))
              execFileSync(
                "ffmpeg",
                [
                  "-loglevel",
                  "error",
                  "-y",
                  "-i",
                  "-",
                  "-vf",
                  "scale=1600:900",
                  "-q:v",
                  "2",
                  dir + "/cover.jpg",
                ],
                { input: jpeg },
              );
            if (!enc.stdin.write(jpeg)) await once(enc.stdin, "drain");
            total++;
          }
        }
      } finally {
        enc.stdin.end();
      }
      assert.deepEqual(await done, [0, null]);
      await writeFile(sound, Buffer.concat(audio));
      execFileSync("ffmpeg", [
        "-loglevel",
        "error",
        "-y",
        "-i",
        video,
        "-f",
        "s16le",
        "-ar",
        "24000",
        "-ac",
        "2",
        "-i",
        sound,
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "96k",
        "-movflags",
        "+faststart",
        base + ".mp4",
      ]);
      await rm(video);
      await rm(sound);
      assert.equal((await stat(base + ".mp4")).size < 15000000, true);
      if (name === "world" && !portrait) {
        const heroes = [];
        for (const concept of ["pool-party", "citrus-grove", "night-stadium"]) {
          heroes.push(
            "data:image/png;base64," +
              (await readFile(
                "astra/art-board/concept-" + concept + "/hero.png",
                "base64",
              )),
          );
        }
        const poll = await page.evaluate(async (heroes) => {
          const c = document.createElement("canvas"),
            ctx = c.getContext("2d");
          c.width = 1920;
          c.height = 810;
          ctx.fillStyle = "#0d3352";
          ctx.fillRect(0, 0, c.width, c.height);
          for (const [i, src] of heroes.entries()) {
            const img = new Image();
            img.src = src;
            await img.decode();
            const crop = (img.height * 632) / 666;
            ctx.drawImage(
              img,
              (img.width - crop) / 2,
              0,
              crop,
              img.height,
              i * 640 + 4,
              0,
              632,
              666,
            );
            ctx.fillStyle = "#ffda54";
            ctx.font = "64px Lilita";
            ctx.textAlign = "center";
            ctx.fillText(
              ["Pool Party", "Citrus Grove", "Night Stadium"][i],
              i * 640 + 320,
              757,
            );
          }
          return c.toDataURL("image/jpeg", 0.94).split(",")[1];
        }, heroes);
        await writeFile(dir + "/poll.jpg", Buffer.from(poll, "base64"));
      }
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
