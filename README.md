# PMI Fleet entry page

Serves https://auto.pmiupstatesc.com. The page frames the PMI Fleet Google Apps Script web app so the team has a branded address.
The app code and data live in Apps Script and Google Sheets, not here.

## Sign-in backup

The app frame is credentialless, so its own storage does not last. This page keeps a backup copy of the
PMI Fleet sign-in (localStorage `pmiFleetSession`) and trades it with the app frame by postMessage.
The sign-in lasts for years, so the page answers a `pmi-fleet:get-token` or `pmi-fleet:set-token` message
only when both are true:

1. The sender is inside this page's own app frame: the message's `source` is the frame's window or a window
   nested in it, at most 5 `.parent` steps up. A page that opened this one as a popup, a page that frames
   this one, and any frame that is not ours get nothing.
2. The sender's origin is exactly one of `APP_FRAME_ORIGINS` in `index.html`: PMI Fleet's own Apps Script
   sandbox host, `https://n-37ujsiuucvrzhghq2qyfqvcogcnyagzsdqoksyi-0lu-script.googleusercontent.com`.
   script.google.com only hosts Google's wrapper and is not on the list.

If Google ever moves the sandbox host, people get asked for an emailed code on every open and the browser
console shows "PMI Fleet: sign-in message from ... ignored". To read the current host, open the app URL
(`APP_URL` in `index.html`) and find `sandboxHost` in the page source, or:
`curl -s <APP_URL> | grep -o "n-[a-z0-9]*-[0-9]*lu-script.googleusercontent.com" | sort -u`
Then update `APP_FRAME_ORIGINS` and `OWN` in `tests/token-listener.test.js`, and bump the cache in `sw.js`.

## Tests

`node tests/token-listener.test.js` runs the page's real script against fake windows (Node only, no
packages). Pass a file path to test another copy of the page.

## Publishing

GitHub Pages publishes `main`. When `index.html` or another shell file changes, bump `CACHE` in `sw.js`
so installed apps pick up the new page.
