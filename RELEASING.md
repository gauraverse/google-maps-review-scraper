# Putting this on GitHub, with Releases

A step-by-step guide for `gauraverse/google-maps-review-scraper`. Part A is done once;
Part C is repeated for every new version.

You need two things from the package:

| File | What it is |
|---|---|
| `google-maps-review-scraper/` (the repo folder) | Everything that goes into the repository — code, `tests/`, `docs/`, README, LICENSE |
| `google-maps-review-scraper-v2.2.0.zip` | The release download — only the files Chrome needs, inside a `google-maps-review-scraper/` folder |

---

## A. Create the repository (once)

1. Go to **https://github.com/new**.
2. **Owner:** `gauraverse` · **Repository name:** `google-maps-review-scraper`
3. **Description:** `Batch-collect every Google Maps review — reviewer, owner reply, likes, photos — into formatted Excel, at a human pace.`
4. Choose **Public** (or Private if you'd rather not publish it yet).
5. Leave **Add a README**, **.gitignore** and **license** all **unticked** — the folder
   already has them, and ticking them makes the first upload clash.
6. Click **Create repository**.

## B. Upload the code (once)

Pick **one** of the two ways.

### Way 1 — in the browser, no tools needed

1. Unzip the package so you have the `google-maps-review-scraper` folder.
2. On the new, empty repository page, click the link **uploading an existing file**.
3. Open the `google-maps-review-scraper` folder, select **everything inside it**
   (not the folder itself) and drag it onto the page. Folders such as `lib/`,
   `tests/` and `docs/` upload with their contents.
   - `.gitignore` is a hidden file. On a Mac press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd>
     in Finder to show it; on Windows turn on **View → Hidden items**. If you skip it,
     nothing breaks — add it later the same way.
4. Wait until every file is listed, then under **Commit changes** write `v2.2.0` and
   click **Commit changes**.
5. Refresh the repository page: the README with the screenshots should show.

### Way 2 — from a terminal with git

```bash
cd path/to/google-maps-review-scraper
git init
git add .
git commit -m "v2.2.0"
git branch -M main
git remote add origin https://github.com/gauraverse/google-maps-review-scraper.git
git push -u origin main
```

If git asks for a password, use a **Personal access token** (GitHub → Settings →
Developer settings → Personal access tokens), or sign in once with `gh auth login`
if you have the GitHub CLI.

### Polish the repository page (optional, 1 minute)

On the repository page, click the ⚙ next to **About**:
- **Website:** `https://tools.gauraverse.com`
- **Topics:** `chrome-extension` `google-maps` `google-reviews` `scraper` `manifest-v3` `excel`
- Untick **Packages** and **Deployments** if you don't use them. Save.

## C. Publish a release (every version)

### In the browser

1. On the repository page, click **Releases** (right-hand side) → **Draft a new release**
   (or **Create a new release**).
2. **Choose a tag** → type `v2.2.0` → click **Create new tag: v2.2.0 on publish**.
   Target: `main`.
3. **Release title:** `v2.2.0 — Search, CSV beside every workbook, new footer`
4. **Description:** paste the release notes from the bottom of this file.
5. Drag `google-maps-review-scraper-v2.2.0.zip` into **Attach binaries by dropping them
   here**. Wait for the upload bar to finish.
6. Leave **Set as a pre-release** unticked; keep **Set as the latest release** ticked.
7. Click **Publish release**.

The README's "Download the latest release" link now points to this zip.

### Or with the GitHub CLI

```bash
gh release create v2.2.0 google-maps-review-scraper-v2.2.0.zip \
  --repo gauraverse/google-maps-review-scraper \
  --title "v2.2.0 — Search, CSV beside every workbook, new footer" \
  --notes-file release-notes.md
```

(Save the notes below as `release-notes.md` first, outside the repo folder.)

### Check it worked

1. Open the release page and download the zip.
2. Unzip it somewhere new → `chrome://extensions` → **Load unpacked** → pick the
   `google-maps-review-scraper` folder inside.
3. Open the dashboard: the footer should read **V2.2.0 • LOCAL & PRIVATE**.

## D. Shipping the next version (e.g. 2.2.1)

1. Change the version in **`manifest.json`** — the dashboard and popup footers read
   it from there automatically.
2. In **`README.md`**: update the version badge (`version-2.2.0` → `version-2.2.1`)
   and add a `### v2.2.1` entry at the top of **Changelog**.
3. Run the tests if you changed `worker.js` or anything in `lib/` (see `tests/README.md`).
4. Upload the changed files (Way 1: **Add file → Upload files**, commit message `v2.2.1`)
   or `git add . && git commit -m "v2.2.1" && git push`.
5. Build the release zip — only what Chrome needs, inside a folder of the same name:

   **Mac / Linux** (from the folder that *contains* `google-maps-review-scraper/`):
   ```bash
   zip -r google-maps-review-scraper-v2.2.1.zip google-maps-review-scraper \
     -x "*/.git/*" "*/tests/*" "*/docs/*" "*/.gitignore" "*/RELEASING.md" "*.DS_Store"
   ```
   **Windows:** copy `google-maps-review-scraper` to a new place, delete `tests`,
   `docs`, `.git`, `.gitignore` and `RELEASING.md` from the copy, then right-click the
   folder → **Send to → Compressed (zipped) folder** and rename it
   `google-maps-review-scraper-v2.2.1.zip`.
6. Repeat **Part C** with tag `v2.2.1`.

Tip: never add a file or folder whose name starts with `_` (and never `node_modules`)
inside the extension folder — Chrome refuses to load an extension that contains one.

---

## Release notes — v2.2.0

```markdown
## Google Maps Review Scraper v2.2.0

**Download `google-maps-review-scraper-v2.2.0.zip` below**, unzip it, then
`chrome://extensions` → Developer mode → Load unpacked → select the folder.
Upgrading: replace the old folder and press reload — your queue and settings carry over.

### New
- **Search the queue** — find any business by name, area, category, link or notes,
  filter by status, matches highlighted. Press `/` to jump to the search box.
- **CSV saved automatically** next to each Excel workbook — same name, same batch
  folder — in the same 19-column layout as v2.0. Untick it under
  *Files saved for each business* if you only want Excel.
- Dashboard footer now matches the popup.

### Since v2.0
- Formatted Excel workbook per business: Summary, Reviews and Photos sheets.
- Owner replies (with date and line breaks), likes, edited flag, full-size photo links.
- Reviewer details: Local Guide, review and photo counts, profile link; Local Guide
  level, points and ratings from their profile (Local Guides only, capped, cached).
- Every field read two ways (Google's structure + visible text), so a renamed class
  doesn't silently empty a column.

Local-first: nothing leaves your browser.
```
