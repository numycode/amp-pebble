// Watch side (Alloy) for emery (200 x 228, 64 colours).
//
// Layout, following Pebble's design guidelines:
// - A header band whose colour and label give the state at a glance (blue while Amp works,
//   green when it replied, orange when it asks something, red when something failed), with a
//   sweeping progress line and elapsed seconds while waiting.
// - An action bar on the right for the three buttons: arrows only when there is more to scroll
//   or pick, a microphone (dictate), a plus (dictate into a new chat) or a check mark (choose)
//   on SELECT.
// - Conversation view: what you sent (small, grey), then Amp's reply, large when it is short.
// - Question view: the question and its choices, read-only. Answer in Amp: a send while Puck's
//   question is open is held and delivered later, out of context (see AGENTS.md). So SELECT there
//   skips the picker and dictates into a new chat, which a stuck question can't block. Once the
//   user answers in Amp the question closes back to the ready screen; Puck's next reply isn't shown.
// - Full-screen cards for what the user has to fix: no token, a denied permission.
// - SELECT opens a chat picker, as Agent Chat does: Puck's current chat (labelled with your last
//   message) or a new chat. Puck can't send to older chats. Not while Amp works on a reply.
//   BACK closes the picker; on the main screen BACK exits.
// - "Settings" with a down arrow sits at the bottom of the Ready screen; DOWN opens the settings
//   screen (theme, text size, and vibration for a reply, a question and a failure; UP and DOWN
//   pick a row, SELECT changes it), and UP from the first row or BACK returns. A finished reply ends with
//   "Back to Ready" instead; DOWN at its end puts the reply away (the plugin's clear action).
// - A vibration when a pending send ends: by default short when Amp answers or fails, double
//   when it asks.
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
const font28 = new render.Font("Gothic-Regular", 28);

const c = (rgb) => render.makeColor(rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff);
const WHITE = c(0xffffff), BLACK = c(0x000000), TEXT = c(0x000000), MUTED = c(0x555555);
const LINE = c(0xaaaaaa), GREY = c(0x555555), BLUE = c(0x0055aa), GREEN = c(0x00aa55);
const ORANGE = c(0xff5500), RED = c(0xaa0000);

// Light and dark themes, picked on the settings screen and kept on the watch. Header bands, the
// marks on cards and the selected picker row keep their colours in both; ink() swaps a band
// colour used as text for one that stays readable on black.
// TODO: follow the watch's own Dark Mode (PebbleOS 4.47.1+, dark_mode_service_peek and
// dark_mode_service_subscribe, SDK revision 113) once a released SDK exposes it; SDK 4.44 is
// revision 110. See AGENTS.md.
const THEMES = {
	light: { bg: WHITE, text: TEXT, muted: MUTED, line: LINE, bar: BLACK, toast: BLACK, ink: new Map() },
	dark: {
		bg: BLACK, text: WHITE, muted: c(0xaaaaaa), line: c(0x555555), bar: c(0x555555),
		toast: c(0x555555),
		ink: new Map([[BLUE, c(0x55aaff)], [RED, c(0xff5555)], [GREEN, c(0x55ff55)]]),
	},
};
// Watch settings are a few bytes each in the watch's localStorage, which the saved view mostly
// fills (an 8 kB file); a failed save keeps the setting until the app closes.
function savePref(key, value) {
	try {
		localStorage.setItem(key, value);
	} catch (e) {
		console.log("could not save " + key + ": " + e);
	}
}
function loadPref(key, values, fallback) {
	const v = localStorage.getItem(key);
	return typeof v === "string" && v.length === fallback.length && [...v].every((ch) => values.includes(ch)) ? v : fallback;
}

let themeName = localStorage.getItem("theme") === "dark" ? "dark" : "light";
let T = THEMES[themeName];
const ink = (color) => T.ink.get(color) ?? color;

// Text size for replies and questions. Medium is the original look.
const SIZES = {
	s: { name: "Small", body: font14, short: font18, title: font14b },
	m: { name: "Medium", body: font18, short: font24, title: font18b },
	l: { name: "Large", body: font24, short: font28, title: font24b },
};
let size = loadPref("size", "sml", "m");
let F = SIZES[size];

// Vibration when a pending send ends, one letter each for a reply, a question and a failure.
// The defaults are what the app always did: short on a reply or a failure, double on a question.
const VIBES = {
	o: ["Off", () => {}],
	s: ["Short", () => Vibes.shortPulse()],
	l: ["Long", () => Vibes.longPulse()],
	d: ["Double", () => Vibes.doublePulse()],
};
const REPLY = 0, QUESTION = 1, FAILURE = 2;
let vibe = loadPref("vibe", "osld", "sds");
const FAILED = { failed: true, not_sent: true, unknown: true, denied: true };

const PENDING = { sending: true, queued: true, working: true };
const POLL_MS = 5000;
const SAVED_BODY = 1000; // characters of the reply kept for the next launch
const STATES = {
	loading: ["Connecting", GREY],
	idle: ["Ready", GREY],
	sending: ["Sending", BLUE],
	queued: ["Queued", BLUE],
	working: ["Working", BLUE],
	replied: ["Amp replied", GREEN],
	waiting_for_user: ["Amp asks", ORANGE],
	answered: ["Ready", GREY],
	failed: ["Failed", RED],
	not_sent: ["Not sent", RED],
	unknown: ["Check Amp", ORANGE],
	no_token: ["Set up", BLUE],
	denied: ["Blocked", RED],
	offline: ["No phone", GREY],
};

// ---------------------------------------------------------------- model

const model = { state: "loading", sent: "", body: "", choices: [], since: 0 };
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
	items: [],
	height: 0,
	replyTop: 0,
	chooser: null, // { sel } while the chat picker is open
	settings: null, // { sel } while the settings screen is open
	footer: null, // "Settings" on Ready, "Back to Ready" under a finished reply, else null
	toast: null,
	toastTimer: null,
	phase: 0,
	repaint: 0, // ticks left that redraw the whole screen instead of the header
	ticker: null,
	poller: null,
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

// Lines per laid-out item. A reply of 375 short lines crashed the watch with one item per line
// or per paragraph (each item costs several slots); one array for a whole long reply failed too.
const ITEM_LINES = 20;

// Items are positioned in content coordinates (0 = just below the header).
function addText(items, y, text, font, color, max) {
	if (max) {
		const lines = clipLines(wrap(text, font, CW - 2 * PAD), max, font, CW - 2 * PAD);
		items.push({ lines, font, color, x: PAD, y });
		return y + lines.length * font.height;
	}
	let item = null;
	const add = (line) => {
		if (!item || item.lines.length >= ITEM_LINES) {
			item = { lines: [], font, color, x: PAD, y };
			items.push(item);
		}
		item.lines.push(line);
		y += font.height;
	};
	// Paragraph by paragraph, not split("\n"): an array of every paragraph at once is itself
	// too big for a reply of short lines.
	text = String(text);
	for (let start = 0; start <= text.length;) {
		let end = text.indexOf("\n", start);
		if (end < 0) end = text.length;
		wrap(text.slice(start, end), font, CW - 2 * PAD).forEach(add);
		start = end + 1;
	}
	return y;
}

function layoutConversation() {
	const items = [];
	let y = 6;
	ui.replyTop = 0;
	if (model.state === "answered" || (!model.sent && !model.body)) {
		y = 34;
		if (model.state === "answered") y = addText(items, 10, "You answered Amp's question in Amp.", font14b, ink(GREEN)) + 10;
		y = addText(items, y, "Press SELECT, pick a chat and speak to send a message to Amp.", font18, T.text);
		return finish(items, y, SETTINGS);
	}
	if (model.sent) {
		items.push({ lines: ["You"], font: font14b, color: T.muted, x: PAD, y });
		y = addText(items, y + font14b.height, model.sent, font14, T.muted, 3) + 6;
	}
	ui.replyTop = Math.max(0, y - 4);
	if (PENDING[model.state]) {
		y = addText(items, y, "Amp is working on it. You can leave the app; the reply waits here.", font18, T.muted);
	} else if (model.body) {
		const color = model.state === "failed" || model.state === "not_sent" ? ink(RED) : T.text;
		let font = F.body;
		if (model.state === "replied" && model.body.length < 120
			&& wrap(model.body, F.short, CW - 2 * PAD).length <= 4) font = F.short;
		y = addText(items, y, model.body, font, color);
	} else if (model.state === "replied") {
		y = addText(items, y, "Amp replied with no text. Open the conversation in Amp to see it.", font18, T.muted);
	}
	return finish(items, y, PENDING[model.state] || model.state === "loading" ? null : TO_READY);
}

function layoutQuestion() {
	const items = [];
	// The question's title is its first line; any further detail follows in regular weight.
	const body = model.body || "Amp is waiting for your answer.";
	const cut = body.indexOf("\n");
	let y = addText(items, 6, cut < 0 ? body : body.slice(0, cut), F.title, T.text);
	y = addText(items, y + 2, "Answer this in Amp on your phone. SELECT starts a new chat.", font14b, ink(ORANGE));
	if (cut >= 0) y = addText(items, y + 4, body.slice(cut + 1), F.body, T.text);
	// Choices are listed, not offered as buttons: they can only be picked in Amp.
	if (model.choices.length) {
		y = addText(items, y + 6, "Choices: " + model.choices.join(" \u00b7 "), F.body, T.muted);
	}
	return finish(items, y);
}

// The entry under the main screen's content, reached with DOWN: pinned to the bottom when the
// content fits, otherwise after it.
const FOOTER = font18b.height + 18;
const SETTINGS = "Settings", TO_READY = "Back to Ready";

function finish(items, height, footer = null) {
	ui.items = items;
	ui.footer = footer;
	ui.height = footer ? Math.max(height + 6, VIEW_H - FOOTER) + FOOTER : height + 6;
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
		const secs = Math.max(0, Math.floor((Date.now() - model.since) / 1000));
		const t = secs < 60 ? secs + "s" : Math.floor(secs / 60) + "m";
		render.drawText(t, font14, WHITE, CW - PAD - render.getTextWidth(t, font14), 9);
		// Indeterminate progress: a short bar sweeping along the bottom of the header.
		const span = 44;
		const x = ((ui.phase * 8) % (CW + span)) - span;
		render.fillRectangle(WHITE, Math.max(0, x), HEADER - 3, Math.min(span, CW - Math.max(0, x)), 3);
	}
}

function chevron(cx, cy, up, color = WHITE) {
	const d = up ? -1 : 1;
	render.drawLine(cx - 6, cy - 3 * d, cx, cy + 3 * d, color, 3);
	render.drawLine(cx, cy + 3 * d, cx + 6, cy - 3 * d, color, 3);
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
	} else if (name === "new") {
		render.drawLine(cx - 8, cy, cx + 8, cy, WHITE, 3);
		render.drawLine(cx, cy - 8, cx, cy + 8, WHITE, 3);
	} else if (name === "check") {
		render.drawLine(cx - 7, cy, cx - 2, cy + 5, WHITE, 3);
		render.drawLine(cx - 2, cy + 5, cx + 7, cy - 6, WHITE, 3);
	} else if (name === "up" || name === "down") {
		chevron(cx, cy, name === "up");
	}
}

function drawActionBar(up, select, down) {
	render.fillRectangle(T.bar, CW, 0, BAR, H);
	const cx = CW + BAR / 2;
	if (up) icon(up, cx, 30);
	if (select) icon(select, cx, H / 2);
	if (down) icon(down, cx, H - 30);
}

function drawContent() {
	render.fillRectangle(T.bg, 0, HEADER, CW, VIEW_H);
	const top = HEADER - ui.scroll;
	for (const item of ui.items) {
		const h = item.font.height;
		const first = Math.max(0, Math.floor((HEADER - top - item.y) / h));
		for (let i = first; i < item.lines.length; i++) {
			const y = top + item.y + i * h;
			if (y > H) break;
			render.drawText(item.lines[i], item.font, item.color, item.x, y);
		}
	}
	const footer = top + ui.height - FOOTER;
	if (ui.footer && footer < H) {
		const label = ui.footer;
		render.drawText(label, font18b, T.muted, (CW - render.getTextWidth(label, font18b)) / 2, footer);
		chevron(CW / 2, footer + font18b.height + 6, false, T.muted);
	}
	// Where you are in a long reply.
	if (ui.height > VIEW_H) {
		const h = Math.max(16, Math.round(VIEW_H * VIEW_H / ui.height));
		const y = HEADER + Math.round((VIEW_H - h) * ui.scroll / maxScroll());
		render.fillRectangle(T.line, CW - 3, y, 2, h);
	}
}

function drawToast() {
	if (!ui.toast) return;
	const lines = clipLines(wrap(ui.toast, font14b, CW - 28), 3, font14b, CW - 28);
	const h = lines.length * font14b.height + 14;
	const y = H - h - 8;
	render.drawRoundRect(6, y, CW - 12, h, T.toast, 8);
	lines.forEach((line, i) => render.drawText(line, font14b, WHITE, 14, y + 7 + i * font14b.height));
}

// Full-screen card: a coloured mark, a title and how to fix it.
function drawCard(color, mark, title, body, actions) {
	const width = actions.some(Boolean) ? CW : W; // no action bar when no button does anything
	render.fillRectangle(T.bg, 0, 0, width, H);
	render.drawRoundRect(PAD, 16, 36, 36, color, 18);
	render.drawText(mark, font24b, WHITE, PAD + 18 - render.getTextWidth(mark, font24b) / 2, 18);
	let y = 60;
	for (const line of wrap(title, font24b, width - 2 * PAD)) {
		render.drawText(line, font24b, ink(color), PAD, y);
		y += font24b.height;
	}
	y += 4;
	for (const line of wrap(body, font18, width - 2 * PAD)) {
		if (y > H - font18.height) break;
		render.drawText(line, font18, T.text, PAD, y);
		y += font18.height;
	}
	if (width === CW) drawActionBar(...actions);
}

// The chat picker: Puck's current chat or a new one.
function drawChooser() {
	render.fillRectangle(T.bg, 0, 0, CW, H);
	render.fillRectangle(BLUE, 0, 0, CW, HEADER);
	render.drawText("Send to", font18b, WHITE, PAD, 4);
	const rows = [
		["Current chat", model.sent ? "Last: " + model.sent : "Continue your Amp chat"],
		["New chat", "Start a fresh conversation"],
	];
	let y = HEADER + 10;
	rows.forEach(([title, sub], i) => {
		const subLines = clipLines(wrap(sub, font14, CW - 2 * PAD - 12), 2, font14, CW - 2 * PAD - 12);
		const h = font18b.height + subLines.length * font14.height + 14;
		const on = ui.chooser.sel === i;
		if (on) render.drawRoundRect(PAD - 2, y, CW - 2 * PAD + 4, h, BLUE, 6);
		else render.frameRoundRect(PAD - 2, y, CW - 2 * PAD + 4, h, T.line, 6);
		render.drawText(title, font18b, on ? WHITE : T.text, PAD + 6, y + 5);
		subLines.forEach((line, j) => render.drawText(line, font14, on ? WHITE : T.muted, PAD + 6,
			y + 5 + font18b.height + j * font14.height));
		y += h + 8;
	});
	drawActionBar(ui.chooser.sel > 0 ? "up" : null, "check", ui.chooser.sel < 1 ? "down" : null);
}

// Settings, below the main screen. SELECT changes the picked row in place.
const SETTINGS_ROWS = [
	{ label: "Theme", value: () => (themeName === "dark" ? "Dark" : "Light"), change: toggleTheme },
	{ label: "Text size", value: () => F.name, change: nextSize },
	{ label: "Reply", group: "Vibrate on", value: () => VIBES[vibe[REPLY]][0], change: () => nextVibe(REPLY) },
	{ label: "Question", value: () => VIBES[vibe[QUESTION]][0], change: () => nextVibe(QUESTION) },
	{ label: "Failure", value: () => VIBES[vibe[FAILURE]][0], change: () => nextVibe(FAILURE) },
];

function drawSettings() {
	render.fillRectangle(T.bg, 0, 0, CW, H);
	render.fillRectangle(GREY, 0, 0, CW, HEADER);
	render.drawText("Settings", font18b, WHITE, PAD, 4);
	const h = font18b.height + 6;
	let y = HEADER + 6;
	SETTINGS_ROWS.forEach((row, i) => {
		if (row.group) {
			render.drawText(row.group, font14b, T.muted, PAD, y);
			y += font14b.height + 2;
		}
		const on = ui.settings.sel === i;
		if (on) render.drawRoundRect(PAD - 2, y, CW - 2 * PAD + 4, h, BLUE, 6);
		else render.frameRoundRect(PAD - 2, y, CW - 2 * PAD + 4, h, T.line, 6);
		const value = row.value();
		render.drawText(row.label, font18b, on ? WHITE : T.text, PAD + 6, y + 2);
		render.drawText(value, font18, on ? WHITE : T.muted, CW - PAD - 4 - render.getTextWidth(value, font18), y + 2);
		y += h + 4;
	});
	drawActionBar("up", "check", ui.settings.sel < SETTINGS_ROWS.length - 1 ? "down" : null);
}

function toggleTheme() {
	themeName = themeName === "dark" ? "light" : "dark";
	T = THEMES[themeName];
	savePref("theme", themeName);
	relayout(false); // laid-out text carries its colour
}

function nextSize() {
	size = { s: "m", m: "l", l: "s" }[size];
	F = SIZES[size];
	savePref("size", size);
	relayout(false);
}

// Plays the new choice, so you feel what you picked.
function nextVibe(which) {
	const next = "osld"["osld".indexOf(vibe[which]) + 1] || "o";
	vibe = vibe.slice(0, which) + next + vibe.slice(which + 1);
	savePref("vibe", vibe);
	VIBES[next][1]();
}

function draw() {
	render.begin();
	if (ui.chooser) {
		drawChooser();
	} else if (ui.settings && view() !== "card") {
		drawSettings();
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
		const select = !connected || PENDING[model.state] ? null : view() === "question" ? "new" : "mic";
		drawActionBar(ui.scroll > 0 ? "up" : null, select, ui.footer || ui.scroll < maxScroll() ? "down" : null);
		drawToast();
	}
	render.end();
}

// Cheap redraw of the header only, for the progress sweep and the seconds counter.
function tick() {
	ui.phase += 1;
	if (ui.repaint > 0) {
		ui.repaint -= 1;
		return draw();
	}
	if (ui.chooser || ui.settings || view() === "card") return;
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
	// While a reply is pending or a question is open, nudge the phone to re-check Puck. The watch
	// drives this because timers in the phone's JavaScript don't run while iOS has the Pebble app
	// in the background (a message from the watch still wakes it).
	// Also until the phone's first full state arrives: at launch both it and the reply to "hello"
	// can land while the app is still starting and be lost, and the phone doesn't resend what it
	// thinks the watch already has (emulator, 2026-11-29).
	// And while the "Allow Amp" card is up, so it closes once the permissions are allowed.
	const poll = connected && (!fresh || PENDING[model.state] || model.state === "waiting_for_user"
		|| model.state === "denied");
	if (poll && !ui.poller) ui.poller = setInterval(nudge, POLL_MS);
	if (!poll && ui.poller) {
		clearInterval(ui.poller);
		ui.poller = null;
	}
}

// Never replaces a queued command (a send waiting for the channel would be lost).
function nudge() {
	if (!writable || queued) return;
	try {
		message.write(new Map([["CMD", fresh ? "poll" : "hello"]]));
	} catch (e) {}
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
	keys: ["CMD", "TEXT", "STATE", "SENT", "AGE", "CHOICES", "REV", "PART", "PARTS", "BODY", "TOAST"],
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
			},
		};
	} else if (msg.has("BODY") && incoming && msg.get("REV") === incoming.rev) {
		incoming.parts[msg.get("PART")] = msg.get("BODY");
	}
	if (incoming && incoming.parts.filter((p) => p !== undefined).length === incoming.total) {
		const meta = incoming.meta;
		const body = incoming.parts.join("");
		incoming = null; // free the parts before layout: a long reply needs the memory
		apply(meta, body);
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
	// The Allow Amp card replaces Settings; when it closes, the main screen shows, not Settings.
	if (meta.state === "denied") ui.settings = null;
	model.choices = meta.choices;
	if (PENDING[meta.state]) model.since = Date.now() - meta.age * 1000;
	fresh = true;
	updateTicker(); // stops asking for the full state
	if (!changed) return;
	// Only a preview for the next launch, until the phone resends everything. The watch's storage
	// file holds about 8 kB, and a 4000-character reply made the write throw.
	try {
		localStorage.setItem("view", JSON.stringify({
			state: model.state,
			sent: model.sent, body: model.body.slice(0, SAVED_BODY), choices: model.choices,
		}));
	} catch (e) {
		console.log("could not save the view: " + e);
	}
	// Feel it when Amp finishes something you were waiting for, not on every launch.
	if (PENDING[before] && !PENDING[model.state]) {
		const which = model.state === "waiting_for_user" ? QUESTION : FAILED[model.state] ? FAILURE : REPLY;
		VIBES[vibe[which]][1]();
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
		if (!text) return;
		write(new Map([["CMD", dictateAs], ["TEXT", text]]));
		// Show the send at once, so the old reply doesn't flash up when dictation closes.
		model.state = "sending";
		model.sent = text;
		model.body = "";
		model.choices = [];
		model.since = Date.now();
		// Draws while the confirm screen slides away are lost, and didFocus doesn't fire after
		// it (emulator), so the ticker repaints everything for the first second.
		ui.repaint = 10;
		relayout(true);
		updateTicker();
		draw();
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

// BACK closes the picker; anywhere else it exits. The exit goes wherever PebbleOS sends it
// (the menu if the app was opened from the menu, otherwise the watchface).
function openChooser() {
	ui.chooser = { sel: 0 };
	draw();
}

function closeChooser() {
	ui.chooser = null;
	draw();
}

function showSettings(on) {
	ui.settings = on ? { sel: 0 } : null;
	draw();
}

// Puts a finished reply away. Shown at once; the phone follows (CMD clear).
function backToReady() {
	write(new Map([["CMD", "clear"]]));
	apply({ state: "idle", sent: "", age: 0, choices: [] }, "");
}

function back() {
	if (ui.chooser) return closeChooser();
	if (ui.settings && view() !== "card") return showSettings(false);
	watch.exit();
}

function scrollBy(dy) {
	ui.scroll += dy;
	clampScroll();
	draw();
}

const STEP = VIEW_H - font18.height * 2;

function move(dir, newPress) {
	if (ui.chooser) {
		ui.chooser.sel = Math.max(0, Math.min(1, ui.chooser.sel + dir));
		return draw();
	}
	if (view() === "card") return;
	if (ui.settings) {
		const sel = ui.settings.sel + dir;
		if (sel < 0) return showSettings(false);
		ui.settings.sel = Math.min(sel, SETTINGS_ROWS.length - 1);
		return draw();
	}
	// Holding DOWN repeats every 150 ms; it scrolls to the end and stops there. Only a fresh
	// press goes on to the footer, so a held button can't put a reply away unread. The button
	// says which clicks are repeats: timing them with Date.now() failed, as the watch clock
	// jumps by a second while held (emulator, 2026-11-30).
	if (dir > 0 && ui.footer && ui.scroll >= maxScroll()) {
		if (!newPress) return;
		if (ui.footer === SETTINGS) return showSettings(true);
		return backToReady();
	}
	scrollBy(dir * STEP);
}

function select() {
	if (ui.chooser) {
		const mode = ui.chooser.sel === 0 ? "send" : "new";
		closeChooser();
		return busy(mode) || dictate(mode);
	}
	if (model.state === "no_token") return;
	if (ui.settings && view() !== "card") {
		SETTINGS_ROWS[ui.settings.sel].change();
		return draw();
	}
	if (model.state === "denied") return dictate("send");
	// An open question only blocks its own chat, so the picker would have just one row.
	if (view() === "question") return dictate("new");
	if (!busy("send")) openChooser();
}

// While Amp is working on a reply nothing can be sent, and while it asks a question only a new
// chat can (a send to the current chat would be held and land out of context). Says why and
// returns true when `mode` ("send" or "new") can't send now.
function busy(mode) {
	if (PENDING[model.state]) return toast("Amp is still working. Wait for its reply first."), true;
	if (mode === "send" && view() === "question") return toast("Answer this in Amp, or start a new chat."), true;
	return false;
}

new Button({
	types: ["up", "down"],
	single: { repeat: 150 },
	onPush(down, type, recognizer, count, repeat) { if (down) move(type === "up" ? -1 : 1, !repeat); },
});

new Button({
	types: ["back"],
	single: true,
	onPush(down) { if (down) back(); },
});

new Button({
	types: ["select"],
	single: true,
	onPush(down) { if (down) select(); },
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
