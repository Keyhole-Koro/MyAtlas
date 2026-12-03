// Runs cpu.v on a program and prints every clock cycle as JSON: the state,
// the registers and the memory bus during the cycle, the wires the decode and
// the ALU drive, and what the rising edge at its end changed.
#include <cstdio>
#include <cstdint>
#include <fstream>
#include <vector>
#include "Vcpu.h"
#include "Vcpu___024root.h"
#include "verilated.h"

static const uint32_t ROM_BASE = 0x20000000, STACK_BASE = 0x7FFFF000, UART_TX = 0x24000000;

int main(int argc, char** argv) {
    Verilated::commandArgs(argc, argv);
    if (argc < 2) { std::fprintf(stderr, "usage: Vtrace prog.bin\n"); return 1; }
    Vcpu* top = new Vcpu;
    Vcpu___024root* s = top->rootp;
    std::vector<uint32_t> rom(64 * 1024 / 4, 0), stack(4096 / 4, 0);
    std::ifstream file(argv[1], std::ios::binary);
    file.read(reinterpret_cast<char*>(rom.data()), rom.size() * 4);
    auto slot = [&](uint32_t a) -> uint32_t* {
        if (a >= ROM_BASE && a - ROM_BASE < rom.size() * 4) return &rom[(a - ROM_BASE) / 4];
        if (a >= STACK_BASE && a - STACK_BASE < stack.size() * 4) return &stack[(a - STACK_BASE) / 4];
        return nullptr;
    };
    auto regs = [&](const char* key) {
        std::printf(",\"%s\":[", key);
        for (int i = 0; i < 13; i++) std::printf("%s%u", i ? "," : "", (unsigned)s->cpu__DOT__r[i]);
        std::printf("]");
    };

    top->rst = 1; top->clk = 0; top->eval(); top->clk = 1; top->eval(); top->rst = 0;
    std::printf("[");
    int halted = 0;
    for (int c = 0; c < 1000 && halted < 2; c++) {
        // Low half of the cycle: memory answers what the CPU drove at the last edge.
        top->clk = 0; top->eval();
        const bool rd = top->mem_read, wr = top->mem_write;
        const uint32_t addr = top->mem_addr;
        if (rd) { uint32_t* p = slot(addr); top->mem_rdata = p ? *p : 0; }
        int uart = -1; long written_at = -1; uint32_t written = 0;
        if (wr) {
            uint32_t mask = 0;
            for (int b = 0; b < 4; b++) if ((top->mem_wmask >> b) & 1) mask |= 0xFFu << (8 * b);
            if (uint32_t* p = slot(addr)) { *p = (*p & ~mask) | (top->mem_wdata & mask); written_at = addr & ~3u; written = *p; }
            else if (addr == UART_TX) uart = top->mem_wdata & 0xFF;
        }
        top->eval();  // mem_rdata reaches the decode and ALU wires
        const unsigned st = s->cpu__DOT__state;
        std::printf("%s\n{\"c\":%d,\"s\":%u", c ? "," : "", c, st);
        regs("r");
        std::printf(",\"a\":%u,\"rd\":%d,\"wr\":%d,\"wm\":%u,\"wd\":%u,\"rdata\":%u",
                    addr, rd, wr, (unsigned)top->mem_wmask, (unsigned)top->mem_wdata, (unsigned)top->mem_rdata);
        std::printf(",\"v1\":%u,\"v2\":%u,\"v3\":%u,\"add\":%u,\"addis\":%u,\"sub\":%u,\"pcn\":%u,\"byte\":%u",
                    (unsigned)s->cpu__DOT__val1, (unsigned)s->cpu__DOT__val2, (unsigned)s->cpu__DOT__val3,
                    (unsigned)s->cpu__DOT__add_res, (unsigned)s->cpu__DOT__addis_res, (unsigned)s->cpu__DOT__sub_res,
                    (unsigned)s->cpu__DOT__pc_next, (unsigned)s->cpu__DOT__byte_val);
        if (uart >= 0) std::printf(",\"uart\":%d", uart);
        if (written_at >= 0) std::printf(",\"mw\":[%ld,%u]", written_at, written);
        // Rising edge: the registers take their new values.
        top->clk = 1; top->eval();
        std::printf(",\"ns\":%u", (unsigned)s->cpu__DOT__state);
        regs("r2");
        std::printf(",\"na\":%u,\"nrd\":%d,\"nwr\":%d,\"nwd\":%u,\"nwm\":%u}",
                    (unsigned)top->mem_addr, (int)top->mem_read, (int)top->mem_write,
                    (unsigned)top->mem_wdata, (unsigned)top->mem_wmask);
        if (st == 4) halted++;
    }
    std::printf("\n]\n");
    delete top;
    return 0;
}
