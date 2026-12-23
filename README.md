# codegraph-orbit

Walk around your codebase in 3D.

codegraph-orbit is a small local viewer for code graphs built by [graphify](https://pypi.org/project/graphifyy/). Each project gets a tab. Every file, class and function is a dot, and every call, import and reference is a link you can click. Dots travel along the links to show which way things flow.

- **Like a solar system**: each group of related code shares a colour. Its busiest part glows as the sun, the rest are lit planets, and links curve between them like orbits over a field of stars.
- **Click in, click out**: click anything to fly to it; click empty space (or press `Esc`) to fly back to where you were.
- **Trackpad gestures**: two-finger swipe turns the view, pinch zooms toward your fingers, shift-swipe slides. A mouse wheel zooms. You can make swipe zoom instead in settings.
- **Fast on big graphs**: everything is drawn on the GPU in a handful of draw calls, and the layout runs in a background worker, so 15,000 things and 40,000 links still turn smoothly.
- **Hover anything** to see what it is: a card with its name, file and line, and how many things it uses and is used by.
- **Who talks to who**: pointing at a dot lights its links and fades the rest. Amber links go to what it uses, teal links come from what uses it, with arrows and moving dots showing the direction.
- **Names that stay readable**: the busiest names show first, more appear as you zoom in, and names never pile on top of each other.
- **Click a dot** to pin it and see where it lives (opens in VS Code), what it uses and what uses it.
- **Click a link** to see it on its own: "`services()` calls `Runner`", with the file and line where that happens.
- **A real loading screen**: it shows what it's doing (reading the graph, then placing things with a percentage), and a thin bar at the top keeps going until the layout has settled.
- **Layouts are saved** in your browser, so a project you've opened before appears instantly.
- **Groups for big projects**: graphs over 2,500 things open as groups of related code. Double-click a group to open it, with its outside neighbours greyed out.
- **Search** any file, class or function, even when it's hidden inside a group.
- **Settings** that stay put: spacing (snug, roomy or wide), flow motion (on what you point at, everywhere, or off) and its speed, names (smart, only around what you point at, or off), colour by group, folder or kind, glow, arrows, dot size by number of links, slow auto-turn, light or dark, and which link types to show.

Everything runs on your computer, with nothing loaded from the internet. The server only listens on `127.0.0.1` and only reads the graph files you point it at. three.js and d3-force-3d are included in `web/vendor/`.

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

Graphs are re-read when they change, so rebuild with graphify and switch tabs to see the new version.

### Fill in calls with SpannerCG (optional)

graphify reads some languages, Dart among them, without recording which function calls which. If a project also has a [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) index (`.spannercg/spannercg.db`, made by `spannercg index`), orbit adds SpannerCG's calls and creations for those languages:

- **calls** when the name it calls is defined in one place,
- **probably calls** when the name is defined in more than one place and SpannerCG had to guess. These are drawn dimmer, say "a guess" on hover, and can be hidden with the link-type filters in settings,
- **creates** for `Foo()` constructor calls.

Languages where graphify already finds calls are left as they are. Calls into code outside the project (framework widgets, the standard library) are left out. Run with `--no-spannercg` to ignore SpannerCG data.

## Controls

| Do this | To |
| --- | --- |
| Drag, or two-finger swipe | Turn around the graph |
| Pinch, or mouse wheel | Zoom toward the pointer |
| Right-drag, or shift + swipe | Move sideways |
| Arrow keys, `+` / `-` | Turn and zoom from the keyboard |
| Point at a dot or a link | See what it is and what it connects to |
| Click a dot or a link | Pin it and fly to it |
| Double-click a group | Open it |
| Click empty space or press `Esc` | Clear the pick and fly back |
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
- [three.js](https://threejs.org) draws them (MIT).
- [d3-force-3d](https://github.com/vasturiano/d3-force-3d) by Vasco Asturiano lays them out, on top of [d3](https://d3js.org) modules by Mike Bostock (ISC/MIT).
- Ideas borrowed from [Sigma.js](https://www.sigmajs.org), Obsidian's graph view and [cosmos.gl](https://github.com/cosmograph-org/cosmos): neighbour highlighting, label priority and GPU drawing.

## License

MIT
