# Live feed (`GET {arena}/api/live`)

What the live tracker page (`site/tracker.html`) reads: how many ducks have entered, the duck
racing right now with each run as it lands, the best ducks so far and the latest events. The race
server (`server/arena.py`) builds it; the site polls it every few seconds and computes nothing.
A sample is in `astra/fixtures/site/live.json`.

```jsonc
{
  "version": 1,
  "updated": "2026-12-18T17:47:12Z",
  "counts": {
    "ducks": 1,            // community ducks ever entered (house ducks not counted)
    "builders": 1,         // distinct Hugging Face authors among them
    "entered_today": 1,    // entered since 00:00 UTC
    "races": 12,           // races so far, hidden ones and house ducks included
    "queued": 0            // ducks waiting for their turn
  },
  "now_racing": {          // null when nothing is racing
    "duck": { /* a duck as in contracts/ducks-board.md, status checking or racing */ },
    "runs": [              // showcase runs so far, in course order; hidden runs only move duck.progress
      { "n": 0, "course": "showcase-1", "title": "Showcase 1", "outcome": "finished",
        "points": 161.4, "time_s": 24.42, "replay": "api/replay/<owner>/<name>/0" }
    ]
  },
  "top": [ /* up to 5 scored ducks by rank, shaped as in ducks-board.md (best_run, worst_run) */ ],
  "events": [              // newest first, up to 40
    { "t": "2026-12-18T17:47:05Z", "type": "run", "duck": "owner/name", "name": "Course Pilot",
      "author": "owner", "house": false,
      "n": 3, "title": "Showcase 4", "outcome": "finished", "points": 173.5,
      "replay": "api/replay/owner/name/3" }
  ]
}
```

- Event `type` and its extra fields: `entered`; `racing` (`courses`, the showcase courses); `run` (`n`, `title`,
  `outcome`, `points`, `replay`); `scored` (`rank`, `points`, `finished`); `rejected` (`reason`).
- `replay` paths are relative to the race server, not the site.
- Season course titles stay generic ("Season course N") while a season is live.
