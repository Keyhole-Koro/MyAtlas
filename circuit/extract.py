"""Pull what the page shows out of the code: the memory map, every MMIO
register with its comment, the interrupt cause bits, the opcode table, and
what cpu.v implements (its opcodes, states and flag bits)."""
import json
import os
import re
from pathlib import Path

# MyComputer: where this MyAtlas sits (tools/MyAtlas), or MYCOMPUTER_ROOT.
ROOT = Path(os.environ.get("MYCOMPUTER_ROOT") or Path(__file__).resolve().parents[3])
EMU = ROOT / "runtime/MyEmulator"
CPU_V = ROOT / "hardware/verilator/cpu.v"
# Yosys's logs (rtl.log, gate2.log), when CIRCUIT_YOSYS names their directory; otherwise the counts in data.json stay.
YOSYS = Path(os.environ["CIRCUIT_YOSYS"]) if os.environ.get("CIRCUIT_YOSYS") else None

conf = dict(l.strip().split("=", 1) for l in (EMU / "config/hardware.conf").read_text().splitlines()
            if "=" in l and not l.startswith("#"))
env = {"DISPLAY_WIDTH": int(conf["display_width"]), "DISPLAY_HEIGHT": int(conf["display_height"])}

consts, notes = {}, {}
for m in re.finditer(r"pub const (\w+): (?:u32|u64|usize) = ([^;]+);[ \t]*(?://[ \t]*(.*))?",
                     (EMU / "src/constants.rs").read_text()):
    name, expr, note = m.groups()
    expr = re.sub(r"0x[0-9A-Fa-f_]+", lambda x: x.group(0).replace("_", ""), expr)
    expr = re.sub(r"(\w+)\.wrapping_add\((\w+)\)", r"(\1 + \2)", expr)
    expr = re.sub(r"\bas \w+", "", expr)
    try:
        consts[name] = eval(expr, {}, {**env, **consts})
    except Exception:
        continue
    notes[name] = (note or "").strip()

def regs(*prefixes, exclude=()):
    out = []
    for name, value in consts.items():
        if name.endswith("_ADDR") and name.startswith(prefixes) and name not in exclude:
            out.append({"name": name[:-5], "addr": value, "note": notes[name]})
    return sorted(out, key=lambda r: r["addr"])

devices = {
    "uart": regs("SERIAL_"),
    "ssd": regs("SSD_"),
    "dma2d": regs("DMA2D_"),
    "display": regs("DISPLAY_"),
    "cursor": regs("CURSOR_"),
    "mouse": regs("MOUSE_"),
    "keyboard": regs("KBD_"),
    "timer": regs("TIMER_"),
    "irq": regs("IRQ_"),
    "automation": regs("AUTOMATION_"),
    "timeline": regs("TIMELINE_"),
    "mmu": regs("MMU_", "KERNEL_SP"),
}
irq_bits = sorted(({"name": n[len("IRQ_CAUSE_"):], "bit": v.bit_length() - 1}
                   for n, v in consts.items() if n.startswith("IRQ_CAUSE_") and not n.endswith("_ADDR")),
                  key=lambda b: b["bit"])
sr_bits = [{"name": n[3:], "bit": v.bit_length() - 1, "note": notes[n]} for n, v in consts.items() if n.startswith("SR_")]
pte_bits = [{"name": n[4:], "bit": v.bit_length() - 1, "note": notes[n]} for n, v in consts.items() if n.startswith("PTE_")]
memory = [
    {"id": "ram", "start": consts["RAM_START"], "size": consts["RAM_SIZE"]},
    {"id": "rom", "start": consts["ROM_START"], "size": consts["ROM_SIZE"]},
    {"id": "io", "start": consts["IO_BASE"], "size": consts["IO_END_INCLUSIVE"] - consts["IO_BASE"] + 1},
    {"id": "vram", "start": consts["VRAM_BASE"], "size": consts["VRAM_SIZE"]},
]
dma2d_cmds = [{"name": n[len("DMA2D_CMD_"):], "value": v, "note": notes[n]}
              for n, v in consts.items() if n.startswith("DMA2D_CMD_") and not n.endswith("_ADDR")]

opcodes = [{"name": m.group(3), "value": int(m.group(2), 16), "imm": int(m.group(4))}
           for m in re.finditer(r"^\s*(\w+) = 0x([0-9A-Fa-f]+), \"(\w+)\", (\d+);",
                                (EMU / "src/instruction.rs").read_text(), re.M)]

v = CPU_V.read_text()
execute = v[v.index("EXECUTE: begin"):v.index("MEM_READ_WAIT: begin")]
in_cpu_v = sorted({int(h, 16) for label in re.findall(r"^\s*((?:6'h[0-9A-Fa-f]{2},?\s*)+):", execute, re.M)
                   for h in re.findall(r"6'h([0-9A-Fa-f]{2})", label)})
states = [{"name": n, "value": int(x)} for n, x in re.findall(r"(\w+)\s*=\s*(\d+)", v[v.index("localparam"):v.index(";", v.index("localparam"))])]
flags = {n.upper(): int(b) for n, b in re.findall(r"wire (\w)_flag = r\[11\]\[(\d)\]", v)}
ie = re.search(r"// EI\s*\n\s*r\[11\]\[(\d)\] <= 1'b1", v)
flags["IE"] = int(ie.group(1))

def cells(log):
    text = (YOSYS / log).read_text()
    stats = text[text.rindex("Printing statistics"):]
    total = int(re.search(r"(\d+) cells", stats).group(1))
    kinds = {k: int(n) for n, k in re.findall(r"^\s+(\d+)\s+(\$\S+)", stats, re.M)}
    return {"total": total, "kinds": kinds}

data = {
    "memory": memory, "devices": devices, "irq_bits": irq_bits, "sr_bits": sr_bits, "pte_bits": pte_bits,
    "page_size": consts["PAGE_SIZE"], "display": [env["DISPLAY_WIDTH"], env["DISPLAY_HEIGHT"]],
    "ssd": {"block": consts["SSD_BLOCK_SIZE"], "blocks": consts["SSD_BLOCK_COUNT"]},
    "queues": {"mouse": consts["MOUSE_EVENT_QUEUE_DEPTH"], "keyboard": consts["KBD_EVENT_QUEUE_DEPTH"]},
    "dma2d_cmds": dma2d_cmds, "opcodes": opcodes, "cpu_v": {"opcodes": in_cpu_v, "states": states, "flags": flags,
    "lines": v.count("\n")},
    "yosys": {"rtl": cells("rtl.log"), "gates": cells("gate2.log")} if YOSYS else json.loads(Path("data.json").read_text())["yosys"],
}
Path("data.json").write_text(json.dumps(data, ensure_ascii=False, indent=1))
missing = [o["name"] for o in opcodes if o["value"] not in in_cpu_v]
print("devices:", {k: len(r) for k, r in devices.items()})
print("irq bits:", [(b["bit"], b["name"]) for b in irq_bits])
print("opcodes:", len(opcodes), "in cpu.v:", len(in_cpu_v), "missing:", missing)
print("states:", [s["name"] for s in states], "flags:", flags)
print("yosys:", data["yosys"]["rtl"]["total"], data["yosys"]["gates"]["total"])
print("memory:", [(m["id"], hex(m["start"]), m["size"]) for m in memory])
