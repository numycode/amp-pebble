// Phone-side plugin. Started fresh for every request: keep state in localStorage, not variables.

var LAST_KEY = 'lastEcho';

Pebble.registerSourceHandler(function (request, respond) {
  if (request.category !== 'amp' || request.item !== 'hello') {
    respond.error('PLUGIN_UNAVAILABLE');
    return;
  }
  var last = localStorage.getItem(LAST_KEY) || 'none';
  respond.data({
    validUntilMs: Date.now() + 60000,
    instances: [{
      instanceId: 'hello',
      properties: {
        status: { shortText: { text: 'ok' }, longText: { text: 'plugin ok, last: ' + last } },
      },
    }],
  });
});

var MCP_URL = 'https://ampcode.com/mcp';
var TOKEN_KEY = 'ampToken'; // Pebble.secureStorage only. Never log it or put it in a response.

// Step 0 probe: MCP initialize only. Works without a token too (expects 401), to prove fetch.
async function probeMcp(respond) {
  var token = await Pebble.secureStorage.getItem(TOKEN_KEY);
  var headers = { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' };
  if (token) headers.Authorization = 'Bearer ' + token;
  var started = Date.now();
  var res;
  try {
    res = await fetch(MCP_URL, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'amp-pebble', version: '0.1.0' } },
      }),
    });
  } catch (e) {
    respond.error('UNKNOWN', (e && e.name) + ': fetch failed');
    return;
  }
  var ms = Date.now() - started;
  var info = '';
  if (res.ok) {
    var body = await res.json();
    var r = body.result || {};
    info = ' ' + (r.serverInfo && (r.serverInfo.title || r.serverInfo.name)) + ' ' +
      (r.serverInfo && r.serverInfo.version) + ' proto ' + r.protocolVersion;
  }
  var text = 'HTTP ' + res.status + (token ? ' (token)' : ' (no token)') + info + ' ' + ms + 'ms';
  console.log('probe_mcp: ' + text);
  respond.ok({ text: text });
}

Pebble.registerActionHandler(function (request, respond) {
  if (request.action === 'probe_mcp') return probeMcp(respond);
  if (request.action !== 'echo') {
    respond.error('INVALID_REQUEST', 'Unknown action ' + request.action);
    return;
  }
  var text = String(request.args && request.args.text || '');
  localStorage.setItem(LAST_KEY, text);
  respond.ok({ text: 'echo: ' + text, refreshed: ['amp/hello'] });
});
