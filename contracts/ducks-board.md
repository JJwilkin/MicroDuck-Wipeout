# Duck board data (`data/ducks.json`)

What the Watch site reads to show submitted ducks: the season leaderboard, each duck's page and
its race progress. The scoring server writes it; the site only displays it. A sample with every
status is in `astra/fixtures/site/ducks.json`.

Checked ducks can include `skills`, for example `{"trail":"Dash"}`. These names identify the
equipped replacements from that submission. Only `used` describes actions observed in races.
Older results can omit both. Obtain the weight files from the matching model commit.

```jsonc
{
  "version": 1,
  "updated": "2026-12-20T18:00:00Z",
  "season": {
    "name": "Season 1",
    "courses": 50,            // hidden courses each duck races
    "ends": "2027-01-31",
    "baseline": "house/dodger-v2"   // the duck to beat, an id in ducks[]
  },
  "ducks": [
    {
      "id": "someone/microduck-zoomer",   // Hugging Face repo id; house ducks use "house/<name>"
      "house": false,                      // true for our own reference ducks
      "author": "someone",                 // HF user; avatar at https://huggingface.co/<author>
      "name": "Zoomer",                    // display name from the duck's manifest
      "about": "Camera-only duck trained with PPO.",
      "commit": "3f9c2e1",                 // the pinned commit that raced
      "senses": ["camera", "body"],        // any of: body, camera, terrain, course
      "drives": "joints",                  // joints or skills
      "skills": {},                        // optional custom slot to motor name map, empty for stock or joints
      "status": "scored",                  // found | checking | racing | scored | rejected
      "progress": { "done": 50, "total": 50 },
      "rejected_reason": null,             // a sentence when status is rejected
      "rank": 1,                           // among scored ducks, null otherwise
      "points": 142.3,                     // mean points per course (judge's score)
      "finished": 41, "fell": 5, "splashed": 4, "timed_out": 0,
      "weak_spots": [                      // failures by the obstacle the duck was on
        { "obstacle": "turntable", "runs": 12, "failed": 7 }
      ],
      "best_run":  { "course": "season-0007", "title": "Spin Cycle", "outcome": "finished", "points": 171.2, "replay": "replays/..." },
      "worst_run": { "course": "season-0031", "title": "Wipeout Alley", "outcome": "splashed", "points": 12.0, "replay": "replays/..." },
      "raced_at": "2026-12-20T17:42:00Z"
    }
  ]
}
```

- Status order: `found` (seen on the hub with the `microduck-wipeout` tag) → `checking`
  (manifest, ONNX shapes, size, smoke test) → `racing` (`progress` counts courses) → `scored`.
  `rejected` can follow `checking`; `rejected_reason` says what to fix.
- `rank`, `points`, run counts, `weak_spots`, `best_run` and `worst_run` are set only when
  `status` is `scored`. Every number is the server's; the site computes none.
- `replay` paths are relative to the site root and point at Replay files (`contracts/README.md`).
- Season course titles may be withheld (`title` missing) while a season is live, to keep the
  courses hidden; show "Hidden course" then.
