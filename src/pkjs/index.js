// PebbleKit JS (phone). Bridges the watch's app messages to this pbw's own plugin.

var PLUGIN = 'ca09a474-73e1-4b70-81b5-bdf26e63bd74'; // this pbw's uuid (package.json)
var MAX_FRAME_TEXT = 400; // app message frames carry about 450 bytes

// App messages go one at a time: a second send while one is in flight is refused.
var outbox = [];
var sending = false;

function pump() {
  if (sending || !outbox.length) return;
  sending = true;
  var msg = outbox.shift();
  function next() { sending = false; pump(); }
  Pebble.sendAppMessage(msg, next, function (e) {
    console.log('sendAppMessage failed: ' + JSON.stringify(e && e.error || e));
    next();
  });
}

function clip(text) {
  text = String(text);
  return text.length > MAX_FRAME_TEXT ? text.slice(0, MAX_FRAME_TEXT - 1) + '\u2026' : text;
}

function toWatch(msg) {
  outbox.push(msg);
  pump();
}

function prop(p, name, shape) {
  return p[name] && p[name][shape || 'longText'] ? p[name][shape || 'longText'].text : '';
}

Pebble.addEventListener('ready', function () {
  Pebble.subscribeToSource({
    plugin: PLUGIN,
    category: 'amp',
    item: 'puck',
    onData: function (envelope) {
      var p = envelope.instances[0] && envelope.instances[0].properties;
      if (!p) return;
      var body = prop(p, 'question') ? prop(p, 'question') + '\n' + prop(p, 'choices')
        : prop(p, 'error') || prop(p, 'reply');
      console.log('amp/puck status: ' + prop(p, 'status'));
      toWatch({ STATUS: prop(p, 'status'), REPLY: clip(body) });
    },
    onError: function (err) {
      toWatch({ STATUS: 'Error: ' + err.code });
    },
  });
});

Pebble.addEventListener('appmessage', function (e) {
  if (e.payload.CMD !== 'send') return;
  var text = String(e.payload.TEXT || '').trim();
  if (!text) return;
  // Sends are never retried here: a retry can deliver the message twice.
  Pebble.invokeAction({ plugin: PLUGIN, action: 'send_to_agent', args: { message: text } })
    .then(function (result) {
      console.log('send_to_agent: ' + (result.ok ? 'ok' : result.code));
      if (!result.ok) toWatch({ REPLY: clip(result.message || result.code) });
    }, function (err) {
      toWatch({ REPLY: 'Could not reach the plugin: ' + (err && (err.code || err.message) || err) });
    });
});
