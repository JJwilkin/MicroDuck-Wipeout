# Worlds

One folder per world. A world changes how a course looks and sounds; it cannot change the
course. The site lists every folder here that passes the checks.

```
worlds/<name>/
  world.json        name, description, lighting and sky, water, one skin per segment type
  models/*.glb      meshes, compressed, 2 MB each at most
  textures/         KTX2 or WebP, 2048 px at most
  audio/            ambience and event sounds
  preview/          fixture videos and a turntable video of every model
  LICENSES.md       source and licence of anything not made in this repository
```

`world.json` must provide a skin for every segment type in `contracts/README.md` and for the
deck, water, start and finish. Its exact schema is defined with renderer work package G1.
Total size at most 15 MB.
