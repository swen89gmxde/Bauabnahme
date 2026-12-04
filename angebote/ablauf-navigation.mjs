// The main status portal switches views inside the original document. Neither
// its address nor the protected customer token is copied into another page.
export function mountStatusGuide(overview, guide, triggers, back, browser=window) {
  let lastTrigger;
  for (const trigger of triggers) trigger.addEventListener('click', event => {
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey) return;
    event.preventDefault();
    lastTrigger=trigger;
    overview.hidden=true;guide.hidden=false;
    back.focus({preventScroll:true});browser.scrollTo(0,0);
  });
  back.addEventListener('click',()=>{
    guide.hidden=true;overview.hidden=false;
    lastTrigger?.focus({preventScroll:true});browser.scrollTo(0,0);
  });
}

// Fallback for older cached status pages that still open the standalone guide.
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
  const overview=document.getElementById('status-overview'),guide=document.getElementById('status-guide-view'),back=document.getElementById('back-to-status');
  if(overview&&guide&&back)mountStatusGuide(overview,guide,document.querySelectorAll('[data-status-guide]'),back);
  else if(back)mountFlowReturn(back,document.getElementById('back-to-status-help'));
}
