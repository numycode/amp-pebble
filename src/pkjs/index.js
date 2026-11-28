// PebbleKit JS (phone). Bridges the watch's app messages to this pbw's own plugin.

var PLUGIN = 'ca09a474-73e1-4b70-81b5-bdf26e63bd74'; // this pbw's uuid (package.json)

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

function toWatch(msg) {
  console.log('to watch: ' + JSON.stringify(msg));
  outbox.push(msg);
  pump();
}

Pebble.addEventListener('ready', function () {
  Pebble.subscribeToSource({
    plugin: PLUGIN,
    category: 'amp',
    item: 'hello',
    onData: function (envelope) {
      var p = envelope.instances[0] && envelope.instances[0].properties;
      var text = p && p.status && p.status.longText ? p.status.longText.text : '?';
      toWatch({ STATUS: text });
    },
    onError: function (err) {
      toWatch({ STATUS: 'source error: ' + err.code });
    },
  });
});

Pebble.addEventListener('appmessage', function (e) {
  var cmd = e.payload.CMD;
  var call = cmd === 'probe' ? { plugin: PLUGIN, action: 'probe_mcp', args: {} }
    : cmd === 'echo' ? { plugin: PLUGIN, action: 'echo', args: { text: String(e.payload.TEXT || '') } }
    : null;
  if (!call) return;
  Pebble.invokeAction(call)
    .then(function (result) {
      console.log('invokeAction result: ' + JSON.stringify(result));
      toWatch({ REPLY: result.ok ? result.text : 'error: ' + result.code + ' ' + (result.message || '') });
    }, function (err) {
      toWatch({ REPLY: 'invoke failed: ' + (err && (err.code || err.message) || err) });
    });
});
