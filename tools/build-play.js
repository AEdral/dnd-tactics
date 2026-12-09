/* Builds the players' page of online games (published on GitHub Pages): the game client of public/, with relative
 * paths and window.DT_PLAY set. Usage: node tools/build-play.js <output folder>   (the release workflow: _site/play) */
"use strict";
const fs = require("fs");
const path = require("path");

const out = path.resolve(process.argv[2] || "_site/play");
const PUB = path.join(__dirname, "..", "public");
fs.mkdirSync(out, {recursive: true});
for (const f of ["app.js", "fx.js", "titlebg.js", "maprender.js", "touch.js", "online.js", "style.css", "home.css", "logo.svg", "favicon.svg", "favicon-32.png", "apple-touch-icon.png"]) fs.copyFileSync(path.join(PUB, f), path.join(out, f));
let html = fs.readFileSync(path.join(PUB, "index.html"), "utf8")
	.replace(/(href|src)="\/(?!\/)/g, '$1="')
	.replace("<title>Behold</title>", "<title>Behold · online game</title>")
	.replace('<script src="maprender.js"></script>', '<script>window.DT_PLAY = true;</script>\n<script src="maprender.js"></script>');
if (!html.includes("window.DT_PLAY = true")) throw new Error("index.html changed: could not mark the players' page");
fs.writeFileSync(path.join(out, "index.html"), html);
console.log(`Players' page written to ${out}`);
