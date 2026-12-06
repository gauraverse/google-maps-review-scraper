# Tests

| File | What it checks | Run |
|---|---|---|
| `unit.mjs` | Link normaliser, CSV helpers, row enrichment, v2.0 row upgrade | `node tests/unit.mjs` |
| `roundtrip.mjs` | A 19-column CSV rebuilt through today's code is byte-identical | `node tests/roundtrip.mjs path/to/file.csv` |
| `e2e.mjs` | Six-business batch in real Chromium: full, incomplete + retry, short link, ambiguous name, zero reviews, duplicate; every field on two page layouts; profile cap and cache; row order; Excel structure; stop + continue; captcha pause | see below |
| `e2e2.mjs` | Popup hand-over, pause/resume, WordPress CSV, max reviews | see below |
| `fixture.mjs` | Mock Google Maps pages and reviewer profiles used by the e2e suites | — |
| `check_xlsx.py` | Opens the produced workbooks with openpyxl and checks sheets, links, values | called by `e2e.mjs` |

## Running the end-to-end suites

They load the real extension (this repo's root) into Chromium with Playwright and
route every Google request to the mock pages — nothing touches the real Google.

Install Playwright **outside this folder**. Chrome refuses to load an extension whose
folder contains files starting with `_`, and `node_modules` always has some.

```bash
npm install --prefix ~/gmrv-test-deps playwright
(cd ~/gmrv-test-deps && npx playwright install chromium)
pip install openpyxl

PLAYWRIGHT_DIR=~/gmrv-test-deps node tests/e2e.mjs     # ~5 min
PLAYWRIGHT_DIR=~/gmrv-test-deps node tests/e2e2.mjs    # ~3 min
```

The suites open real browser windows (extensions need a headed browser). On a Linux
server, prefix the command with `xvfb-run -a`. Temporary files go to your system temp
folder under `gmrv-tests/`.
