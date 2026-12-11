#!/usr/bin/env node
// lsp-bridge: language servers for Herdr's editor, kept running between questions.
//
// A mod can only run a command and read what it prints (`exec`), but a language server must stay
// up: it loads the whole solution first, which takes seconds to minutes. So this script is two
// things:
//
//   lsp-bridge.mjs serve           the bridge: answers on a Unix socket, starts a server per
//                                  project on the first question about it, stops idle ones
//   lsp-bridge.mjs query '<json>'  one question, one JSON answer on stdout; starts the bridge
//                                  when none answers
//
// Questions: {op: "references" | "definition", file, line, col} (1-based; col in UTF-16 units,
// as editors count), {op: "status"}, {op: "stop"}. Answers: {ok, items: [{path, line, col,
// endLine, endCol, text}], name, lang, root, ms} or {ok: false, error, install?}.
//
// Servers: csharp-ls for C# (one per solution: the nearest .slnx/.sln above the file), and
// typescript-language-server for TypeScript and JavaScript (the nearest tsconfig.json, else
// package.json). At most MAX servers a language: a new one stops the one asked least lately.
// A server unused for SERVER_IDLE stops; the bridge itself exits after BRIDGE_IDLE with none.

import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const HOME = os.homedir();
const DIR = path.join(HOME, ".cache", "lsp-bridge");
// Windows: a named pipe, per user (Node has no Unix sockets there).
const WIN = process.platform === "win32";
const SOCK = WIN ? `\\\\.\\pipe\\lsp-bridge-${os.userInfo().username}` : path.join(DIR, "bridge.sock");
const LOG = path.join(DIR, "bridge.log");
const SERVER_IDLE = 15 * 60_000, BRIDGE_IDLE = 30 * 60_000, CHECK_EVERY = 60_000;
// How long a question waits for a server still loading its project; how long a request may take.
const READY_WAIT = 300_000, REQUEST_WAIT = 60_000;
// A server counts as loaded once no progress has been reported for QUIET (or, for one that never
// reports progress, NO_PROGRESS after it started).
const QUIET = 2_000, NO_PROGRESS = 4_000;
// typescript-language-server reports no progress while tsserver loads a project, and answers
// early from the part it has: a file just opened is asked about once its diagnostics come,
// which tsserver sends only with the project loaded. At most this long.
const DIAGNOSED = 15_000;
const MAX = { csharp: 2, typescript: 3 };

// Where the servers are: .NET tools, ~/.local/bin, the bin folder of this Node (npm -g), Homebrew's.
// LSP_BRIDGE_PATH: more folders, first (a test, or tools kept elsewhere).
process.env.PATH = [...(process.env.LSP_BRIDGE_PATH ? process.env.LSP_BRIDGE_PATH.split(path.delimiter) : []),
  path.join(HOME, ".dotnet", "tools"), path.join(HOME, ".local", "bin"), path.dirname(process.execPath),
  ...(WIN ? [] : ["/opt/homebrew/bin", "/usr/local/bin"]), process.env.PATH].join(path.delimiter);

const LANGS = {
  csharp: {
    exts: [".cs"],
    install: "dotnet tool install -g csharp-ls --version 0.28.0",
    root(file) {
      // Outside a checkout, no higher than the project: a stray .sln further up is not this one.
      let proj = null;
      for (let d = path.dirname(file); ; d = path.dirname(d)) {
        if (safeList(d).some((n) => n.endsWith(".csproj"))) { proj = d; break; }
        if (d === path.dirname(d)) break;
      }
      const top = gitTop(path.dirname(file)) ?? proj;
      for (let d = path.dirname(file); ; d = path.dirname(d)) {
        const names = safeList(d);
        const sln = names.find((n) => n.endsWith(".slnx")) ?? names.find((n) => n.endsWith(".sln"));
        if (sln) return { root: d, solution: sln };
        if (d === top || d === path.dirname(d)) break;
      }
      for (let d = path.dirname(file); ; d = path.dirname(d)) {
        if (safeList(d).some((n) => n.endsWith(".csproj"))) return { root: d, solution: null };
        if (d === top || d === path.dirname(d)) break;
      }
      return { root: top ?? path.dirname(file), solution: null };
    },
    command: ({ solution }) => ["csharp-ls", ...(solution ? ["--solution", solution] : [])],
    languageId: () => "csharp",
  },
  typescript: {
    exts: [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"],
    install: "npm i -g typescript-language-server typescript@6",
    root(file) {
      const top = gitTop(path.dirname(file));
      for (const marker of ["tsconfig.json", "jsconfig.json", "package.json"]) {
        for (let d = path.dirname(file); ; d = path.dirname(d)) {
          if (fs.existsSync(path.join(d, marker))) return { root: d, solution: null };
          if (d === top || d === path.dirname(d)) break;
        }
      }
      return { root: top ?? path.dirname(file), solution: null };
    },
    // Started by Node itself: npm's launchers are .cmd files on Windows, which Node won't start.
    command: () => { const cli = tsCli(); return cli ? [process.execPath, cli, "--stdio"] : ["typescript-language-server", "--stdio"]; },
    languageId: (file) => ({ ".tsx": "typescriptreact", ".jsx": "javascriptreact", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript" })[path.extname(file)] ?? "typescript",
  },
};

function safeList(d) { try { return fs.readdirSync(d); } catch { return []; } }
function gitTop(d) {
  for (let x = d; ; x = path.dirname(x)) {
    if (fs.existsSync(path.join(x, ".git"))) return x;
    if (x === path.dirname(x)) return null;
  }
}
function log(...a) {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")}\n`); } catch {}
}
const langOf = (file) => Object.keys(LANGS).find((k) => LANGS[k].exts.includes(path.extname(file).toLowerCase())) ?? null;
// A program on the PATH, as the system finds it (Windows: with its .exe, .cmd…), or a full path.
const EXTS = WIN ? ["", ...(process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").toLowerCase().split(";")] : [""];
function which(cmd) {
  if (path.isAbsolute(cmd)) return fs.existsSync(cmd) ? cmd : null;
  for (const d of process.env.PATH.split(path.delimiter)) {
    for (const e of EXTS) {
      const f = path.join(d, cmd + e);
      try { if (WIN ? fs.statSync(f).isFile() : (fs.accessSync(f, fs.constants.X_OK), true)) return f; } catch {}
    }
  }
  return null;
}
const onPath = (cmd) => which(cmd) != null;
// typescript-language-server's own script, beside a launcher on the PATH: npm -g on Windows
// (<prefix>/node_modules), npm -g elsewhere (<prefix>/lib/node_modules), a project's .bin.
function tsCli() {
  for (const d of process.env.PATH.split(path.delimiter)) {
    for (const c of [["node_modules"], [".."], ["..", "lib", "node_modules"]]) {
      const f = path.join(d, ...c, "typescript-language-server", "lib", "cli.mjs");
      if (fs.existsSync(f)) return f;
    }
  }
  return null;
}
// A path as it is handed back: on Windows with / and the drive in capitals, as Herdr writes them.
const out = (p) => (WIN ? p.replace(/\\/g, "/").replace(/^([a-z]):/, (_m, d) => `${d.toUpperCase()}:`) : p);
const uri = (file) => pathToFileURL(file).href;
// One spelling of a file URI to compare by: servers may escape characters differently.
const same = (u) => { let p = u; try { p = fileURLToPath(u); } catch {} return WIN ? p.toLowerCase() : p; };

// ---- one language server

class Server {
  constructor(lang, place) {
    this.lang = lang; this.root = place.root; this.solution = place.solution;
    this.key = `${lang}\n${place.root}\n${place.solution ?? ""}`;
    this.nextId = 1; this.pending = new Map(); this.open = new Map();
    this.progress = new Set(); this.sawProgress = false; this.lastProgress = Date.now();
    this.started = Date.now(); this.used = Date.now(); this.loadedMs = null; this.dead = false;
    this.buffer = Buffer.alloc(0);
    // Files whose diagnostics came, and who waits for them.
    this.diagnosed = new Set(); this.waiting = new Map();
  }

  start() {
    const [cmd, ...args] = LANGS[this.lang].command(this);
    log("start", this.lang, this.root, cmd, args);
    this.proc = spawn(which(cmd) ?? cmd, args, { cwd: this.root, stdio: ["pipe", "pipe", "pipe"], env: process.env, windowsHide: true });
    this.proc.stdout.on("data", (chunk) => this.read(chunk));
    this.proc.stderr.on("data", (chunk) => log(this.lang, "stderr", String(chunk).slice(0, 500)));
    this.proc.on("exit", (code) => {
      this.dead = true;
      log("exit", this.lang, this.root, code);
      for (const p of this.pending.values()) p.reject(new Error(`the ${this.lang} server stopped`));
      this.pending.clear();
    });
    this.proc.on("error", (e) => { this.dead = true; log("spawn error", String(e)); });
    this.ready = this.initialize();
    return this;
  }

  async initialize() {
    const ts = this.lang === "typescript";
    await this.request("initialize", {
      processId: process.pid,
      rootUri: uri(this.root),
      workspaceFolders: [{ uri: uri(this.root), name: path.basename(this.root) }],
      capabilities: {
        textDocument: {
          synchronization: { didSave: true, dynamicRegistration: false },
          references: {}, definition: { linkSupport: true }, implementation: {},
          publishDiagnostics: { relatedInformation: false },
        },
        window: { workDoneProgress: true },
        workspace: { configuration: true, workspaceFolders: true },
        general: { positionEncodings: ["utf-16"] },
      },
      initializationOptions: ts ? { preferences: {}, tsserver: { logVerbosity: "off" } } : {},
    }, READY_WAIT);
    this.notify("initialized", {});
    // Loaded: no progress open, and none reported for a moment.
    const until = Date.now() + READY_WAIT;
    while (Date.now() < until && !this.dead) {
      await sleep(250);
      const quiet = Date.now() - this.lastProgress;
      if (this.progress.size === 0 && (this.sawProgress ? quiet >= QUIET : Date.now() - this.started >= NO_PROGRESS)) break;
    }
    if (this.dead) throw new Error(`the ${this.lang} server stopped while loading`);
    this.loadedMs = Date.now() - this.started;
    log("ready", this.lang, this.root, `${this.loadedMs}ms`);
  }

  // Content-Length framed JSON-RPC.
  read(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const head = this.buffer.indexOf("\r\n\r\n");
      if (head < 0) return;
      const m = /Content-Length: *(\d+)/i.exec(this.buffer.subarray(0, head).toString("ascii"));
      if (!m) { this.buffer = this.buffer.subarray(head + 4); continue; }
      const len = Number(m[1]), start = head + 4;
      if (this.buffer.length < start + len) return;
      const body = this.buffer.subarray(start, start + len).toString("utf8");
      this.buffer = this.buffer.subarray(start + len);
      try { this.message(JSON.parse(body)); } catch (e) { log("bad message", String(e)); }
    }
  }

  send(msg) {
    if (this.dead) return;
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...msg }), "utf8");
    this.proc.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    this.proc.stdin.write(body);
  }

  message(m) {
    if (m.id != null && m.method == null) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      return m.error ? p.reject(new Error(m.error.message ?? "the server refused")) : p.resolve(m.result);
    }
    if (m.method === "$/progress") {
      const kind = m.params?.value?.kind;
      this.sawProgress = true; this.lastProgress = Date.now();
      if (kind === "begin") this.progress.add(m.params.token);
      else if (kind === "end") this.progress.delete(m.params.token);
      return;
    }
    if (m.method === "textDocument/publishDiagnostics") {
      const u = m.params?.uri && same(m.params.uri);
      if (u) { this.diagnosed.add(u); for (const done of this.waiting.get(u) ?? []) done(); this.waiting.delete(u); }
      return;
    }
    if (m.method === "window/logMessage" || m.method === "window/showMessage") {
      if (m.params?.type <= 2) log(this.lang, "message", m.params?.message);
      return;
    }
    if (m.id != null) {
      // Requests from the server: configuration gets nothing set, the rest a plain yes.
      const result = m.method === "workspace/configuration" ? (m.params?.items ?? []).map(() => null) : null;
      this.send({ id: m.id, result });
    }
  }

  request(method, params, wait = REQUEST_WAIT) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} took over ${Math.round(wait / 1000)} s`)); }, wait);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  notify(method, params) { this.send({ method, params }); }

  // A TypeScript file just opened: until its diagnostics come (its project is loaded), or DIAGNOSED.
  // Once a file: a file waited for once (its diagnostics came, or not in time) never waits again.
  settled(file) {
    const u = same(uri(file));
    if (this.lang !== "typescript" || this.diagnosed.has(u)) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { this.diagnosed.add(u); resolve(); };
      const list = this.waiting.get(u) ?? [];
      list.push(done); this.waiting.set(u, list);
      setTimeout(() => { if (!this.diagnosed.has(u)) log("no diagnostics in time", file); done(); }, DIAGNOSED);
    });
  }

  // The file as it is on disk: opened once, then changed when it changed.
  sync(file) {
    const stat = fs.statSync(file), text = fs.readFileSync(file, "utf8"), was = this.open.get(file);
    if (!was) {
      this.notify("textDocument/didOpen", { textDocument: { uri: uri(file), languageId: LANGS[this.lang].languageId(file), version: 1, text } });
      this.open.set(file, { mtime: stat.mtimeMs, version: 1 });
    } else if (was.mtime !== stat.mtimeMs) {
      was.version += 1; was.mtime = stat.mtimeMs;
      this.notify("textDocument/didChange", { textDocument: { uri: uri(file), version: was.version }, contentChanges: [{ text }] });
    }
    return text;
  }

  async stop() {
    if (this.dead) return;
    try { await this.request("shutdown", null, 3000); this.notify("exit", null); } catch {}
    setTimeout(() => { if (!this.dead) this.proc.kill("SIGKILL"); }, 3000);
  }

  memory() {
    try { return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${this.proc.pid}/status`, "utf8"))[1]) * 1024; } catch { return null; }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the bridge

const servers = new Map();
let lastQuestion = Date.now();

function serverFor(lang, place) {
  const key = `${lang}\n${place.root}\n${place.solution ?? ""}`;
  let s = servers.get(key);
  if (s && !s.dead) return s;
  const same = [...servers.values()].filter((x) => x.lang === lang && !x.dead).sort((a, b) => a.used - b.used);
  while (same.length >= MAX[lang]) { const old = same.shift(); log("evict", old.root); old.stop(); servers.delete(old.key); }
  s = new Server(lang, place).start();
  servers.set(key, s);
  return s;
}

// A location's line, read once per file per answer.
function lineText(cache, file, line) {
  if (!cache.has(file)) { try { cache.set(file, fs.readFileSync(file, "utf8").split("\n")); } catch { cache.set(file, []); } }
  return (cache.get(file)[line - 1] ?? "").replace(/\r$/, "");
}

function locations(result, cache) {
  const list = !result ? [] : Array.isArray(result) ? result : [result];
  return list.map((l) => {
    const u = l.targetUri ?? l.uri, r = l.targetSelectionRange ?? l.targetRange ?? l.range;
    if (!u || !r || !u.startsWith("file:")) return null;
    const file = fileURLToPath(u);
    return { path: out(file), line: r.start.line + 1, col: r.start.character + 1, endLine: r.end.line + 1, endCol: r.end.character + 1, text: lineText(cache, file, r.start.line + 1) };
  }).filter(Boolean).sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.col - b.col);
}

function wordAt(text, line, col) {
  const l = (text.split("\n")[line - 1] ?? "");
  let a = col - 1, b = col - 1;
  while (a > 0 && /[\w$]/.test(l[a - 1])) a--;
  while (b < l.length && /[\w$]/.test(l[b])) b++;
  return l.slice(a, b);
}

async function answer(q) {
  lastQuestion = Date.now();
  if (q.op === "status") {
    return { ok: true, pid: process.pid, servers: [...servers.values()].filter((s) => !s.dead).map((s) => ({ lang: s.lang, root: s.root, solution: s.solution, loadedMs: s.loadedMs, idleS: Math.round((Date.now() - s.used) / 1000), rss: s.memory() })) };
  }
  if (q.op === "stop") { setTimeout(() => quit(), 100); return { ok: true }; }
  if (q.op !== "references" && q.op !== "definition") return { ok: false, error: `unknown question: ${q.op}` };
  const file = path.resolve(String(q.file ?? ""));
  if (!fs.existsSync(file)) return { ok: false, error: `no such file: ${file}` };
  const lang = langOf(file);
  if (!lang) return { ok: false, error: `no language server for ${path.extname(file) || "this file"}` };
  const cmd = LANGS[lang].command({ solution: null })[0];
  if (!onPath(cmd)) return { ok: false, error: `${cmd} is not installed`, install: LANGS[lang].install };
  const place = LANGS[lang].root(file);
  const s = serverFor(lang, place);
  s.used = Date.now();
  const started = Date.now();
  await s.ready;
  const text = s.sync(file);
  await s.settled(file);
  const position = { line: Number(q.line) - 1, character: Number(q.col) - 1 };
  const params = { textDocument: { uri: uri(file) }, position };
  const result = q.op === "references"
    ? await s.request("textDocument/references", { ...params, context: { includeDeclaration: Boolean(q.declaration) } })
    : await s.request("textDocument/definition", params);
  s.used = Date.now();
  return { ok: true, lang, root: out(s.root), name: wordAt(text, Number(q.line), Number(q.col)), items: locations(result, new Map()), ms: Date.now() - started, loadedMs: s.loadedMs };
}

function quit() {
  for (const s of servers.values()) s.stop();
  setTimeout(() => { if (!WIN) { try { fs.unlinkSync(SOCK); } catch {} } process.exit(0); }, 3500);
}

function serve() {
  fs.mkdirSync(DIR, { recursive: true });
  if (!WIN) { try { fs.unlinkSync(SOCK); } catch {} }
  const server = net.createServer((sock) => {
    let data = "";
    sock.on("data", (c) => {
      data += c;
      const nl = data.indexOf("\n");
      if (nl < 0) return;
      let q;
      try { q = JSON.parse(data.slice(0, nl)); } catch { sock.end(JSON.stringify({ ok: false, error: "bad question" }) + "\n"); return; }
      answer(q).then((a) => a, (e) => ({ ok: false, error: String(e?.message ?? e) }))
        .then((a) => { try { sock.end(JSON.stringify(a) + "\n"); } catch {} });
    });
    sock.on("error", () => {});
  });
  server.listen(SOCK, () => log("bridge listening", process.pid));
  setInterval(() => {
    for (const s of [...servers.values()]) {
      if (s.dead || Date.now() - s.used > SERVER_IDLE) { if (!s.dead) { log("idle stop", s.root); s.stop(); } servers.delete(s.key); }
    }
    if (servers.size === 0 && Date.now() - lastQuestion > BRIDGE_IDLE) { log("bridge idle exit"); quit(); }
  }, CHECK_EVERY).unref?.();
  process.on("SIGTERM", quit);
}

// ---- one question from a command line

function ask(q, wait) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(SOCK);
    let data = "";
    const timer = setTimeout(() => { sock.destroy(); reject(new Error("no answer in time")); }, wait);
    sock.on("connect", () => sock.write(JSON.stringify(q) + "\n"));
    sock.on("data", (c) => { data += c; });
    sock.on("end", () => { clearTimeout(timer); try { resolve(JSON.parse(data)); } catch { reject(new Error("bad answer")); } });
    sock.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

async function query(raw) {
  let q;
  try { q = JSON.parse(raw); } catch { return { ok: false, error: "the question is not JSON" }; }
  const wait = READY_WAIT + REQUEST_WAIT;
  try { return await ask(q, wait); } catch (e) {
    if (q.op === "status" || q.op === "stop") return { ok: true, running: false };
    if (e.code !== "ENOENT" && e.code !== "ECONNREFUSED") return { ok: false, error: String(e.message ?? e) };
  }
  // No bridge: start one and ask again once it listens. It must outlive this command, and a
  // remote `exec` ends everything its command started, detached or not: so herdr-core starts it,
  // as a terminal of its own (named, so two questions at once start one; no parent, so no agent
  // owns it; no Herdr labels, so no tab shows it). Without hc, a detached process does.
  fs.mkdirSync(DIR, { recursive: true });
  const log_ = fs.openSync(LOG, "a");
  // LSP_BRIDGE_NO_HC: a detached process instead (a test; a run outside herdr-core).
  const hc = process.env.LSP_BRIDGE_NO_HC ? null : which("hc");
  const self = [process.execPath, fileURLToPath(import.meta.url), "serve"];
  if (hc) spawn(hc, ["run", "--bg", "--no-parent", "--no-notify", "--rm", "--name", "lsp-bridge", "--cwd", HOME, "--", ...self], { stdio: ["ignore", log_, log_], env: process.env, windowsHide: true });
  else spawn(self[0], self.slice(1), { detached: true, windowsHide: true, stdio: ["ignore", log_, log_], env: process.env }).unref();
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    try { return await ask(q, wait); } catch (e) { if (e.code !== "ENOENT" && e.code !== "ECONNREFUSED") return { ok: false, error: String(e.message ?? e) }; }
  }
  return { ok: false, error: "the bridge did not start (see ~/.cache/lsp-bridge/bridge.log)" };
}

const [mode, arg] = process.argv.slice(2);
if (mode === "serve") serve();
else if (mode === "query") query(arg ?? "{}").then((a) => { process.stdout.write(JSON.stringify(a) + "\n"); process.exit(0); });
else { process.stderr.write("usage: lsp-bridge.mjs serve | query '<json>'\n"); process.exit(2); }
