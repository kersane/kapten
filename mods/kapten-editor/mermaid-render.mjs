// kapten mermaid: draws Mermaid diagrams as PNGs for the editor's Markdown preview (mermaid.js),
// on this computer: with the bundled mermaid.min.js in a headless Chromium-family browser already
// installed (Edge, Chrome, Chromium, Brave, Vivaldi), else with Mermaid's command line (`mmdc`)
// if someone installed it. Nothing is installed here.
//
//   node mermaid-render.mjs <job.json>
//
// The job: { dark: boolean, items: [{ code, out }] } (`out`: the PNG to write). Prints a JSON
// array in the same order, { out, width, height } (the size to show, in px) or { out, error },
// or { missing: true } when there is neither a browser nor mmdc. A PNG already there is not
// drawn again: its name is the diagram's text and look.
//
// The browser: $MERMAID_BROWSER, else where each installs itself. One run of it draws the whole
// job: a page loads mermaid.min.js, renders each diagram to SVG with plain-text labels (an HTML
// label can't be drawn onto a canvas), paints it on a canvas at twice the size and writes the
// PNGs as data URLs into the page, which `--dump-dom` hands back.
// mmdc: $MERMAID_CLI (its cli.js), ~/.local/share/mermaid-cli, or `mmdc` on PATH.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, delimiter } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const SCALE = 2;
const WIN = process.platform === "win32", MAC = process.platform === "darwin";
const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_JS = ["node_modules", "@mermaid-js", "mermaid-cli", "src", "cli.js"];

function browser() {
  if (process.env.MERMAID_BROWSER && existsSync(process.env.MERMAID_BROWSER)) return process.env.MERMAID_BROWSER;
  const pf = process.env.ProgramFiles || "C:\\Program Files", pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
  const places = WIN ? [
    join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"), join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    join(pf, "Google", "Chrome", "Application", "chrome.exe"), join(local, "Google", "Chrome", "Application", "chrome.exe"),
    join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"), join(local, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    join(local, "Vivaldi", "Application", "vivaldi.exe"),
  ] : MAC ? [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
  ] : [
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable", "/usr/bin/brave-browser", "/usr/bin/vivaldi", "/snap/bin/chromium",
  ];
  return places.find(p => existsSync(p)) ?? null;
}

function mmdc() {
  const own = process.env.MERMAID_CLI || join(homedir(), ".local", "share", "mermaid-cli", ...CLI_JS);
  if (existsSync(own)) return { cmd: process.execPath, pre: [own] };
  for (const dir of (process.env.PATH || "").split(delimiter).filter(Boolean)) {
    // npm's Windows launchers (.cmd) need a shell: run its cli.js with this node instead.
    if (WIN) {
      if (existsSync(join(dir, "mmdc.cmd")) && existsSync(join(dir, ...CLI_JS))) return { cmd: process.execPath, pre: [join(dir, ...CLI_JS)] };
    } else if (existsSync(join(dir, "mmdc"))) return { cmd: join(dir, "mmdc"), pre: [] };
  }
  return null;
}

function run(cmd, args, timeout) {
  return new Promise(done => execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 256 << 20 },
    (err, stdout, stderr) => done({ err, stdout: String(stdout || ""), stderr: String(stderr || "") })));
}

const size = png => {
  const b = readFileSync(png);
  return { width: Math.round(b.readUInt32BE(16) / SCALE), height: Math.round(b.readUInt32BE(20) / SCALE) };
};

// The page the browser runs: the diagrams in, the PNGs (or errors) out, as JSON in #out.
const PAGE = (script, job) => `<!doctype html><html><head><meta charset="utf-8"></head><body>
<pre id="out">pending</pre>
<script type="application/json" id="job">${JSON.stringify(job).replace(/</g, "\\u003c")}</script>
<script src="${script}"></script>
<script>
(async () => {
  const out = document.getElementById("out"), job = JSON.parse(document.getElementById("job").textContent), done = [];
  try {
    mermaid.initialize({ startOnLoad: false, theme: job.dark ? "dark" : "default", securityLevel: "strict",
      htmlLabels: false, flowchart: { htmlLabels: false }, class: { htmlLabels: false } });
    for (let i = 0; i < job.codes.length; i++) {
      try {
        const { svg } = await mermaid.render("mmd" + i, job.codes[i]);
        const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
        const vb = (root.getAttribute("viewBox") || "").split(/[\\s,]+/).map(Number);
        const w = vb[2] || parseFloat(root.getAttribute("width")) || 600, h = vb[3] || parseFloat(root.getAttribute("height")) || 400;
        const img = new Image();
        await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error("The diagram's picture didn't load")); img.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg))); });
        const c = document.createElement("canvas");
        c.width = Math.ceil(w * ${SCALE}); c.height = Math.ceil(h * ${SCALE});
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        done.push({ png: c.toDataURL("image/png") });
      } catch (e) {
        done.push({ error: String(e && e.message || e).slice(0, 600) });
        for (const el of document.querySelectorAll('[id^="dmmd"], [id^="mmd"]')) el.remove();
      }
    }
    out.textContent = JSON.stringify(done);
  } catch (e) { out.textContent = "ERROR " + (e && e.message || e); }
})();
</script></body></html>`;

const unescapeHtml = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

// All of `items` in one run of the browser. Each gets { out, width, height } or { out, error };
// a browser that drew nothing at all returns null (then mmdc is tried).
async function withBrowser(exe, items, dark, work) {
  // Ubuntu's snap Chromium can't read hidden folders (the Herdr home is under ~/.config).
  if (exe.startsWith("/snap/")) work = join(homedir(), "snap", "chromium", "common", "herdr-mermaid");
  mkdirSync(work, { recursive: true });
  const script = join(work, "mermaid.min.js");
  if (!existsSync(script) || readFileSync(script).length !== readFileSync(join(HERE, "mermaid.min.js")).length) copyFileSync(join(HERE, "mermaid.min.js"), script);
  const page = join(work, "page.html");
  writeFileSync(page, PAGE("mermaid.min.js", { dark, codes: items.map(i => i.code) }));
  const r = await run(exe, ["--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    `--user-data-dir=${join(work, "profile")}`, "--allow-file-access-from-files", "--virtual-time-budget=30000",
    "--dump-dom", pathToFileURL(page).href], 30000 + 5000 * items.length);
  const m = r.stdout.match(/<pre id="out">([\s\S]*?)<\/pre>/);
  const text = m ? unescapeHtml(m[1]) : "";
  if (!text.startsWith("[")) return null;
  return JSON.parse(text).map((got, i) => {
    const { out } = items[i];
    if (!got?.png) return { out, error: got?.error || "The browser drew nothing" };
    writeFileSync(out, Buffer.from(got.png.split(",", 2)[1], "base64"));
    return { out, ...size(out) };
  });
}

// mmdc's error, without its stack: the parser's lines, else the first lines that say something.
function reason(r) {
  const lines = (r.stderr || r.err?.message || "").split(/\r?\n/).map(l => l.trimEnd()).filter(l => l && !/^\s+at /.test(l));
  const parse = lines.findIndex(l => /error/i.test(l));
  return ((parse >= 0 ? lines.slice(parse, parse + 4) : lines.slice(0, 3)).join("\n") || "mmdc made no picture").slice(0, 600);
}

async function withMmdc(tool, item, dark) {
  const mmd = item.out.replace(/\.png$/, ".mmd");
  writeFileSync(mmd, item.code);
  const r = await run(tool.cmd, [...tool.pre, "-i", mmd, "-o", item.out, "-s", String(SCALE), "-b", "transparent", "-t", dark ? "dark" : "default", "-q"], 60000);
  try { unlinkSync(mmd); } catch { /* gone already */ }
  return existsSync(item.out) ? { out: item.out, ...size(item.out) } : { out: item.out, error: reason(r) };
}

const jobFile = process.argv[2], job = JSON.parse(readFileSync(jobFile, "utf8"));
const result = new Map();
const todo = [];
for (const item of job.items) {
  if (existsSync(item.out)) result.set(item.out, { out: item.out, ...size(item.out) });
  else todo.push(item);
}
const exe = todo.length ? browser() : null, tool = todo.length ? mmdc() : null;
if (todo.length && !exe && !tool) {
  process.stdout.write(JSON.stringify({ missing: true }));
} else {
  let drawn = null;
  if (todo.length && exe) {
    try { drawn = await withBrowser(exe, todo, job.dark, join(dirname(jobFile), "browser")); } catch { drawn = null; }
  }
  if (drawn) for (const d of drawn) result.set(d.out, d);
  else if (todo.length && tool) for (const item of todo) result.set(item.out, await withMmdc(tool, item, job.dark));
  else for (const item of todo) result.set(item.out, { out: item.out, error: "The browser didn't draw the diagram, and Mermaid's command line (mmdc) isn't on this computer." });
  process.stdout.write(JSON.stringify(job.items.map(i => result.get(i.out))));
}
