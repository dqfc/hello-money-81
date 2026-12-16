# Rare Bytes

Computer science trivia where any correct answer counts, and rarer answers score more.
Say "Python" for a programming language and you get 10 points. Say "Zig" and you get 100.

A static site: plain HTML, CSS and JavaScript, with no build step, no server, no accounts and no leaderboards.

## Play

Open `index.html` in a browser, or serve the folder with any static host (GitHub Pages works from the repository root).

```bash
python3 -m http.server 8000
```

## Modes

- **Daily round**: 7 prompts picked from the date, the same for everyone that day. One attempt per day.
- **Quick round**: 7 random prompts, replay as often as you like.
- **All at once**: all 63 prompts on one page with no timer. Filter by category or status, answer in any order, and your progress is saved in `localStorage`.

Daily and quick rounds give 25 seconds per prompt; relaxed mode on the home page turns the timer off.

## Scoring

| Tier | Estimated share of players | Points |
| --- | --- | --- |
| Common | 15% or more | 10 |
| Uncommon | 5% to 15% | 25 |
| Rare | 2% to 5% | 50 |
| Ultra rare | 0.8% to 2% | 75 |
| One in a Billion | under 0.8% | 100 |

There is no live player data, so each answer carries a built-in share estimate. Valid answers with no estimate count as the rarest tier.

Matching ignores case, spaces and punctuation, accepts aliases (`js`, `k8s`, `bst`), strips leading `git`/`sudo` on command prompts, and allows small typos on longer answers.

## Adding prompts

Prompts live in `questions.js`. Each answer list uses this syntax:

```
"Canonical/alias/alias=share; Another=share; LongTailAnswer; ..."
```

- `/` separates aliases; write a literal slash inside a name as `∕` (U+2215), as in `OS∕2`.
- `=share` is the estimated percentage of players who would give that answer. Leave it off for rare answers.
