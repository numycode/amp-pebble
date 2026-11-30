// Phone-side plugin: sends the user's messages to Amp's Puck MCP and serves its replies.
//
// The host starts this script fresh for every request and tears it down as soon as it
// responds, so state lives in localStorage and network work has to finish before responding.
// Puck replies are untrusted text: they are stored and shown, never interpreted.

var MCP_URL = 'https://ampcode.com/mcp';
var TOKEN_KEY = 'ampToken'; // Pebble.secureStorage only. Never log it, store it elsewhere or return it.
var STATE_KEY = 'puck';
// Optional text put in front of every send_to_agent message, set on the settings page. Plain
// localStorage under its own key: it is not a secret, and never sits with the token.
var PREFIX_KEY = 'messagePrefix';
var MAX_PREFIX = 200;
// Callers give up on an action after 15 s by default, and a trivial send took 8 to 18 s.
// Past this deadline the action answers "still waiting" and the amp/puck source finds the reply.
var SEND_DEADLINE_MS = 12000;
var READ_DEADLINE_MS = 10000;
// A send whose reply never showed up becomes "unknown" after this long.
var PENDING_LIMIT_MS = 15 * 60 * 1000;
var MAX_MESSAGE = 4000; // as send_to_agent's schema says; the host may not enforce it
var MAX_TEXT = 6000; // longest reply, question or error text a source or action returns;
// the watch app shows less (PKJS clips it to what the watch can hold)
var PENDING = { sending: true, queued: true, working: true };
// Re-read while these last: a pending send, or a question the user may answer in Amp.
var POLLED = { sending: true, queued: true, working: true, waiting_for_user: true };

var SHORT = {
  idle: 'Idle', sending: 'Sending', queued: 'Queued', working: 'Working', replied: 'Replied',
  waiting_for_user: 'Asking', answered: 'Ready', failed: 'Failed', not_sent: 'Unsent', unknown: 'Unsure', no_token: 'Setup',
};
var LONG = {
  idle: 'Nothing sent yet', sending: 'Sent, waiting for Amp', queued: 'Queued at Amp',
  working: 'Amp is working', replied: 'Amp replied', waiting_for_user: 'Amp has a question',
  answered: 'Answered in Amp',
  failed: 'Amp could not do it', not_sent: 'Not sent', unknown: 'Delivery unknown',
  no_token: 'Add your Amp token in settings',
};

// ---------------------------------------------------------------- state

function loadState() {
  try {
    return JSON.parse(localStorage.getItem(STATE_KEY)) || { status: 'idle' };
  } catch (e) {
    return { status: 'idle' };
  }
}

function saveState(state) {
  state.updatedAt = Date.now();
  localStorage.setItem(STATE_KEY, JSON.stringify(state));
}

function clip(text, max) {
  text = String(text);
  return text.length > max ? text.slice(0, max - 1) + '\u2026' : text;
}

// ---------------------------------------------------------------- Puck MCP

function PuckError(code, message, delivered) {
  this.code = code;
  this.message = message;
  this.delivered = delivered; // false: certainly not delivered; undefined: unknown
}

function friendlyFetchError(e) {
  if (e && e.name === 'NotAllowedError') {
    return new PuckError('PERMISSION_DENIED',
      'Allow internet access to ampcode.com for this app in the Pebble app, then try again.', false);
  }
  return new PuckError('UNKNOWN', 'Could not reach Amp.');
}

async function postMcp(token, method, params) {
  var res;
  try {
    res = await fetch(MCP_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'Authorization': 'Bearer ' + token,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params }),
    });
  } catch (e) {
    throw friendlyFetchError(e);
  }
  if (res.status === 401 || res.status === 403) {
    throw new PuckError('AUTH_REQUIRED', 'Amp did not accept the token. Check it in settings.', false);
  }
  if (!res.ok) throw new PuckError('UNKNOWN', 'Amp answered HTTP ' + res.status + '.');
  var text = await res.text();
  // Puck answers plain JSON, but MCP lets a server answer with an event stream instead.
  if (/event-stream/.test(res.headers.get('Content-Type') || '')) {
    var data = text.split('\n').filter(function (l) { return l.indexOf('data:') === 0; }).pop();
    text = data ? data.slice(5) : '';
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new PuckError('UNKNOWN', 'Amp sent a reply this app cannot read.');
  }
}

// One `puck` tool call. Returns its result object: status, reply, question, replyHandle, ...
async function callPuck(token, args) {
  var body = await postMcp(token, 'tools/call', { name: 'puck', arguments: args });
  if (body.error) throw new PuckError('UNKNOWN', 'Amp: ' + clip(body.error.message || 'error', MAX_TEXT));
  var result = body.result || {};
  var firstText = result.content && result.content[0] && result.content[0].text;
  if (result.isError) {
    // Puck's wording for a handle whose conversation is no longer this client's current one.
    var gone = /not found|not accessible/i.test(firstText || '');
    throw new PuckError(gone ? 'NOT_FOUND' : 'UNKNOWN', 'Amp: ' + clip(firstText || 'error', MAX_TEXT));
  }
  if (result.structuredContent) return result.structuredContent;
  try {
    return JSON.parse(firstText);
  } catch (e) {
    throw new PuckError('UNKNOWN', 'Amp sent a reply this app cannot read.');
  }
}

var DEADLINE = {};

// The phone's plugin runtime has no timers (the emulator's does). There a request simply runs
// until it finishes or the host gives up; a send the host cut off is resolved by amp/puck.
var HAS_TIMERS = typeof setTimeout === 'function' && typeof clearTimeout === 'function';

function withDeadline(promise, ms) {
  if (!HAS_TIMERS) return promise;
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { reject(DEADLINE); }, ms);
    promise.then(
      function (value) { clearTimeout(timer); resolve(value); },
      function (error) { clearTimeout(timer); reject(error); });
  });
}

function applyResult(state, out) {
  state.status = out.status;
  state.handle = out.replyHandle || state.handle || null;
  state.conversationID = out.conversationID || state.conversationID || null;
  state.url = out.url || state.url || null;
  state.reply = typeof out.reply === 'string' ? clip(out.reply, MAX_TEXT) : null;
  state.question = out.question || null;
  state.error = out.error ? clip(out.error, MAX_TEXT) : null;
}

// ---------------------------------------------------------------- actions

function questionText(q) {
  return [q.title, q.message].filter(Boolean).join('\n');
}

// What an action answers once the send came back: the reply itself when it is already there.
function respondToResult(state, respond) {
  var refreshed = ['amp/puck'];
  if (state.status === 'failed') {
    respond.error('UNKNOWN', state.error || 'Amp could not handle the message.');
  } else if (state.status === 'replied') {
    respond.ok({ text: state.reply || 'Amp replied.', refreshed: refreshed });
  } else if (state.status === 'waiting_for_user' && state.question) {
    respond.ok({
      text: 'Amp asks: ' + questionText(state.question) + ' (' + (state.question.choices || []).join(' / ') +
        '). Answer it in Amp.',
      refreshed: refreshed,
    });
  } else {
    respond.ok({ text: 'Sent to Amp. It is working on it.', refreshed: refreshed });
  }
}

// Sends exactly once. Never retried: a retry can deliver the message twice.
async function send(message, prefix, newConversation, respond) {
  var token = await Pebble.secureStorage.getItem(TOKEN_KEY);
  if (!token) {
    respond.error('AUTH_REQUIRED', 'Add your Amp token in the settings page first.');
    return;
  }
  var before = loadState();
  // Saved before the request, so a teardown mid-send leaves a record the source can resolve.
  var state = {
    status: 'sending',
    sentAt: Date.now(),
    sent: clip(message, MAX_TEXT),
    newConversation: !!newConversation,
    prevHandle: before.handle || null,
    prevConversationID: before.conversationID || null,
    conversationID: newConversation ? null : before.conversationID || null,
  };
  saveState(state);
  var params = { message: prefix + message };
  if (newConversation) params.newConversation = true;
  var out;
  try {
    out = await withDeadline(callPuck(token, { action: 'send', params: params }), SEND_DEADLINE_MS);
  } catch (e) {
    if (e === DEADLINE) {
      respond.ok({ text: 'Sent to Amp. Still waiting for the reply.', refreshed: ['amp/puck'] });
      return;
    }
    state.status = e.delivered === false ? 'not_sent' : 'unknown';
    state.error = e.delivered === false ? e.message
      : e.message + ' It may still have arrived: check Amp before sending again.';
    saveState(state);
    respond.error(e.code || 'UNKNOWN', state.error);
    return;
  }
  applyResult(state, out);
  saveState(state);
  respondToResult(state, respond);
}

function loadPrefix() {
  return localStorage.getItem(PREFIX_KEY) || '';
}

// Every caller's message gets the prefix (Agent Chat's and Index's too), and it counts toward
// the length limit. `sent` keeps the message without it: that is what the user said.
async function sendToAgent(args, respond) {
  var message = typeof args.message === 'string' ? args.message.trim() : '';
  if (!message) return respond.error('INVALID_ARGS', 'message is empty.');
  var prefix = loadPrefix();
  // "[from watch]" and "[from watch] " both read as a separate word in front of the message.
  if (prefix && !/\s$/.test(prefix)) prefix += ' ';
  if (prefix.length + message.length > MAX_MESSAGE) {
    return respond.error('INVALID_ARGS', 'message is longer than ' + (MAX_MESSAGE - prefix.length) +
      ' characters' + (prefix ? ' (' + MAX_MESSAGE + ' with the prefix set in settings).' : '.'));
  }
  var chat = args.chat_id;
  if (chat !== undefined && chat !== null && chat !== '' && chat !== 'new' && chat !== 'current') {
    return respond.error('INVALID_ARGS', 'Puck can only continue its current chat ("current") or start one ("new").');
  }
  await send(message, prefix, chat === 'new', respond);
}

// There is no `answer` action: a send while Puck's question dialog is open does not answer it.
// Puck holds the message and delivers it after the next one, out of context (AGENTS.md ledger).
// Questions are answered in Amp.

// Read-only: checks Puck for a pending reply or an open question, then asks subscribers to
// re-read amp/puck. PKJS calls it on its own timer, because the phone does not re-read sources
// as often as suggestedRefreshIntervalSec asks (the emulator does).
async function refresh(respond) {
  var token = await Pebble.secureStorage.getItem(TOKEN_KEY);
  if (!token) return respond.error('AUTH_REQUIRED', 'Add your Amp token in the settings page first.');
  var state = await refreshPuck(loadState(), token);
  respond.ok({ text: state.status, refreshed: ['amp/puck'] });
}

// Local only: puts a finished reply away so amp/puck reads idle again (the watch's Ready screen).
// Keeps the handle and conversation, so the next send still tells its reply from this one.
// Refused while a reply is pending or a question is open: those still need polling.
function clear(respond) {
  var state = loadState();
  if (POLLED[state.status]) return respond.error('INVALID_REQUEST', 'Amp is not done yet.');
  state.status = 'idle';
  state.sent = null;
  state.reply = null;
  state.error = null;
  state.question = null;
  saveState(state);
  respond.ok({ text: 'idle', refreshed: ['amp/puck'] });
}

Pebble.registerActionHandler(async function (request, respond) {
  var args = request.args || {};
  try {
    if (request.action === 'refresh') return await refresh(respond);
    if (request.action === 'clear') return clear(respond);
    if (request.action === 'send_to_agent') return await sendToAgent(args, respond);
    respond.error('INVALID_REQUEST', 'Unknown action ' + request.action);
  } catch (e) {
    respond.error('UNKNOWN', 'Unexpected error: ' + (e && e.name));
  }
});

// ---------------------------------------------------------------- sources

// Is this read_reply result the answer to our pending send (which has no handle yet)?
function answersPendingSend(state, out) {
  if (!out.replyHandle || out.replyHandle === state.prevHandle) return false; // ours isn't in yet
  if (state.newConversation) return out.conversationID !== state.prevConversationID;
  return !state.conversationID || out.conversationID === state.conversationID;
}

// Polls Puck only while a reply is pending; otherwise answers from localStorage.
// The user answered Puck's question in Amp (or it went away): leave the question behind. The
// watch doesn't show what Puck said next; the user already saw it in Amp.
function closeQuestion(state) {
  state.status = 'answered';
  state.question = null;
  state.reply = null;
  state.error = null;
}

async function refreshPuck(state, token) {
  if (!POLLED[state.status]) return state;
  if (state.status === 'sending' && Date.now() - state.sentAt > PENDING_LIMIT_MS) {
    state.status = 'unknown';
    state.error = 'No reply came back. Check Amp before sending again.';
    saveState(state);
    return state;
  }
  // Without a handle read_reply answers for the most recent conversation, which may not be ours.
  var params = state.status === 'sending' ? {} : { replyHandle: state.handle };
  var out;
  try {
    out = await withDeadline(callPuck(token, { action: 'read_reply', params: params }), READ_DEADLINE_MS);
  } catch (e) {
    if (e.code !== 'NOT_FOUND' || state.status !== 'waiting_for_user') return state; // retried next refresh
    out = null;
  }
  var now = loadState();
  // An action may have finished this send, or started another, while we read.
  if (now.sentAt !== state.sentAt || now.status !== state.status) return now;
  if (now.status === 'waiting_for_user') {
    if (out && out.status === 'waiting_for_user') return now;
    closeQuestion(now);
    saveState(now);
    return now;
  }
  if (now.status === 'sending' && !answersPendingSend(now, out)) return now;
  applyResult(now, out);
  saveState(now);
  return now;
}

function text(short, long) {
  return { shortText: { text: clip(short, 7) }, longText: { text: clip(long, MAX_TEXT) } };
}

function puckInstance(state, configured) {
  var status = configured ? state.status || 'idle' : 'no_token';
  var props = {
    name: { shortText: { text: 'Amp' } },
    status: text(SHORT[status] || status, LONG[status] || status),
    state: { longText: { text: status } }, // raw status id, for apps that draw their own labels
    updated: { timestamp: { value: Math.floor((state.updatedAt || Date.now()) / 1000) } },
  };
  if (state.sent) props.sent = { longText: { text: state.sent } };
  if (state.sentAt) props.sent_at = { timestamp: { value: Math.floor(state.sentAt / 1000) } };
  if (state.reply) props.reply = text(state.reply, state.reply);
  if (state.error) props.error = { longText: { text: state.error } };
  if (state.url) props.url = { longText: { text: state.url } };
  if (status === 'waiting_for_user' && state.question) {
    props.question = { longText: { text: clip(questionText(state.question), MAX_TEXT) } };
    props.choices = { longText: { text: clip((state.question.choices || []).join('\n'), MAX_TEXT) } };
  }
  return { instanceId: 'current', properties: props };
}

Pebble.registerSourceHandler(async function (request, respond) {
  var token = await Pebble.secureStorage.getItem(TOKEN_KEY);
  if (request.category === 'agent' && request.item === 'configured') {
    respond.data({
      instances: [{
        instanceId: 'amp',
        properties: {
          name: { shortText: { text: 'Amp' } },
          configured: { boolean: { value: !!token }, shortText: { text: token ? 'Yes' : 'No' } },
        },
      }],
    });
    return;
  }
  if (request.category === 'agent' && request.item === 'chats') {
    // Puck can only continue its current chat or start a new one, so these are the two choices.
    var last = loadState().sent;
    var current = { name: { shortText: { text: 'Current chat' } } };
    if (last) current.title = { longText: { text: clip(last, 120) } };
    respond.data({
      instances: [
        { instanceId: 'current', properties: current },
        { instanceId: 'new', properties: { name: { shortText: { text: 'New chat' } } } },
      ],
    });
    return;
  }
  if (request.category === 'amp' && request.item === 'puck') {
    var state = loadState();
    if (token) state = await refreshPuck(state, token);
    respond.data({ instances: [puckInstance(state, !!token)] });
    return;
  }
  respond.error('PLUGIN_UNAVAILABLE');
});

// ---------------------------------------------------------------- settings page

// Checks a token with MCP initialize, which sends no message to Puck.
async function checkToken(token) {
  try {
    var body = await postMcp(token, 'initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'amp-pebble', version: '0.1.0' },
    });
    if (!body.result) return { ok: false, error: 'Amp did not accept the connection.' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || 'Could not reach Amp.' };
  }
}

Pebble.registerConfigHandler(async function (message, respond) {
  var type = message && message.type;
  if (type === 'status') {
    respond({ configured: !!(await Pebble.secureStorage.getItem(TOKEN_KEY)), prefix: loadPrefix() });
  } else if (type === 'savePrefix') {
    // Kept as typed, trailing space included ("[from watch] "); only blank means off.
    var prefix = String(message.prefix || '').replace(/[\r\n]+/g, ' ');
    if (!prefix.trim()) prefix = '';
    if (prefix.length > MAX_PREFIX) {
      return respond({ ok: false, prefix: loadPrefix(), error: 'The prefix can be at most ' + MAX_PREFIX + ' characters.' });
    }
    localStorage.setItem(PREFIX_KEY, prefix);
    respond({ ok: true, prefix: prefix });
  } else if (type === 'saveToken') {
    var token = String(message.token || '').trim();
    if (!token) return respond({ ok: false, configured: false, error: 'Paste a token first.' });
    // Goes into an HTTP header: printable ASCII only, no spaces or line breaks.
    if (!/^[\x21-\x7e]+$/.test(token)) {
      return respond({ ok: false, configured: !!(await Pebble.secureStorage.getItem(TOKEN_KEY)),
        error: 'That does not look like an Amp token. Copy it again, without spaces.' });
    }
    var check = await checkToken(token);
    if (!check.ok) {
      return respond({ ok: false, configured: !!(await Pebble.secureStorage.getItem(TOKEN_KEY)), error: check.error });
    }
    await Pebble.secureStorage.setItem(TOKEN_KEY, token);
    Pebble.refreshSources(['agent/configured', 'amp/puck']);
    respond({ ok: true, configured: true });
  } else if (type === 'removeToken') {
    await Pebble.secureStorage.removeItem(TOKEN_KEY);
    Pebble.refreshSources(['agent/configured', 'amp/puck']);
    respond({ ok: true, configured: false });
  } else {
    respond({ ok: false, error: 'Unknown request.' });
  }
});
