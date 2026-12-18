# Run 00: art board and world concepts

## Goal

Produce an art board that fixes the look of MicroDuck Wipeout, and three world concepts for
a person to choose from. Images only; no renderer code.

## Read first

`astra/AGENTS.md`, `astra/context/vision.md`, `astra/context/art-direction.md`,
`astra/context/obstacles.md`, `astra/context/duck.md`, and the obstacle dimensions in
`contracts/README.md`.

## Build

In `astra/art-board/`:

1. `board.md`: palette (hex values with roles), material references, lighting notes and
   typography for banners and HUD, each with one line of reasoning.
2. Three world concepts, each a folder `concept-<name>/` with:
   - `hero.png`: a wide establishing shot of a full course;
   - `gameplay.png`: the chase-camera view a player sees, duck in frame, one obstacle ahead;
   - `obstacles.png`: a sheet showing all ten obstacle types in this world's style, labelled;
   - `notes.md`: five lines on what makes this world distinct.
   Concepts: `pool-party` (the starting direction), `night-stadium`, and one of your own.
3. `duck-materials.png`: the duck in close-up with the intended materials, in all four
   colour variants.

Keep the true proportions: deck 0.44 m wide, duck about 0.2 m tall, swing ball 0.14 m
across, sweeper arms 0.27 m long.

## Done when

- Every obstacle type is recognisable on each sheet without reading its label.
- The duck is readable at thumbnail size in each `gameplay.png`.
- Nothing resembles a TV show's set or branding.

## Hand back

One pull request from `graphics/art-board` with the files above and a description that says
which concept you would pick and why.
