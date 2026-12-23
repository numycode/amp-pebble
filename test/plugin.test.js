// Runs src/plugin/index.js against a fake Pebble host and a fake Puck, so the send and poll
// logic is checked without sending real messages. Run with: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPT = fs.readFileSync(path.join(__dirname, '../src/plugin/index.js'), 'utf8');
const TOKEN = 'sgamp_test_token_value';

// A fresh plugin session over shared storage, as the host starts one per request.
function host(storage, puck, { timers = true } = {}) {
  const handlers = {};
  const calls = puck.calls;
  const sandbox = {
    console: { log() {} },
    ...(timers ? { setTimeout, clearTimeout } : {}), Promise, JSON, Date, Math, String,
    localStorage: {
      getItem: (k) => (k in storage.local ? storage.local[k] : null),
      setItem: (k, v) => { storage.local[k] = String(v); },
    },
    fetch: async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ url, auth: opts.headers.Authorization, method: body.method, args: body.params.arguments });
      return puck.respond(body);
    },
    Pebble: {
      secureStorage: {
        getItem: async (k) => (k in storage.secure ? storage.secure[k] : null),
        setItem: async (k, v) => { storage.secure[k] = v; },
        removeItem: async (k) => { delete storage.secure[k]; },
      },
      refreshSources() {},
      registerSourceHandler: (fn) => { handlers.source = fn; },
      registerActionHandler: (fn) => { handlers.action = fn; },
      registerConfigHandler: (fn) => { handlers.config = fn; },
    },
  };
  vm.runInNewContext(SCRIPT, sandbox);
  const run = (kind, request) => new Promise((resolve) => {
    const respond = kind === 'config' ? resolve : {
      ok: (r) => resolve({ ok: true, ...r }),
      data: (d) => resolve({ data: d }),
      error: (code, message) => resolve({ ok: false, code, message }),
    };
    handlers[kind](request, respond);
  });
  return {
    action: (action, args) => run('action', { action, args }),
    source: (category, item) => run('source', { category, item }),
    config: (message) => run('config', message),
  };
}

function jsonResponse(status, obj) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => 'application/json' },
    text: async () => JSON.stringify(obj) };
}

function puckResult(sc) {
  return jsonResponse(200, { jsonrpc: '2.0', id: 1, result: { structuredContent: sc, content: [{ type: 'text', text: JSON.stringify(sc) }] } });
}

function fakePuck(respond) {
  return { calls: [], respond };
}

function storage(token = TOKEN) {
  return { local: {}, secure: token ? { ampToken: token } : {} };
}

const status = (env) => env.data.instances[0].properties.status.longText.text;
const reply = (env) => env.data.instances[0].properties.reply && env.data.instances[0].properties.reply.longText.text;

test('an inline reply comes back in the send_to_agent result', async () => {
  const s = storage();
  const puck = fakePuck(() => puckResult({ status: 'replied', reply: 'pong', replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' }));
  const result = await host(s, puck).action('send_to_agent', { message: 'ping' });
  assert.deepStrictEqual([result.ok, result.text], [true, 'pong']);
  assert.strictEqual(puck.calls[0].args.action, 'send');
  assert.strictEqual(puck.calls[0].args.params.newConversation, undefined);
  assert.strictEqual(reply(await host(s, puck).source('amp', 'puck')), 'pong');
});

test('a failed send is reported and never retried', async () => {
  const s = storage();
  const puck = fakePuck(() => { throw new TypeError('network down'); });
  const result = await host(s, puck).action('send_to_agent', { message: 'ping' });
  assert.strictEqual(result.ok, false);
  assert.match(result.message, /check Amp before sending again/);
  assert.strictEqual(puck.calls.length, 1);
  // Reading the source afterwards must not send it again either.
  await host(s, puck).source('amp', 'puck');
  assert.strictEqual(puck.calls.filter((c) => c.args && c.args.action === 'send').length, 1);
  assert.strictEqual(JSON.parse(s.local.puck).status, 'unknown');
});

test('Puck "failed" shows its error text as is', async () => {
  const s = storage();
  const puck = fakePuck(() => puckResult({ status: 'failed', reply: null, error: 'Out of credits.', replyHandle: 'v1:T-1:M-1' }));
  const result = await host(s, puck).action('send_to_agent', { message: 'ping' });
  assert.deepStrictEqual([result.ok, result.message], [false, 'Out of credits.']);
});

test('a working send is polled with its handle until it replies', async () => {
  const s = storage();
  let reads = 0;
  const puck = fakePuck((body) => {
    if (body.params.arguments.action === 'send') return puckResult({ status: 'working', reply: null, replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' });
    reads += 1;
    return puckResult(reads < 2 ? { status: 'working', reply: null, replyHandle: 'v1:T-1:M-1' }
      : { status: 'replied', reply: 'done', replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' });
  });
  const sent = await host(s, puck).action('send_to_agent', { message: 'long task' });
  assert.match(sent.text, /working/);
  assert.strictEqual(status(await host(s, puck).source('amp', 'puck')), 'Amp is working');
  assert.strictEqual(reply(await host(s, puck).source('amp', 'puck')), 'done');
  const readCalls = puck.calls.filter((c) => c.args.action === 'read_reply');
  assert.deepStrictEqual(readCalls.map((c) => c.args.params.replyHandle), ['v1:T-1:M-1', 'v1:T-1:M-1']);
});

test('a send cut off before its handle arrived does not adopt another conversation', async () => {
  const s = storage();
  // State as left by a send torn down mid-request, in a new conversation.
  s.local.puck = JSON.stringify({ status: 'sending', sentAt: Date.now(), newConversation: true,
    prevHandle: 'v1:T-old:M-9', prevConversationID: 'T-old', conversationID: null });
  let latest = { status: 'replied', reply: 'old reply', replyHandle: 'v1:T-old:M-9', conversationID: 'T-old' };
  const puck = fakePuck(() => puckResult(latest));
  assert.strictEqual(status(await host(s, puck).source('amp', 'puck')), 'Sent, waiting for Amp');
  latest = { status: 'replied', reply: 'new reply', replyHandle: 'v1:T-new:M-1', conversationID: 'T-new' };
  assert.strictEqual(reply(await host(s, puck).source('amp', 'puck')), 'new reply');
});

test('a question is served for reading, and there is no action that answers it', async () => {
  const s = storage();
  const question = { title: 'Red or Blue?', message: null, choices: ['Red', 'Blue'], answerableBySend: true };
  const puck = fakePuck(() => puckResult({ status: 'waiting_for_user', reply: null, question, replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' }));
  const sent = await host(s, puck).action('send_to_agent', { message: 'ask me' });
  assert.match(sent.text, /Red or Blue\? \(Red \/ Blue\)\. Answer it in Amp\./);
  const props = (await host(s, puck).source('amp', 'puck')).data.instances[0].properties;
  assert.strictEqual(props.question.longText.text, 'Red or Blue?');
  assert.strictEqual(props.choices.longText.text, 'Red\nBlue');
  // A send while Puck's dialog is open is held and delivered later, so nothing may send a choice.
  const answer = await host(s, puck).action('answer', { choice: 'Red' });
  assert.strictEqual(answer.code, 'INVALID_REQUEST');
  assert.strictEqual(puck.calls.filter((c) => c.args.action === 'send').length, 1);
});

test('without a token nothing is sent and agent/configured is false', async () => {
  const s = storage(null);
  const puck = fakePuck(() => { throw new Error('must not fetch'); });
  const result = await host(s, puck).action('send_to_agent', { message: 'ping' });
  assert.strictEqual(result.code, 'AUTH_REQUIRED');
  const conf = await host(s, puck).source('agent', 'configured');
  assert.strictEqual(conf.data.instances[0].properties.configured.boolean.value, false);
  assert.strictEqual(puck.calls.length, 0);
});

test('settings saves a token only after Amp accepts it, and never echoes it', async () => {
  const s = storage(null);
  let accept = false;
  const puck = fakePuck(() => (accept
    ? jsonResponse(200, { jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'Puck' } } })
    : jsonResponse(401, {})));
  const rejected = await host(s, puck).config({ type: 'saveToken', token: TOKEN });
  assert.deepStrictEqual([rejected.ok, s.secure.ampToken], [false, undefined]);
  accept = true;
  const saved = await host(s, puck).config({ type: 'saveToken', token: '  ' + TOKEN + '\n' });
  assert.deepStrictEqual([saved.ok, s.secure.ampToken], [true, TOKEN]);
  assert.strictEqual(puck.calls.every((c) => c.method === 'initialize'), true);
  for (const out of [rejected, saved, JSON.stringify(s.local)]) assert.doesNotMatch(JSON.stringify(out), /sgamp_/);
});

test('send_to_agent refuses an overlong message without calling Puck', async () => {
  const s = storage();
  const puck = fakePuck(() => { throw new Error('must not fetch'); });
  const ok = await host(s, puck).action('send_to_agent', { message: 'x'.repeat(4001) });
  assert.strictEqual(ok.code, 'INVALID_ARGS');
  assert.strictEqual(puck.calls.length, 0);
});

test('a prefix set in settings goes in front of every message and counts toward the limit', async () => {
  const s = storage();
  const puck = fakePuck(() => puckResult({ status: 'replied', reply: 'ok', replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' }));
  const saved = await host(s, puck).config({ type: 'savePrefix', prefix: '[from watch] ' });
  assert.deepStrictEqual([saved.ok, saved.prefix], [true, '[from watch] ']);
  assert.strictEqual((await host(s, puck).config({ type: 'status' })).prefix, '[from watch] ');
  // Any caller, such as Agent Chat, gets it; the trailing space is kept and the message trimmed.
  await host(s, puck).action('send_to_agent', { message: '  hello  ', chat_id: 'current' });
  assert.strictEqual(puck.calls[0].args.params.message, '[from watch] hello');
  // The watch shows what the user said, not the prefix.
  assert.strictEqual(JSON.parse(s.local.puck).sent, 'hello');
  // 13 + 3987 = 4000 goes; one more character does not, and nothing is sent.
  assert.strictEqual((await host(s, puck).action('send_to_agent', { message: 'x'.repeat(3987) })).ok, true);
  const long = await host(s, puck).action('send_to_agent', { message: 'x'.repeat(3988) });
  assert.strictEqual(long.code, 'INVALID_ARGS');
  assert.match(long.message, /3987 characters/);
  assert.strictEqual(puck.calls.length, 2);
  // Never stored with the token; a blank prefix turns it off.
  assert.deepStrictEqual(Object.keys(s.secure), ['ampToken']);
  assert.strictEqual((await host(s, puck).config({ type: 'savePrefix', prefix: '   ' })).prefix, '');
  await host(s, puck).action('send_to_agent', { message: 'plain' });
  assert.strictEqual(puck.calls[2].args.params.message, 'plain');
  // Typed without a trailing space, it still reads as its own word.
  await host(s, puck).config({ type: 'savePrefix', prefix: '[from watch]' });
  await host(s, puck).action('send_to_agent', { message: 'hi' });
  assert.strictEqual(puck.calls[3].args.params.message, '[from watch] hi');
});

test('settings refuses an overlong prefix and keeps the old one', async () => {
  const s = storage();
  s.local.messagePrefix = 'old ';
  const out = await host(s, fakePuck(() => { throw new Error('must not fetch'); })).config({ type: 'savePrefix', prefix: 'p'.repeat(201) });
  assert.deepStrictEqual([out.ok, out.prefix, s.local.messagePrefix], [false, 'old ', 'old ']);
});

test('settings refuses a token with inner whitespace before contacting Amp', async () => {
  const s = storage(null);
  const puck = fakePuck(() => { throw new Error('must not fetch'); });
  const out = await host(s, puck).config({ type: 'saveToken', token: 'sgamp_abc\ndef' });
  assert.deepStrictEqual([out.ok, s.secure.ampToken, puck.calls.length], [false, undefined, 0]);
  assert.doesNotMatch(JSON.stringify(out), /sgamp_/);
});

test('sends and reads work without timers, as in the phone plugin runtime', async () => {
  const s = storage();
  const puck = fakePuck((body) => puckResult(body.params.arguments.action === 'send'
    ? { status: 'working', reply: null, replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' }
    : { status: 'replied', reply: 'done', replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' }));
  const sent = await host(s, puck, { timers: false }).action('send_to_agent', { message: 'ping' });
  assert.strictEqual(sent.ok, true, sent.message);
  assert.strictEqual(reply(await host(s, puck, { timers: false }).source('amp', 'puck')), 'done');
});

function askedState(s, puckOut) {
  const question = { title: 'Red or Blue?', message: null, choices: ['Red', 'Blue'], answerableBySend: true };
  s.local.puck = JSON.stringify({ status: 'waiting_for_user', sentAt: Date.now(), sent: 'ask me', question,
    handle: 'v1:T-1:M-1', conversationID: 'T-1' });
  return question;
}

test('a question answered in Amp closes on the watch without showing what Puck said next', async () => {
  const s = storage();
  const question = askedState(s);
  let answered = false;
  const puck = fakePuck(() => puckResult(answered
    ? { status: 'replied', reply: 'You picked Blue.', replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' }
    : { status: 'waiting_for_user', reply: null, question, replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' }));
  assert.strictEqual(status(await host(s, puck).source('amp', 'puck')), 'Amp has a question');
  answered = true;
  const env = await host(s, puck).source('amp', 'puck');
  const props = env.data.instances[0].properties;
  assert.strictEqual(props.state.longText.text, 'answered');
  assert.deepStrictEqual([props.reply, props.question, props.choices], [undefined, undefined, undefined]);
  assert.deepStrictEqual(puck.calls.map((c) => c.args.params.replyHandle), ['v1:T-1:M-1', 'v1:T-1:M-1']);
  // Once closed, the source stops polling Puck.
  await host(s, puck).source('amp', 'puck');
  assert.strictEqual(puck.calls.length, 2);
});

test('a question whose conversation is gone closes; a network error keeps it open', async () => {
  const s = storage();
  askedState(s);
  const down = fakePuck(() => { throw new TypeError('offline'); });
  assert.strictEqual(status(await host(s, down).source('amp', 'puck')), 'Amp has a question');
  const gone = fakePuck(() => jsonResponse(200, { jsonrpc: '2.0', id: 1,
    result: { isError: true, content: [{ type: 'text', text: 'Puck conversation not found or not accessible' }] } }));
  assert.strictEqual(status(await host(s, gone).source('amp', 'puck')), 'Answered in Amp');
});

test('a new chat can be sent while a question is open, and a late question read does not bring it back', async () => {
  const s = storage();
  const question = askedState(s);
  let finishRead;
  const puck = fakePuck((body) => {
    const call = body.params.arguments;
    if (call.action === 'send') return puckResult({ status: 'replied', reply: 'fresh', replyHandle: 'v1:T-2:M-1', conversationID: 'T-2' });
    // The watch's poll for the open question, still in flight when the user sends.
    return new Promise((r) => { finishRead = () => r(puckResult({ status: 'waiting_for_user', reply: null, question, replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' })); });
  });
  const read = host(s, puck).action('refresh', {});
  await new Promise((r) => setImmediate(r));
  const sent = await host(s, puck).action('send_to_agent', { message: 'something else', chat_id: 'new' });
  assert.deepStrictEqual([sent.ok, sent.text], [true, 'fresh']);
  assert.deepStrictEqual(puck.calls.filter((c) => c.args.action === 'send').map((c) => c.args.params),
    [{ message: 'something else', newConversation: true }]);
  finishRead();
  await read;
  const env = await host(s, fakePuck(() => { throw new Error('must not fetch'); })).source('amp', 'puck');
  const props = env.data.instances[0].properties;
  assert.deepStrictEqual([status(env), reply(env), props.question], ['Amp replied', 'fresh', undefined]);
});

test('agent/chats offers the current chat and a new one, and chat_id picks between them', async () => {
  const s = storage();
  s.local.puck = JSON.stringify({ status: 'replied', sent: 'Reply with pong', reply: 'pong', conversationID: 'T-1' });
  const chats = (await host(s, fakePuck(() => { throw new Error('must not fetch'); })).source('agent', 'chats'))
    .data.instances.map((i) => [i.instanceId, i.properties.name.shortText.text, i.properties.title && i.properties.title.longText.text]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(chats)), [['current', 'Current chat', 'Reply with pong'], ['new', 'New chat', null]]);
  const puck = fakePuck(() => puckResult({ status: 'replied', reply: 'ok', replyHandle: 'v1:T-2:M-1', conversationID: 'T-2' }));
  await host(s, puck).action('send_to_agent', { message: 'a', chat_id: 'current' });
  await host(s, puck).action('send_to_agent', { message: 'b', chat_id: 'new' });
  const bad = await host(s, puck).action('send_to_agent', { message: 'c', chat_id: 'T-old' });
  assert.deepStrictEqual(puck.calls.map((c) => c.args.params.newConversation), [undefined, true]);
  assert.strictEqual(bad.code, 'INVALID_ARGS');
});

test('clear puts a finished reply away but still tells the next reply from it', async () => {
  const s = storage();
  s.local.puck = JSON.stringify({ status: 'working', sent: 'long task', handle: 'v1:T-1:M-1', conversationID: 'T-1' });
  const none = fakePuck(() => { throw new Error('must not fetch'); });
  assert.strictEqual((await host(s, none).action('clear', {})).ok, false); // a pending reply stays
  s.local.puck = JSON.stringify({ status: 'replied', sent: 'ping', reply: 'pong', handle: 'v1:T-1:M-1', conversationID: 'T-1' });
  assert.strictEqual((await host(s, none).action('clear', {})).ok, true);
  const idle = await host(s, none).source('amp', 'puck');
  assert.deepStrictEqual([status(idle), reply(idle), idle.data.instances[0].properties.sent], ['Nothing sent yet', undefined, undefined]);
  // A send torn down before its handle came back: Puck's latest is still the cleared reply.
  const latest = { status: 'replied', reply: 'pong', replyHandle: 'v1:T-1:M-1', conversationID: 'T-1' };
  const puck = fakePuck((body) => body.params.arguments.action === 'send' ? new Promise(() => {}) : puckResult(latest));
  host(s, puck, { timers: false }).action('send_to_agent', { message: 'next' });
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(status(await host(s, puck).source('amp', 'puck')), 'Sent, waiting for Amp');
});
