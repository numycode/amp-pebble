// PebbleKit JS (phone). Bridges the watch app to this pbw's own plugin:
// - watch -> phone: CMD "hello" | "poll" | "clear" | "send" | "new" (the last two with TEXT)
// - phone -> watch: one header message (STATE, SENT, AGE, CHOICES, REV, PARTS),
//   then PARTS body messages (REV, PART, BODY), or a TOAST line.
// Puck's text is untrusted: it is cleaned up for display and nothing else.

var PLUGIN = 'ca09a474-73e1-4b70-81b5-bdf26e63bd74'; // this pbw's uuid (package.json)
var PART_BYTES = 320; // app message frames carry about 450 bytes; leave room for keys
var FIELD_BYTES = 180; // SENT and CHOICES
// What the watch app can lay out: a 5000-byte reply ran it out of memory in the emulator.
var MAX_BODY_BYTES = 3000;
var MORE = '\u2026\n\nThe rest is in Amp.';

// ---------------------------------------------------------------- outbox

// App messages go one at a time: a second send while one is in flight is refused.
var outbox = [];
var sending = false;
var retry = null; // the pending retry; also run early by any message from the watch, in case
                  // iOS holds back this timer while the Pebble app is in the background

function retryNow() {
  if (!retry) return;
  var go = retry;
  retry = null;
  go();
}

function pump() {
  if (sending || !outbox.length) return;
  sending = true;
  var entry = outbox.shift();
  function next() { sending = false; pump(); }
  Pebble.sendAppMessage(entry.msg, next, function () {
    // These messages only update the display, so retrying is safe (unlike sends to Puck).
    // The watch refuses them while the app is still starting.
    entry.tries += 1;
    console.log('watch refused an update (try ' + entry.tries + ')');
    if (entry.tries < 4) {
      outbox.unshift(entry);
      retry = next;
      setTimeout(retryNow, 400 * entry.tries);
    } else {
      console.log('watch did not take an update; resending on the next refresh');
      lastSignature = null;
      outbox = [];
      next();
    }
  });
}

function toWatch(msg) {
  outbox.push({ msg: msg, tries: 0 });
  pump();
}

// ---------------------------------------------------------------- text

function utf8Length(ch) {
  var c = ch.codePointAt(0);
  return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
}

// Splits text into pieces of at most maxBytes UTF-8 bytes, never inside a character.
function splitBytes(text, maxBytes) {
  var parts = [];
  var part = '';
  var bytes = 0;
  for (var ch of text) {
    var n = utf8Length(ch);
    if (bytes + n > maxBytes) {
      parts.push(part);
      part = '';
      bytes = 0;
    }
    part += ch;
    bytes += n;
  }
  if (part) parts.push(part);
  return parts;
}

function clipBytes(text, maxBytes) {
  var parts = splitBytes(text, maxBytes - 3);
  return parts.length > 1 ? parts[0] + '\u2026' : parts[0] || '';
}

// Puck answers in Markdown; the watch shows plain text.
function plain(text) {
  return String(text || '')
    .replace(/```[^\n]*\n?/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '\u2022 ')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Cuts a long reply at a word and says so, rather than stopping mid-sentence without a sign.
function clipBody(text) {
  var parts = splitBytes(text, MAX_BODY_BYTES - 40);
  if (parts.length < 2) return text;
  var cut = parts[0];
  var space = cut.search(/\s\S*$/);
  if (space > cut.length - 40) cut = cut.slice(0, space);
  return cut.replace(/\s+$/, '') + MORE;
}

// ---------------------------------------------------------------- state to the watch

var lastSignature = null; // what the watch has; unchanged updates are not resent
var lastView = null;
var denied = false; // set when an action is refused for permissions, cleared by the next send

function prop(p, name, shape) {
  var v = p[name] && p[name][shape || 'longText'];
  return v ? (v.text !== undefined ? v.text : v.value) : null;
}

function viewFrom(p) {
  var state = prop(p, 'state') || 'idle';
  var question = prop(p, 'question');
  var body = state === 'waiting_for_user' ? question
    : prop(p, 'error') || prop(p, 'reply') || '';
  var sentAt = prop(p, 'sent_at', 'timestamp');
  return {
    state: state,
    sent: plain(prop(p, 'sent')),
    sentAt: sentAt,
    choices: state === 'waiting_for_user' ? prop(p, 'choices') || '' : '',
    body: clipBody(plain(body)),
  };
}

function push(view, force) {
  if (denied) view = { state: 'denied', sent: view.sent, choices: '', body: '' };
  var signature = JSON.stringify([view.state, view.sent, view.choices, view.body]);
  if (!force && signature === lastSignature) return;
  lastSignature = signature;
  var parts = view.body ? splitBytes(view.body, PART_BYTES) : [];
  var rev = (Date.now() / 1000 | 0) % 100000;
  var age = view.sentAt ? Math.max(0, Math.round(Date.now() / 1000 - view.sentAt)) : 0;
  console.log('to watch: ' + view.state + ' (' + parts.length + ' parts)');
  toWatch({
    STATE: view.state,
    SENT: clipBytes(view.sent, FIELD_BYTES),
    AGE: age,
    CHOICES: clipBytes(view.choices, FIELD_BYTES),
    REV: rev,
    PARTS: parts.length,
  });
  parts.forEach(function (body, i) { toWatch({ REV: rev, PART: i, BODY: body }); });
}

function update(view, force) {
  lastView = view;
  push(view, force);
}

// Asks the plugin to re-check Puck while a reply is pending or a question is open. The watch
// sends CMD "poll" every few seconds for this: the phone re-reads sources far less often than
// the emulator, and timers here don't run while iOS has the Pebble app in the background.
// Reads only; never while our own send is in flight.
var POLLED = { sending: true, queued: true, working: true, waiting_for_user: true };
var polling = false;
var sendInFlight = false;
var sentSince = 0; // seconds; when this app last sent, so older source data is stale
var clearedAt = 0; // seconds; when the watch went back to Ready, so older source data is stale

function poll() {
  if (polling || sendInFlight || !lastView || !POLLED[lastView.state]) return;
  polling = true;
  function done(result) {
    polling = false;
    if (result && !result.ok) console.log('refresh: ' + result.code);
  }
  Pebble.invokeAction({ plugin: PLUGIN, action: 'refresh', args: {} }).then(done, function () { done(null); });
}

// Installing asks only about Internet: the Pebble app leaves the plugin's own permissions out of
// the install review, because the plugin isn't installed yet, and asks about them once the app
// runs (AGENTS.md). Until they're answered the watch shows its "Allow Amp" card; the watch's polls
// re-check, so the card closes by itself. InvokeAction on our own plugin is never checked when
// used (mobileapp PluginClient.run), so it never holds the card: a send works without it, and a
// card raised after that send would hide its reply and invite a second send.
var PERMISSIONS = ['Internet/ampcode.com', PLUGIN + ':SendToAmp', PLUGIN + ':InvokeAction'];
var checking = false;

function checkPermissions() {
  if (checking || !Pebble.permissions || !Pebble.permissions.query) return; // the emulator has none
  checking = true;
  Promise.all(PERMISSIONS.map(function (key) { return Pebble.permissions.query(key); })).then(function (states) {
    checking = false;
    var blocked = states.some(function (state, i) { return (state === 'prompt' || state === 'denied') && i < 2; });
    if (blocked === denied) return;
    console.log('permissions: ' + states.join(', '));
    denied = blocked;
    if (lastView) push(lastView, true);
    else update({ state: 'idle', sent: '', choices: '', body: '' });
  }, function () { checking = false; });
}

Pebble.addEventListener('ready', function () {
  checkPermissions();
  Pebble.subscribeToSource({
    plugin: PLUGIN,
    category: 'amp',
    item: 'puck',
    onData: function (envelope) {
      var p = envelope.instances[0] && envelope.instances[0].properties;
      if (!p) return;
      var view = viewFrom(p);
      // A read that started before our send can land after it; don't show the old message again.
      if (sentSince && view.sentAt && view.sentAt < Math.floor(sentSince)) return;
      // Nor the reply the watch just put away (Back to Ready): a read that started before the
      // plugin cleared it can land after, and flashed the reply on the watch.
      var updated = prop(p, 'updated', 'timestamp');
      if (clearedAt && view.state !== 'idle' && updated && updated <= Math.floor(clearedAt)) return;
      update(view);
    },
    onError: function (err) {
      // Errors are usually transient (the next refresh may work); only permissions need the user.
      console.log('amp/puck error: ' + err.code);
      if (err.code === 'PERMISSION_DENIED') {
        denied = true;
        if (lastView) push(lastView);
        else update({ state: 'idle', sent: '', choices: '', body: '' });
      }
    },
  });
});

// ---------------------------------------------------------------- watch commands

function invoke(action, args) {
  denied = false;
  var before = lastView;
  // Show the send straight away; the plugin's own state follows within a refresh.
  sentSince = Date.now() / 1000;
  update({ state: 'sending', sent: plain(args.message), sentAt: sentSince,
    choices: '', body: '' });
  // Never retried here: a retry can deliver the message twice.
  sendInFlight = true;
  Pebble.invokeAction({ plugin: PLUGIN, action: action, args: args }).then(function (result) {
    sendInFlight = false;
    console.log(action + ': ' + (result.ok ? 'ok' : result.code));
    if (result.ok) return;
    sentSince = 0; // the plugin may not have recorded the send; show whatever it has
    if (result.code === 'PERMISSION_DENIED') {
      denied = true;
      // Nothing was sent: once the permissions are allowed, show what was there before, not
      // a "Sending" view for a message that never went.
      lastView = before || { state: 'idle', sent: '', choices: '', body: '' };
      push(lastView, true);
    } else {
      toWatch({ TOAST: clipBytes(plain(result.message || result.code), FIELD_BYTES) });
    }
  }, function (err) {
    sendInFlight = false;
    sentSince = 0;
    toWatch({ TOAST: 'Could not reach the plugin: ' + (err && (err.code || err.message) || err) });
  });
}

Pebble.addEventListener('appmessage', function (e) {
  retryNow(); // the watch is listening now
  var cmd = e.payload.CMD;
  var text = String(e.payload.TEXT || '').trim();
  if (cmd === 'hello') {
    if (lastView) push(lastView, true);
    poll(); // the watch was away (dictation, another app): catch up now
    checkPermissions();
  } else if (cmd === 'poll') {
    poll();
    checkPermissions();
  } else if (cmd === 'clear') {
    // Back to Ready: shown at once; the plugin's idle state follows.
    clearedAt = Date.now() / 1000;
    update({ state: 'idle', sent: '', choices: '', body: '' });
    Pebble.invokeAction({ plugin: PLUGIN, action: 'clear', args: {} }).then(function (result) {
      if (result.ok) return;
      console.log('clear: ' + result.code);
      clearedAt = 0; // the plugin kept its state (Amp isn't done): show it on the next read
      lastSignature = null;
    }, function () {});
  } else if ((cmd === 'send' || cmd === 'new') && text) {
    var args = { message: text };
    if (cmd === 'new') args.chat_id = 'new';
    invoke('send_to_agent', args);
  }
});
