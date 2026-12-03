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

The address keeps where you are (`#flow=cpu&view=seq&step=5`), so a link opens the same place.

## Films

`build` also writes each flow as a page of its own, `film/<flow>.html`, that plays the steps one by one as the
reader scrolls, and the map links each flow to it (「動画で見る」). The boxes and lines are where the map puts
them (layout.js). In each step a chip with what the step passes travels from one box to the other, coloured by
what runs when it leaves; a row above names the execution context running now. When a recorded run went
through the flow, each step says how many instructions the run had executed when it got there. Publish the
map and its films together (the folder), so the links between them stay relative.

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
