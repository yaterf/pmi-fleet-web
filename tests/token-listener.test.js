// token-listener.test.js - checks who the auto.pmiupstatesc.com page hands the PMI Fleet sign-in to.
// Runs the real inline script from index.html against fake windows. Node only, no packages:
//   node tests/token-listener.test.js              (tests ../index.html)
//   node tests/token-listener.test.js <file.html>  (tests another copy, for example an older version)
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');

var FILE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'index.html');
var HTML = fs.readFileSync(FILE, 'utf8');
var scripts = [], re = /<script>([\s\S]*?)<\/script>/g, m;
while ((m = re.exec(HTML))) scripts.push(m[1]);

// PMI Fleet's Apps Script sandbox host: the "sandboxHost" value in the page served at APP_URL (README: "Sign-in backup").
var OWN = 'https://n-37ujsiuucvrzhghq2qyfqvcogcnyagzsdqoksyi-0lu-script.googleusercontent.com';
var TOKEN = 'test-token-not-a-real-session';

var fails = 0, passes = 0;
function check(name, cond, extra) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { fails++; console.log('  FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}

// A fake browser window. parent defaults to itself, which is what a top-level window reports.
function makeWin(name, parent) {
  var w = { name: name, posted: [] };
  w.parent = parent || w;
  w.postMessage = function (data, targetOrigin) { w.posted.push({ data: data, targetOrigin: targetOrigin }); };
  return w;
}

// Loads the page into a fresh fake browser. The vm context is the page's own window.
function loadPage() {
  var listeners = {}, store = {}, warnings = [], els = {};
  function el(id) {
    if (!els[id]) els[id] = { id: id, hidden: true, href: '', innerHTML: '', src: '', addEventListener: function () {}, classList: { add: function () {} } };
    return els[id];
  }
  var ctx = {
    console: { log: function () {}, warn: function (s) { warnings.push(String(s)); }, error: function () {} },
    document: { getElementById: el },
    navigator: { userAgent: 'node-test', platform: 'Win32', maxTouchPoints: 0 },
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; }
    },
    matchMedia: function () { return { matches: false }; },
    setTimeout: function () { return 0; },
    addEventListener: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    Date: Date, Number: Number, String: String
  };
  ctx.window = ctx;
  ctx.posted = [];
  ctx.postMessage = function (data, targetOrigin) { ctx.posted.push({ data: data, targetOrigin: targetOrigin }); };
  ctx.parent = ctx;
  ctx.top = ctx;
  vm.createContext(ctx);

  // The app frame, nested the way Google serves it: our iframe holds the script.google.com wrapper,
  // which holds the sandbox frame, which holds the frame the app's own HTML runs in.
  var wrapper = makeWin('script.google.com wrapper', ctx);
  var sandbox = makeWin('sandbox frame', wrapper);
  var app = makeWin('app html frame', sandbox);
  el('app').contentWindow = wrapper;

  scripts.forEach(function (s, i) { vm.runInContext(s, ctx, { filename: 'index.html script ' + i }); });

  return {
    ctx: ctx, store: store, warnings: warnings, frame: el('app'),
    wrapper: wrapper, sandbox: sandbox, app: app,
    send: function (source, origin, data) {
      var ev = { source: source, origin: origin, data: data };
      (listeners.message || []).forEach(function (fn) { fn(ev); });
    }
  };
}

function askFor(page, source, origin) {
  source.posted.length = 0;
  page.send(source, origin, { type: 'pmi-fleet:get-token' });
  return source.posted;
}
function gotToken(posted) {
  return posted.some(function (p) { return p.data && p.data.type === 'pmi-fleet:token' && p.data.token === TOKEN; });
}
function seeded() { var p = loadPage(); p.store.pmiFleetSession = TOKEN; return p; }

console.log('file: ' + FILE);

console.log('page still loads the app as before');
var p0 = loadPage();
check('one inline script found', scripts.length === 1, String(scripts.length));
check('app frame src is the Apps Script web app', /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(p0.frame.src), p0.frame.src);

console.log('allowed origin list is exact');
var list = (HTML.match(/APP_FRAME_ORIGINS\s*=\s*\[([^\]]*)\]/) || [])[1];
var entries = list ? list.split(',').map(function (s) { return s.trim().replace(/^'|'$/g, ''); }).filter(Boolean) : [];
check('APP_FRAME_ORIGINS is defined', entries.length > 0);
check('every entry is a bare https Apps Script sandbox origin (no path, no wildcard, no port)',
  entries.length > 0 && entries.every(function (o) { return /^https:\/\/n-[a-z0-9]+-[0-9]+lu-script\.googleusercontent\.com$/.test(o); }),
  JSON.stringify(entries));
check('script.google.com is not on the list', entries.indexOf('https://script.google.com') < 0);
check('the live sandbox host is on the list', entries.indexOf(OWN) >= 0);

console.log('our own frame gets the token');
var p = seeded();
var got = askFor(p, p.app, OWN);
check('app HTML frame (2 levels inside our frame) gets the token', gotToken(got), JSON.stringify(got));
check('reply goes only to the asking origin', got.length === 1 && got[0].targetOrigin === OWN, JSON.stringify(got));
check('sandbox frame (1 level inside) gets the token', gotToken(askFor(p, p.sandbox, OWN)));
var empty = loadPage(), gotEmpty = askFor(empty, empty.app, OWN);
check('with no backup stored, our frame gets token null', gotEmpty.length === 1 && gotEmpty[0].data.token === null, JSON.stringify(gotEmpty));

console.log('another window gets nothing');
p = seeded();
var opener = makeWin('page that opened auto.pmiupstatesc.com as a popup');
check('a top-level window with the right origin gets nothing', askFor(p, opener, OWN).length === 0);
var framer = makeWin('page that frames auto.pmiupstatesc.com');
p.ctx.parent = framer; p.ctx.top = framer;
check('the page framing us gets nothing', askFor(p, framer, OWN).length === 0);
check('our own page window gets nothing', askFor(p, p.ctx, OWN).length === 0);

console.log('an iframe that is not ours gets nothing');
p = seeded();
var evilTop = makeWin('attacker page');
var evilFrame = makeWin('attacker iframe', evilTop);
check('an iframe in another page, right origin, gets nothing', askFor(p, evilFrame, OWN).length === 0);
var evilNested = makeWin('attacker nested iframe', evilFrame);
check('a nested iframe in another page, right origin, gets nothing', askFor(p, evilNested, OWN).length === 0);
var sibling = makeWin('sibling iframe next to us', framer);
check('a sibling iframe on a page that frames us gets nothing', askFor(p, sibling, OWN).length === 0);
var lookalike = makeWin('script.google.com wrapper');   // same name and shape as ours, but a different window
var fakeChild = makeWin('child of a lookalike', lookalike);
check('a frame inside a different window that looks like ours gets nothing', askFor(p, fakeChild, OWN).length === 0);

console.log('a wrong origin gets nothing, even from inside our frame');
p = seeded();
var wrong = [
  'https://script.google.com',
  'https://n-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-0lu-script.googleusercontent.com',
  'https://n-37ujsiuucvrzhghq2qyfqvcogcnyagzsdqoksyi-1lu-script.googleusercontent.com',
  OWN + '.evil.example',
  'https://evil.example/' + OWN,
  'https://x' + OWN.slice(8),
  OWN.replace('https:', 'http:'),
  OWN + '/',
  OWN + ':443',
  OWN.toUpperCase(),
  'https://drive.google.com',
  'https://auto.pmiupstatesc.com',
  'null',
  '',
  undefined
];
wrong.forEach(function (o) {
  check('origin ' + JSON.stringify(o) + ' from the app frame gets nothing', askFor(p, p.app, o).length === 0);
});
var nested = makeWin('Drive viewer nested inside the app', p.app);
check('a different-origin frame nested inside our app gets nothing', askFor(p, nested, 'https://drive.google.com').length === 0);
check('the wrapper itself (script.google.com) gets nothing', askFor(p, p.wrapper, 'https://script.google.com').length === 0);
check('a wrong origin inside our frame is logged for diagnosis', p.warnings.length > 0 && /APP_FRAME_ORIGINS/.test(p.warnings[0]));
var pw = seeded(); askFor(pw, opener, OWN); askFor(pw, evilFrame, 'https://evil.example');
check('foreign windows are not logged', pw.warnings.length === 0, JSON.stringify(pw.warnings));

console.log('only our own frame can change or clear the backup');
p = seeded();
p.send(opener, OWN, { type: 'pmi-fleet:set-token', token: 'attacker-token' });
check('another window cannot replace the token', p.store.pmiFleetSession === TOKEN);
p.send(evilFrame, OWN, { type: 'pmi-fleet:set-token', token: null });
check('an iframe that is not ours cannot clear the token', p.store.pmiFleetSession === TOKEN);
p.send(p.app, 'https://drive.google.com', { type: 'pmi-fleet:set-token', token: 'x' });
check('a wrong origin inside our frame cannot replace the token', p.store.pmiFleetSession === TOKEN);
p.send(p.app, OWN, { type: 'pmi-fleet:set-token', token: 'new-test-token' });
check('our own frame can save a new token', p.store.pmiFleetSession === 'new-test-token');
p.send(p.app, OWN, { type: 'pmi-fleet:set-token', token: null });
check('our own frame can clear the token on sign out', !Object.prototype.hasOwnProperty.call(p.store, 'pmiFleetSession'));

console.log('how far inside our frame a sender may sit');
function chain(from, steps) { var w = from; for (var i = 0; i < steps; i++) w = makeWin('level ' + (i + 1), w); return w; }
p = seeded();
check('5 levels inside our frame gets the token', gotToken(askFor(p, chain(p.wrapper, 5), OWN)));
check('6 levels inside our frame gets nothing', askFor(p, chain(p.wrapper, 6), OWN).length === 0);
var loop = makeWin('loop a'); var loopB = makeWin('loop b', loop); loop.parent = loopB;
check('a parent loop ends and gets nothing', askFor(p, loop, OWN).length === 0);

console.log('odd senders and messages are ignored without errors');
p = seeded();
var threw = null;
try {
  p.send(null, OWN, { type: 'pmi-fleet:get-token' });
  p.send(undefined, OWN, { type: 'pmi-fleet:get-token' });
  var guarded = { posted: [], postMessage: function (d, o) { guarded.posted.push(d); } };
  Object.defineProperty(guarded, 'parent', { get: function () { throw new Error('blocked'); } });
  p.send(guarded, OWN, { type: 'pmi-fleet:get-token' });
  check('a window whose parent cannot be read gets nothing', guarded.posted.length === 0);
  p.send(p.app, OWN, 'pmi-fleet:get-token');
  p.send(p.app, OWN, null);
  p.send(p.app, OWN, { type: 'something-else' });
  p.send(p.app, OWN, ['pmi-fleet:get-token']);
} catch (e) { threw = e; }
check('no errors from odd senders or data', threw === null, threw && threw.message);
check('non-request messages from our frame get no reply', p.app.posted.length === 0, JSON.stringify(p.app.posted));
check('the token is untouched', p.store.pmiFleetSession === TOKEN);

console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
