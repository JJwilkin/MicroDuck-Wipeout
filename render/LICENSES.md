[Microduck Simulator](https://huggingface.co/spaces/pollen-robotics/microduck-simulator/tree/a0d6bdcb515a73dbcae72ef6b5d281f18cf5da7d) by Pollen Robotics, [Apache-2.0](public/duck/LICENSE).

- Adapted app/public/robot/mjlab/microduck.glb and kinematics.json into a meshopt-compressed GLB with one mesh per stock replay body. Mesh coordinates include fixed mounting offsets and axis rotations. The two jaw parts have their own mount. No animation tracks.
- Adapted app/src/game/variants.js into palette.json. Each vertex carries a material slot. Yellow maps to classic and gray to charcoal.
- public/duck/chirp.wav is the unmodified app/public/assets/voices/duck1/chirp_c.wav from the same Apache-2.0 release.
