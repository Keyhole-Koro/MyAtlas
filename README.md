# MyAtlas

A document map of a code base. Its text is organised by layers rather than folders, each node is
written once and everything else points at it, and flows show what passes between the nodes step
by step. MyAtlas checks that text against the code it names and builds one HTML page from it.

The text says what things mean. Signatures, struct fields and enum values come from the code, so
they cannot go stale; when the code moves, the check says which node no longer matches.

## Commands

Run from the root that the code paths in the text are relative to:

```bash
python3 tools/MyAtlas/myatlas.py --root . check            # exit 1 on an error
python3 tools/MyAtlas/myatlas.py --root . build OUT.html   # default: build/atlas/index.html, and film/ beside it
python3 tools/MyAtlas/myatlas.py --root . film [DIR] [--flow ID]   # only the films (default: build/atlas/film)
```

`--docs DIR` points at a map elsewhere than `docs/atlas`. In MyComputer, `make atlas-check`,
`make atlas` and `make atlas-trace` run these and record a trace.

[docs/FORMAT.md](docs/FORMAT.md) describes what to write where.

## The page

The page has the whole map in it and needs nothing else, so it can be opened from disk or published
as a single file. It shows:

- the layers with their nodes, and each flow drawn across them, with the data each step passes
- the paper inside a node, opened in place, with the steps around it that come in and go out
- the same flow as a 3D stack, as time running back, and as a sequence diagram
- who runs each part (execution contexts), and a node's text, code and fields beside the map
- data structures in their boxes (rings, lists, tables, trees) and state machines, with their
  operations played step by step and moved by the flow's steps
- a recorded run played over the map, and compared with the steps
- the pages that teach a flow (its `学ぶ` lines: a course's chapters, say), under the flow's controls

The address keeps where you are (`#flow=cpu&view=seq&step=5`), so a link opens the same place.

## Films

`build` also writes each flow as a page of its own, `film/<flow>.html`, that plays the steps one by one as the
reader scrolls, and the map links each flow to it (「動画で見る」). The boxes and lines are where the map puts
them (layout.js). In each step a chip with what the step passes travels from one box to the other, coloured by
what runs when it leaves; a row above names the execution context running now. When a recorded run went
through the flow, each step says how many instructions the run had executed when it got there. The last step
links the pages the flow's `学ぶ` lines name, so a reader who has watched it can go on to read the code.

`build` also writes `artifact-set.json` beside them: the map and its films as one set of pages, with what
each page says (for search) and the commit they were built from. `artifact publish build/atlas` (SelfHostArtifacts)
makes each a page of its own, the films under the map, and publishing again updates the same pages; a link
from one to another opens that page. The commit is the root's when the root is a checkout (a worktree counts),
and MyAtlas's own is its checkout's or, in a copy without one, the commit the repository around it pins. In
MyComputer, `make atlas-publish` builds the set from HEAD in a worktree of its own and publishes it, so pages
still being written and changes not committed stay out.

A flow can instead have a film drawn by hand, in `docs/atlas/films/<flow>/` (page.html and page.js): a figure
shaped for that flow, its numbers and pictures taken from the recorded run. The build writes it in the flow's
place. A page drawn by hand that belongs to no flow (an inspector, a zoomable chart) goes in
`docs/atlas/pages/<name>/` with the data it shows in `data/`, and the build writes it to `page/<name>.html`.
docs/FORMAT.md says what each is given and what the check looks at.

`node film/check.js build/atlas/film/<flow>.html` checks a film in a browser (`npm install` first, for
playwright-core; `CHROME=…` to use another browser).

`circuit/` builds a page in the same way from a hardware run: cpu.v, recorded clock by clock in Verilator (see
circuit/README.md).

## What it reads from code

| Language | Read |
|---|---|
| MyLang (`.mln`) | functions and methods with their parameters, structs, enums, a file's namespace, constants, array lengths and entity sizes, the places a function stores an enum value into a field |
| Rust (`.rs`) | `fn` signatures and their parameters |

Anything else can still be named: the check then only looks for the symbol.

## Layout

```
myatlas.py           entry point
myatlas/read.py      the text format
myatlas/check.py     loading the map and checking it
myatlas/code_mylang.py, code_rust.py   what the code says
myatlas/traces.py    recorded runs tied to nodes
myatlas/dsa.py       shapes, state machines, operations and invariants
myatlas/build.py     filling viewer.html
myatlas/film.py      the films, one page per flow
viewer.html          the page, with the map's data filled in at build time
layout.js            the map's geometry: where boxes go and how lines run (the viewer and the films)
film/film.js         the playhead: scroll, buttons, keys, the rail (the films and the circuit page)
film/flow.html, flow.js   a film of one flow
circuit/             the circuit page (cpu.v in Verilator)
```

## Tests

```bash
python3 tools/MyAtlas/tests/test_atlas.py
```
