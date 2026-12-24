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

Opening that address in a browser should show `{"ok":true,"scores":[]}`. It also creates the tabs **Pontuações** and **Perguntas**.

The sheet stays private. Delete a row to remove a score.
After changing the script, use **Deploy > Manage deployments > Edit > New version**. This keeps the same address.

## Publish (GitHub Pages)

In the repository: **Settings > Pages > Deploy from a branch**, branch `main`, folder `/ (root)`.

## Change the questions

Edit the **Perguntas** tab, one question per row: question, right answer, three wrong answers and an optional explanation. The right answer always goes in the second column, because the game shuffles the options. Players get the changes the next time they open the page.

The game ignores incomplete rows. The menu **Subida à Estrela > Verificar perguntas** in the sheet lists them. Limits: 200 characters per question, 80 per answer and 240 per explanation.

`questions.js` is a reserve. The game uses it when the sheet does not answer or has fewer than 10 valid questions.

If you change the time limit or the scoring in `game.js`, change the matching rules in `check_` in `Codigo.gs`.

## Files

| File | Contents |
|---|---|
| `index.html` | Page and styles |
| `game.js` | Rules, scene and screens |
| `store.js` | Talks to the Google Sheet |
| `config.js` | Address of the Apps Script |
| `questions.js` | Reserve questions |
| `route.js` | Elevation profile and landmarks |
| `art.js` | Illustrations |
| `apps-script/Codigo.gs` | Script for the Google Sheet |

## Limits

Scores are calculated on the player's phone, so a determined person can forge one. The script only rejects impossible scores.

Altitudes come from the EU-DEM 25 m model along the PR16 trail. Landmark positions are approximate.
