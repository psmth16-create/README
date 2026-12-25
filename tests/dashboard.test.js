import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("dashboard script parses and silver trading layout is present",async()=>{
 const html=await readFile(new URL("../public/index.html",import.meta.url),"utf8");
 const match=html.match(/<script>([\s\S]*?)<\/script>/);
 assert.ok(match,"dashboard script block exists");
 assert.doesNotThrow(()=>new Function(match[1]));
 assert.match(html,/--bg:#050607/);
 assert.match(html,/--green:#20df91/);
 assert.match(html,/--red:#ff5267/);
 assert.match(html,/id="priceChart"/);
 assert.match(html,/id="biasDirection"/);
 assert.match(html,/id="btAccuracy"/);
 assert.match(html,/id="chartZoomIn"/);
 assert.match(html,/id="chartZoomOut"/);
 assert.match(html,/id="chartReset"/);
 assert.match(html,/WATCH /);
 assert.match(html,/btOosAccuracy/);
 assert.match(html,/id="paperTrader"/);
 assert.match(html,/id="simDirection"/);
 assert.match(html,/id="simAsk"/);
 assert.match(html,/id="simBalance"/);
 assert.match(html,/renderSimTicket/);
});
