// Watch side (Alloy) for emery (200 x 228, 64 colours).
//
// Layout, following Pebble's design guidelines:
// - A header band whose colour and label give the state at a glance (blue while Amp works,
//   green when it replied, orange when it asks something, red when something failed), with a
//   sweeping progress line and elapsed seconds while waiting.
// - An action bar on the right for the three buttons: arrows only when there is more to scroll,
//   a microphone (dictate) or a check mark (pick a choice) on SELECT.
// - Conversation view: what you sent (small, grey), then Amp's reply, large when it is short.
// - Question view: the question, then choices as rows; UP/DOWN move, SELECT asks to confirm.
// - Full-screen cards for what the user has to fix: no token, a denied permission.
// - Confirm dialogs (SELECT = yes, BACK = no) before answering a question or starting a new
//   conversation. Short vibration when Amp answers, double when it asks.
// - The last view is kept on the watch, so reopening the app shows it straight away.
import Poco from "commodetto/Poco";
import Button from "pebble/button";
import Message from "pebble/message";
import Dictation from "pebble/dictation";
import Vibes from "pebble/vibes";

const render = new Poco(screen);
const W = render.width;
const H = render.height;
const BAR = 30; // action bar width
const CW = W - BAR; // content width
const HEADER = 32;
const PAD = 8;
const VIEW_H = H - HEADER;

const font14 = new render.Font("Gothic-Regular", 14);
const font14b = new render.Font("Gothic-Bold", 14);
const font18 = new render.Font("Gothic-Regular", 18);
const font18b = new render.Font("Gothic-Bold", 18);
const font24 = new render.Font("Gothic-Regular", 24);
const font24b = new render.Font("Gothic-Bold", 24);

const c = (rgb) => render.makeColor(rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff);
const WHITE = c(0xffffff), BLACK = c(0x000000), TEXT = c(0x000000), MUTED = c(0x555555);
const LINE = c(0xaaaaaa), GREY = c(0x555555), BLUE = c(0x0055aa), GREEN = c(0x00aa55);
const ORANGE = c(0xff5500), RED = c(0xaa0000);

const PENDING = { sending: true, queued: true, working: true };
const STATES = {
	loading: ["Connecting", GREY],
	idle: ["Ready", GREY],
	sending: ["Sending", BLUE],
	queued: ["Queued", BLUE],
	working: ["Working", BLUE],
	replied: ["Amp replied", GREEN],
	waiting_for_user: ["Amp asks", ORANGE],
	failed: ["Failed", RED],
	not_sent: ["Not sent", RED],
	unknown: ["Check Amp", ORANGE],
	no_token: ["Set up", BLUE],
	denied: ["Blocked", RED],
	offline: ["No phone", GREY],
};

// ---------------------------------------------------------------- model

const model = { state: "loading", sent: "", body: "", choices: [], answerable: false, since: 0 };
try {
	const saved = JSON.parse(localStorage.getItem("view"));
	if (saved) Object.assign(model, saved, { since: Date.now() });
} catch (e) {}
// Linked to the phone: the Bluetooth link to the Pebble app (all dictation needs), or proof that
// PKJS is up. On the iPhone `pebblekit` read false while the phone was connected, so it alone
// can't gate anything; commands wait in `queued` until the message channel opens.
const phoneLinked = () => !!(watch.connected.app || watch.connected.pebblekit);
let connected = phoneLinked();
let fresh = false; // has the phone answered since launch?

const ui = {
	scroll: 0,
	sel: 0,
	items: [],
	height: 0,
	replyTop: 0,
	confirm: null, // { title, body, yes }
	toast: null,
	toastTimer: null,
	phase: 0,
	ticker: null,
};

// ---------------------------------------------------------------- text layout

// Wraps text into lines no wider than width; breaks long words (links) by character.
function wrap(text, font, width) {
	const lines = [];
	for (const para of String(text).split("\n")) {
		let line = "";
		for (const word of para.split(" ")) {
			let next = line ? line + " " + word : word;
			if (render.getTextWidth(next, font) <= width) {
				line = next;
				continue;
			}
			if (line) lines.push(line);
			line = "";
			for (const ch of word) {
				if (line && render.getTextWidth(line + ch, font) > width) {
					lines.push(line);
					line = "";
				}
				line += ch;
			}
		}
		lines.push(line);
	}
	return lines;
}

function clipLines(lines, max, font, width) {
	if (lines.length <= max) return lines;
	lines = lines.slice(0, max);
	let last = lines[max - 1];
	while (last && render.getTextWidth(last + "…", font) > width) last = last.slice(0, -1);
	lines[max - 1] = last + "…";
	return lines;
}

// Items are positioned in content coordinates (0 = just below the header).
function addText(items, y, text, font, color, max) {
	let lines = wrap(text, font, CW - 2 * PAD);
	if (max) lines = clipLines(lines, max, font, CW - 2 * PAD);
	for (const line of lines) {
		items.push({ text: line, font, color, x: PAD, y });
		y += font.height;
	}
	return y;
}

function layoutConversation() {
	const items = [];
	let y = 6;
	ui.replyTop = 0;
	if (!model.sent && !model.body) {
		y = 34;
		y = addText(items, y, "Press SELECT and speak to send a message to Amp.", font18, TEXT);
		y = addText(items, y + 10, "Hold SELECT to start a new conversation.", font14, MUTED);
		return finish(items, y);
	}
	if (model.sent) {
		items.push({ text: "You", font: font14b, color: MUTED, x: PAD, y });
		y = addText(items, y + font14b.height, model.sent, font14, MUTED, 3) + 6;
	}
	ui.replyTop = Math.max(0, y - 4);
	if (PENDING[model.state]) {
		y = addText(items, y, "Amp is working on it. You can leave the app; the reply waits here.", font18, MUTED);
	} else if (model.body) {
		const color = model.state === "failed" || model.state === "not_sent" ? RED : TEXT;
		let font = font18;
		if (model.state === "replied" && wrap(model.body, font24, CW - 2 * PAD).length <= 4) font = font24;
		y = addText(items, y, model.body, font, color);
	} else if (model.state === "replied") {
		y = addText(items, y, "Amp replied with no text. Open the conversation in Amp to see it.", font18, MUTED);
	}
	return finish(items, y);
}

function layoutQuestion() {
	const items = [];
	// The question's title is its first line; any further detail follows in regular weight.
	const body = model.body || "Amp is waiting for your answer.";
	const cut = body.indexOf("\n");
	let y = addText(items, 6, cut < 0 ? body : body.slice(0, cut), font18b, TEXT);
	if (cut >= 0) y = addText(items, y + 2, body.slice(cut + 1), font18, TEXT);
	if (!model.answerable) {
		y = addText(items, y + 6, "Answer this in Amp on your phone.", font14, MUTED);
	} else if (!model.choices.length) {
		y = addText(items, y + 6, "Hold SELECT to dictate your answer.", font14, MUTED);
	}
	y += 8;
	model.choices.forEach((choice, i) => {
		const lines = clipLines(wrap(choice, font18b, CW - 2 * PAD - 16), 2, font18b, CW - 2 * PAD - 16);
		const h = lines.length * font18b.height + 12;
		items.push({ row: i, y, h, lines });
		y += h + 6;
	});
	return finish(items, y);
}

function finish(items, height) {
	ui.items = items;
	ui.height = height + 6;
	return items;
}

const maxScroll = () => Math.max(0, ui.height - VIEW_H);
const clampScroll = () => { ui.scroll = Math.max(0, Math.min(ui.scroll, maxScroll())); };

function view() {
	if (model.state === "no_token" || model.state === "denied") return "card";
	if (model.state === "waiting_for_user") return "question";
	return "conversation";
}

function relayout(resetScroll) {
	if (view() === "question") layoutQuestion();
	else layoutConversation();
	if (resetScroll) {
		ui.sel = 0;
		// Show the start of a new reply; what you sent stays one scroll up when it doesn't fit.
		ui.scroll = view() === "conversation" && ui.height > VIEW_H ? ui.replyTop : 0;
	}
	clampScroll();
}

// ---------------------------------------------------------------- drawing

function drawHeader() {
	const [label, color] = connected ? STATES[model.state] || [model.state, GREY] : STATES.offline;
	render.fillRectangle(color, 0, 0, CW, HEADER);
	render.drawText(label, font18b, WHITE, PAD, 4);
	if (connected && PENDING[model.state]) {
		const secs = Math.floor((Date.now() - model.since) / 1000);
		const t = secs < 60 ? secs + "s" : Math.floor(secs / 60) + "m";
		render.drawText(t, font14, WHITE, CW - PAD - render.getTextWidth(t, font14), 9);
		// Indeterminate progress: a short bar sweeping along the bottom of the header.
		const span = 44;
		const x = ((ui.phase * 8) % (CW + span)) - span;
		render.fillRectangle(WHITE, Math.max(0, x), HEADER - 3, Math.min(span, CW - Math.max(0, x)), 3);
	}
}

function chevron(cx, cy, up) {
	const d = up ? -1 : 1;
	render.drawLine(cx - 6, cy - 3 * d, cx, cy + 3 * d, WHITE, 3);
	render.drawLine(cx, cy + 3 * d, cx + 6, cy - 3 * d, WHITE, 3);
}

function icon(name, cx, cy) {
	if (name === "mic") {
		render.drawRoundRect(cx - 4, cy - 10, 9, 14, WHITE, 4);
		render.drawLine(cx - 7, cy - 1, cx - 7, cy + 1, WHITE, 2);
		render.drawLine(cx + 7, cy - 1, cx + 7, cy + 1, WHITE, 2);
		render.drawLine(cx - 7, cy + 1, cx - 3, cy + 6, WHITE, 2);
		render.drawLine(cx + 7, cy + 1, cx + 3, cy + 6, WHITE, 2);
		render.drawLine(cx - 3, cy + 6, cx + 3, cy + 6, WHITE, 2);
		render.drawLine(cx, cy + 6, cx, cy + 10, WHITE, 2);
		render.drawLine(cx - 4, cy + 10, cx + 4, cy + 10, WHITE, 2);
	} else if (name === "check") {
		render.drawLine(cx - 7, cy, cx - 2, cy + 5, WHITE, 3);
		render.drawLine(cx - 2, cy + 5, cx + 7, cy - 6, WHITE, 3);
	} else if (name === "up" || name === "down") {
		chevron(cx, cy, name === "up");
	}
}

function drawActionBar(up, select, down) {
	render.fillRectangle(BLACK, CW, 0, BAR, H);
	const cx = CW + BAR / 2;
	if (up) icon(up, cx, 30);
	if (select) icon(select, cx, H / 2);
	if (down) icon(down, cx, H - 30);
}

function drawContent() {
	render.fillRectangle(WHITE, 0, HEADER, CW, VIEW_H);
	const top = HEADER - ui.scroll;
	for (const item of ui.items) {
		const y = top + item.y;
		if (item.row === undefined) {
			if (y + item.font.height < HEADER || y > H) continue;
			render.drawText(item.text, item.font, item.color, item.x, y);
			continue;
		}
		if (y + item.h < HEADER || y > H) continue;
		const selected = model.answerable && item.row === ui.sel;
		if (selected) render.drawRoundRect(PAD - 2, y, CW - 2 * PAD + 4, item.h, ORANGE, 6);
		else render.frameRoundRect(PAD - 2, y, CW - 2 * PAD + 4, item.h, model.answerable ? LINE : c(0xaaaaaa), 6);
		let ty = y + 6;
		for (const line of item.lines) {
			render.drawText(line, font18b, selected ? WHITE : model.answerable ? TEXT : MUTED, PAD + 6, ty);
			ty += font18b.height;
		}
	}
	// Where you are in a long reply.
	if (ui.height > VIEW_H) {
		const h = Math.max(16, Math.round(VIEW_H * VIEW_H / ui.height));
		const y = HEADER + Math.round((VIEW_H - h) * ui.scroll / maxScroll());
		render.fillRectangle(LINE, CW - 3, y, 2, h);
	}
}

function drawToast() {
	if (!ui.toast) return;
	const lines = clipLines(wrap(ui.toast, font14b, CW - 28), 3, font14b, CW - 28);
	const h = lines.length * font14b.height + 14;
	const y = H - h - 8;
	render.drawRoundRect(6, y, CW - 12, h, BLACK, 8);
	lines.forEach((line, i) => render.drawText(line, font14b, WHITE, 14, y + 7 + i * font14b.height));
}

// Full-screen card: a coloured mark, a title and how to fix it.
function drawCard(color, mark, title, body, actions) {
	const width = actions.some(Boolean) ? CW : W; // no action bar when no button does anything
	render.fillRectangle(WHITE, 0, 0, width, H);
	render.drawRoundRect(PAD, 16, 36, 36, color, 18);
	render.drawText(mark, font24b, WHITE, PAD + 18 - render.getTextWidth(mark, font24b) / 2, 18);
	let y = 60;
	for (const line of wrap(title, font24b, width - 2 * PAD)) {
		render.drawText(line, font24b, color, PAD, y);
		y += font24b.height;
	}
	y += 4;
	for (const line of wrap(body, font18, width - 2 * PAD)) {
		if (y > H - font18.height) break;
		render.drawText(line, font18, TEXT, PAD, y);
		y += font18.height;
	}
	if (width === CW) drawActionBar(...actions);
}

function draw() {
	render.begin();
	if (ui.confirm) {
		drawCard(ORANGE, "?", ui.confirm.title, ui.confirm.body + "\n\nBACK to cancel.", [null, "check", null]);
	} else if (model.state === "no_token") {
		drawCard(BLUE, "+", "Connect Amp",
			"On your phone, open the Pebble app, then Apps, Plugins, Amp, Settings, and add your Amp access token.",
			[null, null, null]);
	} else if (model.state === "denied") {
		drawCard(RED, "!", "Allow Amp",
			"In the Pebble app, open Amp's page and allow its permissions. Then press SELECT to try again.",
			[null, "mic", null]);
	} else {
		drawContent(); // first, so text scrolled under the header is covered by it
		drawHeader();
		const canUp = ui.scroll > 0 || (view() === "question" && ui.sel > 0 && model.answerable);
		const canDown = ui.scroll < maxScroll() || (view() === "question" && ui.sel < model.choices.length - 1 && model.answerable);
		let select = connected && !PENDING[model.state] ? "mic" : null;
		if (view() === "question") select = model.answerable && model.choices.length ? "check" : model.answerable ? "mic" : null;
		drawActionBar(canUp ? "up" : null, select, canDown ? "down" : null);
		drawToast();
	}
	render.end();
}

// Cheap redraw of the header only, for the progress sweep and the seconds counter.
function tick() {
	ui.phase += 1;
	if (ui.confirm || view() === "card") return;
	render.begin(0, 0, CW, HEADER);
	drawHeader();
	render.end();
}

function updateTicker() {
	const want = connected && PENDING[model.state];
	if (want && !ui.ticker) ui.ticker = setInterval(tick, 100);
	if (!want && ui.ticker) {
		clearInterval(ui.ticker);
		ui.ticker = null;
	}
}

function toast(text) {
	ui.toast = text;
	if (ui.toastTimer) clearTimeout(ui.toastTimer);
	ui.toastTimer = setTimeout(() => { ui.toast = null; ui.toastTimer = null; draw(); }, 3000);
	draw();
}

// ---------------------------------------------------------------- phone messages

let writable = false;
let askedForState = false; // one "hello" until the phone answers
let queued = null; // a command waiting for the channel to open; only the latest is kept

const message = new Message({
	keys: ["CMD", "TEXT", "STATE", "SENT", "AGE", "CHOICES", "ANSWERABLE", "REV", "PART", "PARTS", "BODY", "TOAST"],
	onReadable() {
		markLinked();
		try {
			receive(this.read());
		} catch (e) {
			console.log("receive failed: " + e);
		}
	},
	onWritable() {
		writable = true;
		markLinked();
		if (queued) {
			const cmd = queued;
			queued = null;
			write(cmd);
		} else if (!fresh && !askedForState) {
			askForState();
		}
	},
	onSuspend() { writable = false; },
});

// A message from or to PKJS proves the phone is there, whatever watch.connected says.
function markLinked() {
	if (connected) return;
	connected = true;
	updateTicker();
	draw();
}

// The phone resends everything it has. Needed after the system dictation or confirm screen
// covered the app: messages that arrive meanwhile are acknowledged but never reach onReadable.
function askForState() {
	askedForState = true;
	write(new Map([["CMD", "hello"]]));
}

function write(map) {
	if (!writable) {
		queued = map;
		return;
	}
	try {
		message.write(map);
	} catch (e) {
		queued = map;
	}
}

let incoming = null; // { rev, meta, parts: [] } while body parts arrive

function receive(msg) {
	if (msg.has("TOAST")) toast(msg.get("TOAST"));
	if (msg.has("STATE")) {
		incoming = {
			rev: msg.get("REV"),
			total: msg.get("PARTS") || 0,
			parts: [],
			meta: {
				state: msg.get("STATE"),
				sent: msg.get("SENT") || "",
				age: msg.get("AGE") || 0,
				choices: (msg.get("CHOICES") || "").split("\n").filter(Boolean),
				answerable: !!msg.get("ANSWERABLE"),
			},
		};
	} else if (msg.has("BODY") && incoming && msg.get("REV") === incoming.rev) {
		incoming.parts[msg.get("PART")] = msg.get("BODY");
	}
	if (incoming && incoming.parts.filter((p) => p !== undefined).length === incoming.total) {
		const done = incoming;
		incoming = null;
		apply(done.meta, done.parts.join(""));
	}
}

function apply(meta, body) {
	const before = model.state;
	console.log("state " + before + " -> " + meta.state);
	const changed = meta.state !== model.state || body !== model.body || meta.sent !== model.sent
		|| meta.choices.join("\n") !== model.choices.join("\n");
	model.state = meta.state;
	model.sent = meta.sent;
	model.body = body;
	model.choices = meta.choices;
	model.answerable = meta.answerable;
	if (PENDING[meta.state]) model.since = Date.now() - meta.age * 1000;
	fresh = true;
	if (!changed) return;
	localStorage.setItem("view", JSON.stringify({
		state: model.state,
		sent: model.sent, body: model.body, choices: model.choices, answerable: model.answerable,
	}));
	// Feel it when Amp finishes something you were waiting for, not on every launch.
	if (PENDING[before] && !PENDING[model.state]) {
		if (model.state === "waiting_for_user") Vibes.doublePulse();
		else Vibes.shortPulse();
	}
	relayout(true);
	updateTicker();
	draw();
}

// ---------------------------------------------------------------- input

let dictateAs = "send";
const dictation = new Dictation({
	byteLength: 512,
	onReadable() {
		const text = String(this.read()).trim();
		if (text) write(new Map([["CMD", dictateAs], ["TEXT", text]]));
	},
	// The system shows its own dialog for most failures; this makes sure SELECT is never silent.
	onError(e) {
		console.log("dictation error " + e);
		toast("Dictation failed (" + e + ").");
	},
});
dictation.configure({ confirm: true, errorDialogs: true });

function dictate(mode) {
	connected = connected || phoneLinked() || writable;
	if (!connected) {
		console.log("not linked: app " + watch.connected.app + ", pebblekit " + watch.connected.pebblekit);
		return toast("Connect your phone to send to Amp.");
	}
	dictateAs = mode;
	try {
		dictation.start();
	} catch (e) {
		console.log("dictation start failed: " + e);
		toast("Dictation could not start: " + e);
	}
}

// BACK only belongs to the app while a confirm dialog is open; otherwise it exits as usual.
let backButton = null;

function confirm(title, body, yes) {
	ui.confirm = { title, body, yes };
	backButton = new Button({ types: ["back"], onPush(down) { if (down) closeConfirm(); } });
	draw();
}

function closeConfirm() {
	ui.confirm = null;
	if (backButton) backButton.close();
	backButton = null;
	draw();
}

function scrollBy(dy) {
	ui.scroll += dy;
	clampScroll();
	draw();
}

const STEP = VIEW_H - font18.height * 2;

function rowItem(i) {
	return ui.items.find((item) => item.row === i);
}

function ensureVisible(item) {
	if (item.y + item.h > ui.scroll + VIEW_H) ui.scroll = item.y + item.h - VIEW_H + 6;
	if (item.y < ui.scroll) ui.scroll = item.y - 6;
	clampScroll();
}

function move(dir) {
	if (ui.confirm || view() === "card") return;
	if (view() !== "question" || !model.answerable || !model.choices.length) return scrollBy(dir * STEP);
	const row = rowItem(ui.sel);
	const visible = row.y >= ui.scroll && row.y + row.h <= ui.scroll + VIEW_H;
	const next = ui.sel + dir;
	if (visible && next >= 0 && next < model.choices.length) {
		ui.sel = next;
		ensureVisible(rowItem(next));
		draw();
	} else if (!visible && dir > 0) {
		// Read the rest of the question before moving down the choices.
		ui.scroll = Math.min(ui.scroll + STEP, row.y + row.h - VIEW_H + 6);
		clampScroll();
		draw();
	} else {
		scrollBy(dir * STEP);
	}
}

function select(long) {
	if (ui.confirm) {
		const yes = ui.confirm.yes;
		closeConfirm();
		return yes();
	}
	if (model.state === "no_token") return;
	if (model.state === "denied") return dictate("send");
	if (view() === "question") {
		if (!model.answerable) return toast("Answer this in Amp on your phone.");
		if (long || !model.choices.length) return dictate("send");
		const choice = model.choices[ui.sel];
		return confirm("Send \u201c" + choice + "\u201d?", "Amp gets this as your answer.", () => {
			write(new Map([["CMD", "answer"], ["TEXT", choice]]));
		});
	}
	if (PENDING[model.state]) return toast("Amp is still working. Wait for its reply first.");
	if (long) {
		return confirm("New conversation?", "Your next message starts a fresh conversation with Amp.",
			() => dictate("new"));
	}
	dictate("send");
}

new Button({
	types: ["up", "down"],
	single: { repeat: 150 },
	onPush(down, type) { if (down) move(type === "up" ? -1 : 1); },
});

new Button({
	types: ["select"],
	single: true,
	long: true,
	onPush(down, type, recognizer) {
		if (!down) return;
		select(recognizer === "long");
	},
});

// The system dictation and confirm screens cover the app; repaint all of it when it is back.
watch.addEventListener("didFocus", (inFocus) => {
	if (!inFocus) return;
	draw();
	askForState();
});

watch.addEventListener("connected", () => {
	connected = phoneLinked() || writable;
	if (!connected) fresh = askedForState = false;
	updateTicker();
	draw();
});

relayout(true);
updateTicker();
draw();
