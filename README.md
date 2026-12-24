# Subida à Estrela

A quiz game for phones. Ten questions take a hiker from Unhais da Serra (658 m) to Estrela, the summit of the Serra (1993 m), along the PR16 trail.

It is a static site with no build step. Scores go to a Google Sheet through a small Apps Script.

## Set up the scores (Google Sheet)

1. Create a new Google Sheet.
2. Open **Extensions > Apps Script**. Replace everything in the editor with `apps-script/Codigo.gs` and save.
3. Choose **Deploy > New deployment**, and pick **Web app** as the type.
4. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Deploy.
5. Google asks you to authorise the script. It may warn that the app is not verified, because you wrote it yourself: open **Advanced** and continue.
6. Copy the web app address, which ends in `/exec`, into `config.js`.

Opening that address in a browser should show `{"ok":true,"scores":[]}`.

The sheet stays private. Delete a row to remove a score.
After changing the script, use **Deploy > Manage deployments > Edit > New version**. This keeps the same address.

## Publish (GitHub Pages)

In the repository: **Settings > Pages > Deploy from a branch**, branch `main`, folder `/ (root)`.

## Change the questions

Edit `questions.js`. Each question has a unique `id`, the text `q`, four `options`, the index of the right one in `answer` (0 to 3) and an optional `info` shown afterwards. The bank needs at least 10 questions. Update `QUESTIONS_VERSION` when the list changes.

If you change the time limit or the scoring in `game.js`, change the matching rules in `check_` in `Codigo.gs`.

## Files

| File | Contents |
|---|---|
| `index.html` | Page and styles |
| `game.js` | Rules, scene and screens |
| `store.js` | Saving and reading scores |
| `config.js` | Address of the Apps Script |
| `questions.js` | Question bank |
| `route.js` | Elevation profile and landmarks |
| `art.js` | Illustrations |
| `apps-script/Codigo.gs` | Script for the Google Sheet |

## Limits

Scores are calculated on the player's phone, so a determined person can forge one. The script only rejects impossible scores.

Altitudes come from the EU-DEM 25 m model along the PR16 trail. Landmark positions are approximate.
