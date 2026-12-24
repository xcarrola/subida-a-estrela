# Subida à Estrela

**És mesmo de Unhais?** is a quiz about Unhais da Serra, for phones and wide screens. Ten questions take a hiker from the village (658 m) to Torre, the summit of the Serra da Estrela (1993 m), along the PR16 trail. Each right answer brings a neighbour along.

It is a static site with no build step. Scores and questions live in a Google Sheet, behind a small Apps Script.

## Set up the Google Sheet

1. Create a new Google Sheet.
2. Open **Extensions > Apps Script**. Replace everything in the editor with `apps-script/Codigo.gs` and save.
3. Choose **Deploy > New deployment**, and pick **Web app** as the type.
4. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Deploy.
5. Google asks you to authorise the script. It may warn that the app is not verified, because you wrote it yourself: open **Advanced** and continue.
6. Copy the web app address, which ends in `/exec`, into `config.js`.

Opening that address in a browser should show the leaderboard, `{"ok":true,"scores":[...]}`. The tabs **Pontuações**, **Perguntas**, **Respostas** and **Sugestões** are created on first use.

The sheet stays private. Delete a row to remove a score.
After changing the script, use **Deploy > Manage deployments > Edit > New version**. This keeps the same address.

## Publish (GitHub Pages)

In the repository: **Settings > Pages > Deploy from a branch**, branch `main`, folder `/ (root)`.

When a script changes, raise the `?v=` numbers at the end of `index.html`.

## Change the questions

Edit the **Perguntas** tab, one question per row: question, right answer, three wrong answers and an optional explanation. The right answer always goes in the second column, because the game shuffles the options. Games that fetch their questions after a change use it. An open page can hold questions for up to 10 minutes.

The game ignores incomplete rows. The menu **Subida à Estrela > Verificar perguntas** in the sheet lists them. Limits: 200 characters per question, 80 per answer and 240 per explanation.

Keep the questions out of this repository: it is public, and so is its history. The game needs the sheet to be reachable, with at least 10 valid questions.

## Player names

When someone starts with a name that already has a saved game, the page asks whether it is them. If not, they pick another name. Capitals and accents make no difference. Names already used on the same device are not questioned. There are no passwords, so this avoids accidental clashes but does not stop someone from claiming another person's name.

## Questions suggested by players

After a game, players can suggest a question with four answers and mark the right one. It goes to the **Sugestões** tab and never straight into the game. To approve one, copy its columns A to E to a new row in **Perguntas**, which has the same order.

## Correct a question and fix past scores

The **Respostas** tab keeps one row per answer: the game, the player, the question, the answer given, the time and the verdict.

1. Correct the question in **Perguntas**. To change which option is right, swap the texts between the columns.
2. Choose **Subida à Estrela > Recalcular pontuações**. It lists the scores that would change and asks before writing anything.

It finds questions by their text. If you reword a question, or change the text of an option, answers that used the old text keep their old verdict, and the menu says so. When both need fixing, change the right answer first, recalculate, then change the wording.

Games saved before this tab existed cannot be recalculated.

## How answers are checked

The page fetches 20 random questions when it opens and draws 10 of them, in random order. Each comes with a random salt and the SHA-256 hash of its right answer, so the phone checks answers with no wait. The explanation is encrypted with the right answer.

This keeps the answers out of plain sight, but it is not secure: anyone with basic coding skills can hash the four options and see which one matches.

At the end the page sends the ten answers, not a score. The script judges them again against the sheet, works out the points and saves them once per game. If the sheet cannot be reached, the phone keeps the game and sends it later.

The scoring rules are in both `game.js` (`Rules` and `check`) and `Codigo.gs`. Change them together.

## Files

| File | Contents |
|---|---|
| `index.html` | Page and styles |
| `game.js` | Scene and screens |
| `store.js` | Fetches questions, checks answers, sends scores |
| `config.js` | Address of the Apps Script |
| `route.js` | Elevation profile and landmarks |
| `art.js` | Illustrations |
| `og.jpg` | Picture shown when the link is shared |
| `apps-script/Codigo.gs` | Questions, scoring and leaderboard |

## Limits

Answers can be extracted from the hashes, and the answer time is measured on the phone. The leaderboard relies on people playing fair.

Altitudes come from the EU-DEM 25 m model along the PR16 trail. Landmark positions are approximate. On screen the ten stops are evenly spaced and the slopes are toned down, so that every stretch takes about the same time.

## Credits

Created by Francisco Carrola, with the help of Jorge Carrola and Rodrigo Santos on the questions.
