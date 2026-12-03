(() => {
'use strict';
const DATA = JSON.parse(document.getElementById('data').textContent);
const TRACE = JSON.parse(document.getElementById('trace').textContent);
const LISTING = JSON.parse(document.getElementById('listing').textContent);
const NS = 'http://www.w3.org/2000/svg';
const fmt = new Intl.NumberFormat('ja-JP');

// ---------- small helpers ----------
function el(tag, attrs, parent, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}
function h(tag, attrs, parent, text) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}
const txt = (p, x, y, s, cls, extra) => el('text', { x, y, class: cls, ...extra }, p, s);
const rect = (p, x, y, w, ht, cls, rx, extra) => el('rect', { x, y, width: w, height: ht, rx: rx ?? 8, class: cls, ...extra }, p);
const path = (p, d, cls) => el('path', { d, class: cls }, p);
const hex = (v) => { const s = (v >>> 0).toString(16).toUpperCase().padStart(8, '0'); return `0x${s.slice(0, 4)}_${s.slice(4)}`; };
const hx = (v) => '0x' + (v >>> 0).toString(16).toUpperCase();
const size = (n) => n >= 2 ** 30 ? `${n / 2 ** 30} GB` : n >= 2 ** 20 ? `${n / 2 ** 20} MB` : n >= 1024 ? `${n / 1024} KB` : `${n} B`;
const mem = (id) => DATA.memory.find((m) => m.id === id);
const IO_BASE = mem('io').start;
const irqBit = (name) => DATA.irq_bits.find((b) => b.name === name)?.bit;
const OPNAME = Object.fromEntries(DATA.opcodes.map((o) => [o.value, o.name]));
const STATE = Object.fromEntries(DATA.cpu_v.states.map((s) => [s.value, s.name]));
const ST = Object.fromEntries(DATA.cpu_v.states.map((s) => [s.name, s.value]));
const REG = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'PC', 'SP', 'BP', 'SR', 'LR'];
const rn = (i) => (REG[i] ? REG[i].toLowerCase() : `r${i}`);
const MISSING = DATA.opcodes.filter((o) => !DATA.cpu_v.opcodes.includes(o.value)).map((o) => o.name);

// ---------- what each box is ----------
const SRC = 'runtime/MyEmulator/src/machine/';
const IRQ_JA = { TIMER: 'タイマー', MOUSE: 'マウス', SERIAL: 'UART', SSD: 'SSD', SYSCALL: 'SYSCALL 命令', PAGE_FAULT: 'ページフォールト', PRIVILEGE_VIOLATION: '特権違反', KEYBOARD: 'キーボード', ILLEGAL_INSTRUCTION: '不正な命令', AUTOMATION: '自動操作' };
const FROM_CPU = new Set(['SYSCALL', 'PAGE_FAULT', 'PRIVILEGE_VIOLATION', 'ILLEGAL_INSTRUCTION']);
const NODES = {
  core: { name: 'CPU コア', rtl: true, src: ['hardware/verilator/cpu.v', SRC + 'cpu_exec.rs'],
    role: `命令を読んで解読し、実行するところ。レジスタ 13 本、ALU、${DATA.cpu_v.states.length} つの状態を巡る制御でできています。下の「CPU の中を 1 クロックずつ」で、cpu.v そのものを動かして見られます。` },
  mmu: { name: 'MMU', regs: 'mmu', src: [SRC + 'mmu.rs'],
    role: `仮想アドレスを 2 段の表で物理アドレスに直します。ページは ${DATA.page_size / 1024} KB。MMU_CTRL のビット 0 で有効になり、表の先頭は MMU_PDBR に書きます。表にないページや、書けない・実行できないページに触ると CAUSE のページフォールトを、ユーザーがカーネル用のページに触ると特権違反を立てます。` },
  entry: { name: '割り込みの入口', src: [SRC + 'interrupts.rs', SRC + 'cpu_exec.rs'],
    role: '割り込みも例外も、すべて VECTOR の 1 か所に入ります。' },
  ram: { name: 'RAM', mem: 'ram', src: [SRC + 'memory_bus.rs', SRC + 'ram.rs'],
    role: 'カーネルとプログラムの命令・データ・ページ表を置きます。SSD と 2D DMA も CPU を通らずに読み書きします。' },
  rom: { name: 'ROM', mem: 'rom', src: [SRC + 'memory_bus.rs'],
    role: `リセット直後の PC（${hex(mem('rom').start)}）から始まるファームウェアを置きます。` },
  vram: { name: 'VRAM', mem: 'vram', src: [SRC + 'display.rs'],
    role: `描いている途中の画面です。1 画素 4 バイトで ${DATA.display[0]}×${DATA.display[1]}。画面の SWAP で表示用のバッファへ写され、ウィンドウに出ます。` },
  uart: { name: 'UART', box: 'UART', regs: 'uart', irq: 'SERIAL', src: [SRC + 'serial.rs'],
    role: 'シリアルの送受信。TX に書いた 1 バイトを送り、受け取ったバイトは RX から 1 つずつ読みます。受け取ると割り込みます。ホスト側は端末（標準入出力）。' },
  ssd: { name: 'SSD', regs: 'ssd', irq: 'SSD', src: [SRC + 'ssd.rs'],
    role: `${size(DATA.ssd.block)} のブロックを RAM との間で DMA で運びます。CMD を書くと裏で動き、終わると割り込みます。全部で ${fmt.format(DATA.ssd.blocks)} ブロック（${size(DATA.ssd.block * DATA.ssd.blocks)}）。ホスト側は build/disk.img。` },
  mouse: { name: 'マウス', regs: 'mouse', irq: 'MOUSE', src: [SRC + 'mouse.rs'],
    role: `今の位置とボタン、それに ${DATA.queues.mouse} 個までの出来事の列（あふれると古いものから捨てる）。変わると割り込みます。ホスト側はウィンドウ。` },
  keyboard: { name: 'キーボード', regs: 'keyboard', irq: 'KEYBOARD', src: [SRC + 'keyboard.rs'],
    role: `押した・離した・文字の出来事を ${DATA.queues.keyboard} 個までためます。来ると割り込みます。ホスト側はウィンドウ。` },
  dma2d: { name: '2D DMA', regs: 'dma2d', cmds: true, src: [SRC + 'dma2d.rs'],
    role: 'CPU の代わりに、四角形を塗る・写す・角丸や影を描きます。CMD に書いた時点で最後まで描き終えます。読む元は RAM か VRAM。' },
  display: { name: '画面', regs: 'display', src: [SRC + 'display.rs', SRC + 'host_display.rs'],
    role: 'SWAP に 1 を書くと、VRAM を表示用のバッファへ写します。ウィンドウへは変わったときだけ送ります。WIDTH・HEIGHT で大きさを読めます。' },
  irq: { name: '割り込み', regs: 'irq', causes: true, src: [SRC + 'interrupt_controller.rs', SRC + 'interrupts.rs'],
    role: '飛び先は VECTOR の 1 つだけです。どの原因かは CAUSE のビットで分かり、1 を書いたビットは消えます。' },
  timer: { name: 'タイマー', regs: 'timer', irq: 'TIMER', src: [SRC + 'timer.rs'],
    role: '既定で 1 ms ごとに刻み、刻むたびに割り込みます。TIMER を読むと時刻、書くと次に割り込む時刻を決められます。' },
  automation: { name: '自動操作', regs: 'automation', irq: 'AUTOMATION', src: [SRC + 'memory_bus.rs', 'runtime/MyEmulator/src/control_stdio.rs'],
    role: '外から届いた命令コードをカーネルが RX から読み、応答を TX へ 1 バイトずつ書いて DONE で終えます。テストと MyProfiler が --control-stdio から使います。' },
  timeline: { name: 'タイムライン', regs: 'timeline', src: [SRC + 'timeline.rs'],
    role: '名前のアドレスを書くと、区間の始まり・終わりや印を、時刻と命令数つきで記録します。--timeline で記録しているときだけ働きます。' },
  cursor: { name: 'カーソル', regs: 'cursor', src: [SRC + 'host_display.rs'],
    role: '位置と形（矢印か I ビーム）。画面をウィンドウへ送るときに上へ重ねます。MyOS はマウスの割り込みから動かします。' },
};

// ---------- figure 1: the whole machine ----------
function runs(regs) {
  const out = [];
  for (const r of regs) {
    const off = r.addr - IO_BASE;
    const last = out[out.length - 1];
    if (last && off - last[1] <= 0x20) last[1] = off; else out.push([off, off]);
  }
  return out.map(([a, b]) => (a === b ? `+${hx(a)}` : `+${hx(a)}–${hx(b)}`));
}
function node(svg, id, label) {
  return el('g', { class: 'node', 'data-id': id, tabindex: 0, role: 'button', 'aria-label': `${label}の説明を出す` }, svg);
}
function simTag(p, x, y) {
  rect(p, x, y, 74, 22, 'tag-sim', 11);
  txt(p, x + 37, y + 15, 'Rust だけ', 'tag-sim-t', { 'text-anchor': 'middle' });
}
function buildMachine() {
  const svg = document.getElementById('machine');
  rect(svg, 16, 16, 236, 532, 'frame', 12);
  txt(svg, 32, 42, 'CPU', 't-title');
  const core = node(svg, 'core', 'CPU コア');
  rect(core, 32, 56, 204, 176, 'box');
  txt(core, 46, 80, 'CPU コア', 't-title');
  const regLab = txt(core, 46, 104, '', 't-sub');
  el('tspan', { class: 'kt k-data' }, regLab, 'レジスタ');
  el('tspan', {}, regLab, ' 13 本');
  txt(core, 46, 123, 'R0–R7 PC SP BP SR LR', 't-mono');
  const aluLab = txt(core, 46, 146, '', 't-sub');
  el('tspan', { class: 'kt k-alu' }, aluLab, 'ALU');
  el('tspan', {}, aluLab, '：加減算・論理・シフト');
  txt(core, 46, 168, `制御：${DATA.cpu_v.states.length} つの状態`, 't-sub');
  rect(core, 46, 186, 70, 22, 'tag-rtl', 11);
  txt(core, 81, 201, '回路あり', 'tag-rtl-t', { 'text-anchor': 'middle' });
  txt(core, 124, 201, 'cpu.v', 't-mono');
  path(svg, 'M134,232 V245', 'wire arrow');
  const mmu = node(svg, 'mmu', 'MMU');
  rect(mmu, 32, 246, 204, 118, 'box sim');
  txt(mmu, 46, 270, 'MMU', 't-title');
  txt(mmu, 46, 293, '仮想 → 物理アドレス', 't-sub');
  txt(mmu, 46, 313, `2 段の表・${DATA.page_size / 1024} KB・TLB`, 't-sub');
  simTag(mmu, 46, 328);
  const entry = node(svg, 'entry', '割り込みの入口');
  rect(entry, 32, 378, 204, 156, 'box sim');
  txt(entry, 46, 402, '割り込みの入口', 't-title');
  txt(entry, 46, 426, 'IE=1 なら次の命令の前に', 't-sub');
  txt(entry, 46, 446, 'PC と SR を積み VECTOR へ', 't-sub');
  txt(entry, 46, 466, 'IRET で元に戻る', 't-sub');
  simTag(entry, 46, 496);

  el('line', { x1: 236, y1: 300, x2: 1104, y2: 300, class: 'bus k-addr' }, svg);
  el('line', { x1: 236, y1: 310, x2: 1104, y2: 310, class: 'bus k-data' }, svg);
  const busLab = txt(svg, 262, 334, 'バス：', 't-sub');
  el('tspan', { class: 'kt k-addr' }, busLab, 'アドレス 32 本');
  el('tspan', {}, busLab, '・');
  el('tspan', { class: 'kt k-data' }, busLab, 'データ 32 本');
  const MEMS = [['ram', 290, 415, '命令・データ・ページ表'], ['rom', 572, 697, '起動するファームウェア'], ['vram', 854, 979, '描いている途中の画面']];
  for (const [id, x, stub, role] of MEMS) {
    const m = mem(id);
    el('line', { x1: stub, y1: 210, x2: stub, y2: 310, class: 'wire' }, svg);
    const g = node(svg, id, NODES[id].name);
    rect(g, x, 60, 250, 150, 'box sim');
    txt(g, x + 14, 86, NODES[id].name, 't-title');
    txt(g, x + 14, 110, `${hex(m.start)} – ${hex(m.start + m.size - 1)}`, 't-mono');
    txt(g, x + 14, 132, id === 'vram' ? `${size(m.size)}（${DATA.display[0]}×${DATA.display[1]}×4 B）` : size(m.size), 't-sub');
    txt(g, x + 14, 154, role, 't-sub');
  }
  el('line', { x1: 560, y1: 300, x2: 560, y2: 344, class: 'wire' }, svg);
  rect(svg, 290, 344, 814, 204, 'region', 10);
  const io = mem('io');
  const lab = txt(svg, 304, 532, '', 't-sub');
  el('tspan', { class: 't-name' }, lab, 'I/O レジスタ　');
  el('tspan', { class: 't-mono' }, lab, `${hex(io.start)} – ${hex(io.start + io.size - 1)}`);
  el('tspan', {}, lab, `（${size(io.size)}）。箱の中の数は、この先頭からの位置`);
  const LAYOUT = [['uart', 0, 0], ['ssd', 0, 1], ['mouse', 0, 2], ['keyboard', 0, 3], ['dma2d', 0, 4], ['display', 0, 5],
    ['irq', 1, 0], ['timer', 1, 1], ['mmu', 1, 2], ['automation', 1, 3], ['timeline', 1, 4], ['cursor', 1, 5]];
  for (const [id, row, col] of LAYOUT) {
    const x = 302 + col * 133, y = row ? 432 : 356;
    const meta = NODES[id];
    const name = id === 'mmu' ? 'MMU の設定' : meta.name;
    const g = node(svg, id, name);
    rect(g, x, y, 123, 68, 'box sim', 7);
    txt(g, x + 10, y + 22, name, 't-name');
    const rs = runs(DATA.devices[id]);
    txt(g, x + 10, y + 42, rs[0], 't-mono');
    if (rs[1]) txt(g, x + 10, y + 58, rs[1], 't-mono');
    if (meta.irq) {
      rect(g, x + 79, y + 8, 38, 18, 'irqb', 9);
      txt(g, x + 98, y + 21, `IRQ ${irqBit(meta.irq)}`, 'irqb-t', { 'text-anchor': 'middle' });
    }
  }
  path(svg, 'M500,356 V212', 'dma both');
  txt(svg, 508, 262, 'DMA', 't-small kt k-data');
  path(svg, 'M900,356 V212', 'dma both');
  txt(svg, 908, 262, 'DMA', 't-small kt k-data');
  path(svg, 'M1040,212 V354', 'dma');
  txt(svg, 1048, 262, 'SWAP', 't-small kt k-data');
  path(svg, 'M302,466 H238', 'wire arrow');
  txt(svg, 254, 458, 'IRQ', 't-small');

  const nodes = [...svg.querySelectorAll('.node')];
  const select = (id) => {
    nodes.forEach((n) => n.classList.toggle('sel', n.dataset.id === id));
    renderDetail(id);
  };
  for (const n of nodes) {
    n.addEventListener('click', () => select(n.dataset.id));
    n.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(n.dataset.id); } });
  }
  select('core');
}

function table(parent, head, rows, mono) {
  const wrap = h('div', { class: 'scroll-x' }, parent);
  const t = h('table', { class: 'data' }, wrap);
  const tr = h('tr', {}, h('thead', {}, t));
  head.forEach((c) => h('th', {}, tr, c));
  const body = h('tbody', {}, t);
  for (const r of rows) {
    const row = h('tr', {}, body);
    r.forEach((c, i) => h('td', { class: mono?.includes(i) ? 'mono' : null }, row, c));
  }
  return t;
}
function renderDetail(id) {
  const n = NODES[id];
  const box = document.getElementById('detail');
  box.replaceChildren();
  const head = h('div', { class: 'detail-head' }, box);
  h('strong', {}, head, n.name);
  h('span', { class: n.rtl ? 'badge accent' : 'badge' }, head, n.rtl ? '回路あり（cpu.v）' : 'エミュレーター（Rust）だけ');
  if (n.irq) h('span', { class: 'badge' }, head, `IRQ ${irqBit(n.irq)}`);
  h('p', {}, box, n.role);
  if (id === 'core') {
    table(box, ['レジスタ', 'cpu.v の番号', '役目'], [['R0–R7', 'r[0]–r[7]', '汎用'], ['PC', 'r[8]', '次に読む命令のアドレス'], ['SP', 'r[9]', 'スタックの先頭'],
      ['BP', 'r[10]', '関数のフレームの基準'], ['SR', 'r[11]', 'フラグ（cpu.v では Z・N・C・V・IE の順）'], ['LR', 'r[12]', 'CALL の戻り先']], [0, 1]);
    h('p', { class: 'src' }, box, `命令は ${DATA.opcodes.length} のうち ${DATA.cpu_v.opcodes.length} を回路にしてあります（ないのは ${MISSING.join('・')}）。cpu.v は ${DATA.cpu_v.lines} 行。`);
  }
  if (id === 'mmu') {
    h('p', {}, box, '仮想アドレスの [31:22] で 1 段目の表の行、[21:12] で 2 段目の表の行を選び、[11:0] はページの中の位置としてそのまま使います。');
    table(box, ['ビット', '名前', '意味（コードのコメント）'], DATA.pte_bits.map((b) => [String(b.bit), b.name, b.note]), [0, 1]);
  }
  if (id === 'entry') {
    const ol = h('ol', {}, box);
    ['デバイスは割り込みの CAUSE にビットを立てます。SYSCALL・ページフォールト・特権違反・不正な命令は、CPU 自身が立てます。',
      '次の命令を読む前に入ります。デバイスからの割り込みは SR の IE が 1 のときだけ、CPU 自身の原因は IE に関係なく入ります。',
      'ユーザーモードなら、スタックを KERNEL_SP の指すところへ切り替えます。',
      'PC と SR をスタックへ 8 バイト積み、SR の U と IE を 0 にして、VECTOR の値へ飛びます。',
      'IRET が SR と PC を戻し、ユーザーへ戻るならスタックも戻します。ユーザーモードで IN・OUT・EI・DI・IRET・WFI などを使うと特権違反です。'].forEach((s) => h('li', {}, ol, s));
  }
  if (n.causes || id === 'entry') {
    table(box, ['ビット', '原因', '立てるもの'], DATA.irq_bits.map((b) => [String(b.bit), b.name, (FROM_CPU.has(b.name) ? 'CPU：' : '') + (IRQ_JA[b.name] || b.name)]), [0, 1]);
  }
  if (n.mem) {
    const m = mem(n.mem);
    h('p', { class: 'src' }, box, `${hex(m.start)} から ${hex(m.start + m.size - 1)} まで、${size(m.size)}。`);
  }
  if (n.regs) {
    table(box, ['アドレス', '名前', 'コードのコメント'], DATA.devices[n.regs].map((r) => [hex(r.addr), r.name, r.note || '—']), [0, 1]);
  }
  if (n.cmds) {
    table(box, ['CMD', '名前', '描くもの（コードのコメント）'], DATA.dma2d_cmds.map((c) => [String(c.value), c.name, c.note]), [0, 1]);
  }
  h('p', { class: 'src' }, box, 'コード：' + n.src.join('、'));
}

// ---------- figure 2: inside the CPU ----------
const R = {};
const keep = (id, e) => { R[id] = e; return e; };
// Wires are polylines; their points are kept for the values that travel on them.
const WP = {};
const poly = (p, id, pts, cls) => { WP[id] = pts; return keep(id, path(p, 'M' + pts.map((q) => q.join(',')).join(' L'), cls)); };
const WL = {};
const wl = (w, e) => { (WL[w] ||= []).push(e); return e; };
const ORDER = [ST.FETCH, ST.EXECUTE, ST.MEM_READ_WAIT, ST.MEM_WRITE_WAIT, ST.ATOMIC_READ_WAIT, ST.ATOMIC_WRITE_WAIT, ST.HALTED];
const STATE_JA = { FETCH: '命令を読みに行く', EXECUTE: '解読して実行', MEM_READ_WAIT: '読んだ値を受ける', MEM_WRITE_WAIT: '書き終わりを待つ', ATOMIC_READ_WAIT: '不可分：読む', ATOMIC_WRITE_WAIT: '不可分：書く', HALTED: '止まっている' };
// Figure 1's CPU core box as the intro draws it (figure 1 moved down 20), and this figure's CPU frame.
const CORE = { x: 32, y: 76, w: 204, h: 176 };
const FRAME = { x: 8, y: 8, w: 916, h: 584 };
const WB_CHIPS = [['wb-imm', '即値'], ['wb-pc4', 'PC+4'], ['wb-val2', 'val2'], ['wb-old', 'old'], ['wb-mem', 'メモリ'], ['wb-alu', 'ALU']];
// Colour says what kind of value a thing is: from the instruction, an address, a value, or what the ALU made.
const KINDS = ['inst', 'addr', 'data', 'alu'];
const KIND_JA = { inst: '命令から（即値・番号）', addr: '番地（PC・アドレス）', data: '値（レジスタ・メモリ）', alu: 'ALU の結果・フラグ' };
const WB_KIND = { 'wb-imm': 'inst', 'wb-pc4': 'addr', 'wb-val2': 'data', 'wb-old': 'data', 'wb-mem': 'data', 'wb-alu': 'alu' };
const regKind = (r) => (r === 8 ? 'addr' : r === 11 ? 'alu' : 'data');
// A wire takes the colour of the first value that travels on it in a clock; these are the colours when none does.
const WIRE_KIND = {
  'w-ir': 'inst', 'w-regnum': 'inst', 'w-imm26': 'inst', 'w-imm21': 'inst', 'w-wb-imm': 'inst',
  'w-pc-out': 'addr', 'w-pc-in': 'addr', 'w-wb-pc4': 'addr', 'w-addr': 'addr', 'w-tobus': 'addr', 'w-tobus-band': 'addr',
  'w-val1': 'data', 'w-val2': 'data', 'w-bsel': 'data', 'w-wb-val2': 'data', 'w-write': 'data', 'w-wdata': 'data', 'w-rdata': 'data', 'w-rdwb': 'data',
  'w-result': 'alu', 'w-flags': 'alu', 'w-sr-pc': 'alu',
};
const NAME_KIND = { PC: 'addr', 'PC ←': 'addr', 番地: 'addr', 命令: 'inst', 番号: 'inst', 即値: 'inst', imm26: 'inst', フラグ: 'alu' };
function buildDatapath() {
  const svg = document.getElementById('dp');
  // The intro: figure 1, whose CPU core box opens into this figure.
  const intro = keep('g-intro', el('g', { class: 'intro', 'aria-hidden': 'true' }, svg));
  const copy = el('g', { transform: 'translate(0,20)' }, intro);
  for (const n of document.getElementById('machine').childNodes) copy.append(n.cloneNode(true));
  copy.querySelectorAll('[tabindex]').forEach((n) => { n.removeAttribute('tabindex'); n.removeAttribute('role'); n.removeAttribute('aria-label'); });
  copy.querySelectorAll('.node').forEach((n) => { n.classList.remove('sel'); n.classList.toggle('focus', n.dataset.id === 'core'); });
  keep('beam', el('polygon', { class: 'beam', points: '' }, svg));
  const cpu = keep('g-cpu', el('g', {}, svg));
  const tb = keep('g-tb', el('g', {}, svg));
  keep('g-movers', el('g', { class: 'movers', 'aria-hidden': 'true' }, svg));

  rect(cpu, FRAME.x, FRAME.y, FRAME.w, FRAME.h, 'frame', 12);
  txt(cpu, 22, 30, 'module cpu（cpu.v）', 't-mono', { 'font-weight': 700 });
  // the state machine
  const fsm = el('g', {}, cpu);
  const cx = {};
  ORDER.forEach((s, i) => { cx[s] = 24 + 126 * i + 58; });
  const edge = (a, b, d) => keep(`e-${a}-${b}`, path(fsm, d, 'edge'));
  const x0 = (s) => 24 + 126 * ORDER.indexOf(s);
  edge(ST.FETCH, ST.EXECUTE, `M${x0(ST.FETCH) + 116},86 H${x0(ST.EXECUTE) - 1}`);
  [[ST.MEM_READ_WAIT, 8, 50], [ST.MEM_WRITE_WAIT, 12, 42], [ST.ATOMIC_READ_WAIT, 16, 34], [ST.HALTED, 20, 24]].forEach(([s, dx, top]) => {
    edge(ST.EXECUTE, s, `M${cx[ST.EXECUTE] + dx},66 C${cx[ST.EXECUTE] + dx + 20},${top} ${cx[s] - 24},${top} ${cx[s]},65`);
  });
  edge(ST.ATOMIC_READ_WAIT, ST.ATOMIC_WRITE_WAIT, `M${x0(ST.ATOMIC_READ_WAIT) + 116},86 H${x0(ST.ATOMIC_WRITE_WAIT) - 1}`);
  [[ST.EXECUTE, 116], [ST.MEM_READ_WAIT, 119], [ST.MEM_WRITE_WAIT, 122], [ST.ATOMIC_READ_WAIT, 125], [ST.ATOMIC_WRITE_WAIT, 128]].forEach(([s, y]) => {
    edge(s, ST.FETCH, `M${cx[s]},106 V${y} H${cx[ST.FETCH]} V107`);
  });
  ORDER.forEach((s, i) => {
    const x = 24 + 126 * i;
    const p = keep(`st-${s}`, el('g', { class: 'pill' }, fsm));
    rect(p, x, 66, 116, 40, '', 8);
    txt(p, x + 58, 82, STATE[s], 'pn', { 'text-anchor': 'middle' });
    txt(p, x + 58, 99, STATE_JA[STATE[s]], 'pj', { 'text-anchor': 'middle' });
  });

  // decode: the instruction is whatever mem_rdata carries
  const B = keep('blk-ir', el('g', { class: 'tint k-inst' }, cpu));
  rect(B, 24, 150, 196, 184, 'box');
  const title = txt(B, 36, 171, '命令 = ', 't-name');
  el('tspan', { class: 't-mono', 'font-size': 12 }, title, 'mem_rdata');
  keep('ir-hex', txt(B, 36, 195, '', 't-big'));
  keep('ir-asm', txt(B, 36, 216, '', 't-val', { 'font-weight': 600 }));
  [['opcode', '[31:26]'], ['reg1', '[25:21]'], ['reg2', '[20:16]'], ['reg3', '[15:11]'], ['imm21', '[20:0]'], ['imm26', '[25:0]']].forEach(([f, bits], k) => {
    const y = 226 + 17 * k;
    const g = keep(`f-${f}`, el('g', { class: 'field' }, B));
    rect(g, 30, y, 184, 16, 'hl', 3);
    txt(g, 36, y + 12, `${f} ${bits}`, 't-mono');
    keep(`fv-${f}`, txt(g, 208, y + 12, '', 't-val', { 'text-anchor': 'end' }));
  });
  // next PC
  const E = keep('blk-pc', el('g', { class: 'tint k-addr' }, cpu));
  rect(E, 24, 346, 196, 230, 'box');
  txt(E, 36, 368, '次の PC', 't-name');
  const opt = (id, y, a, b) => {
    const o = keep(id, el('g', { class: 'opt' }, E));
    rect(o, 30, y, 184, 20, 'hl', 3);
    txt(o, 36, y + 14, a, 't-val');
    if (b) txt(o, 124, y + 14, b, 't-small');
  };
  opt('pc-plus4', 378, 'PC + 4', 'ふつう');
  opt('pc-plusimm', 400, 'PC + imm26', 'ジャンプ・CALL');
  opt('pc-cond', 422, '条件', 'SR のフラグ');
  txt(E, 36, 466, 'クロックの終わりの PC', 't-small');
  keep('pc-next', txt(E, 36, 488, '', 't-big'));
  keep('pc-why', txt(E, 36, 510, '', 't-small'));
  poly(cpu, 'w-imm26', [[120, 334], [120, 345]], 'wire arrow');
  poly(cpu, 'w-regnum', [[220, 250], [261, 250]], 'wire arrow');
  wl('w-regnum', txt(cpu, 226, 243, '番号', 't-small kt k-inst'));
  poly(cpu, 'w-pc-out', [[262, 364], [221, 364]], 'wire arrow');
  poly(cpu, 'w-pc-in', [[220, 375], [261, 375]], 'wire arrow');
  poly(cpu, 'w-sr-pc', [[262, 435], [221, 435]], 'wire arrow');
  // registers; a written register keeps its old value beside the new one, faded
  const C = keep('blk-regs', el('g', { class: 'tint k-data' }, cpu));
  rect(C, 262, 150, 206, 326, 'box');
  txt(C, 274, 171, 'レジスタ r[0..12]', 't-name');
  REG.forEach((n, i) => {
    const y = 182 + 22 * i;
    const row = keep(`reg-${i}`, el('g', { class: `row k-${regKind(i)}` }, C));
    rect(row, 266, y, 198, 22, 'bg', 3);
    txt(row, 274, y + 15, n, 'rn');
    if (n === 'SR') {
      const t = txt(row, 456, y + 15, '', '', { 'text-anchor': 'end' });
      ['Z', 'N', 'C', 'V', 'IE'].forEach((f, k) => keep(`flag-${f}`, el('tspan', { class: 'flag', dx: k ? 7 : 0 }, t, f)));
    } else {
      keep(`rg-${i}`, txt(row, 374, y + 15, '', 'ghost', { 'text-anchor': 'end' }));
      keep(`rv-${i}`, txt(row, 456, y + 15, '', 'v', { 'text-anchor': 'end' }));
    }
  });
  // ALU and its operand B choice
  poly(cpu, 'w-val1', [[468, 210], [519, 210]], 'wire arrow');
  wl('w-val1', txt(cpu, 473, 204, 'val1', 't-mono kt k-data'));
  poly(cpu, 'w-val2', [[468, 304], [495, 304]], 'wire arrow');
  wl('w-val2', txt(cpu, 468, 298, 'val2', 't-mono kt k-data'));
  keep('mux-b', el('polygon', { points: '496,290 510,298 510,334 496,342', class: 'box tint k-alu' }, cpu));
  poly(cpu, 'w-bsel', [[510, 316], [519, 316]], 'wire arrow');
  poly(cpu, 'w-imm21', [[503, 356], [503, 340]], 'wire arrow');
  const tag = keep('tag-imm21', el('g', { class: 'chip k-inst' }, cpu));
  rect(tag, 477, 356, 52, 18, '', 9);
  txt(tag, 503, 369, 'imm21', '', { 'text-anchor': 'middle' });
  const D = keep('blk-alu', el('g', { class: 'tint k-alu' }, cpu));
  el('polygon', { points: '520,176 680,226 680,300 520,350 520,282 540,263 520,244', class: 'box' }, D);
  txt(D, 600, 250, 'ALU', 't-title', { 'text-anchor': 'middle' });
  keep('alu-op', txt(D, 600, 272, '', 't-mono', { 'text-anchor': 'middle', 'font-size': 12 }));
  keep('alu-res', txt(D, 600, 292, '', 't-val', { 'text-anchor': 'middle' }));
  poly(cpu, 'w-flags', [[560, 338], [560, 435], [470, 435]], 'wire arrow');
  wl('w-flags', txt(cpu, 566, 424, 'フラグ', 't-small kt k-alu'));
  poly(cpu, 'w-result', [[680, 263], [712, 263], [712, 544], [581, 544]], 'wire arrow');
  wl('w-result', txt(cpu, 684, 256, '結果', 't-small kt k-alu'));
  // write-back: where the value written into a register comes from
  const H = keep('blk-wb', el('g', {}, cpu));
  rect(H, 262, 500, 330, 76, 'box');
  txt(H, 274, 520, '書き戻す値', 't-name');
  WB_CHIPS.forEach(([id, label], k) => {
    const c = keep(id, el('g', { class: `chip k-${WB_KIND[id]}` }, H));
    rect(c, 274 + 52 * k, 532, 46, 24, '', 6);
    txt(c, 297 + 52 * k, 548, label, '', { 'text-anchor': 'middle' });
  });
  poly(cpu, 'w-write', [[365, 500], [365, 477]], 'wire arrow');
  wl('w-write', txt(cpu, 371, 493, '書く', 't-small'));
  poly(cpu, 'w-wb-val2', [[401, 477], [401, 531]], 'wire arrow');
  poly(cpu, 'w-wb-imm', [[220, 302], [242, 302], [242, 544], [273, 544]], 'wire arrow');
  poly(cpu, 'w-wb-pc4', [[220, 566], [349, 566], [349, 557]], 'wire arrow');
  // what the CPU drives onto the bus
  keep('w-tobus-band', path(cpu, 'M470,392 H728', 'bundle'));
  poly(cpu, 'w-tobus', [[470, 392], [735, 392]], 'bundle-line');
  wl('w-tobus', txt(cpu, 578, 383, 'PC・SP・val1〜3', 't-small'));
  const F = keep('blk-bus', el('g', {}, cpu));
  rect(F, 736, 150, 172, 270, 'box');
  txt(F, 748, 171, 'バスへ出す値', 't-name');
  const brow = (id, y, ht, kind) => { const g = keep(id, el('g', { class: kind ? `brow k-${kind}` : 'brow' }, F)); rect(g, 740, y, 164, ht, 'hl', 4); return g; };
  let g = brow('bo-addr', 180, 56, 'addr');
  txt(g, 748, 194, 'mem_addr', 't-mono kt');
  keep('bv-addr', txt(g, 748, 212, '', 't-val'));
  keep('bs-addr', txt(g, 748, 229, '', 't-small'));
  g = brow('bo-wdata', 240, 56, 'data');
  txt(g, 748, 254, 'mem_wdata', 't-mono kt');
  keep('bv-wdata', txt(g, 748, 272, '', 't-val'));
  keep('bs-wdata', txt(g, 748, 289, '', 't-small'));
  g = brow('bo-wmask', 300, 20);
  txt(g, 748, 314, 'mem_wmask', 't-mono');
  keep('bv-wmask', txt(g, 896, 314, '', 't-val', { 'text-anchor': 'end' }));
  g = brow('bo-ctl', 324, 40);
  txt(g, 748, 338, 'mem_read / mem_write', 't-mono');
  keep('bv-ctl', txt(g, 748, 356, '', 't-val'));
  txt(F, 748, 388, 'アドレスと書く値は', 't-small');
  txt(F, 748, 404, 'PC・SP・val・即値から', 't-small');
  // mem_rdata comes in and goes to decode (an instruction) or to write-back (data)
  poly(cpu, 'w-rdata', [[944, 446], [724, 446]], 'wire');
  poly(cpu, 'w-ir', [[724, 446], [724, 140], [122, 140], [122, 149]], 'wire arrow');
  poly(cpu, 'w-rdwb', [[724, 446], [724, 586], [505, 586], [505, 557]], 'wire arrow');
  wl('w-rdata', el('circle', { cx: 724, cy: 446, r: 3.2, class: 'joint' }, cpu));
  wl('w-rdata', txt(cpu, 818, 439, 'mem_rdata', 't-mono'));
  wl('w-rdata', txt(cpu, 818, 463, '→ 命令・書き戻し', 't-small'));
  [207, 265, 332, 446].forEach((y) => rect(cpu, 921, y - 3, 6, 6, 'port', 1));
  // outside: the testbench's memory and UART
  const G = keep('blk-mem', el('g', {}, tb));
  rect(G, 944, 150, 168, 330, 'box sim', 10);
  txt(G, 956, 171, 'メモリと UART', 't-name');
  txt(G, 956, 188, 'テストベンチ（C++）', 't-small');
  const grow = (id, y, ht, name, addr) => { const r = keep(id, el('g', { class: 'mrow' }, G)); rect(r, 950, y, 156, ht, 'hl', 6); txt(r, 960, y + 17, name, 't-name'); txt(r, 960, y + 33, addr, 't-mono'); return r; };
  grow('g-rom', 198, 66, 'ROM（プログラム）', '0x2000_0000〜');
  keep('gv-rom', txt(G, 960, 253, '', 't-val', { 'font-size': 11 }));
  grow('g-stack', 270, 66, 'スタック', '0x7FFF_F000〜');
  keep('gv-stack', txt(G, 960, 325, '', 't-val', { 'font-size': 11 }));
  grow('g-uart', 342, 130, 'UART', '0x2400_0000');
  keep('gv-uart', txt(G, 960, 424, '', 't-uart'));
  txt(G, 960, 456, '送った文字', 't-small');
  const lg = el('g', { class: 'kinds' }, tb);
  txt(lg, 946, 506, '札と線の色', 't-small', { 'font-weight': 700 });
  KINDS.forEach((k, n) => {
    const y = 516 + 19 * n;
    rect(lg, 946, y, 24, 13, `lg-sw k-${k}`, 6.5);
    txt(lg, 977, y + 11, KIND_JA[k], 't-small');
  });
  poly(tb, 'w-addr', [[908, 207], [943, 207]], 'wire arrow');
  poly(tb, 'w-wdata', [[908, 265], [943, 265]], 'wire arrow');
  poly(tb, 'w-ctl', [[908, 332], [943, 332]], 'wire arrow');
}

// ---------- what happens in each clock, from the trace and cpu.v's case statement ----------
function decode(w) {
  w >>>= 0;
  const op = w >>> 26, imm21 = w & 0x1FFFFF, imm26 = w & 0x3FFFFFF;
  return { w, op, name: OPNAME[op] || '?', r1: (w >>> 21) & 31, r2: (w >>> 16) & 31, r3: (w >>> 11) & 31, imm21, imm26,
    sx21: imm21 & 0x100000 ? imm21 - 0x200000 : imm21, sx26: imm26 & 0x2000000 ? imm26 - 0x4000000 : imm26 };
}
const asmAt = (addr) => LISTING.find((l) => l.addr === addr)?.asm;
const INST = [];
{
  let last = null;
  TRACE.forEach((t, i) => {
    if (t.s === ST.EXECUTE) last = { ...decode(t.rdata), at: t.a, x: i };
    INST[i] = t.s === ST.FETCH ? null : last;
  });
}
const flagsOf = (sr) => Object.fromEntries(Object.entries(DATA.cpu_v.flags).map(([k, b]) => [k, (sr >>> b) & 1]));
const flagText = (sr) => { const f = flagsOf(sr); const on = ['Z', 'N', 'C', 'V', 'IE'].filter((k) => f[k]); return on.length ? on.join('・') + ' が 1' : 'すべて 0'; };
function region(a) {
  a >>>= 0;
  if (a === IO_BASE) return 'uart';
  if (a >= 0x7FFFF000) return 'stack';
  if (a >= 0x20000000 && a < 0x20010000) return 'rom';
  return null;
}
function activity(i) {
  const t = TRACE[i], d = INST[i];
  const A = { on: new Set(), read: new Set(), write: new Set(), alu: null, mem: null, src: {}, text: '', why: '' };
  const on = (...ids) => ids.forEach((x) => A.on.add(x));
  for (let k = 0; k < 13; k++) if (t.r[k] !== t.r2[k]) A.write.add(k);
  const pc4 = () => { on('w-pc-out', 'pc-plus4', 'w-pc-in'); A.read.add(8); A.write.add(8); A.why = 'PC + 4'; };
  const wb = (chip, dest) => { on(chip, 'w-write'); A.write.add(dest); };
  const z = () => A.write.add(11);
  const busRead = () => { on('w-addr', 'w-ctl', 'w-rdata'); A.mem = region(t.a); };
  const busWrite = () => { on('w-addr', 'w-wdata', 'w-ctl'); A.mem = region(t.a); };
  const send = (addrSrc, dataSrc) => { on('w-tobus', 'w-tobus-band', 'bo-addr', 'bo-ctl'); A.src.addr = addrSrc; if (dataSrc) { on('bo-wdata', 'bo-wmask'); A.src.data = dataSrc; } };
  const asm = d ? asmAt(d.at) || d.name.toLowerCase() : '';
  const v1 = t.v1 >>> 0, v2 = t.v2 >>> 0;
  if (t.s === ST.FETCH) {
    A.read.add(8); send('PC');
    A.text = `PC（${hex(t.r[8])}）を mem_addr に入れ、mem_read を 1 にする。命令は次のクロックで mem_rdata に届く。`;
    A.why = 'FETCH では変えない';
  } else if (t.s === ST.EXECUTE) {
    busRead(); on('f-opcode');
    switch (d.name) {
      case 'MOV':
        on('f-reg1', 'f-reg2', 'w-regnum'); A.read.add(d.r2); wb('wb-val2', d.r1); z();
        if (d.r1 === 8) { A.why = `mov が書いた ${rn(d.r2)} の値`; A.text = `${asm}：${rn(d.r2)}（${hex(v2)}）を PC に書く。つまり ${hex(v2)} へ飛ぶ。Z フラグも書き直す。`; }
        else { pc4(); A.text = `${asm}：${rn(d.r2)}（${hex(v2)}）をそのまま ${rn(d.r1)} へ書き、Z フラグも書き直す。PC は +4。`; }
        break;
      case 'MOVI': case 'MOVIS': case 'LUI': {
        on('f-reg1', 'f-imm21'); wb('wb-imm', d.r1); z(); pc4();
        const val = d.name === 'MOVI' ? d.imm21 : d.name === 'MOVIS' ? d.sx21 >>> 0 : (d.imm21 << 11) >>> 0;
        const how = d.name === 'LUI' ? `即値 ${hx(d.imm21)} を 11 ビット左へずらした ${hex(val)}` : `即値 ${hex(val)}`;
        A.text = `${asm}：${how} を ${rn(d.r1)} へ書き、Z フラグも書き直す。PC は +4。`;
        break;
      }
      case 'LD': case 'LDB':
        on('f-reg1', 'f-reg2', 'w-regnum'); A.read.add(d.r2); send('val2');
        A.text = `${asm}：${rn(d.r2)}（${hex(v2)}）を mem_addr に入れて読み始める。値は次のクロックに届き、${rn(d.r1)} へ入る。`;
        break;
      case 'ST': case 'STB':
        on('f-reg1', 'f-reg2', 'w-regnum'); A.read.add(d.r1); A.read.add(d.r2); send('val1', d.name === 'STB' ? 'val2 の下位 8 ビット' : 'val2');
        A.text = `${asm}：${rn(d.r1)}（${hex(v1)}）を mem_addr、${rn(d.r2)}（${hex(v2)}）を mem_wdata にして書き始める。`;
        break;
      case 'SWP':
        on('f-reg1', 'f-reg2', 'w-regnum'); A.read.add(d.r1); A.read.add(d.r2); send('val2');
        A.text = `${asm}：${rn(d.r2)}（${hex(v2)}）の指すところを読み始める。入れ替える値 ${hex(v1)}（${rn(d.r1)}）は CPU の中に覚えておく。`;
        break;
      case 'CAS':
        on('f-reg1', 'f-reg2', 'f-reg3', 'w-regnum'); [d.r1, d.r2, d.r3].forEach((r) => A.read.add(r)); send('val3');
        A.text = `${asm}：${rn(d.r3)}（${hex(t.v3)}）の指すところを読み始める。期待する値 ${hex(v1)} と置き換える値 ${hex(v2)} を覚えておく。`;
        break;
      case 'ADD': case 'SUB': case 'AND': case 'OR': case 'XOR': {
        on('f-reg1', 'f-reg2', 'w-regnum', 'w-val1', 'w-val2', 'mux-b', 'w-bsel', 'w-result', 'w-flags'); A.read.add(d.r1); A.read.add(d.r2);
        const res = { ADD: t.add, SUB: t.sub, AND: v1 & v2, OR: v1 | v2, XOR: v1 ^ v2 }[d.name] >>> 0;
        const sym = { ADD: '+', SUB: '−', AND: 'AND', OR: 'OR', XOR: 'XOR' }[d.name];
        A.alu = { op: d.name, res }; wb('wb-alu', d.r1); z(); pc4();
        A.text = `${asm}：ALU が ${rn(d.r1)}（${hex(v1)}）${sym} ${rn(d.r2)}（${hex(v2)}）= ${hex(res)} を出し、${rn(d.r1)} へ書く。${d.name === 'SUB' ? 'フラグ Z・N・C・V' : 'Z フラグ'}も書き直す。PC は +4。`;
        break;
      }
      case 'ADDIS':
        on('f-reg1', 'f-imm21', 'w-regnum', 'w-val1', 'tag-imm21', 'w-imm21', 'mux-b', 'w-bsel', 'w-result', 'w-flags'); A.read.add(d.r1);
        A.alu = { op: 'ADD（即値）', res: t.addis >>> 0 }; wb('wb-alu', d.r1); z(); pc4();
        A.text = `${asm}：ALU が ${rn(d.r1)}（${hex(v1)}）+ ${d.sx21} = ${hex(t.addis)} を出し、${rn(d.r1)} へ書く。Z フラグも書き直す。PC は +4。`;
        break;
      case 'CMP': {
        on('f-reg1', 'f-reg2', 'w-regnum', 'w-val1', 'w-val2', 'mux-b', 'w-bsel', 'w-flags'); A.read.add(d.r1); A.read.add(d.r2);
        A.alu = { op: 'SUB（比べるだけ）', res: t.sub >>> 0 }; z(); pc4();
        const f = flagsOf(t.r2[11]);
        A.text = `${asm}：ALU で ${rn(d.r1)} − ${rn(d.r2)} = ${hex(t.sub)} を計算し、結果は捨ててフラグだけ残す（Z=${f.Z} N=${f.N} C=${f.C} V=${f.V}）。PC は +4。`;
        break;
      }
      case 'SHL': case 'SHR': {
        on('f-reg1', 'w-regnum', 'w-val1', 'w-result', 'w-flags'); A.read.add(d.r1);
        const res = d.name === 'SHL' ? (v1 << 1) >>> 0 : v1 >>> 1;
        A.alu = { op: `${d.name} 1`, res }; wb('wb-alu', d.r1); z(); pc4();
        A.text = `${asm}：ALU が ${rn(d.r1)}（${hex(v1)}）を 1 ビット${d.name === 'SHL' ? '左' : '右'}へずらした ${hex(res)} を ${rn(d.r1)} へ書く。PC は +4。`;
        break;
      }
      case 'JMP':
        on('f-imm26', 'w-imm26', 'pc-plusimm', 'w-pc-out', 'w-pc-in'); A.read.add(8); A.write.add(8);
        A.why = `PC + ${d.sx26}`; A.text = `${asm}：PC + ${d.sx26} = ${hex(t.r2[8])} へ飛ぶ。`;
        break;
      case 'JZ': case 'JNZ': case 'JG': case 'JL': case 'JA': case 'JB': {
        const f = flagsOf(t.r[11]);
        const [cond, taken] = { JZ: ['Z=1', f.Z === 1], JNZ: ['Z=0', f.Z === 0], JG: ['Z=0 かつ N=V', f.Z === 0 && f.N === f.V], JL: ['N≠V', f.N !== f.V], JA: ['C=0 かつ Z=0', f.C === 0 && f.Z === 0], JB: ['C=1', f.C === 1] }[d.name];
        on('f-imm26', 'w-imm26', 'w-sr-pc', 'pc-cond', 'w-pc-out', 'w-pc-in', taken ? 'pc-plusimm' : 'pc-plus4'); A.read.add(8); A.read.add(11); A.write.add(8);
        A.why = taken ? `${cond} なので PC + ${d.sx26}` : `${cond} でないので PC + 4`;
        A.text = `${asm}：条件 ${cond} を見る（Z=${f.Z} N=${f.N} C=${f.C} V=${f.V}）。${taken ? `成り立つので PC + ${d.sx26} = ${hex(t.r2[8])} へ飛ぶ。` : '成り立たないので PC は +4。'}`;
        break;
      }
      case 'CALL':
        on('f-imm26', 'w-imm26', 'pc-plusimm', 'w-pc-out', 'w-pc-in'); A.read.add(8); A.write.add(8); wb('wb-pc4', 12);
        A.why = `PC + ${d.sx26}`; A.text = `${asm}：LR に戻り先 ${hex(t.pcn)} を書き、PC + ${d.sx26} = ${hex(t.r2[8])} へ飛ぶ。`;
        break;
      case 'PUSH':
        on('f-reg1', 'w-regnum'); A.read.add(d.r1); A.read.add(9); A.write.add(9); send('SP − 4', 'val1');
        A.text = `${asm}：SP − 4 = ${hex(t.na)} を mem_addr、${rn(d.r1)}（${hex(v1)}）を mem_wdata にして書き始める。SP も ${hex(t.r2[9])} にする。`;
        break;
      case 'POP':
        on('f-reg1'); A.read.add(9); A.write.add(9); send('SP');
        A.text = `${asm}：SP（${hex(t.r[9])}）を mem_addr にして読み始め、SP を +4 する。読んだ値は次のクロックで ${rn(d.r1)} へ入る。`;
        break;
      case 'IN':
        on('f-reg1', 'f-imm21'); send('0x2400_0000 + imm21');
        A.text = `${asm}：${hex(t.na)} を mem_addr にして I/O レジスタを読み始める。値は次のクロックで ${rn(d.r1)} へ入る。`;
        break;
      case 'OUT':
        on('f-reg1', 'f-imm21', 'w-regnum'); A.read.add(d.r1); send('0x2400_0000 + imm21', 'val1');
        A.text = `${asm}：0x2400_0000 + ${d.imm21} = ${hex(t.na)} を mem_addr、${rn(d.r1)}（${hex(v1)}）を mem_wdata にして書き始める。そこは UART の送信口。`;
        break;
      case 'EI': case 'DI':
        A.write.add(11); pc4();
        A.text = `${asm}：SR のビット ${DATA.cpu_v.flags.IE} を ${d.name === 'EI' ? 1 : 0} にする。cpu.v には割り込みの入力がないので、それだけ。PC は +4。`;
        break;
      case 'HALT':
        A.why = '止まる'; A.text = `${asm}：HALTED に入って止まる。PC は進めない。`;
        break;
      case 'CHK':
        on('f-reg1', 'f-imm21', 'w-regnum'); A.read.add(d.r1);
        if (t.ns === ST.HALTED) A.text = `${asm}：${rn(d.r1)}（${hex(v1)}）が ${d.imm21} 以上なので、r1 = 0x1BAD01、r2 = PC にして止まる。`;
        else { pc4(); A.text = `${asm}：${rn(d.r1)}（${hex(v1)}）は ${d.imm21} より小さいので、そのまま進む。PC は +4。`; }
        break;
      default:
        pc4(); A.text = `${asm}：cpu.v にない命令なので、何もせずに PC を +4。`;
    }
  } else if (t.s === ST.MEM_READ_WAIT) {
    busRead(); wb('wb-mem', d.r1); z(); pc4();
    A.text = `メモリが ${hex(t.rdata)} を返す。${rn(d.r1)} へ書いて Z フラグを更新し、PC を +4。このとき mem_rdata は読んだデータで、命令ではない。`;
  } else if (t.s === ST.MEM_WRITE_WAIT) {
    busWrite(); pc4();
    const ch = t.uart != null ? `UART が「${String.fromCharCode(t.uart)}」を送る。` : '';
    A.text = `メモリが ${hex(t.a)} に ${hex(t.wd)} を書く。${ch}PC を +4。`;
  } else if (t.s === ST.ATOMIC_READ_WAIT) {
    busRead();
    if (t.nwr) { on('bo-wdata', 'bo-wmask', 'bo-ctl'); A.src.data = '覚えておいた値'; A.text = `${hex(t.a)} の古い値 ${hex(t.rdata)} を受け取り、続けて同じところへ ${hex(t.nwd)} を書き始める。間に別の書き込みは入らない。`; }
    else { wb('wb-mem', d.r1); z(); pc4(); A.text = `古い値 ${hex(t.rdata)} が期待した値と違うので書かない。古い値を ${rn(d.r1)} へ入れ、PC を +4。`; }
  } else if (t.s === ST.ATOMIC_WRITE_WAIT) {
    busWrite(); wb('wb-old', d.r1); z(); pc4();
    A.text = `書き込みが終わる。古い値 ${hex(t.r2[d.r1])} を ${rn(d.r1)} へ書き、PC を +4。`;
  } else {
    A.why = '止まっている'; A.text = '止まっている。リセットするまで何も変わらない。';
  }
  return A;
}

// ---------- the film: the trace played clock by clock ----------
const N = TRACE.length;
const UART_UPTO = []; const STACK_UPTO = [];
{
  let out = '', stack = null;
  TRACE.forEach((t, i) => {
    if (t.uart != null) out += String.fromCharCode(t.uart);
    if (t.mw && region(t.mw[0]) === 'stack') stack = t.mw;
    UART_UPTO[i] = out; STACK_UPTO[i] = stack;
  });
}
const FIELDS = ['opcode', 'reg1', 'reg2', 'reg3', 'imm21', 'imm26'];
// Values as a reader thinks of them: small numbers in decimal, characters with their letter, addresses in hex.
const fv = (v) => { v >>>= 0; return v >= 0x20 && v <= 0x7E ? `${hx(v)} '${String.fromCharCode(v)}'` : v <= 9999 ? String(v) : hex(v); };
const fvs = (v) => ((v | 0) < 0 ? `−${-(v | 0)}` : fv(v));
const sx = (v) => (v < 0 ? `−${-v}` : `+${v}`);
const flagChip = (sr, all) => { const f = flagsOf(sr); return all ? `Z${f.Z} N${f.N} C${f.C} V${f.V}` : `Z=${f.Z}`; };
const labelAt = (addr) => LISTING.find((l) => l.addr === addr)?.label;

// Where the program is: the setup, which pass of the loop, inside print, after the loop.
const LOOP_AT = LISTING.find((l) => l.label === 'loop')?.addr;
const PRINT_AT = LISTING.find((l) => l.label === 'print')?.addr;
const AFTER_LOOP = (LISTING.find((l) => /^j\w* loop/.test(l.asm))?.addr ?? -8) + 4;
const CONTEXT = [];
{
  let pass = 0;
  TRACE.forEach((t, i) => {
    const at = t.s === ST.FETCH ? t.r[8] : INST[i]?.at;
    if (t.s === ST.FETCH && at === LOOP_AT) pass++;
    CONTEXT[i] = at == null ? '' : PRINT_AT != null && at >= PRINT_AT ? `print の中（${pass} 回目）` : LOOP_AT == null || at < LOOP_AT ? 'はじめの準備' : at < AFTER_LOOP ? `ループ ${pass} 回目` : 'ループの後';
  });
}

// ---- the formula of each instruction, its parts lit as they happen ----
function formulaOf(i) {
  const t = TRACE[i], d = INST[i];
  if (t.s === ST.FETCH) return { tokens: [['dst', 'mem_addr', 'addr'], ['', ' ← '], ['src', 'PC', 'addr']], note: `${hex(t.r[8])}（次の命令の番地）` };
  if (!d) return { tokens: [['', STATE[t.s]]], note: '' };
  const E = TRACE[d.x], n = d.name, a = rn(d.r1), b = rn(d.r2), ka = regKind(d.r1), kb = regKind(d.r2);
  const target = (E.r2[8] >>> 0);
  const where = (addr) => labelAt(addr) || hex(addr);
  const T = (...k) => k;
  switch (n) {
    case 'LUI': return { tokens: T(['dst', a, ka], ['', ' ← '], ['src', hx(d.imm21), 'inst'], ['op', ' << 11', 'inst']), note: `= ${hex(E.r2[d.r1])}` };
    case 'MOVI': case 'MOVIS': return { tokens: T(['dst', a, ka], ['', ' ← '], ['src', fv(E.r2[d.r1]), 'inst']), note: '' };
    case 'MOV': return { tokens: T(['dst', d.r1 === 8 ? 'PC' : a, ka], ['', ' ← '], ['src', b, kb]), note: `= ${fv(E.v2)}${d.r1 === 8 ? '（そこへ飛ぶ）' : ''}` };
    case 'ADD': case 'SUB': case 'AND': case 'OR': case 'XOR': {
      const sym = { ADD: '+', SUB: '−', AND: '&', OR: '|', XOR: '^' }[n];
      const res = { ADD: E.add, SUB: E.sub, AND: E.v1 & E.v2, OR: E.v1 | E.v2, XOR: E.v1 ^ E.v2 }[n];
      return { tokens: T(['dst', a, ka], ['', ' ← '], ['src', a, ka], ['op', ` ${sym} `, 'alu'], ['src', b, kb]), note: `${fv(E.v1)} ${sym} ${fv(E.v2)} = ${fv(res)}` };
    }
    case 'ADDIS': return { tokens: T(['dst', a, ka], ['', ' ← '], ['src', a, ka], ['op', ' + ', 'alu'], ['src', String(d.sx21), 'inst']), note: `${fv(E.v1)} + ${d.sx21} = ${fv(E.addis)}` };
    case 'CMP': {
      const f = flagsOf(E.r2[11]);
      return { tokens: T(['dst', 'フラグ', 'alu'], ['', ' ← '], ['src', a, ka], ['op', ' − ', 'alu'], ['src', b, kb]), note: `${fvs(E.v1)} − ${fvs(E.v2)} = ${fvs(E.sub)} → N=${f.N} Z=${f.Z}` };
    }
    case 'SHL': case 'SHR': return { tokens: T(['dst', a, ka], ['', ' ← '], ['src', a, ka], ['op', n === 'SHL' ? ' << 1' : ' >> 1', 'alu']), note: '' };
    case 'JMP': return { tokens: T(['dst', 'PC', 'addr'], ['', ' ← '], ['src', where(target), 'addr']), note: hex(target) };
    case 'JZ': case 'JNZ': case 'JG': case 'JL': case 'JA': case 'JB': {
      const cond = { JZ: 'Z=1', JNZ: 'Z=0', JG: 'Z=0 かつ N=V', JL: 'N≠V', JA: 'C=0 かつ Z=0', JB: 'C=1' }[n];
      const f = flagsOf(E.r[11]);
      const taken = target !== (E.pcn >>> 0);
      const to = (E.r[8] + d.sx26) >>> 0;
      return { tokens: T(['src', cond, 'alu'], ['', ' なら '], ['dst', 'PC', 'addr'], ['', ' ← '], ['op', where(to), 'addr']), note: `N=${f.N} V=${f.V} Z=${f.Z} → ${taken ? '飛ぶ' : '飛ばない'}` };
    }
    case 'CALL': return { tokens: T(['dst', 'lr', 'data'], ['', ' ← '], ['src', 'PC + 4', 'addr'], ['', '、'], ['dst', 'PC', 'addr'], ['', ' ← '], ['op', where(target), 'addr']), note: `lr = ${hex(E.pcn)}` };
    case 'PUSH': return { tokens: T(['dst', 'sp', 'data'], ['', ' ← '], ['op', 'sp − 4', 'addr'], ['', '、'], ['dst', '[sp]', 'ink'], ['', ' ← '], ['src', a, ka]), note: `[${hex(E.na)}] ← ${fv(E.v1)}` };
    case 'POP': { const R2 = TRACE[d.x + 1]; return { tokens: T(['dst', a, ka], ['', ' ← '], ['src', '[sp]', 'ink'], ['', '、'], ['op', 'sp ← sp + 4', 'addr']), note: R2 ? `${a} = ${fv(R2.r2[d.r1])}` : '' }; }
    case 'OUT': return { tokens: T(['dst', 'UART', 'ink'], ['', ' ← '], ['src', a, ka]), note: fv(E.v1) };
    case 'IN': return { tokens: T(['dst', a, ka], ['', ' ← '], ['src', `I/O[${d.imm21}]`, 'ink']), note: '' };
    case 'LD': case 'LDB': return { tokens: T(['dst', a, ka], ['', ' ← '], ['src', `[${b}]`, 'ink']), note: '' };
    case 'ST': case 'STB': return { tokens: T(['dst', `[${a}]`, 'ink'], ['', ' ← '], ['src', b, kb]), note: '' };
    case 'SWP': { const old = TRACE[d.x + 1]?.rdata; return { tokens: T(['dst', a, ka], ['op', ' ⇄ ', 'ink'], ['src', `[${b}]`, 'ink']), note: old != null ? `${fv(E.v1)} ⇄ ${fv(old)}` : '' }; }
    case 'EI': case 'DI': return { tokens: T(['dst', 'IE', 'alu'], ['', ' ← '], ['src', n === 'EI' ? '1' : '0', 'inst']), note: '' };
    case 'HALT': return { tokens: T(['dst', '状態', 'ink'], ['', ' ← '], ['src', 'HALTED', 'ink']), note: '止まる' };
    default: return { tokens: T(['', asmAt(d.at) || n.toLowerCase()]), note: '' };
  }
}
// Which part of the formula is happening at phase p of a clock.
function hotRole(i, p) {
  const s = TRACE[i].s;
  if (s === ST.FETCH) return p < 0.08 ? null : p < 0.62 ? 'src' : 'dst';
  if (s === ST.EXECUTE) return p < 0.44 ? null : p < 0.62 ? 'src' : p < 0.78 ? 'op' : 'dst';
  if (s === ST.HALTED) return null;
  return p < 0.48 ? 'src' : 'dst';
}

// ---- the first time an instruction is seen, its clocks are cut into steps, each with its words ----
const SEEN = new Set();
function edgeText(i) {
  const t = TRACE[i], A = plan(i).A;
  const regs = REG.filter((_, k) => k !== 11 && t.r[k] !== t.r2[k]);
  if (t.r[11] !== t.r2[11]) regs.push('SR のフラグ');
  const bus = A.src.addr ? `バスへの注文（mem_addr ← ${hex(t.na)}${A.src.data ? `、mem_wdata ← ${fv(t.nwd)}` : ''}）も決まる。` : '';
  return `クロックの終わり（↑）で、${regs.length ? `${regs.join('・')} が一度に新しい値になる（前の値は薄く残す）。` : '状態だけが進む。'}${bus}次は ${STATE[t.ns]}。`;
}
function opText(i) {
  const t = TRACE[i], d = INST[i], A = plan(i).A, n = d.name, a = rn(d.r1), b = rn(d.r2);
  const ascii = (v) => (v >= 0x20 && v <= 0x7E ? `${hx(v)} は文字「${String.fromCharCode(v)}」の番号（ASCII）。` : '');
  switch (n) {
    case 'LUI': return `LUI は即値を 11 ビット左へずらした ${hex(t.r2[d.r1])} を ${a} に書く。書き戻しでは「即値」が選ばれ、値は ${a} の入口で待つ。並んで「次の PC」が PC + 4 を作る。`;
    case 'MOVI': case 'MOVIS': return `即値 ${fv(t.r2[d.r1])} をそのまま ${a} へ送る。並んで PC + 4 を作る。`;
    case 'ADDIS': return `ALU に 2 つの値が入る：${a} の ${fv(t.v1)} と、命令に埋め込まれた即値 ${d.sx21}（マルチプレクサが val2 ではなく即値を選ぶ）。ALU の和 ${fv(t.addis)} が書き戻しを通って ${a} の入口で待つ。`;
    case 'ADD': case 'SUB': case 'AND': case 'OR': case 'XOR': {
      const res = A.alu.res;
      return `ALU に ${a} の ${fv(t.v1)} と ${b} の ${fv(t.v2)} が入り、結果 ${fv(res)} を出す。${ascii(res)}結果は書き戻しを通って ${a} の入口で待つ。`;
    }
    case 'CMP': { const f = flagsOf(t.r2[11]); return `ALU で ${a} − ${b}（${fvs(t.v1)} − ${fvs(t.v2)} = ${fvs(t.sub)}）を計算する。結果は捨てて、フラグだけを SR へ送る：N=${f.N}（負）、Z=${f.Z}、C=${f.C}、V=${f.V}。`; }
    case 'JZ': case 'JNZ': case 'JG': case 'JL': case 'JA': case 'JB': {
      const f = flagsOf(t.r[11]); const taken = (t.r2[8] >>> 0) !== (t.pcn >>> 0);
      const cond = { JZ: 'Z=1', JNZ: 'Z=0', JG: 'Z=0 かつ N=V', JL: 'N≠V（前の比べた結果が「小さい」）', JA: 'C=0 かつ Z=0', JB: 'C=1' }[n];
      return `SR のフラグ（N=${f.N} V=${f.V} Z=${f.Z}）で条件 ${cond} を確かめる。${taken ? `成り立つので、PC + ${d.sx26} = ${hex(t.r2[8])}（${labelAt(t.r2[8]) || ''}）を次の PC に選ぶ。` : '成り立たないので PC + 4 を選ぶ。'}`;
    }
    case 'CALL': return `戻り先 PC + 4 = ${hex(t.pcn)} が書き戻しの「PC+4」を通って lr へ、PC + ${d.sx26} = ${hex(t.r2[8])}（${labelAt(t.r2[8]) || ''}）が次の PC へ向かう。`;
    case 'MOV': return `${b} の ${fv(t.v2)} が書き戻しの「val2」を通って ${d.r1 === 8 ? 'PC' : a} の入口で待つ。${d.r1 === 8 ? 'PC に書くので、そこへ飛ぶ：CALL で覚えた戻り先へ帰る。' : ''}`;
    case 'OUT': return `番地 0x2400_0000 + ${d.imm21} = ${hex(t.na)}（UART の送信口）と、送る値 ${a} の ${fv(t.v1)} をバスへ出す。並んで PC はそのまま（書き終わってから +4）。`;
    case 'PUSH': return `SP − 4 = ${hex(t.na)} を番地に、${a} の ${fv(t.v1)} を書く値にしてバスへ出す。SP も ${hex(t.r2[9])} に減らす。`;
    case 'POP': return `SP の ${hex(t.r[9])} を番地にして読み出しを頼み、SP を +4 する。読んだ値は次のクロックで届く。`;
    case 'SWP': return `${b} の指す番地 ${hex(t.na)} を読み出す注文を出す。入れ替える ${a} の ${fv(t.v1)} は、CPU の中に覚えておく。`;
    case 'HALT': return '次の状態を HALTED にする。PC は進めない。';
    default: return A.text;
  }
}
function detail(i) {
  const t = TRACE[i], d = INST[i];
  const kind = t.s === ST.EXECUTE && ['MOVI', 'MOVIS', 'LUI'].includes(d.name) ? 'IMM' : d?.name;
  const key = t.s === ST.FETCH ? 'FETCH' : `${t.s}:${kind}`;
  if (SEEN.has(key)) return null;
  const firstExec = t.s === ST.EXECUTE && ![...SEEN].some((k) => k.startsWith(`${ST.EXECUTE}:`));
  SEEN.add(key);
  if (t.s === ST.FETCH) return [
    { p1: 0.64, w: 1.3, text: `CPU はまず次の命令を取りに行く。PC が指す番地 ${hex(t.r[8])} を「読みたい番地」としてバスへ出す。` },
    { p1: 1, w: 1, text: `クロックの終わり（↑）で、注文 mem_addr ← ${hex(t.na)}、mem_read ← 1 が決まる。命令は次のクロック（EXECUTE）でメモリから届く。` },
  ];
  if (t.s === ST.EXECUTE) {
    const A = plan(i).A, w = decode(t.rdata);
    const f = [];
    if (A.on.has('f-reg1')) f.push(`reg1 = ${w.r1}（${rn(w.r1)}）`);
    if (A.on.has('f-reg2')) f.push(`reg2 = ${w.r2}（${rn(w.r2)}）`);
    if (A.on.has('f-reg3')) f.push(`reg3 = ${w.r3}（${rn(w.r3)}）`);
    if (A.on.has('f-imm21')) f.push(`imm21 = ${hx(w.imm21)}`);
    if (A.on.has('f-imm26')) f.push(`imm26 = ${w.sx26}`);
    const decodeText = `命令語を区切って読む（解読）：上の 6 ビット ${hx(w.op)} は ${w.name}${f.length ? `、${f.join('、')}` : ''}。`;
    const head = firstExec ? [
      { p1: 0.17, w: 1, text: `前のクロックの注文どおり、番地 ${hex(t.a)} がメモリ（ROM）に届く。` },
      { p1: 0.42, w: 1.2, text: `ROM はその番地の 4 バイト＝命令語 ${hex(t.rdata)} を返す。命令語は mem_rdata を通って「命令」の欄に入る。` },
      { p1: 0.52, w: 1.2, text: decodeText },
    ] : [{ p1: 0.52, w: 1.3, text: `命令 ${asmAt(t.a)}（${hex(t.rdata)}）が届く。${decodeText}` }];
    return [...head, { p1: 0.82, w: 1.4, text: opText(i) }, { p1: 1, w: 1, text: edgeText(i) }];
  }
  if (t.s === ST.MEM_WRITE_WAIT) {
    const uart = t.uart != null;
    return [
      { p1: 0.4, w: 1.2, text: `番地 ${hex(t.a)} と値 ${fv(t.wd)} がメモリ側に届く。${uart ? `0x2400_0000 は UART の送信口なので、文字「${String.fromCharCode(t.uart)}」が送られる。` : `スタックの ${hex(t.a)} に書かれる。`}` },
      { p1: 1, w: 1, text: `書き終わったので PC を +4（${hex(t.r2[8])}）。次は FETCH。` },
    ];
  }
  if (t.s === ST.MEM_READ_WAIT) return [
    { p1: 0.5, w: 1.2, text: `メモリが番地 ${hex(t.a)} の値 ${fv(t.rdata)} を返す。今度の mem_rdata は命令ではなくデータなので、書き戻しの「メモリ」へ行く。` },
    { p1: 1, w: 1.2, text: `その値を ${rn(d.r1)} へ書き、PC を +4。SP は前のクロックで +4 してある。` },
  ];
  if (t.s === ST.ATOMIC_READ_WAIT) return [
    { p1: 0.5, w: 1.2, text: `メモリが番地 ${hex(t.a)} の古い値 ${fv(t.rdata)} を返す。` },
    { p1: 1, w: 1.2, text: t.nwr ? `続けて同じ番地へ ${fv(t.nwd)} を書く注文を出す。読んでから書くまでの間に、ほかの書き込みは入らない（不可分）。` : plan(i).A.text },
  ];
  if (t.s === ST.ATOMIC_WRITE_WAIT) return [
    { p1: 0.4, w: 1.1, text: `書き込み（${hex(t.a)} ← ${fv(t.wd)}）がメモリに届く。` },
    { p1: 1, w: 1.2, text: `覚えておいた古い値 ${fv(t.r2[d.r1])} を ${rn(d.r1)} へ書いて、入れ替えが終わる。PC を +4。` },
  ];
  return null;
}

// ---- time: the intro, the program, then the clocks; a clock seen in detail is several steps ----
const INTRO = 2.2;
const WEIGHT = { [ST.FETCH]: 1, [ST.EXECUTE]: 1.7, [ST.MEM_READ_WAIT]: 1.25, [ST.MEM_WRITE_WAIT]: 1.1, [ST.ATOMIC_READ_WAIT]: 1.25, [ST.ATOMIC_WRITE_WAIT]: 1.25, [ST.HALTED]: 0.6 };
const EDGE = 0.86;   // the rising edge: registers and the state take their new values
const LAND = 0.8;    // values reach the register (or the bus box) and wait there for the edge
const REST = 0.94;   // where a step of one whole clock stops
const asmOf = (i) => { const t = TRACE[i]; const at = t.s === ST.FETCH ? t.r[8] : INST[i]?.at; return at != null ? asmAt(at) : null; };
const MARKS = [];
const FIRST_MARK = [];
const pushMark = (m) => { const start = MARKS.length ? MARKS[MARKS.length - 1].end : 0; MARKS.push({ ...m, start, end: start + m.w }); };
// Built after the figure: the steps' words come from each clock's plan.
function buildMarks() {
  pushMark({ w: INTRO, intro: true, label: 'マシン全体 → CPU コアの中', short: '全体 → CPU', major: true });
  pushMark({ w: 1.4, overview: true, label: 'このプログラム', short: 'プログラム', major: true });
  TRACE.forEach((t, i) => {
    const asm = asmOf(i);
    const label = `クロック ${i + 1}・${STATE[t.s]}${asm && t.s !== ST.HALTED ? `・${asm}` : ''}`;
    const short = t.s === ST.HALTED ? 'halted' : asm || '';
    FIRST_MARK[i] = MARKS.length;
    const steps = detail(i);
    if (!steps) { pushMark({ w: WEIGHT[t.s], clock: i, p0: 0, p1: 1, label, short, major: t.s === ST.FETCH }); return; }
    let p0 = 0;
    steps.forEach((s, k) => {
      pushMark({ w: s.w, clock: i, p0, p1: s.p1, text: s.text, sub: [k + 1, steps.length], label: `${label}（くわしく ${k + 1}/${steps.length}）`, short, major: t.s === ST.FETCH && k === 0 });
      p0 = s.p1;
    });
  });
}
const markOf = (time) => {
  let lo = 0, hi = MARKS.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (MARKS[mid].start <= time) lo = mid; else hi = mid - 1; }
  return lo;
};
// A step stops a little before its end, inside it, where what it describes has happened.
const restAt = (m) => { const M = MARKS[m]; return M.intro ? M.end - 1e-6 : M.start + REST * M.w; };

// ---- what moves in one clock: values that travel on wires, and when each part lights ----
const RX = 416;                                            // where a register's value sits
const regPt = (k) => [RX, 193 + 22 * k];
const regOut = (k, y) => [regPt(k), [458, 193 + 22 * k], [458, y]];
const regIn = (k) => [[365, 193 + 22 * k], regPt(k)];
const DEC = [96, 190], DEC_IMM = [176, 302], DEC_IMM26 = [120, 319];
const NPC = { plus4: [150, 388], imm: [150, 410], cond: [150, 432], out: [104, 482], wb: [150, 560] };
const BUS = { addr: [789, 207], wdata: [789, 268] };
const MEMPT = { rom: [1028, 231], stack: [1028, 303], uart: [1028, 407] };
const WB = Object.fromEntries(WB_CHIPS.map(([id], k) => [id, [297 + 52 * k, 544]]));
const WB_OUT = [365, 507];
const ALU_A = [566, 226], ALU_B = [566, 300], ALU_OUT = [648, 263];
const smooth = (u) => u * u * (3 - 2 * u);
const PLAN = [];
function plan(i) {
  if (PLAN[i]) return PLAN[i];
  const t = TRACE[i], d = INST[i], A = activity(i);
  const P = { A, moves: [], on: new Map(), live: new Map(), readAt: new Map(), kind: new Map(), tDecode: 0, tAlu: 0, tPc: 0.5, tBus: 0, tMem: 0 };
  PLAN[i] = P;
  const light = (id, at) => { if (!R[id]) return; if (!P.on.has(id) || P.on.get(id) > at) P.on.set(id, at); };
  // A value that travels along waypoints (wire ids, points, or {id, pt}: a part that lights when it arrives),
  // then waits at the end until `hold`.
  const move = (name, value, way, t0, t1, hold, kind = NAME_KIND[name] || 'data') => {
    const pts = [], marks = [];
    const add = (p) => { const q = pts[pts.length - 1]; if (!q || q[0] !== p[0] || q[1] !== p[1]) pts.push(p); };
    for (const w of way) {
      if (typeof w === 'string') { marks.push({ wire: w, from: pts.length ? pts.length - 1 : 0 }); WP[w].forEach(add); marks[marks.length - 1].to = pts.length - 1; }
      else if (Array.isArray(w)) add(w);
      else { add(w.pt); marks.push({ part: w.id, at: pts.length - 1 }); }
    }
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const L = cum[cum.length - 1] || 1;
    const when = (s) => { let lo = 0, hi = 1; for (let n = 0; n < 24; n++) { const mid = (lo + hi) / 2; if (smooth(mid) * L < s) lo = mid; else hi = mid; } return t0 + (t1 - t0) * hi; };
    for (const m of marks) {
      if (m.wire) {
        const a = when(cum[m.from]), b = when(cum[m.to]);
        light(m.wire, a);
        if (!P.kind.has(m.wire)) P.kind.set(m.wire, kind);
        if (!P.live.has(m.wire)) P.live.set(m.wire, []);
        P.live.get(m.wire).push([a, b]);
        if (m.wire === 'w-tobus') { light('w-tobus-band', a); if (!P.kind.has('w-tobus-band')) P.kind.set('w-tobus-band', kind); }
      } else light(m.part, when(cum[m.at]));
    }
    P.moves.push({ name, value, kind, pts, cum, L, t0, t1, hold: hold ?? t1 });
  };
  const read = (k, at) => { if (!P.readAt.has(k) || P.readAt.get(k) > at) P.readAt.set(k, at); };
  const mem = region(t.a) || 'rom', memPt = MEMPT[mem];
  const toMemory = (t0, t1) => {
    move('番地', hex(t.a), [BUS.addr, [908, 207], 'w-addr', { id: `g-${mem}`, pt: memPt }], t0, t1);
    light('w-ctl', t0);
    if (t.wr) move('書く値', fv(t.wd), [BUS.wdata, [908, 265], 'w-wdata', [1028, 265], memPt], t0 + 0.04, t1 + 0.04);
    P.tMem = t1 + (t.wr ? 0.04 : 0);
  };
  const fromMemory = (name, rest, t0, t1) => move(name, name === '命令' ? hex(t.rdata) : fv(t.rdata), [memPt, [1028, 446], 'w-rdata', ...rest], t0, t1);
  const writeBack = (value, from, chip, dest, t0) => move(`${dest === 8 ? 'PC' : rn(dest)} ←`, value, [...from, { id: chip, pt: WB[chip] }, WB_OUT, 'w-write', ...regIn(dest)], t0, LAND, EDGE, WB_KIND[chip]);
  const pc4 = (outAt, inAt) => {
    read(8, outAt);
    move('PC', hex(t.r[8]), [regPt(8), [300, 364], 'w-pc-out', { id: 'pc-plus4', pt: NPC.plus4 }], outAt, outAt + 0.13);
    move('PC ←', hex(t.r2[8]), [NPC.out, [220, 375], 'w-pc-in', [300, 369], regPt(8)], inAt, LAND, EDGE);
    P.tPc = inAt;
  };
  // values onto the bus box; they wait there until the edge makes them the next access
  const toBus = (srcReg, name, value, row, t0, t1) => {
    const start = srcReg == null ? [[446, 392]] : regOut(srcReg, 392);
    if (srcReg != null) read(srcReg, t0);
    move(name, value, [...start, 'w-tobus', { id: row, pt: row === 'bo-addr' ? BUS.addr : BUS.wdata }], t0, t1, EDGE);
  };
  const SRC = { PC: 8, val1: d?.r1, val2: d?.r2, val3: d?.r3, 'SP − 4': 9, SP: 9 };

  if (t.s === ST.FETCH) {
    toBus(8, 'PC', hex(t.na), 'bo-addr', 0.12, 0.6);
    P.tBus = 0.6;
  } else if (t.s === ST.EXECUTE) {
    toMemory(0.02, 0.14);
    fromMemory('命令', ['w-ir', DEC], 0.15, 0.4);
    P.tDecode = 0.4;
    for (const f of FIELDS) if (A.on.has(`f-${f}`)) light(`f-${f}`, 0.42);
    const nums = [['reg1', d.r1], ['reg2', d.r2], ['reg3', d.r3]].filter(([f]) => A.on.has(`f-${f}`)).map(([, r]) => rn(r));
    if (A.on.has('w-regnum') && nums.length) move('番号', nums.join('・'), [[200, 250], 'w-regnum', [300, 250]], 0.42, 0.5);
    const n = d.name;
    // operands into the ALU
    if (A.on.has('w-val1')) { read(d.r1, 0.52); move(rn(d.r1), fv(t.v1), [...regOut(d.r1, 210), 'w-val1', ALU_A], 0.52, 0.64); }
    if (A.on.has('w-val2')) { read(d.r2, 0.52); move(rn(d.r2), fv(t.v2), [...regOut(d.r2, 304), 'w-val2', { id: 'mux-b', pt: [503, 316] }, 'w-bsel', ALU_B], 0.52, 0.65); }
    if (A.on.has('w-imm21')) move('即値', sx(d.sx21), [{ id: 'tag-imm21', pt: [503, 366] }, 'w-imm21', { id: 'mux-b', pt: [503, 316] }, 'w-bsel', ALU_B], 0.52, 0.65);
    P.tAlu = 0.66;
    if (A.on.has('w-flags')) move('フラグ', flagChip(t.r2[11], n === 'SUB' || n === 'CMP'), [ALU_OUT, [560, 330], 'w-flags', regPt(11)], 0.66, LAND, EDGE);
    if (A.on.has('w-result')) writeBack(fv(A.alu.res), [ALU_OUT, 'w-result'], 'wb-alu', d.r1, 0.66);
    // values written without the ALU
    if (n === 'MOVI' || n === 'MOVIS' || n === 'LUI') writeBack(fv(t.r2[d.r1]), [DEC_IMM, 'w-wb-imm'], 'wb-imm', d.r1, 0.52);
    if (n === 'MOV') { read(d.r2, 0.52); writeBack(fv(t.v2), [regPt(d.r2), [401, 193 + 22 * d.r2], 'w-wb-val2'], 'wb-val2', d.r1, 0.52); }
    if (n === 'CALL') writeBack(hex(t.pcn), [NPC.wb, 'w-wb-pc4'], 'wb-pc4', 12, 0.56);
    // the next PC
    if (A.on.has('w-imm26')) move('imm26', sx(d.sx26), [DEC_IMM26, 'w-imm26', A.on.has('pc-plusimm') ? { id: 'pc-plusimm', pt: NPC.imm } : NPC.imm], 0.44, 0.56);
    if (A.on.has('w-sr-pc')) { read(11, 0.52); move('フラグ', flagChip(t.r[11], true), [regPt(11), [300, 435], 'w-sr-pc', { id: 'pc-cond', pt: NPC.cond }], 0.52, 0.64); }
    if (A.on.has('w-pc-in')) {
      read(8, 0.52);
      const imm = A.on.has('pc-plusimm');
      move('PC', hex(t.r[8]), [regPt(8), [300, 364], 'w-pc-out', { id: imm ? 'pc-plusimm' : 'pc-plus4', pt: imm ? NPC.imm : NPC.plus4 }], 0.52, 0.64);
      move('PC ←', hex(t.r2[8]), [NPC.out, [220, 375], 'w-pc-in', [300, 369], regPt(8)], 0.7, LAND, EDGE);
    }
    P.tPc = 0.7;
    // the next memory access
    if (A.src.addr) {
      const src = A.src.addr in SRC ? SRC[A.src.addr] : null;
      toBus(src, '番地', hex(t.na), 'bo-addr', 0.58, 0.78);
      if (A.src.data) toBus(n === 'STB' || n === 'ST' ? d.r2 : d.r1, '書く値', fv(t.nwd), 'bo-wdata', 0.62, 0.8);
      P.tBus = 0.78;
    }
  } else if (t.s === ST.MEM_READ_WAIT) {
    toMemory(0.02, 0.2);
    fromMemory('データ', ['w-rdwb', { id: 'wb-mem', pt: WB['wb-mem'] }], 0.22, 0.48);
    writeBack(fv(t.r2[d.r1]), [], 'wb-mem', d.r1, 0.52);
    pc4(0.3, 0.66);
  } else if (t.s === ST.MEM_WRITE_WAIT) {
    toMemory(0.02, 0.3);
    pc4(0.42, 0.66);
  } else if (t.s === ST.ATOMIC_READ_WAIT) {
    toMemory(0.02, 0.2);
    if (t.nwr) {
      fromMemory('古い値', [], 0.22, 0.48);
      toBus(null, '書く値', fv(t.nwd), 'bo-wdata', 0.52, 0.78);
      light('bo-wmask', 0.78);
      P.tBus = 0.78;
    } else {
      fromMemory('データ', ['w-rdwb', { id: 'wb-mem', pt: WB['wb-mem'] }], 0.22, 0.48);
      writeBack(fv(t.r2[d.r1]), [], 'wb-mem', d.r1, 0.52);
      pc4(0.3, 0.66);
    }
  } else if (t.s === ST.ATOMIC_WRITE_WAIT) {
    toMemory(0.02, 0.3);
    writeBack(fv(t.r2[d.r1]), [], 'wb-old', d.r1, 0.42);
    pc4(0.42, 0.66);
  }
  if (P.tBus) { light('bo-ctl', P.tBus); if (A.on.has('bo-wmask')) light('bo-wmask', P.tBus); }
  if (t.ns !== t.s) light(`e-${t.s}-${t.ns}`, 0.72);
  for (const k of A.read) read(k, 0.45);
  for (const id of A.on) if (!P.on.has(id)) light(id, 0);
  return P;
}

// ---- the spotlight: what a clock does not use fades ----
const BLOCKS = ['blk-ir', 'blk-pc', 'blk-regs', 'blk-alu', 'blk-wb', 'blk-bus', 'blk-mem', 'mux-b', 'tag-imm21'];
const PARENT = [['f-', 'blk-ir'], ['ir-', 'blk-ir'], ['pc-', 'blk-pc'], ['reg-', 'blk-regs'], ['alu-', 'blk-alu'], ['wb-', 'blk-wb'], ['bo-', 'blk-bus'], ['g-', 'blk-mem']];
function spotlight(i, on) {
  const P = plan(i);
  const used = new Set(P.on.keys());
  for (const id of used) for (const [pre, blk] of PARENT) if (id.startsWith(pre)) used.add(blk);
  if (P.readAt.size || P.A.write.size) used.add('blk-regs');
  if (P.A.alu) used.add('blk-alu');
  if (P.tBus || TRACE[i].rd || TRACE[i].wr) used.add('blk-bus');
  const fade = (e, f) => { if (!e) return; setCls(e, 'spot', true); setCls(e, 'faded', f); };
  for (const b of BLOCKS) fade(R[b], on && !used.has(b));
  for (const w of Object.keys(R)) if (w.startsWith('w-')) { fade(R[w], on && !used.has(w)); (WL[w] || []).forEach((l) => fade(l, on && !used.has(w))); }
  for (let k = 0; k < 13; k++) { setCls(R[`reg-${k}`], 'spot', true); setCls(R[`reg-${k}`], 'quiet', on && !P.readAt.has(k) && !P.A.write.has(k)); }
}

// ---- drawing ----
const MOVERS = [];
function mover(k) {
  if (!MOVERS[k]) {
    const g = el('g', { class: 'mv' }, R['g-movers']);
    const r = el('rect', { x: 0, y: 0, height: 20, rx: 10 }, g);
    const t = el('text', { x: 8, y: 14 }, g);
    MOVERS[k] = { g, r, n: el('tspan', { class: 'mn' }, t), v: el('tspan', { class: 'mval', dx: 4 }, t), key: null, w: 0 };
  }
  return MOVERS[k];
}
const textW = (s, ascii, wide) => [...s].reduce((a, c) => a + (c.charCodeAt(0) > 0x2000 ? wide : ascii), 0);
const setCls = (e, c, on) => { if (e && e.classList.contains(c) !== on) e.classList.toggle(c, on); };
const setText = (e, s) => { if (e && e.textContent !== s) e.textContent = s; };
const setAttr = (e, a, v) => { if (e && e.getAttribute(a) !== v) e.setAttribute(a, v); };
let shownKey = null, introOn = null, lastDrawn = { i: -1, p: 0 };
function enterClock(i, overview) {
  for (const e of Object.values(R)) e.classList?.remove('on', 'live', 'cur', 'next', 'was', 'read', 'write', 'dim');
  const P = plan(i);
  for (const id of Object.keys(R)) if (id.startsWith('w-')) { const k = P.kind.get(id) || WIRE_KIND[id]; for (const c of KINDS) setCls(R[id], `k-${c}`, c === k); }
  spotlight(i, !overview);
  shownKey = `${i}${overview ? 'o' : ''}`;
}
function drawClock(i, p, overview) {
  const P = plan(i), t = TRACE[i], A = P.A;
  if (shownKey !== `${i}${overview ? 'o' : ''}`) enterClock(i, overview);
  lastDrawn = { i, p, overview };
  for (const [id, at] of P.on) setCls(R[id], 'on', p >= at);
  for (const [id, spans] of P.live) setCls(R[id], 'live', spans.some(([a, b]) => p >= a && p <= b));
  const after = p >= EDGE;
  // the state machine: the current state, the next one, and the one just left
  for (const s of ORDER) {
    setCls(R[`st-${s}`], 'cur', s === (after ? t.ns : t.s));
    setCls(R[`st-${s}`], 'next', !after && t.ns !== t.s && s === t.ns && p >= 0.5);
    setCls(R[`st-${s}`], 'was', after && t.ns !== t.s && s === t.s);
  }
  // registers: old values until the edge, then the new ones with the old beside them
  for (let k = 0; k < 13; k++) {
    const row = R[`reg-${k}`];
    setCls(row, 'read', P.readAt.has(k) && p >= P.readAt.get(k) && !after);
    setCls(row, 'write', A.write.has(k) && after);
    if (k === 11) continue;
    setText(R[`rv-${k}`], hex(after ? t.r2[k] : t.r[k]));
    setText(R[`rg-${k}`], after && t.r[k] !== t.r2[k] ? hex(t.r[k]) : '');
  }
  const fl = flagsOf(after ? t.r2[11] : t.r[11]);
  for (const f of ['Z', 'N', 'C', 'V', 'IE']) setCls(R[`flag-${f}`], 'lit', !!fl[f]);
  // decode: in EXECUTE the instruction shows once it has arrived
  const live = t.s === ST.EXECUTE, data = t.s === ST.MEM_READ_WAIT || t.s === ST.ATOMIC_READ_WAIT;
  const arrived = !live || p >= P.tDecode;
  const w = decode(t.rdata);
  setText(R['ir-hex'], arrived ? hex(t.rdata) : '…');
  setText(R['ir-asm'], live ? (arrived ? asmAt(t.a) || w.name.toLowerCase() : '届くのを待つ') : data ? 'データ（命令ではない）' : '（前の値のまま）');
  const fv2 = { opcode: OPNAME[w.op] ? `${hx(w.op)} ${w.name}` : hx(w.op), reg1: String(w.r1), reg2: String(w.r2), reg3: String(w.r3), imm21: hx(w.imm21), imm26: String(w.sx26) };
  for (const [f, v] of Object.entries(fv2)) { setText(R[`fv-${f}`], arrived ? v : ''); setCls(R[`f-${f}`], 'dim', !live || (!overview && arrived && !A.on.has(`f-${f}`))); }
  setCls(R['ir-hex'], 'dim', !live && !data);
  setCls(R['ir-asm'], 'dim', !live && !data);
  // the ALU and the next PC
  setText(R['alu-op'], A.alu ? A.alu.op : '使わない');
  setText(R['alu-res'], A.alu && p >= P.tAlu ? hex(A.alu.res) : '');
  setCls(R['blk-alu'], 'dim', !A.alu && overview);
  setText(R['pc-next'], p >= P.tPc ? hex(t.r2[8]) : '');
  setText(R['pc-why'], p >= P.tPc ? A.why : '');
  // the bus box: this clock's values until the edge, then the next access
  const next = (src, v) => (src ? `次：${hex(v)} ← ${src}` : '');
  const told = P.tBus && p >= P.tBus;
  setText(R['bv-addr'], hex(after ? t.na : t.a));
  setText(R['bs-addr'], after ? '' : told && A.src.addr ? next(A.src.addr, t.na) : t.rd ? '読み出し中' : t.wr ? '書き込み中' : '');
  setText(R['bv-wdata'], hex(after ? t.nwd : t.wd));
  setText(R['bs-wdata'], after ? '' : told && A.src.data ? next(A.src.data, t.nwd) : t.wr ? '書き込み中' : '');
  setText(R['bv-wmask'], '0b' + ((after ? t.nwm : t.wm) >>> 0).toString(2).padStart(4, '0'));
  setText(R['bv-ctl'], after ? `${t.nrd} / ${t.nwr}` : `${t.rd} / ${t.wr}` + (told && (t.nrd !== t.rd || t.nwr !== t.wr) ? ` → ${t.nrd} / ${t.nwr}` : ''));
  // memory and UART: what they answered or got, once the access has arrived
  const reached = P.tMem && p >= P.tMem;
  setText(R['gv-rom'], A.mem === 'rom' && t.rd && reached ? `→ ${hex(t.rdata)}` : '');
  const sw = reached || !t.mw ? STACK_UPTO[i] : STACK_UPTO[i - 1];
  setText(R['gv-stack'], A.mem === 'stack' && t.rd && reached ? `${hex(t.a).slice(-4)} → ${hex(t.rdata)}` : sw ? `${hex(sw[0]).slice(-4)}: ${hex(sw[1])}` : '（空）');
  setText(R['gv-uart'], (t.uart != null && !reached ? UART_UPTO[i - 1] : UART_UPTO[i]) || ' ');
  // the values on their way, each with what it is
  let k = 0;
  for (const m of P.moves) {
    if (p < m.t0 || p > m.hold + 0.03) continue;
    const u = Math.min(1, (p - m.t0) / (m.t1 - m.t0));
    const s = smooth(u) * m.L;
    let j = 1;
    while (j < m.pts.length - 1 && m.cum[j] < s) j++;
    const a = m.pts[j - 1], b = m.pts[j], seg = m.cum[j] - m.cum[j - 1] || 1, f = Math.min(1, Math.max(0, (s - m.cum[j - 1]) / seg));
    const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
    const v = mover(k++);
    const key = `${m.name}|${m.value}|${m.kind}`;
    if (v.key !== key) {
      v.key = key;
      v.g.setAttribute('class', `mv k-${m.kind}`);
      v.n.textContent = m.name;
      v.v.textContent = m.value;
      v.w = Math.round(8 + textW(m.name, 6.4, 11) + 4 + textW(m.value, 7, 11.5) + 8);
      v.r.setAttribute('width', v.w);
    }
    setAttr(v.g, 'transform', `translate(${(x - v.w / 2).toFixed(1)},${(y - 10).toFixed(1)})`);
    const op = Math.min(1, u / 0.08, p > m.hold ? 1 - (p - m.hold) / 0.03 : 1);
    v.g.style.opacity = op.toFixed(2);
    v.g.style.display = '';
  }
  for (; k < MOVERS.length; k++) MOVERS[k].g.style.display = 'none';
  formulaHot(overview ? null : hotRole(i, p));
}
// The intro: figure 1's CPU core box opens, and this figure grows out of it.
const S0 = Math.min(CORE.w / FRAME.w, CORE.h / FRAME.h) * 0.94;
const C0 = [CORE.x + CORE.w / 2, CORE.y + CORE.h / 2], C1 = [FRAME.x + FRAME.w / 2, FRAME.y + FRAME.h / 2];
const ramp = (a, b, q) => Math.max(0, Math.min(1, (q - a) / (b - a)));
function hull(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (const p of pts.slice().reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
const corners = (r) => [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
function drawIntro(q) {
  const e = smooth(ramp(0.06, 0.86, q));
  const s = Math.exp(Math.log(S0) * (1 - e));
  const cx = C0[0] + (C1[0] - C0[0]) * e, cy = C0[1] + (C1[1] - C0[1]) * e;
  setAttr(R['g-cpu'], 'transform', `translate(${cx.toFixed(2)},${cy.toFixed(2)}) scale(${s.toFixed(4)}) translate(${-C1[0]},${-C1[1]})`);
  R['g-cpu'].style.opacity = ramp(0.02, 0.2, q).toFixed(3);
  R['g-intro'].style.display = 'inline';
  R['g-intro'].style.opacity = (1 - ramp(0.32, 0.74, q)).toFixed(3);
  R['g-tb'].style.opacity = ramp(0.8, 0.98, q).toFixed(3);
  const f = { x: cx - (FRAME.w / 2) * s, y: cy - (FRAME.h / 2) * s, w: FRAME.w * s, h: FRAME.h * s };
  setAttr(R.beam, 'points', hull([...corners(CORE), ...corners(f)]).map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' '));
  R.beam.style.opacity = (q < 0.03 ? 0 : 1 - ramp(0.72, 0.96, q)).toFixed(3);
  R['g-movers'].style.display = 'none';
  introOn = true;
}
function leaveIntro() {
  if (introOn === false) return;
  R['g-cpu'].removeAttribute('transform');
  R['g-cpu'].style.opacity = '';
  R['g-intro'].style.display = 'none';
  R['g-tb'].style.opacity = '';
  R.beam.style.opacity = '0';
  R['g-movers'].style.display = '';
  introOn = false;
}
function render(time) {
  const M = MARKS[markOf(time)];
  if (M.intro) { drawClock(0, 0, true); drawIntro(time / INTRO); return; }
  leaveIntro();
  if (M.overview) { drawClock(0, 0, true); return; }
  drawClock(M.clock, M.p0 + ((time - M.start) / (M.end - M.start)) * (M.p1 - M.p0));
}
// ---- the words under the figure: the formula, where we are, and what happens ----
let FORMULA = [];
function formulaHot(role) { for (const [e, r] of FORMULA) setCls(e, 'hot', r === role); }
function setFormula(f) {
  const box = document.getElementById('formula');
  box.replaceChildren();
  FORMULA = [];
  for (const [role, text, kind] of f.tokens) { const e = h('span', { class: `f-tok${role ? ` f-${role}` : ''}${kind ? ` k-${kind}` : ''}` }, box, text); if (role) FORMULA.push([e, role]); }
  if (f.note) h('span', { class: 'note' }, box, f.note);
}
function caption(m) {
  const M = MARKS[m];
  const head = document.getElementById('now-head'), text = document.getElementById('now-text'), clock = document.getElementById('clock');
  head.replaceChildren();
  clock.replaceChildren();
  if (M.intro || M.overview) {
    document.querySelectorAll('#prog tr').forEach((tr) => tr.classList.remove('cur'));
    if (M.intro) {
      setFormula({ tokens: [['', 'マシン全体 → CPU コア（cpu.v）']], note: '' });
      h('span', { class: 'badge accent' }, head, 'はじめ');
      text.textContent = 'マシン全体の図で、回路（cpu.v）があるのは CPU コアの箱だけです。その箱を開いた中がこの図です。外のメモリと UART は、テストベンチ（C++）が代わりに答えます。';
      clock.append('はじめ：マシン全体');
    } else {
      setFormula({ tokens: [['', 'r1', 'data'], ['', ' = 1, 2, 3 について：'], ['', 'UART', 'ink'], ['', ' ← '], ['', "'0'", 'inst'], ['', ' + ', 'alu'], ['', 'r1', 'data']], note: '→ 画面に「123」' });
      h('span', { class: 'badge accent' }, head, 'このプログラム');
      text.textContent = `動かすのは ${LISTING.length} 命令のプログラムです（下の表）。r1 を 1・2・3 と増やしながら、そのたびに print で文字 '0' + r1 を UART へ送ります。最後にスタックの命令（push・swp・pop）を試して止まります。初めて出てくる命令は小さな段に分けて説明し、同じ命令の 2 回目からは 1 クロックずつ進みます。`;
      clock.append('はじめ：プログラム');
    }
    return;
  }
  const i = M.clock, t = TRACE[i];
  setFormula(formulaOf(i));
  h('span', { class: 'badge ink mono' }, head, STATE[t.s]);
  h('span', {}, head, STATE_JA[STATE[t.s]]);
  if (CONTEXT[i]) h('span', { class: 'badge' }, head, CONTEXT[i]);
  if (M.sub) h('span', { class: 'badge accent' }, head, `くわしく ${M.sub[0]}/${M.sub[1]}`);
  text.textContent = M.text || plan(i).A.text;
  clock.append('クロック ');
  h('b', {}, clock, String(i + 1));
  clock.append(` / ${N}・`);
  h('b', {}, clock, STATE[t.s]);
  const at = t.s === ST.FETCH ? t.r[8] : INST[i]?.at;
  document.querySelectorAll('#prog tr').forEach((tr) => tr.classList.toggle('cur', Number(tr.dataset.addr) === at));
  if (lastDrawn.i === i) formulaHot(lastDrawn.overview ? null : hotRole(i, lastDrawn.p));
}
let film = null;
function buildFilm() {
  document.getElementById('n-cycles').textContent = String(N);
  buildMarks();
  buildListing();
  film = createFilm({
    marks: MARKS, restAt, render, onMark: caption,
    section: document.getElementById('film'), stage: document.getElementById('cpu-fig'), rail: document.getElementById('rail'),
    slider: document.getElementById('slider'), speed: document.getElementById('speed'),
    controls: { first: document.getElementById('b-first'), prev: document.getElementById('b-prev'), next: document.getElementById('b-next'), play: document.getElementById('b-play') },
    pxPerUnit: 110,
  });
  if (location.hash === '#debug') Object.assign(window, { __film: film, __marks: MARKS, __restAt: restAt });
}
function buildListing() {
  const body = document.getElementById('prog');
  for (const l of LISTING) {
    const tr = h('tr', { 'data-addr': l.addr, tabindex: 0 }, body);
    h('td', { class: 'mono' }, tr, hex(l.addr));
    h('td', { class: 'mono' }, tr, l.label ? `${l.label}:` : '');
    h('td', { class: 'mono' }, tr, l.asm);
    h('td', { class: 'note' }, tr, l.note);
    const jump = () => {
      const hits = TRACE.map((t, i) => (t.s === ST.EXECUTE && t.a === l.addr ? i : -1)).filter((i) => i >= 0);
      if (!hits.length) return;
      const now = MARKS[film.markAt(film.time)].clock ?? -1;
      film.go(FIRST_MARK[hits.find((i) => i > now) ?? hits[0]]);
    };
    tr.addEventListener('click', jump);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') jump(); });
  }
}

// ---------- what is a circuit so far ----------
const ICON = {
  neg: '<svg class="ic neg" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.5 6.5l7 7M13.5 6.5l-7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  warn: '<svg class="ic warn" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5l8 14.5H2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M10 8v4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="10" cy="14.8" r="1" fill="currentColor"/></svg>',
  pos: '<svg class="ic pos" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6 10.3l2.7 2.7L14 7.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  info: '<svg class="ic info" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="10" cy="6.2" r="1" fill="currentColor"/></svg>',
};
function buildStatus() {
  const ul = document.getElementById('status');
  const item = (kind, title, text, extra) => {
    const li = h('li', {}, ul);
    li.insertAdjacentHTML('beforeend', ICON[kind]);
    const div = h('div', {}, li);
    h('strong', {}, div, title);
    h('p', {}, div, text);
    if (extra) extra(div);
  };
  const JA_MISSING = { IRET: 'IRET（割り込みから戻る）', WFI: 'WFI（割り込みを待つ）', SYSCALL: 'SYSCALL（OS を呼ぶ）' };
  item('pos', `状態機械と ${DATA.cpu_v.opcodes.length} の命令`, `命令表の ${DATA.opcodes.length} のうち ${DATA.cpu_v.opcodes.length} を回路にしてあり、上のとおり Verilator で動きます。`);
  item('warn', `ない命令：${MISSING.join('・')}`, `${MISSING.map((m) => JA_MISSING[m] || m).join('・')}。どれも割り込みと OS のための命令です。`);
  item('neg', '割り込み', 'CPU に割り込みの入力がありません。EI・DI は SR のビットを変えるだけです。');
  item('neg', 'MMU とユーザーモード', 'アドレスは変換されず、ページの許可も特権も確かめません。');
  item('neg', 'デバイス', 'メモリも UART もテストベンチの C++ の中にあります。SSD・2D DMA・画面などには回路がありません。');
  item('warn', 'SR のフラグの位置', '仕様・エミュレーターと違います。条件ジャンプは cpu.v の中で辻褄が合うのでふつうのプログラムは動きますが、SR を読み書きするコードでは食い違います。', (div) => {
    const emu = Object.fromEntries(DATA.sr_bits.map((b) => [b.name, b.bit]));
    const cols = [['IE', 'IE', 'IE'], ['C', 'CARRY', 'C'], ['Z', 'ZERO', 'Z'], ['N', 'SIGN', 'N'], ['V', 'OVERFLOW', 'V'], ['U', 'USER', null]];
    const wrap = h('div', { class: 'scroll-x' }, div);
    const t = h('table', { class: 'data' }, wrap);
    const hr = h('tr', {}, h('thead', {}, t));
    h('th', {}, hr, 'ビットの位置');
    cols.forEach(([c]) => h('th', {}, hr, c));
    const body = h('tbody', {}, t);
    const r1 = h('tr', {}, body); h('td', {}, r1, '仕様・エミュレーター'); cols.forEach(([, e]) => h('td', { class: 'mono' }, r1, String(emu[e])));
    const r2 = h('tr', {}, body); h('td', {}, r2, 'cpu.v'); cols.forEach(([, , v]) => h('td', { class: 'mono' }, r2, v && DATA.cpu_v.flags[v] != null ? String(DATA.cpu_v.flags[v]) : 'なし'));
  });
  const y = DATA.yosys;
  const ffs = Object.entries(y.gates.kinds).filter(([k]) => k.includes('DFF')).reduce((a, [, n]) => a + n, 0);
  const gates = y.gates.total - ffs;
  item('info', '自動で回路図にすると', `Yosys で数えると、部品 ${fmt.format(y.rtl.total)} 個（うちマルチプレクサ ${fmt.format(y.rtl.kinds.$mux)}、レジスタへの書き込み口 ${fmt.format(y.rtl.kinds.$memwr_v2)}）、ゲートにすると約 ${fmt.format(Math.round(gates / 100) * 100)} 個とフリップフロップ約 ${fmt.format(Math.round(ffs / 100) * 100)} 個です。CPU 全体が 1 つの always ブロックなので、そのまま描くと線の塊になります。モジュールに分ければ、モジュールごとの図にできます。`);
}

buildMachine();
buildDatapath();
buildStatus();
buildFilm();
})();
