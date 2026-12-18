# Agent instructions

Two groups of agents work in this repository. Find your group before editing.

| You are working on | Edit only | Read first |
| --- | --- | --- |
| Graphics: renderer, worlds, assets, audio, trailers, site UI | `render/`, `worlds/`, `media/`, `astra/art-board/`, `site/`, and the page design of `sim/web/` (see `astra/prompts/UI-site.md`) | `astra/AGENTS.md` |
| Platform: physics, policies, scoring, server, contracts | everything else | `contracts/README.md` |

Rules for everyone:

- `contracts/` is the boundary. The renderer consumes `CourseSpec` and `Replay` files and never
  imports from `sim/` or `server/`. A contract change is a platform pull request
  that bumps the schema `version`.
- Physics shapes come only from the `CourseSpec`. A world pack changes how a segment looks,
  never its size, position or motion.
- Do not use names, logos, set designs or likenesses from TV obstacle shows.
- Third-party assets need a licence that allows redistribution; record it in the folder's
  `LICENSES.md`.
