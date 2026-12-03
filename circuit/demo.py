"""The demo program the page steps through, encoded with the repo's own test encoders."""
import json
import os
import struct
import sys
from pathlib import Path

# MyComputer: where this MyAtlas sits (tools/MyAtlas), or MYCOMPUTER_ROOT.
ROOT = Path(os.environ.get("MYCOMPUTER_ROOT") or Path(__file__).resolve().parents[3])
sys.path.insert(0, str(ROOT / "hardware/verilator/tests"))
import run_tests as t  # noqa: E402

SP = 9
BASE = t.PROG_BASE
prog = []


def emit(word, asm, note, label=None):
    prog.append({"word": word, "asm": asm, "note": note, "label": label})
    return len(prog) - 1


emit(t.ri(t.LUI, SP, 0x7FFFFFF0 >> 11), "lui sp, 0xFFFFF", "sp に上位 21 ビットを入れる")
emit(t.ri(t.ADDIS, SP, 0x7FFFFFF0 & 0x7FF), "addis sp, 0x7F0", "下位を足して sp = 0x7FFFFFF0")
emit(t.ri(t.MOVI, 1, 0), "movi r1, 0", "数える変数")
emit(t.ri(t.MOVI, 3, 3), "movi r3, 3", "回数")
loop = emit(t.ri(t.ADDIS, 1, 1), "addis r1, 1", "r1 を 1 増やす", "loop")
call_at = emit(None, "call print", "LR に戻り先を入れて print へ")
emit(t.rr(t.CMP, 1, 3), "cmp r1, r3", "r1 − r3 の結果でフラグを立てる")
jl_at = emit(None, "jl loop", "r1 < r3 なら loop へ戻る")
emit(t.rr(t.PUSH, 1), "push r1", "sp を 4 減らし、そこへ r1 を書く")
emit(t.ri(t.MOVI, 5, 7), "movi r5, 7", "")
emit(t.rr(t.SWP, 5, SP), "swp r5, [sp]", "r5 と [sp] を一度に入れ替える")
emit(t.rr(t.POP, 4), "pop r4", "[sp] を r4 へ読み、sp を 4 戻す")
emit(t.halt(), "halt", "止まる")
print_at = emit(t.ri(t.MOVI, 6, 0x30), "movi r6, 0x30", "文字 0 のコード", "print")
emit(t.rr(t.ADD, 6, 1), "add r6, r1", "0x30 + r1 で数字の文字にする")
emit(t.out(6, 0), "out 0, r6", "UART へ 1 文字送る")
emit(t.rr(t.MOV, t.PC, t.LR), "mov pc, lr", "呼んだところへ戻る")
prog[call_at]["word"] = t.jmp(t.CALL, 4 * (print_at - call_at))
prog[jl_at]["word"] = t.jmp(t.JL, 4 * (loop - jl_at))

with open("prog.bin", "wb") as f:
    for p in prog:
        f.write(struct.pack("<I", p["word"]))
listing = [{"addr": BASE + 4 * i, **p} for i, p in enumerate(prog)]
with open("listing.json", "w") as f:
    json.dump(listing, f, ensure_ascii=False, indent=1)
for p in listing:
    print(f"{p['addr']:08x}  {p['word']:08x}  {(p['label'] or '') + ':':8} {p['asm']}")
