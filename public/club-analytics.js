// Public voucher routes only. Analytics runs in the isolated website frame.
// No Google scripts receive the Portal URL, DOM, payment session or voucher code.
(() => {
  const domain = 'bendigoflyingclub.com.au';
  const website = 'https://www.' + domain;
  const shop = '/trial-flight-gift-vouchers';
  const redeem = '/trial-flight-voucher';
  const path = () => location.pathname.replace(/\/$/, '');
  if (location.origin !== 'https://portal.' + domain || window !== top) return;

  const permitted = () => navigator.globalPrivacyControl !== true && navigator.doNotTrack !== '1';
  const choice = () => document.cookie.match(/(?:^|; )bfc_stats_v1=(yes|no)(?:;|$)/)?.[1];
  const consented = () => permitted() && choice() === 'yes';
  const validId = id => typeof id === 'string' && /^voucher-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
  const pendingKey = 'bfc-voucher-sale';
  const panel = document.createElement('aside');
  panel.className = 'bfc-consent';
  panel.setAttribute('aria-label', 'Analytics preferences');
  panel.innerHTML = '<div><strong>Help improve our website</strong><p>Allow Google Analytics cookies to measure visits and purchases on the club website and public voucher pages? <a href="https://www.bendigoflyingclub.com.au/visit/#privacy">Privacy and settings</a></p></div><div><button type="button" value="no">Decline</button><button type="button" value="yes">Allow analytics</button></div>';
  let frame, activePath, ready = false;
  const queue = [];
  let awaitingConsent;
  function send(event, purchase) {
    if (!frame || activePath !== path() || !consented()) return;
    const message = { event, path: activePath, purchase };
    if (ready) frame.contentWindow.postMessage(message, website);
    else queue.push(message);
  }
  function record({id, cents, category, redirect} = {}) {
    if (!consented() || category !== 'voucher' || !validId(id) || !Number.isSafeInteger(cents) || cents < 1) return;
    try {
      if (Date.now() - Number(localStorage.getItem('bfc-sale-' + id)) < 90 * 86400000) return;
    } catch {}
    const purchase = {id, cents, category};
    if (redirect) {
      try {
        sessionStorage.setItem(pendingKey, JSON.stringify({...purchase, time: Date.now()}));
        return;
      } catch {}
    }
    send('purchase', purchase);
  }
  function stop() {
    frame?.remove();
    frame = null;
    activePath = null;
    ready = false;
    queue.length = 0;
  }
  function sync() {
    const route = path();
    if (route !== shop || !permitted() || choice() === 'no') awaitingConsent = undefined;
    if (route !== activePath || !consented()) stop();
    if (route !== shop && route !== redeem) { panel.remove(); return; }
    if (route === shop && permitted() && !choice()) {
      if (!panel.isConnected) document.body.append(panel);
    } else panel.remove();
    if (!consented() || frame) return;
    activePath = route;
    frame = document.createElement('iframe');
    frame.hidden = true;
    frame.title = 'Optional club analytics';
    frame.referrerPolicy = 'no-referrer';
    frame.src = website + '/metrics-frame/';
    document.body.append(frame);
    send('page_view');
    if (awaitingConsent) {
      const purchase = awaitingConsent;
      awaitingConsent = undefined;
      record(purchase);
    }
    if (route === redeem) {
      try {
        const previous = JSON.parse(sessionStorage.getItem(pendingKey));
        sessionStorage.removeItem(pendingKey);
        if (previous && Date.now() - previous.time < 60000) record(previous);
      } catch {}
    }
  }
  panel.addEventListener('click', ({target}) => {
    if (!['yes','no'].includes(target.value)) return;
    document.cookie = 'bfc_stats_v1=' + target.value + '; Domain=' + domain + '; Path=/; Max-Age=15552000; Secure; SameSite=Lax';
    sync();
  });
  window.addEventListener('message', ({origin,source,data}) => {
    if (origin !== website || !frame || source !== frame.contentWindow || !consented() || path() !== activePath) return;
    if (data === 'bfc-ready') {
      ready = true;
      while (queue.length) source.postMessage(queue.shift(), website);
    } else if (validId(data?.ack)) {
      try { localStorage.setItem('bfc-sale-' + data.ack, String(Date.now())); } catch {}
    }
  });
  window.addEventListener('bfc:purchase', ({detail}) => {
    if (path() !== shop || !permitted() || choice() === 'no') return;
    if (!consented()) {
      // Keep only the event fields in memory while the banner is unanswered.
      // Never delay a booking redirect or persist data before opt-in.
      const {id, cents, category} = detail || {};
      awaitingConsent = {id, cents, category};
      return;
    }
    sync();
    record(detail);
  });
  window.addEventListener('pageshow', sync);
  window.addEventListener('focus', sync);
  window.addEventListener('popstate', sync);
  new MutationObserver(sync).observe(document.body, {childList:true,subtree:true});
  sync();
})();
