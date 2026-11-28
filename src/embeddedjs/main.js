// Watch side (Alloy). Hello step: SELECT asks PKJS to call the plugin's echo action.
import Poco from "commodetto/Poco";
import Button from "pebble/button";
import Message from "pebble/message";

const render = new Poco(screen);
const font = new render.Font("Gothic-Regular", 18);
const black = render.makeColor(0, 0, 0);
const white = render.makeColor(255, 255, 255);

const lines = { status: "status: waiting", reply: "reply: -", hint: "SELECT echo, DOWN probe" };
let count = 0;

function draw() {
	render.begin();
	render.fillRectangle(white, 0, 0, render.width, render.height);
	let y = 10;
	for (const key of ["hint", "status", "reply"]) {
		render.drawText(lines[key], font, black, 6, y);
		y += font.height + 8;
	}
	render.end();
}

const message = new Message({
	keys: ["CMD", "TEXT", "STATUS", "REPLY"],
	onReadable() {
		const msg = this.read();
		if (msg.has("STATUS")) lines.status = "status: " + msg.get("STATUS");
		if (msg.has("REPLY")) lines.reply = "reply: " + msg.get("REPLY");
		console.log("from phone: " + lines.status + " | " + lines.reply);
		draw();
	},
	onWritable() {},
	onSuspend() {}
});

new Button({
	types: ["select", "down"],
	single: true,
	onPush(down, type) {
		if (!down) return;
		if (type === "down") {
			message.write(new Map([["CMD", "probe"]]));
			lines.reply = "reply: probing ampcode.com";
			draw();
			return;
		}
		count += 1;
		message.write(new Map([["CMD", "echo"], ["TEXT", "hi " + count]]));
		lines.reply = "reply: sent hi " + count;
		draw();
	}
});

draw();
