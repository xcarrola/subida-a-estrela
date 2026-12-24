# Subida à Estrela

A quiz game for phones. Ten questions take a hiker from Unhais da Serra (658 m) to Estrela, the summit of the Serra (1993 m), along the PR16 trail.

It is a static site with no build step. Scores and questions live in a Google Sheet, behind a small Apps Script.

## Set up the Google Sheet

1. Create a new Google Sheet.
2. Open **Extensions > Apps Script**. Replace everything in the editor with `apps-script/Codigo.gs` and save.
3. Choose **Deploy > New deployment**, and pick **Web app** as the type.
4. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Deploy.
5. Google asks you to authorise the script. It may warn that the app is not verified, because you wrote it yourself: open **Advanced** and continue.
6. Copy the web app address, which ends in `/exec`, into `config.js`.

Opening that address in a browser should show the leaderboard, `{"ok":true,"scores":[...]}`. The tabs **Pontuações** and **Perguntas** are created on first use.

The sheet stays private. Delete a row to remove a score.
After changing the script, use **Deploy > Manage deployments > Edit > New version**. This keeps the same address.

## Publish (GitHub Pages)

In the repository: **Settings > Pages > Deploy from a branch**, branch `main`, folder `/ (root)`.

## Change the questions

Edit the **Perguntas** tab, one question per row: question, right answer, three wrong answers and an optional explanation. The right answer always goes in the second column, because the game shuffles the options. The next game already uses the changes.

The game ignores incomplete rows. The menu **Subida à Estrela > Verificar perguntas** in the sheet lists them. Limits: 200 characters per question, 80 per answer and 240 per explanation.

Keep the questions out of this repository: it is public, and so is its history. The game needs the sheet to be reachable, with at least 10 valid questions.

## How the answers stay secret

The script draws the questions, in random order, and sends them one at a time without the right answer. Each question accepts one attempt per game. The reply says only whether it was right, and the explanation comes only with a right answer. The script also works out the score and saves it with the last answer, so a page cannot send in a score of its own.

`QUESTIONS` and `LIMIT` in `Codigo.gs` must match `Rules` in `game.js`.

## Files

| File | Contents |
|---|---|
| `index.html` | Page and styles |
| `game.js` | Scene and screens |
| `store.js` | Talks to the Google Sheet |
| `config.js` | Address of the Apps Script |
| `route.js` | Elevation profile and landmarks |
| `art.js` | Illustrations |
| `apps-script/Codigo.gs` | Questions, answers, scoring and leaderboard |

## Limits

The answer time is measured on the phone, so someone could claim to be faster than they were. That is worth up to 50 points per question. Anyone who plays many games can also learn the answers by elimination.

Altitudes come from the EU-DEM 25 m model along the PR16 trail. Landmark positions are approximate.
