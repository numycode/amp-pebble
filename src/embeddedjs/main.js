// Watch side (Alloy). Step 3 test UI: SELECT dictates a message and sends it to Amp.
// The real watch UI (paging, question buttons) comes in step 4.
import Poco from "commodetto/Poco";
import Button from "pebble/button";
import Message from "pebble/message";
import Dictation from "pebble/dictation";

const render = new Poco(screen);
const font = new render.Font("Gothic-Regular", 18);
const black = render.makeColor(0, 0, 0);
const white = render.makeColor(255, 255, 255);

const lines = { hint: "SELECT: dictate", status: "Status: -", reply: "" };

// Word-wraps text into the screen width.
function wrap(text, width) {
	const out = [];
	for (const para of String(text).split("\n")) {
		let line = "";
		for (const word of para.split(" ")) {
			const next = line ? line + " " + word : word;
			if (line && render.getTextWidth(next, font) > width) {
				out.push(line);
				line = word;
			} else line = next;
		}
		out.push(line);
	}
	return out;
}

function draw() {
	render.begin();
	render.fillRectangle(white, 0, 0, render.width, render.height);
	let y = 4;
	for (const line of [lines.hint, lines.status, ...wrap(lines.reply, render.width - 12)]) {
		if (y > render.height - font.height) break;
		render.drawText(line, font, black, 6, y);
		y += font.height + 2;
	}
	render.end();
}

const message = new Message({
	keys: ["CMD", "TEXT", "STATUS", "REPLY"],
	onReadable() {
		const msg = this.read();
		if (msg.has("STATUS")) lines.status = "Status: " + msg.get("STATUS");
		if (msg.has("REPLY")) lines.reply = msg.get("REPLY");
		draw();
	},
	onWritable() {},
	onSuspend() {}
});

const dictation = new Dictation({
	byteLength: 512,
	onReadable() {
		const text = this.read();
		message.write(new Map([["CMD", "send"], ["TEXT", text]]));
		lines.status = "Status: Sending";
		lines.reply = text;
		draw();
	},
	onError(e) {
		lines.reply = "Dictation failed (" + e + ")";
		draw();
	}
});
dictation.configure({ confirm: true, errorDialogs: true });

new Button({
	types: ["select"],
	single: true,
	onPush(down) {
		if (down) dictation.start();
	}
});

draw();
