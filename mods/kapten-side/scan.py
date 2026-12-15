# Lists Claude Code sessions on this machine as JSON. Run by the claude-sessions mod
# (python3 -c), locally or on a remote machine through herdr-core.
#   list (default)        print {home, sessions}
#   archive|unarchive ID  mark/unmark in ~/.local/state/herdr-claude-sessions/archived.json
#                         (Claude Code has no archive flag for local sessions)
#   delete ID             remove the transcript and its per-session files; refuses a live one
# Writes only that state file, a cache in ~/.cache/herdr-claude-sessions.json, and deletions.
import glob, json, os, re, shutil, sys, time

home = os.path.expanduser("~")
claude = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(home, ".claude")
projects = os.path.join(claude, "projects")
cache_path = os.path.join(home, ".cache", "herdr-claude-sessions.json")
ACTION = sys.argv[1] if len(sys.argv) > 1 else "list"
ARG = sys.argv[2] if len(sys.argv) > 2 else None
LIMIT = 400
state_path = os.path.join(home, ".local", "state", "herdr-claude-sessions", "archived.json")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
VERSION = 2


def alive(pid, proc_start):
    if os.name == "nt":
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, pid)
        if not h:
            return False
        code = ctypes.c_ulong()
        k.GetExitCodeProcess(h, ctypes.byref(code))
        k.CloseHandle(h)
        return code.value == 259
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass
    if proc_start:  # guard against pid reuse
        try:
            stat = open("/proc/%d/stat" % pid).read()
            if stat.rsplit(")", 1)[1].split()[19] != str(proc_start):
                return False
        except Exception:
            pass
    return True


def terminal_of(pid):
    try:
        for e in open("/proc/%d/environ" % pid, "rb").read().split(b"\0"):
            if e.startswith(b"HC_TERMINAL_ID="):
                return e[15:].decode()
    except Exception:
        pass
    return None


live = {}
for f in glob.glob(os.path.join(claude, "sessions", "*.json")):
    try:
        d = json.load(open(f, encoding="utf-8"))
        pid, sid = int(d.get("pid") or 0), d.get("sessionId")
        if not pid or not sid or not alive(pid, d.get("procStart")):
            continue
        live[sid] = {"pid": pid, "status": d.get("status"), "terminal": terminal_of(pid), "name": d.get("name")}
    except Exception:
        pass



def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh)
    os.replace(tmp, path)


def load_archived():
    try:
        d = json.load(open(state_path, encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def transcript(sid):
    for d in glob.glob(os.path.join(projects, "*")):
        f = os.path.join(os.path.realpath(d), sid + ".jsonl")
        if os.path.isfile(f):
            return f
    return None


def finish(result):
    json.dump(result, sys.stdout)
    sys.exit(0)


if ACTION in ("archive", "unarchive", "delete"):
    if not ARG or not UUID.match(ARG):
        finish({"error": "not a session id: %r" % ARG})
    archived = load_archived()
    if ACTION == "archive":
        archived[ARG] = int(time.time() * 1000)
        write_json(state_path, archived)
        finish({"ok": True})
    if ACTION == "unarchive":
        archived.pop(ARG, None)
        write_json(state_path, archived)
        finish({"ok": True})
    if ARG in live:
        finish({"error": "It is still running. Exit Claude in that terminal first."})
    f = transcript(ARG)
    if not f:
        finish({"error": "No transcript for %s." % ARG})
    removed = []
    os.remove(f)
    removed.append(f)
    for extra in [f[:-6], os.path.join(claude, "file-history", ARG), os.path.join(claude, "session-env", ARG),
                  os.path.join(claude, "tasks", ARG)] + glob.glob(os.path.join(claude, "todos", ARG + "*.json")):
        if os.path.isdir(extra) and not os.path.islink(extra):
            shutil.rmtree(extra, ignore_errors=True)
            removed.append(extra)
        elif os.path.isfile(extra):
            os.remove(extra)
            removed.append(extra)
    if archived.pop(ARG, None) is not None:
        write_json(state_path, archived)
    finish({"ok": True, "removed": removed})


def prompt_text(msg):
    c = (msg or {}).get("content")
    if isinstance(c, list):
        c = " ".join(p.get("text", "") for p in c if isinstance(p, dict) and p.get("type") == "text")
    if not isinstance(c, str):
        return None
    c = c.strip()
    if not c or c.startswith("<") or c.startswith("Caveat:") or c.startswith("[Request interrupted"):
        return None
    return c


def read(path):
    s = {"title": None, "ai": None, "first": None, "last": None, "cwd": None, "branch": None,
         "pr": None, "started": None, "prompts": 0}
    with open(path, "rb") as fh:
        for raw in fh:
            if b'"type":"user"' in raw and b'"isSidechain":false' in raw and b'"tool_use_id"' not in raw:
                try:
                    r = json.loads(raw)
                except Exception:
                    continue
                if r.get("type") != "user" or r.get("isMeta"):
                    continue
                if s["cwd"] is None and r.get("cwd"):
                    s["cwd"] = r["cwd"]
                    s["started"] = r.get("timestamp")
                if r.get("gitBranch"):
                    s["branch"] = r["gitBranch"]
                t = prompt_text(r.get("message"))
                if t:
                    s["prompts"] += 1
                    if s["first"] is None:
                        s["first"] = t[:300]
                    s["last"] = t[:300]
            elif b'"type":"ai-title"' in raw or b'"type":"custom-title"' in raw or b'"type":"summary"' in raw \
                    or b'"type":"last-prompt"' in raw or b'"type":"pr-link"' in raw:
                try:
                    r = json.loads(raw)
                except Exception:
                    continue
                k = r.get("type")
                if k == "custom-title":
                    s["title"] = r.get("customTitle") or r.get("title") or s["title"]
                elif k == "ai-title":
                    s["ai"] = r.get("aiTitle") or s["ai"]
                elif k == "summary" and not s["ai"]:
                    s["ai"] = r.get("summary")
                elif k == "last-prompt" and r.get("lastPrompt"):
                    s["last"] = r["lastPrompt"][:300]
                elif k == "pr-link":
                    s["pr"] = {"number": r.get("prNumber"), "url": r.get("prUrl"), "repo": r.get("prRepository")}
    return s


try:
    cache = json.load(open(cache_path, encoding="utf-8"))
    if cache.get("v") != VERSION:
        cache = {}
except Exception:
    cache = {}
files = cache.get("files", {})

archived = load_archived()
found, seen_dirs = [], set()
for d in glob.glob(os.path.join(projects, "*")):
    real = os.path.realpath(d)
    if real in seen_dirs or not os.path.isdir(real):
        continue
    seen_dirs.add(real)
    for f in glob.glob(os.path.join(real, "*.jsonl")):
        try:
            st = os.stat(f)
        except OSError:
            continue
        found.append((st.st_mtime, st.st_size, f))
found.sort(reverse=True)

out, keep = [], {}
for mtime, size, f in found:
    if len(out) >= LIMIT:
        break
    c = files.get(f)
    if not c or c.get("m") != mtime or c.get("z") != size:
        try:
            c = {"m": mtime, "z": size, "s": read(f)}
        except Exception:
            continue
    keep[f] = c
    s = c["s"]
    if not s["prompts"] and not s["title"]:
        continue
    sid = os.path.basename(f)[:-6]
    out.append({"id": sid, "file": f, "mtime": int(mtime * 1000), "size": size,
                "title": s["title"] or s["ai"] or s["first"] or sid, "named": bool(s["title"]),
                "first": s["first"], "last": s["last"], "cwd": s["cwd"], "branch": s["branch"],
                "pr": s["pr"], "prompts": s["prompts"], "started": s["started"], "live": live.get(sid),
                "archived": archived.get(sid)})

# Where to resume a session whose folder is gone (a removed worktree). `claude --resume ID` finds the
# transcript only through the Claude project folder of the folder it starts in, so the stand-in is a
# folder that exists and whose project folder is the transcript's (worktrees that share one session
# folder by a link): "resume" names it, "gone" says the folder is gone; neither when it still exists.
def project_of(folder):
    return os.path.realpath(os.path.join(projects, re.sub(r"[^a-zA-Z0-9]", "-", folder)))

stand_ins, tried = {}, set()
for s in out:  # newest first: the folder worked in last stands in
    cwd = s["cwd"]
    if not cwd or cwd in tried:
        continue
    tried.add(cwd)
    p = project_of(cwd)
    if os.path.isdir(cwd) and os.path.isdir(p):
        stand_ins.setdefault(os.path.normcase(p), cwd)
for s in out:
    if s["cwd"] and not os.path.isdir(s["cwd"]):
        s["gone"] = True
        s["resume"] = stand_ins.get(os.path.normcase(os.path.dirname(s["file"])))

try:
    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    tmp = cache_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump({"v": VERSION, "files": keep}, fh)
    os.replace(tmp, cache_path)
except Exception:
    pass

json.dump({"home": home, "sessions": out}, sys.stdout)
