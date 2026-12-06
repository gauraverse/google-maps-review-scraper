<p align="center">
  <img src="docs/dashboard.png" alt="Google Maps Review Scraper — batch dashboard" width="820" />
</p>

<h1 align="center">Google Maps Review Scraper</h1>

<p align="center">
  A batch review collector for <a href="https://www.google.com/maps">Google Maps</a> —
  paste the links of many businesses and get every review, in full, with the reviewer,
  the owner's reply, likes and photos, as one formatted Excel workbook per business.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-2.2.0-EC612A" alt="version" />
  <img src="https://img.shields.io/badge/manifest-v3-555" alt="manifest v3" />
  <img src="https://img.shields.io/badge/license-MIT-2b7" alt="MIT license" />
  <img src="https://img.shields.io/badge/data-local--first-3a8" alt="local-first" />
</p>

---

## What it does

Copying Google reviews by hand stops being practical after the first business. A
listing shows ten reviews at a time, long ones are cut off behind **More**, owner
replies sit inside each card, and scrolling a few thousand of them too fast is a
good way to meet Google's "unusual traffic" page.

**Google Maps Review Scraper** does the scrolling for you. Paste a list of Maps
links into its dashboard and it opens each business in a dedicated worker window,
opens the Reviews tab, sorts by newest, scrolls at a human pace, opens every long
review and reply, and reads each card as it goes. When a business is done, its
workbook — and, if you want it, a CSV — lands in one batch folder, and it moves on
to the next after a randomised cool-down.

## Features

| Feature | What you get |
|---|---|
| Batch dashboard | Queue any number of businesses — place links, review links, `maps.app.goo.gl` share links, `?cid=` and `placeid` links, or a name + area. |
| Every review, in full | Clicks **More** on long reviews and long owner replies; keeps the writer's own line breaks; star-only ratings included (optional). |
| Reviewer details | Local Guide yes/no, how many reviews and photos they've posted, and a link to their profile — straight from the review card. |
| Local Guide level & points | Opens reviewer profiles (Local Guides only by default, capped per business, cached 30 days) for level, points and ratings count. |
| Owner replies, likes, photos | The reply and when it was posted, the like count, and every photo as a full-size link. |
| Formatted Excel | Summary, Reviews and Photos sheets — grouped column bands, frozen header, filters on every column, clickable links. |
| Optional CSV | Saved next to the workbook, same name, same folder. Same 19 columns as v2.0 by default; 6-column WordPress plugin and 27-column layouts too. |
| Human pacing | Wheel-sized scroll flicks, uneven pauses, reading stops, scroll-backs, micro-breaks, random cool-downs and long breaks. Careful / Balanced / Fast / Custom. |
| Safety stop | Google's "unusual traffic" page pauses the whole batch at once; two listings in a row that stop loading early pause it too. |
| Nothing missed | Each business is checked against Google's own review total; anything below 95% is retried once and the rows merged, never duplicated. |
| Search | Find any business in the queue by name, area, category, link or notes, and filter by status. Press <kbd>/</kbd> to jump to it. |
| Resilient | Pause, resume, stop, skip a wait; close the dashboard mid-batch and pick up exactly where it left off. Duplicate links for one place are skipped. |

<p align="center">
  <img src="docs/workbook.png" alt="Reviews sheet of the Excel workbook (mock data)" width="820" /><br/>
  <sub>The Reviews sheet, filled here with mock test data.</sub>
</p>

## Why I built it

> I needed Google reviews for several businesses at once — every review, the full
> text, who wrote it and whether the owner answered — and I needed it without
> babysitting a browser for hours or getting the connection flagged halfway through.
> So I built something that works the way I would by hand, only patiently: one
> business at a time, a human pace, a proper file at the end of each one.

## Installation

### Option 1 - Download the latest release
Grab `google-maps-review-scraper-vX.Y.Z.zip` from [Releases](../../releases/latest) and extract it.

### Option 2 - Clone the repo
```bash
git clone https://github.com/gauraverse/google-maps-review-scraper.git
```

### Then load it into your browser
1. Open `chrome://extensions` (or `edge://extensions`)
2. Enable **Developer mode** (top-right)
3. Click **Load unpacked** and select the extension folder (the one containing `manifest.json`)
4. Click the extension icon → **Open batch dashboard**

Upgrading? Replace the folder and press the reload icon on the extension — your
queue, settings and captured reviews carry over.

## Usage

| Action | How |
|---|---|
| Add businesses | Paste links, one per line → **Add to queue** |
| Send the listing you're looking at | On a Maps listing, click the extension icon → **Scrape this listing now** or **Add to batch queue** |
| Start, pause, resume, stop | Buttons at the top of the dashboard (Start becomes **Continue batch** after a stop) |
| Choose speed | **Pace** card — Careful for big batches, or fine-tune every range |
| Choose files | **Files saved for each business** — Excel, CSV, and the CSV's columns |
| Level & points on/off, how many | **Reviewer details** card |
| Find a business | Search box above the queue (<kbd>/</kbd> to focus, <kbd>Esc</kbd> to clear) + status filter |
| Rebuild a file without re-scraping | **Save** on that business's row |
| Run one again | ↻ on its row — rows already read are kept and merged |
| Diagnose a layout change | **Debug** on its row saves a page snapshot |

Files are saved to `Downloads/Google Reviews/<batch date time>/`:

```
01 - Business Name.xlsx      Summary · Reviews · Photos
01 - Business Name.csv       (if "CSV file" is ticked)
…
_batch-summary.xlsx          one row per business: coverage, status, file, notes
_batch-summary.csv
```

The CSV's default 19 columns: `author, rating, relative, text, avatar, google_id,
date_approx, author_url, author_meta, local_guide, photos_count, photo_urls, likes,
translated, owner_reply, owner_reply_relative, business_name, place_url, scraped_at`.

## How it works

A Manifest V3 extension with no background service worker — the dashboard tab is the
orchestrator, so long batches aren't cut off by Chrome's 30-second worker shutdown.

- **`dashboard.js`** — the queue, the batch loop, cool-downs and long breaks, the
  block/consent/throttle stops, retries, reviewer-profile lookups, and saving files.
- **`worker.js`** — injected into the worker window for each listing. Opens the
  Reviews tab, sorts, scrolls like a person, expands "More", and reads cards as it
  goes so nothing is lost if Google recycles them. Every field has a primary
  selector and a text-based fallback, so one renamed class doesn't empty a column.
- **`lib/xlsx.js`** — a small dependency-free Excel writer (styles, frozen panes,
  filters, merges, hyperlinks).
- **`lib/report.js`** — the workbook layouts. **`lib/rows.js`** — derived fields.
  **`lib/csv.js`** — CSV layouts. **`lib/pace.js`** — pacing profiles.
  **`lib/urls.js`** — turns any pasted link into a Maps address.
- **Popup** — sends the listing you're on to the dashboard.

Tests live in [`tests/`](tests): unit tests, a CSV round-trip check, and two
end-to-end suites that load the real extension in Chromium against mock Google
Maps pages — including a layout with Google's class names removed, so only the
fallbacks can read it.

## Privacy

**Local-first. No servers, no analytics, no third parties.** Everything runs in your
own browser, on pages you could open yourself. Reviews are kept in the extension's
local storage until you clear them, and files are saved to your own Downloads
folder. Nothing is sent anywhere.

| Permission | Why |
|---|---|
| `tabs` + `scripting` | Open the worker window and read each listing in it |
| `downloads` | Save the workbooks and CSVs |
| `storage` + `unlimitedStorage` | Keep the queue, settings and captured reviews between sessions |
| Google domains (host access) | Read Google Maps pages — nothing else |

## Compatibility

Chromium browsers (Chrome, Edge, Brave, Arc) on Manifest V3, Chrome 110+. Google
Maps is not a public API and its markup changes; selectors are centralised in
`worker.js` with fallbacks, and the **Debug** button captures exactly what changed.

Pacing lowers the chance of Google's traffic check but cannot rule it out — nobody
outside Google knows its limits. Use **Careful** for large batches, stay signed in
to Google, and use the tool in line with Google's terms. Not affiliated with Google.

## Changelog

### v2.2.0
- **Search** — find any business in the queue by name, area, category, link or
  notes; filter by status; matches highlighted.
- Dashboard footer matches the popup's; version moved from the header to the footer.
- CSV option moved to the second card, **Files saved for each business**, and saved
  automatically next to each workbook in the same batch folder.

### v2.1.2
- Optional CSV restored in the exact 19-column v2.0 layout (byte-identical to files
  made by 2.0). Eco Biznfc branding removed; popup header simplified.

### v2.1.1
- Popup footer in the shared Gauraverse style.

### v2.1.0
- Formatted Excel workbook per business (Summary, Reviews, Photos) and for the batch.
- Owner replies with dates and line breaks, likes, edited flag, full-size photo links.
- Reviewer details from the card; Local Guide level, points and ratings from profiles.
- Text-based fallbacks for every field. Fixed rows occasionally landing out of order.

### v2.0.0
- Batch dashboard, human pacing, safety stop, coverage check with retry, duplicate
  detection, pause/resume/stop.

### v1.0.0
- Single-listing scraper with a CSV for the WordPress reviews plugin.

## License

[MIT](LICENSE) (c) 2026 Gaurav

---

<p align="center">
  Made with &#9829; by <a href="https://tools.gauraverse.com">Gaurav</a> -
  part of <a href="https://tools.gauraverse.com">tools.gauraverse.com</a>
</p>
