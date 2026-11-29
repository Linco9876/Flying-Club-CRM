/** A self-contained, accessible placeholder while an invoice PDF is fetched. */
export function showInvoicePdfLoading(tab: Window) {
  tab.document.open();
  tab.document.write(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Preparing your invoice · Bendigo Flying Club</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f7fb;color:#142d4e;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;min-height:100vh;display:grid;place-items:center;padding:24px}
main{width:100%;max-width:460px;text-align:center}.brand{font-size:13px;font-weight:650;letter-spacing:.12em;text-transform:uppercase;margin-bottom:28px;color:#50647f}
.card{background:white;border:1px solid #e2e8f0;border-radius:24px;padding:40px 28px;box-shadow:0 16px 48px #16335408}.icon{width:72px;height:72px;display:grid;place-items:center;background:#edf4fd;border-radius:20px;margin:0 auto 24px;color:#245d9e}
h1{font-size:24px;letter-spacing:-.025em;margin:0 0 12px;font-weight:650}p{color:#64748b;font-size:15px;line-height:1.65;margin:0}.status{display:flex;align-items:center;justify-content:center;gap:10px;margin-top:28px;font-size:13px;color:#50647f}.spinner{width:16px;height:16px;border:2px solid #dce7f4;border-top-color:#245d9e;border-radius:50%;animation:spin .9s linear infinite}
.note{font-size:12px;margin-top:22px;color:#77869b}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinner{animation:none}}button{margin-top:24px;border:1px solid #d6e0ed;border-radius:10px;background:#fff;color:#142d4e;font:inherit;padding:10px 18px;cursor:pointer}button:focus-visible{outline:3px solid #80b4f0;outline-offset:3px}[hidden]{display:none!important}
</style></head><body><main>
<div class="brand">Bendigo Flying Club</div>
<section class="card" aria-labelledby="heading">
<div class="icon" aria-hidden="true"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg></div>
<h1 id="heading">Preparing your invoice</h1>
<p id="description">Your PDF will open here automatically.<br>This may take a few moments.</p>
<div class="status" role="status"><span class="spinner" aria-hidden="true"></span><span id="status-text">Fetching your invoice from Xero</span></div>
<button id="close" type="button" hidden>Close this tab</button>
</section><p class="note">You can keep using the portal in your other tab.</p>
</main></body></html>`);
  tab.document.close();
  tab.document.getElementById('close')!.onclick = () => tab.close();
  const showError = (message: string) => {
    tab.document.title = 'Invoice unavailable · Bendigo Flying Club';
    tab.document.getElementById('heading')!.textContent = 'Unable to open this invoice';
    // Server error messages are text, never HTML.
    tab.document.getElementById('description')!.textContent = message;
    tab.document.querySelector('.status')!.setAttribute('hidden', '');
    tab.document.getElementById('close')!.removeAttribute('hidden');
    tab.document.querySelector('.note')!.textContent = 'Return to the portal to try again.';
  };
  const showReady = () => {
    tab.document.title = 'Invoice ready · Bendigo Flying Club';
    const icon = tab.document.querySelector<HTMLElement>('.icon')!;
    icon.style.background = '#ecfdf5';
    icon.style.color = '#15803d';
    icon.innerHTML = '<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/></svg>';
    tab.document.getElementById('heading')!.textContent = 'Invoice ready';
    tab.document.getElementById('description')!.textContent = 'Your PDF has finished loading.';
    tab.document.querySelector('.spinner')!.setAttribute('hidden', '');
    tab.document.getElementById('status-text')!.textContent = 'Invoice ready — opening PDF';
  };
  return { showError, showReady };
}
