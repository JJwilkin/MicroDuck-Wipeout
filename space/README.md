---
title: MicroDuck Wipeout
emoji: 🦆
colorFrom: yellow
colorTo: blue
sdk: static
pinned: false
license: cc-by-nc-sa-4.0
short_description: Watch and drive robot ducks over a pool obstacle course
# "Train on this": run a job on the visitor's own account, and create and fill the repos it needs.
# contribute-repos reaches only repos this app created, never the visitor's other work.
hf_oauth: true
hf_oauth_expiration_minutes: 480
hf_oauth_scopes:
  - jobs
  - contribute-repos
---

# MicroDuck Wipeout

Robot ducks against a pool-party obstacle course, in real physics.

- **Watch**: a leaderboard of autopilot ducks on the cup courses. Every row plays its recorded run in 3D, from any camera.
- **Play**: drive a Microduck yourself in MuJoCo (WebAssembly) with Pollen Robotics' walking policy and our trail, sprint and jump skills.

Source: https://github.com/JJwilkin/MicroDuck-Wipeout. This Space is built by `tools/build_site.sh`.

## Credits and licence

- Microduck robot, 3D model and walking policy: [Pollen Robotics](https://github.com/pollen-robotics/microduck_rl). The 3D meshes are CC BY-NC-SA 4.0 and are used here in adapted form (decimated for physics, converted to glTF for drawing) under the same licence, so this Space is non-commercial.
- Code: Apache-2.0. MuJoCo: Apache-2.0. three.js: MIT.
