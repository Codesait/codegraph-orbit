# codegraph-orbit

Walk around your codebase in 3D.

codegraph-orbit is a small local viewer for code graphs built by [graphify](https://pypi.org/project/graphifyy/). Each project gets a tab. Every file, class and function is a dot, and every call, import and reference is a link you can click. Dots travel along the links to show which way things flow.

- **Orbit, zoom and fly**: drag to turn, scroll to zoom, click anything to fly to it.
- **Click a dot** to see where it lives (opens in VS Code), what it uses and what uses it.
- **Click a link** to see it on its own: "`services()` calls `Runner`", with the file and line where that happens.
- **Flow motion**: dots move from the code that uses something to the thing it uses. Show it on what you pick, everywhere, or turn it off.
- **Groups for big projects**: graphs over 2,500 things open as groups of related code. Open a group to see what's inside, with its outside neighbours greyed out.
- **Search** any file, class or function, even when it's hidden inside a group.
- **Settings** that stay put: flow motion and speed, colour by group, folder or kind, arrows, fading the rest, dot size by number of links, slow auto-turn, light or dark, and which link types to show.

Everything runs on your computer. The server only listens on `127.0.0.1` and only reads the graph files you point it at. The one thing loaded from the internet is the 3D library ([3d-force-graph](https://github.com/vasturiano/3d-force-graph), pinned to one version with an integrity hash).

## Quick start

You need Python 3.8+ and a graph built by graphify.

```bash
# 1. install graphify and build a graph (code only: local, no API key)
pip install graphifyy            # or: uv tool install graphifyy
cd ~/code/my-app
graphify extract . --code-only
graphify cluster-only .          # optional: groups and a GRAPH_REPORT.md

# 2. open it in 3D
git clone https://github.com/Codesait/codegraph-orbit.git
python3 codegraph-orbit/orbit.py ~/code/my-app
```

Your browser opens at http://127.0.0.1:7455.

### More than one project

```bash
python3 orbit.py ~/code/app ~/code/api ~/code/site    # one tab each
python3 orbit.py --scan ~/code                         # every graphify-out/graph.json under ~/code
python3 orbit.py path/to/graph.json                    # a graph file directly
python3 orbit.py --port 8000 --no-open ~/code/app
```

graphs are re-read when they change, so rebuild with graphify and switch tabs to see the new version.

## Controls

| Do this | To |
| --- | --- |
| Drag | Turn around the graph |
| Scroll or pinch | Zoom |
| Right-drag | Move sideways |
| Click a dot or a link | Pick it and fly to it |
| Click empty space or press `Esc` | Clear the pick |
| `/` | Search |
| `F` | Fit everything in view |

## Graph format

orbit reads graphify's `graph.json` (NetworkX node-link JSON). Any file in this shape works:

```json
{
  "nodes": [{ "id": "store", "label": "Store", "community": 5, "source_file": "src/store.ts", "source_location": "L121" }],
  "links": [{ "source": "runner", "target": "store", "relation": "calls", "source_file": "src/runner.ts", "source_location": "L40" }]
}
```

Only `id`, `source` and `target` are required. `community` drives the groups and colours, `relation` the link types, and `source_file` / `source_location` the "open in editor" links.

## Credits

- [graphify](https://pypi.org/project/graphifyy/) builds the graphs.
- [3d-force-graph](https://github.com/vasturiano/3d-force-graph) by Vasco Asturiano and [three.js](https://threejs.org) draw them.

## License

MIT
