/* Shared signature footer: version line and the live ⚡ counter — total
   reviews captured on this computer, kept in chrome.storage.local. */
export const SITE = 'https://tools.gauraverse.com/';
export const KEY = 'gmrv.lifetime';

export async function paintSignature() {
  const v = chrome.runtime.getManifest().version;
  document.querySelectorAll('[data-sig-ver]').forEach((el) => { el.textContent = 'V' + v + ' • LOCAL & PRIVATE'; });
  const show = (n) => document.querySelectorAll('[data-sig-count]').forEach((el) => {
    el.textContent = Number(n || 0).toLocaleString('en-IN');
  });
  try {
    const got = await chrome.storage.local.get(KEY);
    show(got[KEY]);
    chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c[KEY]) show(c[KEY].newValue); });
  } catch (e) { show(0); }
}
