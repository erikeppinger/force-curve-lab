// Records the demo video's frames: drives a headless Edge through the scenes in scenes.mjs over the
// DevTools protocol and writes JPEG frames plus an ffmpeg concat list (each frame with its display time)
// to video/frames/. The caption has a strip of its own above the page, so it never covers anything
// (above, because a player's controls cover the bottom of the picture). voice.json: which narration
// clip (video/voice.py) starts when.
//   node video/record.mjs [port of a running local server, default 8094]
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { scenes, T, clip } from "./scenes.mjs";

const PORT = process.argv[2] ?? "8094";
const SITE = `http://localhost:${PORT}/`;
const OUT = new URL("./frames/", import.meta.url);
const W = 1920, H = 1080, SCALE = 1, STRIP = 130; // 1080p frames, the caption strip above the page
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try { rmSync(OUT, { recursive: true, force: true }); } catch { /* held open: frames are overwritten by name and the list rewritten */ }
mkdirSync(OUT, { recursive: true });
const profile = new URL("./.edge-profile/", import.meta.url);
const edge = spawn(EDGE, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--remote-debugging-port=9333",
  `--user-data-dir=${decodeURIComponent(profile.pathname).replace(/^\//, "")}`, `--window-size=${W},${H}`, "about:blank"], { stdio: "ignore" });
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  target = await fetch("http://127.0.0.1:9333/json/list").then((r) => r.json()).then((l) => l.find((t) => t.type === "page")).catch(() => null);
}
if (!target) throw new Error("Edge didn't start");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const js = async (expr) => {
  const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
};
await cdp("Page.enable");
await cdp("Runtime.enable");
// Every caption as a picture of the strip, before the site is opened.
const strip = (t) => `<!doctype html><meta charset="utf-8"><style>body{margin:0;height:${STRIP}px;display:grid;place-items:center;background:#0d1117;color:#fff;font:500 32px/1.35 system-ui,sans-serif;text-align:center;text-wrap:balance}p{margin:0;max-width:1720px}</style><p>${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`;
await cdp("Emulation.setDeviceMetricsOverride", { width: W, height: STRIP, deviceScaleFactor: SCALE, mobile: false });
const captions = new Map([["", "cap-none.png"], ...Object.entries(T).map(([id, t]) => [t, `cap-${id}.png`])]);
for (const [t, name] of captions) {
  await cdp("Page.navigate", { url: `data:text/html;base64,${Buffer.from(strip(t)).toString("base64")}` });
  await sleep(150);
  if (await js("return document.querySelector('p').offsetHeight;") > STRIP - 8) throw new Error(`caption too long for the strip: ${t}`);
  writeFileSync(new URL(name, OUT), Buffer.from((await cdp("Page.captureScreenshot", { format: "png" })).data, "base64"));
}
await cdp("Emulation.setDeviceMetricsOverride", { width: W, height: H - STRIP, deviceScaleFactor: SCALE, mobile: false });
await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });

// Frames: each written with how long it stays on screen.
let n = 0, clock = 0, caption = "";
const list = [], strips = [], voice = [];
const frame = async (seconds) => {
  const { data } = await cdp("Page.captureScreenshot", { format: "jpeg", quality: 88 });
  const name = `f${String(n++).padStart(5, "0")}.jpg`;
  writeFileSync(new URL(name, OUT), Buffer.from(data, "base64"));
  list.push([name, seconds]);
  strips.push([captions.get(caption), seconds]);
  clock += seconds;
};

// In-page helpers: title card, highlight, slider moves.
const helpers = `
  window.__v = {
    style() {
      if (document.getElementById("v-style")) return;
      const s = document.createElement("style"); s.id = "v-style";
      s.textContent = \`
        #v-title { position: fixed; inset: 0; z-index: 10000; display: grid; place-content: center; text-align: center; gap: 18px;
          background: radial-gradient(ellipse at center, #1f2a3a 0%, #0d1117 75%); color: #fff; font-family: system-ui, sans-serif; }
        #v-title h1 { font-size: 64px; margin: 0; letter-spacing: -.5px; } #v-title p { font-size: 28px; margin: 0; color: #b8c4d6; max-width: 1100px; line-height: 1.4; }
        .dock { display: none !important; }
        .v-hl { outline: 4px solid #f0b429 !important; outline-offset: 4px; border-radius: 10px; }
        html { scroll-behavior: auto !important; }\`;
      document.head.append(s);
    },
    title(h, p) { this.style(); let d = document.getElementById("v-title"); if (!h) { d?.remove(); return; }
      if (!d) { d = document.createElement("div"); d.id = "v-title"; document.body.append(d); }
      d.innerHTML = ""; const a = document.createElement("h1"); a.textContent = h; d.append(a); if (p) { const b = document.createElement("p"); b.textContent = p; d.append(b); } },
    hl(sel) { document.querySelectorAll(".v-hl").forEach((e) => e.classList.remove("v-hl")); if (sel) document.querySelector(sel)?.classList.add("v-hl"); },
    set(id, v, ev = "input") { const e = document.getElementById(id) ?? document.querySelector(id); e.value = v; e.dispatchEvent(new Event(ev, { bubbles: true })); },
    to(sel, block = "start") { const e = document.querySelector(sel); if (e) { e.scrollIntoView({ block }); window.scrollBy(0, block === "start" ? -12 : 0); } },
  };`;

const api = {
  // The caption from now on (one of T's texts, "" for none) and its narration.
  cap(text) { if (!captions.has(text)) throw new Error(`no such caption: ${text}`); caption = text; if (text) api.say(text); },
  // The narration alone (a title card shows the text itself).
  say(text) {
    const last = voice.at(-1);
    if (last && last.at + last.seconds > clock + 0.05) console.warn(`the narration before "${text.slice(0, 40)}" runs ${(last.at + last.seconds - clock).toFixed(1)} s into it`);
    if (clip(text)) voice.push({ at: clock, ...clip(text) });
  },
  // Load a page state from a link (hash), then re-add the helpers.
  async open(hash) {
    await cdp("Page.navigate", { url: `${SITE}#${hash}` });
    await sleep(400);
    await js(`try { localStorage.setItem("introSeen", "1"); } catch (e) {} return 1;`); // no welcome dialog in the recording
    await cdp("Page.reload", { ignoreCache: true });
    await sleep(2200);
    await js(helpers + "return 1;");
    await js("window.scrollTo(0, 0); return 1;");
  },
  js,
  frame,
  async hold(seconds) { await sleep(120); await frame(seconds); },
  // A real mouse tap on a visible point of the element, with a ring where it lands; then hold for `seconds`.
  async tap(sel, seconds) {
    const [x, y] = await js(`const n = [...document.querySelectorAll(${JSON.stringify(sel)})]; let best = null;
      for (const e of n) { const r = e.getBoundingClientRect(), c = [r.x + r.width / 2, r.y + r.height / 2];
        for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) { const p = [r.x + (r.width * i) / 12, r.y + (r.height * j) / 12];
          if (!e.contains(document.elementFromPoint(...p))) continue;
          const d = Math.hypot(p[0] - c[0], p[1] - c[1]) - r.width * r.height; if (!best || d < best[2]) best = [...p, d]; } }
      if (!best) throw new Error("nothing to tap: " + ${JSON.stringify(sel)}); return best;`);
    await js(`const d = document.createElement("div"); d.id = "v-tap"; Object.assign(d.style, { position: "fixed", left: "${x - 24}px", top: "${y - 24}px", width: "48px", height: "48px", boxSizing: "border-box",
      borderRadius: "50%", border: "4px solid #f0b429", background: "rgba(240,180,41,.35)", zIndex: 9998, pointerEvents: "none" }); document.body.append(d); return 1;`);
    await frame(0.7);
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    await sleep(250);
    await frame(0.4);
    await js(`document.getElementById("v-tap").remove(); return 1;`);
    await frame(Math.max(0.5, seconds - 1.1));
  },
  // Move a slider from → to over `seconds`, a frame every 1/12 s.
  async sweep(id, from, to, seconds, fps = 12) {
    const steps = Math.max(2, Math.round(seconds * fps));
    for (let i = 0; i <= steps; i++) {
      const v = from + ((to - from) * i) / steps;
      await js(`__v.set(${JSON.stringify(id)}, ${v}); return 1;`);
      await frame(1 / fps);
    }
  },
};

for (const [i, scene] of scenes.entries()) {
  process.stdout.write(`scene ${i + 1}/${scenes.length}: ${scene.name} (from ${Math.floor(clock / 60)}:${String(Math.floor(clock % 60)).padStart(2, "0")})\n`);
  await scene.run(api);
}
// ffmpeg concat list (the last frame repeated, as the format needs).
const concat = (l) => [...l.flatMap(([f, s]) => [`file '${f}'`, `duration ${s.toFixed(4)}`]), `file '${l.at(-1)[0]}'`].join("\n") + "\n";
writeFileSync(new URL("list.txt", OUT), concat(list));
writeFileSync(new URL("strips.txt", OUT), concat(strips.reduce((out, [f, s]) => { if (out.at(-1)?.[0] === f) out.at(-1)[1] += s; else out.push([f, s]); return out; }, [])));
writeFileSync(new URL("voice.json", OUT), JSON.stringify(voice, null, 1));
const total = list.reduce((t, [, s]) => t + s, 0);
console.log(`${n} frames, ${total.toFixed(1)} s`);
ws.close();
edge.kill();
