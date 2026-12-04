// Return to the exact personal status page via browser history. No customer
// identifier or secret is copied into the guide URL, storage or a new request.
export function mountFlowReturn(button, help, browser = window) {
  if (new URLSearchParams(browser.location.search).get('von') !== 'status') return;
  button.hidden = false;
  button.addEventListener('click', () => {
    if (browser.history.length <= 1) { help.hidden = false; return; }
    // Where available, avoid going back to an unrelated page (e.g. a shared
    // guide URL opened independently). Older browsers use ordinary history.
    if (browser.navigation?.entries && browser.navigation.currentEntry) {
      const previous = browser.navigation.entries()[browser.navigation.currentEntry.index - 1];
      const status = new URL('status.html', browser.location.href);
      if (!previous?.url) { help.hidden = false; return; }
      const from = new URL(previous.url);
      if (from.origin !== status.origin || from.pathname !== status.pathname) {
        help.hidden = false;
        return;
      }
    }
    browser.history.back();
  });
}

if (typeof document !== 'undefined') {
  mountFlowReturn(document.getElementById('back-to-status'),document.getElementById('back-to-status-help'));
}
