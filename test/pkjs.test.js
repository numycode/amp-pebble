// Runs src/pkjs/index.js against a fake PebbleKit JS host: what reaches the watch for a source
// update, and that a watch command invokes the plugin once. Run with: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPT = fs.readFileSync(path.join(__dirname, '../src/pkjs/index.js'), 'utf8');

function phone({ refuse = 0, permissions = null, actionResult = { ok: true } } = {}) {
  const listeners = {};
  const sent = [];
  const invoked = [];
  let source = null;
  let refusals = refuse;
  const timers = [];
  const sandbox = {
    console: { log() {} }, JSON, Date, Math, String, Promise,
    setTimeout: (fn) => timers.push(fn),
    Pebble: {
      addEventListener: (name, fn) => { listeners[name] = fn; },
      subscribeToSource: (config) => { source = config; },
      sendAppMessage: (msg, ok, fail) => {
        if (refusals > 0) { refusals -= 1; fail({}); return; }
        sent.push(msg);
        ok();
      },
      invokeAction: (call) => { invoked.push(call); return Promise.resolve(actionResult); },
      ...(permissions ? { permissions: { query: async (key) => permissions[key] } } : {}),
    },
  };
  vm.runInNewContext(SCRIPT, sandbox);
  listeners.ready();
  const flush = () => { while (timers.length) timers.shift()(); };
  const tick = async () => { const due = timers.splice(0); due.forEach((fn) => fn()); await new Promise((r) => setImmediate(r)); };
  return { sent, invoked, flush, tick, data: (props) => source.onData({ instances: [{ properties: props }] }),
    command: (payload) => listeners.appmessage({ payload }) };
}

const long = (t) => ({ longText: { text: t } });
const bytes = (s) => Buffer.byteLength(s, 'utf8');

test('a long reply reaches the watch in frame-sized parts that join back losslessly', () => {
  const p = phone();
  const reply = ('Grüße — “quoted” 🎉 ' + 'x'.repeat(40) + '\n').repeat(35); // 2134 characters, multibyte across part edges
  p.data({ state: long('replied'), sent: long('hi'), reply: long(reply) });
  const [header, ...parts] = p.sent;
  assert.strictEqual(header.STATE, 'replied');
  assert.strictEqual(header.PARTS, parts.length);
  assert.ok(parts.length > 3);
  for (const part of parts) {
    assert.strictEqual(part.REV, header.REV);
    assert.ok(bytes(part.BODY) <= 320, 'part too big: ' + bytes(part.BODY));
    assert.ok(!/\uFFFD/.test(Buffer.from(part.BODY, 'utf8').toString()), 'split inside a character');
  }
  const joined = parts.sort((a, b) => a.PART - b.PART).map((x) => x.BODY).join('');
  assert.strictEqual(joined, reply.trim());
});

test('a reply too long for the watch is cut at a word and says the rest is in Amp', () => {
  const p = phone();
  const reply = 'Grüße 🎉 ' + 'word '.repeat(1000) + 'LAST';
  p.data({ state: long('replied'), sent: long('hi'), reply: long(reply) });
  const joined = p.sent.slice(1).sort((a, b) => a.PART - b.PART).map((x) => x.BODY).join('');
  assert.ok(bytes(joined) <= 3000, 'too big for the watch: ' + bytes(joined));
  assert.ok(bytes(joined) > 2800, 'cut too short: ' + bytes(joined));
  assert.match(joined, /^Grüße 🎉 (word )*word\u2026\n\nThe rest is in Amp\.$/);
});

test('an unchanged refresh sends nothing, so the watch radio stays quiet', () => {
  const p = phone();
  const props = { state: long('replied'), reply: long('pong') };
  p.data(props);
  const after = p.sent.length;
  p.data(props);
  assert.strictEqual(p.sent.length, after);
});

test('an update the watch refuses while starting is retried, not lost', () => {
  const p = phone({ refuse: 2 });
  p.data({ state: long('replied'), reply: long('pong') });
  p.flush();
  assert.deepStrictEqual(p.sent.map((m) => m.STATE || m.BODY), ['replied', 'pong']);
});

test('Markdown is shown as plain text', () => {
  const p = phone();
  p.data({ state: long('replied'), reply: long('## Done\n**Bold** and `code`, see [the docs](https://x.y/z).\n- one') });
  assert.strictEqual(p.sent[1].BODY, 'Done\nBold and code, see the docs.\n• one');
});

test('a dictated message invokes send_to_agent once; "new" asks for a new conversation', async () => {
  const p = phone();
  p.command({ CMD: 'send', TEXT: ' hello ' });
  p.command({ CMD: 'new', TEXT: 'fresh start' });
  p.command({ CMD: 'send', TEXT: '   ' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(p.invoked.map((c) => [c.action, c.args]))), [
    ['send_to_agent', { message: 'hello' }],
    ['send_to_agent', { message: 'fresh start', chat_id: 'new' }],
  ]);
});

test('a source read older than our send does not bring the old reply back; the new one shows', () => {
  const p = phone();
  const now = Math.floor(Date.now() / 1000);
  const stamp = (s) => ({ timestamp: { value: s } });
  p.data({ state: long('replied'), sent: long('old question'), sent_at: stamp(now - 60), reply: long('old reply') });
  p.command({ CMD: 'send', TEXT: 'new question' });
  p.data({ state: long('replied'), sent: long('old question'), sent_at: stamp(now - 60), reply: long('old reply') });
  p.data({ state: long('replied'), sent: long('new question'), sent_at: stamp(now + 1), reply: long('new reply') });
  assert.deepStrictEqual(p.sent.map((m) => m.STATE || m.BODY).filter(Boolean),
    ['replied', 'old reply', 'sending', 'replied', 'new reply']);
});

test('the watch\'s poll asks the plugin to re-check only while a question is open or a reply pending', async () => {
  const p = phone();
  const refreshes = () => p.invoked.filter((c) => c.action === 'refresh').length;
  p.data({ state: long('replied'), reply: long('pong') });
  p.command({ CMD: 'poll' });
  assert.strictEqual(refreshes(), 0);
  p.data({ state: long('waiting_for_user'), question: long('Yes or no?'), choices: long('Yes\nNo') });
  p.command({ CMD: 'poll' });
  p.command({ CMD: 'poll' }); // one refresh at a time
  assert.strictEqual(refreshes(), 1);
  await p.tick();
  p.command({ CMD: 'poll' });
  assert.strictEqual(refreshes(), 2);
  await p.tick();
  p.data({ state: long('answered') });
  p.command({ CMD: 'poll' });
  assert.strictEqual(refreshes(), 2);
});

test('a refused update is retried as soon as the watch sends anything, without waiting for the timer', () => {
  const p = phone({ refuse: 1 });
  p.data({ state: long('replied'), reply: long('pong') });
  assert.strictEqual(p.sent.length, 0);
  p.command({ CMD: 'poll' }); // timers never run in this test
  assert.deepStrictEqual(p.sent.map((m) => m.STATE || m.BODY), ['replied', 'pong']);
});

test('a source read from before Back to Ready does not flash the reply; a later send still shows', () => {
  const p = phone();
  const now = Math.floor(Date.now() / 1000);
  const stamp = (s) => ({ timestamp: { value: s } });
  const old = { state: long('replied'), sent: long('question'), reply: long('reply'), updated: stamp(now - 30) };
  p.data(old);
  p.command({ CMD: 'clear' });
  p.data(old); // read before the plugin cleared, landing after
  p.data({ state: long('idle'), updated: stamp(now) });
  // A send from another app (Agent Chat, Index) after the clear still reaches the watch.
  p.data({ state: long('replied'), sent: long('other'), reply: long('later'), updated: stamp(now + 2) });
  assert.deepStrictEqual(p.sent.map((m) => m.STATE || m.BODY).filter(Boolean),
    ['replied', 'reply', 'idle', 'replied', 'later']);
  assert.deepStrictEqual(p.invoked.map((c) => c.action), ['clear']);
});

test('the Allow Amp card shows until every permission is answered, then closes on the next poll', async () => {
  const UUID = 'ca09a474-73e1-4b70-81b5-bdf26e63bd74';
  const perms = { 'Internet/ampcode.com': 'granted', [UUID + ':SendToAmp']: 'prompt', [UUID + ':InvokeAction']: 'prompt' };
  const p = phone({ permissions: perms });
  p.data({ state: long('replied'), reply: long('pong') });
  await p.tick();
  assert.deepStrictEqual(p.sent.map((m) => m.STATE || m.BODY), ['replied', 'pong', 'denied']);
  perms['Internet/ampcode.com'] = 'prompt';
  perms[UUID + ':SendToAmp'] = 'granted';
  p.command({ CMD: 'poll' });
  await p.tick();
  assert.strictEqual(p.sent.length, 3, 'Internet is still unanswered');
  // InvokeAction on our own plugin is never checked when used, so unanswered it holds nothing.
  perms['Internet/ampcode.com'] = 'granted';
  p.command({ CMD: 'poll' });
  await p.tick();
  assert.deepStrictEqual(p.sent.slice(3).map((m) => m.STATE || m.BODY), ['replied', 'pong']);
  // A permission the app needs, turned off later, brings the card back.
  perms['Internet/ampcode.com'] = 'denied';
  p.command({ CMD: 'hello' });
  await p.tick();
  assert.strictEqual(p.sent[p.sent.length - 1].STATE, 'denied');
});

test('a send that worked while InvokeAction is unanswered is not covered by the Allow Amp card', async () => {
  const UUID = 'ca09a474-73e1-4b70-81b5-bdf26e63bd74';
  const perms = { 'Internet/ampcode.com': 'granted', [UUID + ':SendToAmp']: 'granted', [UUID + ':InvokeAction']: 'prompt' };
  const p = phone({ permissions: perms });
  p.command({ CMD: 'send', TEXT: 'hi' });
  await p.tick();
  p.command({ CMD: 'poll' });
  await p.tick();
  p.data({ state: long('replied'), sent: long('hi'), sent_at: { timestamp: { value: Math.floor(Date.now() / 1000) + 1 } }, reply: long('pong') });
  assert.deepStrictEqual(p.sent.map((m) => m.STATE || m.BODY), ['sending', 'replied', 'pong']);
});

test('a send refused for permissions shows the old view again once allowed, not Sending', async () => {
  const UUID = 'ca09a474-73e1-4b70-81b5-bdf26e63bd74';
  const perms = { 'Internet/ampcode.com': 'granted', [UUID + ':SendToAmp']: 'prompt', [UUID + ':InvokeAction']: 'prompt' };
  const p = phone({ permissions: perms, actionResult: { ok: false, code: 'PERMISSION_DENIED' } });
  p.data({ state: long('replied'), reply: long('pong') });
  await p.tick();
  p.command({ CMD: 'send', TEXT: 'hi' });
  await p.tick();
  perms[UUID + ':SendToAmp'] = 'granted';
  p.command({ CMD: 'poll' });
  await p.tick();
  const states = p.sent.map((m) => m.STATE).filter(Boolean);
  assert.deepStrictEqual(states.slice(-2), ['denied', 'replied']);
});
