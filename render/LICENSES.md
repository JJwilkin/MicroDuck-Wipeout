# Third-party material in `render/`

| Item | Source | Licence | Changes |
| --- | --- | --- | --- |
| `public/microduck.glb` | STL meshes of Pollen Robotics' Microduck, from [pollen-robotics/microduck_rl](https://github.com/pollen-robotics/microduck_rl) (`src/mjlab_microduck/robot/microduck/assets/*.stl`) | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) | Modified: welded, simplified to about 30 % of the triangles, quantised and meshopt-compressed into one GLB. This file is licensed CC BY-NC-SA 4.0 |
| `src/duck/mounts.json` | Visual geom placements from the same repository's `robot_allcollisions_backlash.xml` | Apache-2.0 | Extracted to JSON |
| Colour palettes in `src/duck/variants.ts` | `app/src/game/variants.js` in the Space [pollen-robotics/microduck-simulator](https://huggingface.co/spaces/pollen-robotics/microduck-simulator) | Apache-2.0 | Re-keyed to the mesh names of the recorded model |
| three.js | [mrdoob/three.js](https://github.com/mrdoob/three.js) | MIT | None (npm dependency) |

The Microduck meshes are non-commercial and share-alike. Anything that ships this GLB must keep
this credit and the same licence.
