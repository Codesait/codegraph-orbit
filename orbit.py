#!/usr/bin/env python3
"""codegraph-orbit: explore code graphs in 3D.

Serves a local 3D viewer for code graphs built by graphify (graphify-out/graph.json),
one tab per project. Python 3.8+ standard library only.

    python3 orbit.py ~/code/app ~/code/api      # one tab per project folder
    python3 orbit.py --scan ~/code              # find every graphify-out/graph.json under a folder
    python3 orbit.py path/to/graph.json         # a graph file directly
"""
import argparse
import json
import mimetypes
import os
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

__version__ = "0.3.0"
WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
SKIP_DIRS = {"node_modules", ".git", "build", "dist", ".dart_tool", "Pods", ".venv", "venv", "target", ".next"}


def find_graph(path):
    """Return the graph.json for a project folder, a graphify-out folder or a graph file."""
    path = os.path.abspath(os.path.expanduser(path))
    for candidate in (path, os.path.join(path, "graph.json"), os.path.join(path, "graphify-out", "graph.json")):
        if os.path.isfile(candidate) and candidate.endswith(".json"):
            return candidate
    return None


def scan(root, max_depth=4):
    """Find graphify-out/graph.json files under root, without descending into dependency folders."""
    root = os.path.abspath(os.path.expanduser(root))
    found = []
    for dirpath, dirnames, _ in os.walk(root):
        depth = dirpath[len(root):].count(os.sep)
        if os.path.isfile(os.path.join(dirpath, "graphify-out", "graph.json")):
            found.append(os.path.join(dirpath, "graphify-out", "graph.json"))
        dirnames[:] = [] if depth >= max_depth else [
            d for d in dirnames if d not in SKIP_DIRS and d != "graphify-out" and not d.startswith(".")
        ]
    return sorted(found)


def project_name(graph_path):
    folder = os.path.dirname(graph_path)
    if os.path.basename(folder) == "graphify-out":
        folder = os.path.dirname(folder)
    return os.path.basename(folder.rstrip(os.sep)) or folder, folder


def node_kind(n):
    if n.get("_callable_class"):
        return "class"
    if n.get("_callable"):
        return "function"
    label, src = n.get("label", ""), n.get("source_file", "")
    if src and os.path.basename(src) == label:
        return "file"
    return n.get("file_type") or "symbol"


def slim(graph):
    """Keep only what the viewer draws, so large graphs load fast."""
    nodes = []
    for n in graph.get("nodes", []):
        nodes.append({
            "id": n["id"],
            "label": n.get("label") or n["id"],
            "g": n.get("community", -1),
            "gn": n.get("community_name") or "",
            "f": n.get("source_file") or "",
            "l": n.get("source_location") or "",
            "k": node_kind(n),
        })
    ids = {n["id"] for n in nodes}
    links = []
    for e in graph.get("links") or graph.get("edges") or []:
        s, t = e.get("source"), e.get("target")
        if s in ids and t in ids and s != t:
            links.append({
                "source": s, "target": t,
                "r": e.get("relation") or "related",
                "c": e.get("confidence") or "",
                "f": e.get("source_file") or "",
                "l": e.get("source_location") or "",
            })
    return {"nodes": nodes, "links": links, "commit": graph.get("built_at_commit") or ""}


class Projects:
    def __init__(self, graph_paths):
        self.items, seen = [], {}
        for p in graph_paths:
            name, folder = project_name(p)
            pid = name if name not in seen else f"{name}-{len(seen)}"
            seen[pid] = True
            self.items.append({"id": pid, "name": name, "folder": folder, "graph": p})
        self._cache = {}
        self._lock = threading.Lock()

    def listing(self):
        out = []
        for p in self.items:
            try:
                g = self.load(p["id"])
                out.append({"id": p["id"], "name": p["name"], "folder": p["folder"],
                            "nodes": len(g["nodes"]), "links": len(g["links"]), "commit": g["commit"][:8]})
            except (OSError, ValueError) as err:
                out.append({"id": p["id"], "name": p["name"], "folder": p["folder"], "error": str(err)})
        return out

    def load(self, pid):
        p = next((x for x in self.items if x["id"] == pid), None)
        if p is None:
            raise KeyError(pid)
        mtime = os.path.getmtime(p["graph"])
        with self._lock:
            hit = self._cache.get(pid)
            if hit and hit[0] == mtime:
                return hit[1]
        with open(p["graph"], encoding="utf-8") as fh:
            data = slim(json.load(fh))
        with self._lock:
            self._cache[pid] = (mtime, data)
        return data


def make_handler(projects):
    class Handler(BaseHTTPRequestHandler):
        server_version = "codegraph-orbit/" + __version__

        def log_message(self, *args):
            pass

        def send(self, code, body, ctype):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def send_json(self, obj, code=200):
            self.send(code, json.dumps(obj, separators=(",", ":")).encode(), "application/json")

        def do_GET(self):
            url = urlparse(self.path)
            if url.path == "/api/projects":
                return self.send_json(projects.listing())
            if url.path == "/api/graph":
                pid = parse_qs(url.query).get("id", [""])[0]
                try:
                    return self.send_json(projects.load(pid))
                except KeyError:
                    return self.send_json({"error": "unknown project"}, 404)
                except (OSError, ValueError) as err:
                    return self.send_json({"error": str(err)}, 500)
            rel = "index.html" if url.path in ("", "/") else url.path.lstrip("/")
            full = os.path.realpath(os.path.join(WEB_DIR, rel))
            if not full.startswith(os.path.realpath(WEB_DIR) + os.sep) or not os.path.isfile(full):
                return self.send(404, b"not found", "text/plain")
            ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
            with open(full, "rb") as fh:
                return self.send(200, fh.read(), ctype + ("; charset=utf-8" if ctype.startswith("text/") or ctype.endswith("javascript") else ""))

    return Handler


def main(argv=None):
    ap = argparse.ArgumentParser(prog="orbit", description="Explore graphify code graphs in 3D.")
    ap.add_argument("paths", nargs="*", help="project folders, graphify-out folders or graph.json files")
    ap.add_argument("--scan", action="append", default=[], metavar="DIR", help="find every graphify-out/graph.json under DIR (repeatable)")
    ap.add_argument("--port", type=int, default=7455)
    ap.add_argument("--host", default="127.0.0.1", help="interface to listen on (default: this computer only)")
    ap.add_argument("--no-open", action="store_true", help="don't open a browser")
    ap.add_argument("--version", action="version", version=__version__)
    args = ap.parse_args(argv)

    graphs = []
    for p in args.paths or ([] if args.scan else ["."]):
        g = find_graph(p)
        if g:
            graphs.append(g)
        else:
            print(f"orbit: no graph found in {p} (build one with: graphify extract {p} --code-only)", file=sys.stderr)
    for root in args.scan:
        graphs += scan(root)
    graphs = list(dict.fromkeys(graphs))
    if not graphs:
        print("orbit: nothing to show. Pass project folders that contain graphify-out/graph.json, or --scan DIR.", file=sys.stderr)
        return 1

    projects = Projects(graphs)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(projects))
    url = f"http://{'127.0.0.1' if args.host in ('0.0.0.0', '') else args.host}:{args.port}"
    print(f"codegraph-orbit {__version__}: {len(graphs)} project(s) at {url}  (Ctrl-C to stop)")
    if not args.no_open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
