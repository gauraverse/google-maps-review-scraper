/* ============================================================
   Pacing profiles.

   What actually trips Google's "unusual traffic" check is request
   volume and rhythm from one browser/IP, not whether a scroll event
   looks hand-made. So every profile controls three things:
     1. inside a listing — wheel-sized scroll flicks, randomised dwell
        (log-normal, like real reading), occasional read pauses,
        small scroll-backs and micro-breaks;
     2. between listings — a randomised cool-down;
     3. across the batch — a longer break every few listings.
   Times in ms unless the name ends in "Sec".
   ============================================================ */

export const PROFILES = {
  careful: {
    label: 'Careful',
    blurb: 'Slowest. Best for big batches or a fresh IP.',
    notches: [2, 6],          // wheel notches per flick (~100px each)
    dwellMedian: 1500,        // pause after each flick (median of a log-normal)
    dwellSigma: 0.45,
    readPauseProb: 0.10,      // chance of stopping to "read" after a flick
    readPause: [4000, 11000],
    backScrollProb: 0.07,     // chance of scrolling up a little first
    breakEvery: [120, 220],   // reviews between micro-breaks
    microBreak: [20000, 60000],
    stallLimit: 8,            // empty checks at the bottom before "all loaded"
    stallWait: 1800,
    clickGap: [160, 620],     // between "More" clicks
    look: [2500, 6000],       // looking at the page before acting
    cooldownSec: [60, 180],   // between businesses
    longBreakEvery: [4, 7],   // businesses between long breaks
    longBreakSec: [300, 720],
    profileGapSec: [20, 50]   // between reviewer-profile visits
  },
  balanced: {
    label: 'Balanced',
    blurb: 'Default. Human pace with sensible breaks.',
    notches: [3, 8],
    dwellMedian: 900,
    dwellSigma: 0.45,
    readPauseProb: 0.06,
    readPause: [3000, 8000],
    backScrollProb: 0.05,
    breakEvery: [200, 350],
    microBreak: [12000, 35000],
    stallLimit: 7,
    stallWait: 1500,
    clickGap: [90, 350],
    look: [1800, 4500],
    cooldownSec: [35, 110],
    longBreakEvery: [6, 10],
    longBreakSec: [180, 420],
    profileGapSec: [12, 35]
  },
  fast: {
    label: 'Fast',
    blurb: 'For a handful of small listings. Higher block risk.',
    notches: [4, 10],
    dwellMedian: 520,
    dwellSigma: 0.4,
    readPauseProb: 0.03,
    readPause: [2000, 5000],
    backScrollProb: 0.03,
    breakEvery: [300, 500],
    microBreak: [8000, 20000],
    stallLimit: 6,
    stallWait: 1300,
    clickGap: [50, 200],
    look: [1200, 3000],
    cooldownSec: [20, 60],
    longBreakEvery: [10, 15],
    longBreakSec: [120, 240],
    profileGapSec: [6, 18]
  }
};

export const PACE_KEYS = Object.keys(PROFILES.balanced).filter((k) => k !== 'label' && k !== 'blurb');

export function paceFor(settings) {
  if (settings.profile === 'custom' && settings.customPace) {
    return Object.assign({}, PROFILES.balanced, settings.customPace, { label: 'Custom' });
  }
  return Object.assign({}, PROFILES[settings.profile] || PROFILES.balanced);
}

/* ---------- randomness that looks like people, not dice ---------- */

export function rand(a, b) {
  return a + Math.random() * (b - a);
}

export function randInt(a, b) {
  return Math.floor(rand(a, b + 1));
}

// Triangular: most draws near the middle, the occasional one near the
// edges — closer to how long someone actually waits than a flat range.
export function randTri(a, b) {
  return a + (b - a) * (Math.random() + Math.random()) / 2;
}

/* Rough throughput, for the settings panel only. Assumes ~10 reviews per
   page Google loads and ~260px per review card; real listings vary. */
export function roughReviewsPerMinute(p) {
  const flickPx = ((p.notches[0] + p.notches[1]) / 2) * 105;
  const dwellMean = p.dwellMedian * Math.exp((p.dwellSigma * p.dwellSigma) / 2);
  const readMean = p.readPauseProb * (p.readPause[0] + p.readPause[1]) / 2;
  const stepMs = dwellMean + readMean + 400;
  const cardsPerStep = flickPx / 260;
  const breakMs = ((p.microBreak[0] + p.microBreak[1]) / 2) /
                  ((p.breakEvery[0] + p.breakEvery[1]) / 2);
  const msPerReview = stepMs / cardsPerStep + breakMs;
  return Math.max(1, Math.round(60000 / msPerReview));
}
