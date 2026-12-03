# The circuit page

A page about MyComputer's hardware: the whole machine (CPU, MMU, bus, memory, I/O registers) and, below
it, `cpu.v` running a small program clock by clock, played as a film (`../film/film.js`). Values travel on
the wires with what the trace says they were; colour says what kind of value each one is.

The scripts find MyComputer from where this MyAtlas sits in it (`tools/MyAtlas`), or from
`MYCOMPUTER_ROOT`. From this directory:

```bash
python3 demo.py                                   # the program: prog.bin and listing.json
verilator --cc --exe --build -j 0 --public-flat-rw -Mdir obj -o Vtrace \
    "$MYCOMPUTER_ROOT"/hardware/verilator/cpu.v trace_tb.cpp
./obj/Vtrace prog.bin > trace.json                # every clock: state, registers, bus, internal wires
python3 extract.py                                # data.json: memory map, registers, opcodes, cpu.v's states
python3 build.py                                  # site/index.html, one file
```

`extract.py` keeps the Yosys cell counts already in data.json unless `CIRCUIT_YOSYS` names a directory
with Yosys's `rtl.log` and `gate2.log`. `listing.json`, `trace.json` and `data.json` are kept here, so
`build.py` alone rebuilds the page.

`tests/` takes screenshots and checks the controls (`npm install` in MyAtlas first; `CHROME=…` to use
another browser), e.g. `node tests/film_ui.js` and `node tests/film_marks.js light list`.
