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
    "courses": 54,            // hidden courses each duck races; they decide the rank
    "races": 162,             // hidden races: every hidden course is raced several times
    "showcase": 8,            // courses with public replays; they never count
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
      "progress": { "done": 162, "total": 162 },  // hidden races
      "rejected_reason": null,             // a sentence when status is rejected
      "rank": 1,                           // among scored ducks, null otherwise
      "points": 112.3,                     // mean points per hidden race (judge's score)
      "finished": 101, "fell": 35, "splashed": 24, "timed_out": 2,   // hidden races
      "skill_results": [                   // hidden races by the skill they test; "mixed" chains four
        { "skill": "gap", "runs": 9, "finished": 2 }
      ],
      "weak_spots": [                      // failures by the obstacle the duck was on
        { "obstacle": "turntable", "runs": 12, "failed": 7 }
      ],
      "best_run":  { "course": "showcase-7", "title": "Showcase 7", "outcome": "finished", "points": 171.2, "replay": "replays/..." },
      "worst_run": { "course": "showcase-3", "title": "Showcase 3", "outcome": "splashed", "points": 12.0, "replay": "replays/..." },
      "raced_at": "2026-12-20T17:42:00Z"
    }
  ]
}
```

- Status order: `found` (seen on the hub with the `microduck-wipeout` tag) → `checking`
  (manifest, ONNX shapes, size, smoke test) → `racing` (`progress` counts hidden races) → `scored`.
  `rejected` can follow `checking`; `rejected_reason` says what to fix.
- `rank`, `points`, run counts, `weak_spots`, `best_run` and `worst_run` are set only when
  `status` is `scored`. Every number is the server's; the site computes none.
- `replay` paths are relative to the site root and point at Replay files (`contracts/README.md`).
- `best_run`, `worst_run` and every replay are of showcase courses. Nothing served describes a
  single hidden course or race, because a replay holds the full layout.
