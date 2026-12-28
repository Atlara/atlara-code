// Branded HTML pages for local OAuth callback servers.
//
// These are served by the loopback HTTP servers that finish an OAuth exchange
// (MCP, Codex/ChatGPT, xAI, Snowflake, DigitalOcean, ...). The functions return
// a fully self-contained HTML string with no external assets, so they work
// offline and drop into any transport (`res.end(...)`, Effect `response.end`,
// etc.).
//
// ATLARA: the visual language mirrors the app: the colors come from the Atlara theme
// (`packages/ui/src/theme/themes/atlara.json`), and the wordmark is the same geometry
// as `packages/ui/src/typography/wordmark/letters.ts`.
// Keep this file in sync with those sources when the brand changes.

export interface CallbackPageOptions {
  /** Friendly integration name shown as a subtitle, e.g. "xAI", "Snowflake", "MCP". */
  provider?: string
  /** Attempt to close the window shortly after success. Defaults to true. */
  autoClose?: boolean
}

export function success(options?: CallbackPageOptions) {
  const provider = options?.provider
  return renderDocument({
    title: "Authorization successful",
    body: renderCard({
      status: "success",
      headline: "Authorization successful",
      message: provider ? `Atlara Code is now connected to ${escapeHtml(provider)}.` : "Atlara Code is now authorized.",
      footnote: "You can close this window.",
    }),
    script: options?.autoClose === false ? undefined : AUTO_CLOSE_SCRIPT,
  })
}

export function error(detail: string, options?: CallbackPageOptions) {
  const provider = options?.provider
  return renderDocument({
    title: "Authorization failed",
    body: renderCard({
      status: "error",
      headline: "Authorization failed",
      message: provider
        ? `Atlara Code couldn't finish connecting to ${escapeHtml(provider)}.`
        : "Atlara Code couldn't complete authorization.",
      detail,
      footnote: "Close this window and try again from Atlara Code.",
    }),
  })
}

export interface BootstrapOptions {
  /** Same-origin path the in-browser script POSTs the parsed callback to. */
  tokenPath: string
  provider?: string
}

// For flows where the credential arrives in the URL fragment (implicit grant),
// the browser must relay it back to the loopback server. This renders a pending
// page whose script reads the fragment, POSTs it to `tokenPath`, then resolves
// to the success or error state in place.
export function bootstrap(options: BootstrapOptions) {
  return renderDocument({
    title: "Finishing sign-in",
    body: renderCard({
      status: "pending",
      headline: "Finishing sign-in",
      message: options.provider
        ? `Completing your ${escapeHtml(options.provider)} authorization.`
        : "Completing authorization.",
      footnote: "You can close this window once sign-in finishes.",
    }),
    script: bootstrapScript(options),
  })
}

export * as OauthCallbackPage from "./page.js"

type Status = "pending" | "success" | "error"

function renderCard(input: { status: Status; headline: string; message: string; detail?: string; footnote: string }) {
  const detail = input.detail?.trim()
  return `<main class="card" id="oc-card" data-status="${input.status}" role="status" aria-live="polite">
      <div class="brand">${WORDMARK}</div>
      <div class="status" aria-hidden="true">
        <span class="icon icon-pending">${ICON_SPINNER}</span>
        <span class="icon icon-success">${ICON_CHECK}</span>
        <span class="icon icon-error">${ICON_CROSS}</span>
      </div>
      <h1 class="headline" id="oc-headline">${escapeHtml(input.headline)}</h1>
      <p class="message" id="oc-message">${input.message}</p>
      <pre class="detail" id="oc-detail"${detail ? "" : " hidden"}>${detail ? escapeHtml(detail) : ""}</pre>
      <p class="footnote" id="oc-footnote">${escapeHtml(input.footnote)}</p>
    </main>`
}

function renderDocument(input: { title: string; body: string; script?: string }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(input.title)} · Atlara Code</title>
    <style>${STYLES}</style>
  </head>
  <body>
    ${input.body}${input.script ? `\n    <script>${input.script}</script>` : ""}
  </body>
</html>`
}

const AUTO_CLOSE_SCRIPT = `setTimeout(function(){try{window.close()}catch(e){}},2500)`

function bootstrapScript(options: BootstrapOptions) {
  return `var PROVIDER=${scriptString(options.provider ?? "")};
var TOKEN_URL=new URL(${scriptString(options.tokenPath)},window.location.origin).href;
(function(){
  var card=document.getElementById("oc-card"),headline=document.getElementById("oc-headline"),message=document.getElementById("oc-message"),detail=document.getElementById("oc-detail"),footnote=document.getElementById("oc-footnote");
  function fail(text){card.dataset.status="error";headline.textContent="Authorization failed";message.textContent=PROVIDER?("Atlara Code couldn't finish connecting to "+PROVIDER+"."):"Atlara Code couldn't complete authorization.";if(text){detail.textContent=text;detail.hidden=false}footnote.textContent="Close this window and try again from Atlara Code."}
  function ok(){card.dataset.status="success";headline.textContent="Authorization successful";message.textContent=PROVIDER?("Atlara Code is now connected to "+PROVIDER+"."):"Atlara Code is now authorized.";detail.hidden=true;footnote.textContent="You can close this window.";setTimeout(function(){try{window.close()}catch(e){}},2500)}
  try{
    var hash=new URLSearchParams((window.location.hash||"").slice(1));
    var search=new URLSearchParams(window.location.search||"");
    var err=hash.get("error")||search.get("error");
    var errDescription=hash.get("error_description")||search.get("error_description");
    var body=err?{error:err,error_description:errDescription||""}:{access_token:hash.get("access_token")||"",expires_in:hash.get("expires_in")||"0",state:hash.get("state")||""};
    fetch(TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(function(res){
      if(!res.ok)return res.text().catch(function(){return""}).then(function(t){throw new Error(t||("callback failed ("+res.status+")"))});
      if(err){fail(errDescription||err);return}
      ok();
    }).catch(function(e){fail(String(e&&e.message?e.message:e))});
  }catch(e){fail(String(e&&e.message?e.message:e))}
})()`
}

function scriptString(value: string) {
  return JSON.stringify(value).replaceAll("<", "\\u003c")
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

// Curated subset of the Atlara theme (packages/ui/src/theme/themes/atlara.json). Default is
// light; dark applies via prefers-color-scheme. The [data-theme] selectors let a
// host force a scheme without changing the default.
const LIGHT_VARS = `
    --oc-bg: #f5f7fb;
    --oc-card: #ffffff;
    --oc-text-strong: #0f172a;
    --oc-text-base: #475569;
    --oc-text-weak: #64748b;
    --oc-border-weak: #cbd5e1;
    --oc-success: #047857;
    --oc-error: #b91c1c;
    --oc-detail-bg: #fff8f6;
    --oc-detail-border: #fdc3b7;
    --oc-accent: #0369a1;
    --oc-shadow: 0 16px 48px -6px rgba(0,0,0,.10), 0 6px 12px -2px rgba(0,0,0,.05), 0 1px 2px rgba(0,0,0,.06);`

const DARK_VARS = `
    --oc-bg: #060c14;
    --oc-card: #0e1626;
    --oc-text-strong: #f1f5f9;
    --oc-text-base: #a3b1c4;
    --oc-text-weak: #7588a1;
    --oc-border-weak: #263652;
    --oc-success: #34d399;
    --oc-error: #f87171;
    --oc-detail-bg: #28110c;
    --oc-detail-border: #6a1206;
    --oc-accent: #7dd3fc;
    --oc-shadow: 0 16px 48px -6px rgba(0,0,0,.55), 0 6px 12px -2px rgba(0,0,0,.35), 0 1px 2px rgba(0,0,0,.4);`

const STYLES = `
  :root { color-scheme: light dark;${LIGHT_VARS}
    --oc-font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    --oc-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${DARK_VARS} } }
  :root[data-theme="dark"] {${DARK_VARS} }
  :root[data-theme="light"] {${LIGHT_VARS} }

  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    background: var(--oc-bg);
    color: var(--oc-text-base);
    font-family: var(--oc-font-sans);
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  .card {
    width: min(100%, 28rem);
    padding: 2.25rem 2rem 1.75rem;
    background: var(--oc-card);
    border: 1px solid var(--oc-border-weak);
    border-radius: 14px;
    box-shadow: var(--oc-shadow);
    text-align: center;
  }
  .brand { display: flex; justify-content: center; margin-bottom: 1.75rem; }
  .brand svg { height: 19px; width: auto; }
  .status { display: flex; justify-content: center; margin-bottom: 1.125rem; }
  .icon { display: none; line-height: 0; }
  .icon svg { display: block; }
  .card[data-status="pending"] .icon-pending,
  .card[data-status="success"] .icon-success,
  .card[data-status="error"] .icon-error { display: block; }
  .icon-success { color: var(--oc-success); }
  .icon-error { color: var(--oc-error); }
  .icon-pending { color: var(--oc-text-weak); }
  .headline { margin: 0; font-size: 1.1875rem; font-weight: 500; line-height: 1.3; letter-spacing: -0.012em; color: var(--oc-text-strong); }
  .message { margin: 0.5rem 0 0; font-size: 0.9375rem; color: var(--oc-text-base); }
  .detail {
    margin: 1.25rem 0 0;
    padding: 0.75rem 0.875rem;
    text-align: left;
    font-family: var(--oc-font-mono);
    font-size: 0.8125rem;
    line-height: 1.55;
    color: var(--oc-text-strong);
    background: var(--oc-detail-bg);
    border: 1px solid var(--oc-detail-border);
    border-radius: 8px;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 9.5rem;
    overflow: auto;
  }
  .detail[hidden] { display: none; }
  .footnote { margin: 1.5rem 0 0; font-size: 0.8125rem; color: var(--oc-text-weak); }
  .spinner { animation: oc-spin 0.8s linear infinite; transform-origin: center; }
  @keyframes oc-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
`

// ATLARA: same path geometry as packages/ui/src/typography/wordmark/letters.ts.
const WORDMARK = `<svg class="wordmark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2362 300" aria-label="Atlara Code" role="img">
        <g fill="var(--oc-text-strong)">
          <path d="M0.6 176.3C0.6 152.7 5.5 131.9 15.3 113.7C25.1 95.5 38.4 81.4 55.3 71.3C72.2 61.3 90.9 56.2 111.3 56.2C129.8 56.2 145.9 59.8 159.7 67.1C173.5 74.3 184.5 83.3 192.7 94.1L192.7 60.1L241.7 60.1L241.7 294.7L192.7 294.7L192.7 259.8C184.5 270.9 173.2 280.1 159 287.5C144.8 294.8 128.7 298.5 110.5 298.5C90.3 298.5 71.9 293.4 55.1 283C38.4 272.6 25.1 258.2 15.3 239.6C5.5 221 0.6 199.9 0.6 176.3ZM192.7 177.2C192.7 161 189.4 146.9 182.7 135C176 123.1 167.3 114 156.5 107.7C145.7 101.5 134.1 98.4 121.6 98.4C109.1 98.4 97.4 101.4 86.6 107.5C75.9 113.6 67.1 122.6 60.5 134.4C53.8 146.1 50.4 160.1 50.4 176.3C50.4 192.5 53.8 206.7 60.5 218.9C67.1 231.1 75.9 240.4 86.9 246.8C97.8 253.2 109.4 256.4 121.6 256.4C134.1 256.4 145.7 253.3 156.5 247C167.3 240.8 176 231.6 182.7 219.5C189.4 207.5 192.7 193.3 192.7 177.2Z" />
          <path d="M287.7 1.7L336.6 1.7L336.6 60.1L393.7 60.1L393.7 99.7L336.6 99.7L336.6 229.5C336.6 238.3 338.7 244.7 342.8 248.5C346.9 252.3 354 254.2 363.9 254.2L393.7 254.2L393.7 294.7L355.4 294.7C333.5 294.7 316.8 289.6 305.1 279.4C293.5 269.2 287.7 252.5 287.7 229.5Z" />
          <path d="M438.4 1.8H487V294.7H438.4Z" />
          <path d="M531.8 176.3C531.8 152.7 536.7 131.9 546.5 113.7C556.3 95.5 569.7 81.4 586.6 71.3C603.4 61.3 622.1 56.2 642.6 56.2C661 56.2 677.1 59.8 690.9 67.1C704.7 74.3 715.7 83.3 723.9 94.1L723.9 60.1L772.9 60.1L772.9 294.7L723.9 294.7L723.9 259.8C715.7 270.9 704.4 280.1 690.2 287.5C676.1 294.8 659.9 298.5 641.7 298.5C621.5 298.5 603.1 293.4 586.3 283C569.6 272.6 556.3 258.2 546.5 239.6C536.7 221 531.8 199.9 531.8 176.3ZM723.9 177.2C723.9 161 720.6 146.9 713.9 135C707.2 123.1 698.5 114 687.7 107.7C676.9 101.5 665.3 98.4 652.8 98.4C640.3 98.4 628.6 101.4 617.9 107.5C607.1 113.6 598.3 122.6 591.7 134.4C585 146.1 581.7 160.1 581.7 176.3C581.7 192.5 585 206.7 591.7 218.9C598.3 231.1 607.1 240.4 618.1 246.8C629 253.2 640.6 256.4 652.8 256.4C665.3 256.4 676.9 253.3 687.7 247C698.5 240.8 707.2 231.6 713.9 219.5C720.6 207.5 723.9 193.3 723.9 177.2Z" />
          <path d="M866.8 94.1C873.9 82.2 883.4 72.9 895.2 66.2C907 59.6 920.9 56.2 937.1 56.2L937.1 106.5L924.8 106.5C905.7 106.5 891.3 111.3 881.5 121C871.7 130.6 866.8 147.4 866.8 171.2L866.8 294.7L818.3 294.7L818.3 60.1L866.8 60.1L866.8 94.1Z" />
          <path d="M967.1 176.3C967.1 152.7 972 131.9 981.8 113.7C991.6 95.5 1004.9 81.4 1021.8 71.3C1038.7 61.3 1057.4 56.2 1077.8 56.2C1096.3 56.2 1112.4 59.8 1126.1 67.1C1139.9 74.3 1150.9 83.3 1159.1 94.1L1159.1 60.1L1208.1 60.1L1208.1 294.7L1159.1 294.7L1159.1 259.8C1150.9 270.9 1139.7 280.1 1125.5 287.5C1111.3 294.8 1095.1 298.5 1076.9 298.5C1056.8 298.5 1038.3 293.4 1021.6 283C1004.8 272.6 991.6 258.2 981.8 239.6C972 221 967.1 199.9 967.1 176.3ZM1159.1 177.2C1159.1 161 1155.8 146.9 1149.1 135C1142.5 123.1 1133.7 114 1122.9 107.7C1112.2 101.5 1100.5 98.4 1088 98.4C1075.5 98.4 1063.9 101.4 1053.1 107.5C1042.3 113.6 1033.6 122.6 1026.9 134.4C1020.2 146.1 1016.9 160.1 1016.9 176.3C1016.9 192.5 1020.2 206.7 1026.9 218.9C1033.6 231.1 1042.4 240.4 1053.3 246.8C1064.2 253.2 1075.8 256.4 1088 256.4C1100.5 256.4 1112.2 253.3 1122.9 247C1133.7 240.8 1142.5 231.6 1149.1 219.5C1155.8 207.5 1159.1 193.3 1159.1 177.2Z" />
        </g>
        <g fill="var(--oc-accent)">
          <path d="M1529.9 116.7A120 120 0 1 0 1529.9 240.3L1489.6 216.1A73 73 0 1 1 1489.6 140.9Z" />
          <path d="M1816 178.5A120 120 0 1 0 1576 178.5A120 120 0 1 0 1816 178.5ZM1769 178.5A73 73 0 1 1 1623 178.5A73 73 0 1 1 1769 178.5Z" />
          <path d="M2039.5 3H2086.5V294H2039.5V273.7A120 120 0 1 1 2039.5 83.3ZM2039.5 178.5A73 73 0 1 0 1893.5 178.5A73 73 0 1 0 2039.5 178.5Z" />
          <path d="M2357.2 208.5A120 120 0 1 0 2332.9 255.6L2296.9 225.4A73 73 0 0 1 2174.4 208.5ZM2170 161.5A73 73 0 0 1 2312 161.5Z" />
        </g>
      </svg>`

const ICON_CHECK = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.4 2.4 4.6-5.4" /></svg>`

const ICON_CROSS = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></svg>`

const ICON_SPINNER = `<svg class="spinner" viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" opacity="0.2" /><path d="M21 12a9 9 0 0 0-9-9" /></svg>`
