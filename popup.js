/* Popup: hands the current listing to the dashboard, or opens it. All the
   scraping happens in the dashboard's worker window. */

import { isMapsUrl } from './lib/urls.js';
import { paintSignature } from './lib/signature.js';

paintSignature();

const $ = (id) => document.getElementById(id);
const DASH = chrome.runtime.getURL('dashboard.html');


async function openDashboard() {
  const [existing] = await chrome.tabs.query({ url: DASH });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: DASH, active: true });
  }
}

async function handOver(url, startNow) {
  const got = await chrome.storage.local.get('gmrv.inbox');
  const inbox = (got['gmrv.inbox'] || []).concat([url]);
  await chrome.storage.local.set({ 'gmrv.inbox': inbox, 'gmrv.autostart': !!startNow });
  await openDashboard();
  window.close();
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab && tab.url;
  const here = $('here');

  if (isMapsUrl(url) && /\/maps\/place\//.test(url)) {
    const name = (tab.title || '').replace(/\s*-\s*Google Maps\s*$/i, '') || 'This listing';
    here.className = 'ok';
    here.innerHTML = '';
    const strong = document.createElement('strong');
    strong.textContent = name;
    const span = document.createElement('span');
    span.textContent = 'Google Maps listing';
    here.append(strong, span);
    $('scrapeNow').disabled = false;
    $('addOnly').disabled = false;
    $('scrapeNow').addEventListener('click', () => handOver(url, true));
    $('addOnly').addEventListener('click', () => handOver(url, false));
  } else {
    here.innerHTML = '<span>Open a business on Google Maps to send it from here — or paste many links into the dashboard.</span>';
  }

  const got = await chrome.storage.local.get('gmrv.queue');
  const q = got['gmrv.queue'] || [];
  if (q.length) {
    const c = (s) => q.filter((j) => j.status === s).length;
    $('counts').textContent = 'Queue: ' + q.length + ' · ' + c('done') + ' done · ' + c('queued') + ' waiting' +
      (c('running') ? ' · 1 running' : '');
  }
})();

$('openDash').addEventListener('click', async () => { await openDashboard(); window.close(); });
