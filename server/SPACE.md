---
title: MicroDuck Wipeout race server
emoji: 🏁
colorFrom: blue
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
license: cc-by-nc-sa-4.0
short_description: Races entered Microducks on hidden courses
---

The race server behind [MicroDuck Wipeout](https://huggingface.co/spaces/jjwilkin/microduck-wipeout).
It finds ducks tagged `microduck-wipeout` on Hugging Face (or pasted on the site), races each
commit on the season's hidden courses in MuJoCo, and serves the board at `/api/board`.

Source: https://github.com/JJwilkin/MicroDuck-Wipeout (`server/`).
Microduck model © Pollen Robotics; meshes CC BY-NC-SA 4.0.
