# Regional search test

Searches written the way people in each place write them, for `forward()` or `geocode()`.

```sh
node evals/countries/test/regional/score.ts models/world/ribbon-2mb [--group=china] [--held | --misses]
```

`east.jsonl` holds the groups `china` (with Hong Kong, Macau and Taiwan), `japan` and `australia`. `west.jsonl` holds `canada`, `latin-america` and `europe`. Every line is one search:

| Field | Meaning |
|---|---|
| `group` | One of the six above |
| `country` | ISO code of the country the right answer is in |
| `kind` | What sort of search it is. One row in the report each |
| `query` | The text, once per file |
| `lat`, `lng` | The right answer |
| `km` | How far off an answer may be: 25, or the area's size if that's larger and the search names only the area |
| `source` | Where the truth comes from |

Half the places are for tuning, by a hash of the place rounded to 0.01 degrees, so other spellings of a place are in the same half. A few places written with two slightly different points, such as Sha Tin, can be in both. **Don't open the `.jsonl` files, `east-written.txt` or `west-written.txt`**: they hold both halves. `--misses` lists the tuning half, and `--held` prints totals only.

The headline of a group is the mean over its kinds. Where the truth comes from, and what it can't show, is in `README-asia-pacific.md` and `README-americas-europe.md`.
