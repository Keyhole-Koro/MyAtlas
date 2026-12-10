#!/usr/bin/env python3
"""MyAtlas on a small project: reading the text, checking it against the code, traces and the page."""

import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from myatlas import code_mylang, code_rust  # noqa: E402
from myatlas.build import build, page, public  # noqa: E402
from myatlas.check import field_matches, load  # noqa: E402
from myatlas.cli import main  # noqa: E402
from myatlas.film import match, own_rev, repo_name, stamp  # noqa: E402
from myatlas.project import Project, Report  # noqa: E402
from myatlas.traces import load_traces  # noqa: E402

CODE = {
    'src/queue.mln': """namespace queue;

export enum Kind { NONE, PUSH = 4, POP }

export struct Message {
    Kind kind;
    i32 a0;
    i32 a1;
    i32 a2;
    char *text;
};

// push puts one message on the queue
export bool push(Message m, i32 owner) {
    return true;
}

void (borrow Queue q) drain() {
    q.count = 0;
}
""",
    'src/device.rs': """impl Device {
    pub fn tick(&mut self, cycles: u32, (lo, hi): (u8, u8)) -> bool {
        true
    }
}
""",
}

INDEX = """# 小さな地図

層（上から）：app os
流れ：send
照合：make check-map
"""

APP = """# アプリ（app）

## app.main  main
関数・src/queue.mln の push
引数 m：送るもの

アプリの入口。[[os.push]] を呼ぶ。
"""

OS = """# OS（os）

## os.push  queue.push
関数・src/queue.mln の push
中の紙：os.push
引数 m：入れる要求
引数 owner：呼んだプロセス
返す：入ったら true

列に入れる。

## os.drain  Queue.drain
関数・src/queue.mln の drain
引数 q：列

## os.message  Message
構造体・src/queue.mln の Message
フィールド kind：種類
フィールド a0 … a2：引数
フィールド *text：文字列

[[os.push]] が受け取る。

## os.kind  Kind
列挙・src/queue.mln の Kind
値 NONE：
値 PUSH：入れる

## emu.tick  Device.tick
関数・src/device.rs の tick
引数 cycles：進める数
"""

FLOW = """# 送る
1 通を列に入れる
入口：app

箱 app [[app.main]] main
箱 push [[os.push]] push ｜略 p

1. app → push  呼び出し「入れる」 渡す Message{kind}
   アプリが列に入れる
もし 満杯（1 のあと）. push → app  戻り「false」
   入らなければ false が返る
"""

PAPER = """# queue.push の中
入口：take

帯 inner 中／順に（os）
  箱 take [[os.push]] 受け取る
  箱 drain [[os.drain]] 空ける

1. take → drain  呼び出し
   空ける
"""


class Fixture:
    def __init__(self, root: Path):
        self.root = root
        self.docs = root / 'docs' / 'atlas'
        for rel, text in CODE.items():
            self.write(root / rel, text)
        self.write(self.docs / 'atlas.md', INDEX)
        self.write(self.docs / 'layers' / 'app.md', APP)
        self.write(self.docs / 'layers' / 'os.md', OS)
        self.write(self.docs / 'flows' / 'send.md', FLOW)
        self.write(self.docs / 'flows' / 'os.push.md', PAPER)

    @staticmethod
    def write(path: Path, text: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8')

    def edit(self, rel: str, old: str, new: str) -> None:
        path = self.root / rel
        text = path.read_text(encoding='utf-8')
        assert old in text, old
        path.write_text(text.replace(old, new, 1), encoding='utf-8')

    def page(self, name: str, title: str) -> None:
        """A page drawn by hand, pages/<name>/, with only a title."""
        self.write(self.docs / 'pages' / name / 'page.html',
                   f'<title>{title}</title><script id="d">__PAGE_DATA__</script><script>__PAGE_SCRIPT__</script>')
        self.write(self.docs / 'pages' / name / 'page.js', '')

    def check(self):
        rep = Report()
        result = load(Project(self.root), rep)
        return rep, result


class AtlasTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='myatlas-test-')
        self.fx = Fixture(Path(self.temporary.name))

    def tearDown(self):
        self.temporary.cleanup()

    def messages(self, rep, level='error'):
        return [m for lv, _, m in rep.items if lv == level]

    def test_a_matching_map_has_no_errors(self):
        rep, (index, layers, nodes, flows, papers) = self.fx.check()
        self.assertEqual(self.messages(rep), [])
        self.assertEqual(index['title'], '小さな地図')
        self.assertEqual(index['how'], {'check': 'make check-map'})
        self.assertEqual([l['id'] for l in layers], ['app', 'os'])
        self.assertEqual(nodes['os.push']['api']['sig'], 'bool push(Message m, i32 owner)')
        self.assertEqual(nodes['os.drain']['api']['sig'], 'void (borrow Queue q) drain()')
        self.assertEqual(nodes['emu.tick']['api']['sig'], 'fn tick(&mut self, cycles: u32, (lo, hi): (u8, u8)) -> bool')
        self.assertEqual(nodes['os.message']['fields'],
                         [['Kind', 'kind', '種類'], ['i32', 'a0 … a2', '引数'], ['char', '*text', '文字列']])
        self.assertEqual(nodes['os.kind']['values'], [['NONE', ''], ['PUSH', '入れる'], ['POP', '']])
        self.assertIn('POP', ' '.join(self.messages(rep, 'warning')))
        send = flows[0]
        self.assertEqual((send['tab'], send['title']), ('送る', '1 通を列に入れる'))
        self.assertEqual(send['steps'][0]['data'], {'label': 'Message', 'fields': ['kind'], 'schema': 'os.message'})
        self.assertEqual(send['steps'][1]['alt'], {'at': 0, 'when': '満杯', 'also': True})
        self.assertEqual(send['start'], [0, 'app.main'])
        self.assertEqual(papers['os.push']['tab'], 'queue.push')
        self.assertEqual(papers['os.push']['boxes'][0]['layer'], 'inner')

    def test_code_that_moved_is_reported(self):
        self.fx.edit('src/queue.mln', 'export bool push(Message m, i32 owner)', 'export bool put(Message m, i32 who)')
        rep, _ = self.fx.check()
        errors = ' '.join(self.messages(rep))
        self.assertIn('関数 push が見つからない', errors)

    def test_a_parameter_the_code_lacks_is_reported(self):
        self.fx.edit('src/queue.mln', 'i32 owner)', 'i32 pid)')
        rep, _ = self.fx.check()
        self.assertIn('os.push: 引数 owner はコードの push に無い（m, pid）', self.messages(rep))
        self.fx.edit('docs/atlas/layers/os.md', '引数 cycles', '引数 steps')
        rep, _ = self.fx.check()
        self.assertTrue(any('引数 steps はコードの tick に無い（self, cycles' in m for m in self.messages(rep)))

    def test_fields_and_values_are_checked(self):
        self.fx.edit('docs/atlas/layers/os.md', 'フィールド kind：種類', 'フィールド sort：種類')
        self.fx.edit('docs/atlas/layers/os.md', '値 PUSH：入れる', '値 PUT：入れる')
        rep, _ = self.fx.check()
        errors = self.messages(rep)
        self.assertIn('os.message: フィールド sort は Message に無い', errors)
        self.assertIn('os.kind: 値 PUT は Kind に無い', errors)
        self.assertIn('os.message: Message.kind に説明が無い', self.messages(rep, 'warning'))

    def test_pointers_boxes_and_papers_have_to_land(self):
        self.fx.edit('docs/atlas/layers/app.md', '[[os.push]] を呼ぶ', '[[os.pull]] を呼ぶ')
        self.fx.edit('docs/atlas/flows/send.md', '1. app → push', '1. app → pull')
        self.fx.write(self.fx.docs / 'flows' / 'stray.md', PAPER)
        rep, _ = self.fx.check()
        errors = self.messages(rep)
        self.assertIn('app.main: ポインタ [[os.pull]] の先が無い', errors)
        self.assertIn('手順の箱 pull が無い', errors)
        self.assertTrue(any('中の紙 stray を持つ節が無い' in m for m in errors))

    def test_who_runs_belongs_to_contexts(self):
        self.fx.edit('docs/atlas/layers/os.md', '## os.drain  Queue.drain\n関数・src/queue.mln の drain\n',
                     '## os.drain  Queue.drain\n関数・src/queue.mln の drain\n走る：割り込み\n')
        contexts = ''.join(f'## ctx.{i}  文脈 {i}\n実行の文脈\n走る：{who}\nカーネルの中：はい\n\n' for i, who in enumerate('ABCD'))
        self.fx.write(self.fx.docs / 'layers' / 'os.md', (self.fx.docs / 'layers' / 'os.md').read_text(encoding='utf-8') + '\n' + contexts)
        rep, (_, _, nodes, _, _) = self.fx.check()
        self.assertIn('os.drain: 走る・カーネルの中 は実行の文脈にだけ書く', self.messages(rep))
        self.assertTrue(nodes['ctx.0']['kernel'])
        self.assertIn('走るの色は 3 つまで。D の文脈には色が付かない', self.messages(rep, 'warning'))

    def test_a_missing_figure_is_reported(self):
        self.fx.edit('docs/atlas/layers/os.md', '列挙・src/queue.mln の Kind\n', '列挙・src/queue.mln の Kind\n図：figures/kind.svg\n')
        rep, _ = self.fx.check()
        self.assertIn('os.kind: 図のファイルが無い: docs/atlas/figures/kind.svg', self.messages(rep))

    def test_a_figure_outside_the_map_is_not_read(self):
        self.fx.edit('docs/atlas/layers/os.md', '列挙・src/queue.mln の Kind\n', '列挙・src/queue.mln の Kind\n図：../../src/queue.mln\n')
        rep, (_, _, nodes, _, _) = self.fx.check()
        self.assertIn('os.kind: 図のファイルは地図のディレクトリの中に置く: ../../src/queue.mln', self.messages(rep))
        self.assertNotIn('figure', nodes['os.kind'])
        self.assertIsNone(page(Project(self.fx.root), Report()))

    def test_code_outside_the_root_is_not_read(self):
        fx = Fixture(self.fx.root / 'inner')   # the outer fixture's code lies beside it, outside its root
        fx.edit('docs/atlas/layers/os.md', '関数・src/queue.mln の drain', '関数・../src/queue.mln の drain')
        fx.edit('docs/atlas/layers/os.md', '構造体・src/queue.mln の Message', f'構造体・{fx.root}/src/queue.mln の Message')
        rep, (_, _, nodes, _, _) = fx.check()
        errors = self.messages(rep)
        self.assertIn('os.drain: コードのファイルは --root の中に置く: ../src/queue.mln', errors)
        self.assertIn(f'os.message: コードのファイルは --root の中に置く: {fx.root}/src/queue.mln', errors)
        self.assertNotIn('sig', nodes['os.drain']['api'])
        self.assertNotIn('fields', nodes['os.message'])
        self.assertIsNone(Project(fx.root).code_text('../src/queue.mln'))
        self.assertIsNone(page(Project(fx.root), Report()))

    def located(self, rep):
        return [(where, m) for lv, where, m in rep.items if lv == 'error']

    def test_a_flow_or_paper_names_the_pages_that_teach_it(self):
        self.fx.page('learn-queue', '第 3 章 列')
        self.fx.page('learn-calls', '第 4 章 呼び出し')
        # The line after the heading is no title when it is a 学ぶ line.
        self.fx.edit('docs/atlas/flows/send.md', '1 通を列に入れる\n', '学ぶ：第 3 章「列」 learn-queue.html\n学ぶ：第 4 章「呼び出し」　learn-calls.html\n')
        self.fx.edit('docs/atlas/flows/os.push.md', '# queue.push の中\n', '# queue.push の中\n学ぶ：第 3 章「列」 learn-queue.html\n')
        rep, (_, _, _, flows, papers) = self.fx.check()
        self.assertEqual(self.messages(rep), [])
        self.assertEqual([m for m in self.messages(rep, 'warning') if '学ぶ' in m], [])
        self.assertEqual((flows[0]['tab'], flows[0]['title']), ('送る', '送る'))
        self.assertEqual(public(flows[0])['learn'], [{'label': '第 3 章「列」', 'page': 'learn-queue'},
                                                     {'label': '第 4 章「呼び出し」', 'page': 'learn-calls'}])
        self.assertEqual(flows[0]['learn'][1]['_where'], 'docs/atlas/flows/send.md:3')
        self.assertEqual(public(papers['os.push'])['learn'], [{'label': '第 3 章「列」', 'page': 'learn-queue'}])
        # Only a line that says 学ぶ： is one: a title that starts with the word stays the title, and one written
        # with the narrow colon is a 学ぶ line written wrong, not the title.
        self.fx.edit('docs/atlas/flows/send.md', '# 送る\n', '# 送る\n学ぶ人のために 1 通を送る\n')
        rep, (_, _, _, flows, _) = self.fx.check()
        self.assertEqual(self.messages(rep), [])
        self.assertEqual((flows[0]['title'], len(flows[0]['learn'])), ('学ぶ人のために 1 通を送る', 2))
        self.fx.edit('docs/atlas/flows/send.md', '学ぶ人のために 1 通を送る\n', '学ぶ:第 3 章「列」 learn-queue.html\n')
        rep, (_, _, _, flows, _) = self.fx.check()
        self.assertEqual(self.located(rep), [('docs/atlas/flows/send.md:2', '学ぶ の行は「学ぶ：名前 ページ.html」: 学ぶ:第 3 章「列」 learn-queue.html')])
        self.assertEqual(flows[0]['title'], '送る')

    def test_a_page_to_learn_from_has_to_be_there_and_keep_its_name(self):
        self.fx.page('learn-queue', '第 3 章 待ち行列')
        (self.fx.docs / 'pages' / '_kit').mkdir(parents=True)
        self.fx.write(self.fx.docs / 'pages' / '_kit' / 'page.html', '<title>部品</title>')
        self.fx.edit('docs/atlas/flows/send.md', '入口：app\n', '入口：app\n学ぶ：第 3 章「列」 learn-queue.html\n'
                     '学ぶ：第 9 章「無い」 learn-none.html\n学ぶ：部品 _kit.html\n学ぶ：learn-queue\n学ぶ：　 learn-queue.html\n')
        rep, (_, _, _, flows, _) = self.fx.check()
        self.assertEqual(self.located(rep), [
            ('docs/atlas/flows/send.md:7', '学ぶ の行は「学ぶ：名前 ページ.html」: 学ぶ：learn-queue'),
            # no name: the link would have no words to show
            ('docs/atlas/flows/send.md:8', '学ぶ の行は「学ぶ：名前 ページ.html」: 学ぶ：　 learn-queue.html'),
            ('docs/atlas/flows/send.md:5', '学ぶ のページ learn-none.html が無い: docs/atlas/pages/learn-none/page.html'),
            ('docs/atlas/flows/send.md:6', '学ぶ のページ _kit.html が無い（pages の _ や . で始まるフォルダはページにならない）')])
        # The page is there, but its title no longer says what the line calls it.
        self.assertIn('学ぶ の 第 3 章「列」 が learn-queue.html の題「第 3 章 待ち行列」に無い', self.messages(rep, 'warning'))
        self.assertEqual(len(flows[0]['learn']), 3)
        self.assertIsNone(page(Project(self.fx.root), Report()))

    def test_a_heading_without_an_id_is_an_error(self):
        self.fx.edit('docs/atlas/layers/os.md', '## os.drain  Queue.drain', '## \n関数・src/queue.mln の push\n\n## os.drain  Queue.drain')
        rep, (_, _, nodes, _, _) = self.fx.check()
        self.assertEqual(self.located(rep), [('docs/atlas/layers/os.md:12', '節の見出しは「## ID  題」')])
        self.assertIn('os.drain', nodes)

    def test_a_start_that_is_not_a_number_is_an_error(self):
        self.fx.edit('docs/atlas/flows/send.md', '入口：app', '入口：app\nはじめ：二')
        rep, (_, _, _, flows, _) = self.fx.check()
        self.assertEqual(self.located(rep), [('docs/atlas/flows/send.md:4', 'はじめ は手順の番号: 二')])
        self.assertEqual(flows[0]['start'], [0, 'app.main'])

    def test_a_lane_that_is_not_a_number_is_an_error(self):
        self.fx.edit('docs/atlas/flows/send.md', '｜略 p', '｜略 p｜段 x')
        rep, (_, _, _, flows, _) = self.fx.check()
        self.assertEqual(self.located(rep), [('docs/atlas/flows/send.md:6', '箱の段は数: x')])
        self.assertNotIn('lane', flows[0]['boxes'][1])

    def test_a_first_step_from_a_missing_box_is_an_error(self):
        self.fx.edit('docs/atlas/flows/send.md', '1. app → push', '1. ap → push')
        rep, (_, _, _, flows, _) = self.fx.check()
        self.assertEqual(self.located(rep), [('docs/atlas/flows/send.md:8', '手順の箱 ap が無い')])
        self.assertEqual(flows[0]['start'], [0, None])

    def test_a_path_that_climbs_back_in_stays_allowed(self):
        self.fx.edit('docs/atlas/layers/os.md', '関数・src/queue.mln の drain', '関数・src/../src/queue.mln の drain')
        rep, (_, _, nodes, _, _) = self.fx.check()
        self.assertEqual(self.messages(rep), [])
        self.assertEqual(nodes['os.drain']['api']['sig'], 'void (borrow Queue q) drain()')

    def test_a_trace_names_the_nodes_it_ran(self):
        events = [{'seq': 0, 'ev': 'enter', 'fn': 'queue.push', 'thread': 1, 'program': 'app', 'instr': 5},
                  {'seq': 1, 'ev': 'exit', 'fn': 'queue.push', 'thread': 1, 'program': 'app', 'instr': 9},
                  {'seq': 2, 'ev': 'enter', 'fn': 'Queue.drain', 'thread': 1, 'program': 'app', 'instr': 12}]
        self.fx.write(self.fx.docs / 'traces' / 'run.json', json.dumps({'title': '1 回', 'events': events}))
        rep, (_, _, nodes, _, _) = self.fx.check()
        traces = load_traces(Project(self.fx.root), nodes, rep)
        self.assertEqual([(e['ev'], e.get('n')) for e in traces[0]['events']],
                         [('enter', 'os.push'), ('exit', 'os.push'), ('enter', 'os.drain')])
        self.assertEqual(nodes['os.push']['fn'], 'queue.push')   # the node with the paper, not app.main

    def test_a_syscall_node_is_its_dispatch_only_under_that_syscall(self):
        self.fx.edit('docs/atlas/layers/os.md', '関数・src/queue.mln の drain\n',
                     '関数・src/queue.mln の drain\n型：syscall DRAIN(borrow Queue q)\n')
        trap = lambda seq, call: {'seq': seq, 'ev': 'irq', 'fn': 'irq.entry', 'thread': 1, 'cause': ['syscall'],
                                  'trap': 'syscall', 'syscall': call, 'instr': seq}
        drain = lambda seq, ev, thread=1: {'seq': seq, 'ev': ev, 'fn': 'Queue.drain', 'thread': thread, 'instr': seq}
        events = [trap(0, 'DRAIN'), drain(1, 'enter'), trap(2, 'WAIT'), drain(3, 'enter', 2), drain(4, 'exit'),
                  drain(5, 'enter'), drain(6, 'exit'), drain(7, 'exit', 2)]
        self.fx.write(self.fx.docs / 'traces' / 'run.json', json.dumps({'title': '1 回', 'events': events}))
        rep, (_, _, nodes, _, _) = self.fx.check()
        self.assertEqual(self.messages(rep), [])
        traces = load_traces(Project(self.fx.root), nodes, rep)
        # Thread 1 trapped with DRAIN, then WAIT; thread 2 never trapped. A return lands where its call did.
        self.assertEqual([(e['seq'], e.get('n'), e.get('syscall')) for e in traces[0]['events']],
                         [(0, None, 'DRAIN'), (1, 'os.drain', 'DRAIN'), (2, None, 'WAIT'), (3, None, None),
                          (4, 'os.drain', None), (5, None, 'WAIT'), (6, None, None), (7, None, None)])

    def test_a_malformed_trace_is_an_error(self):
        files = {'list': '[]', 'events': '{"events":[1, {"ev": "enter", "fn": "queue.push"}, {"ev": "enter", "fn": [1]},'
                           ' {"ev": "irq", "thread": [2], "syscall": {}}, {"ev": "enter", "fn": "queue.push", "thread": {}}]}',
                 'build': '{"build":"x"}', 'nolist': '{"events":{"ev":"enter"}}'}
        for name, content in files.items():
            self.fx.write(self.fx.docs / 'traces' / f'{name}.json', content)
        rep, (_, _, nodes, _, _) = self.fx.check()
        self.assertEqual(self.messages(rep), [])
        traces = {t['id']: t for t in load_traces(Project(self.fx.root), nodes, rep)}
        self.assertEqual(self.located(rep), [
            ('docs/atlas/traces/build.json', 'build は JSON のオブジェクト'),
            ('docs/atlas/traces/events.json', 'events の 1 個がオブジェクトでない（0 番目から）。飛ばす'),
            ('docs/atlas/traces/list.json', '記録の一番外は JSON のオブジェクト'),
            ('docs/atlas/traces/nolist.json', 'events は JSON の配列')])
        self.assertEqual(sorted(traces), ['build', 'events', 'nolist'])
        self.assertEqual(traces['build']['build'], {})
        # A list or an object where a name belongs names nothing, and does not stop the rest.
        self.assertEqual(traces['events']['events'], [{'ev': 'enter', 'fn': 'queue.push', 'n': 'os.push'}, {'ev': 'enter', 'fn': [1]},
                                                      {'ev': 'irq', 'thread': [2], 'syscall': {}},
                                                      {'ev': 'enter', 'fn': 'queue.push', 'thread': {}, 'n': 'os.push'}])
        self.assertEqual(traces['nolist']['events'], [])

    def test_the_page_carries_the_map(self):
        out = self.fx.root / 'build' / 'atlas' / 'index.html'
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(build(Project(self.fx.root), out), 0)
        text = out.read_text(encoding='utf-8')
        self.assertIn('<title>小さな地図</title>', text)
        self.assertNotIn('__ATLAS_', text)
        data = json.loads(text.split('const DATA = ', 1)[1].split(';\n', 1)[0].replace('<\\/', '</'))
        self.assertEqual(data['docs'], 'docs/atlas')
        self.assertNotIn('_where', json.dumps(data))

    def page_data(self, text):
        return json.loads(text.split('const DATA = ', 1)[1].split(';\n', 1)[0])

    def test_markup_in_the_text_cannot_leave_the_script(self):
        self.fx.edit('docs/atlas/layers/os.md', '列に入れる。', '列に入れる。<!-- <script> </script>')
        text, _ = page(Project(self.fx.root), Report())
        blob = text.split('const DATA = ', 1)[1].split(';\n', 1)[0]
        for markup in ('<!--', '<script', '</script', '<'):
            self.assertNotIn(markup, blob)
        self.assertEqual(self.page_data(text)['nodes']['os.push']['text'], '列に入れる。<!-- <script> </script>')

    def test_a_title_that_spells_a_placeholder_stays_text(self):
        self.fx.edit('docs/atlas/atlas.md', '# 小さな地図', '# 地図 __ATLAS_DATA__ <b>')
        text, _ = page(Project(self.fx.root), Report())
        self.assertIn('<title>地図 __ATLAS_DATA__ &lt;b&gt;</title>', text)
        self.assertEqual(text.count('const DATA = {'), 1)
        self.assertEqual(self.page_data(text)['title'], '地図 __ATLAS_DATA__ <b>')

    def test_an_error_writes_no_page(self):
        self.fx.edit('docs/atlas/flows/send.md', '1. app → push', '1. app → pull')
        self.assertIsNone(page(Project(self.fx.root), Report()))


DSA_CODE = """
i32 SLOTS = 8;
struct Ring {
    i32 head;
    i32 tail;
};
enum State { Idle, Busy(i32), Done }
struct Job {
    State state;
};
void start(Job j) { j.state = State::Busy(1); }
void finish(Job j) { j.state = State::Done; }
void reset(Job j) { j.state = State::Idle; }
"""

DSA_NODES = """
## os.ring  Ring
置き場・src/queue.mln の Ring
形：リング（枠 SLOTS、読む head、書く tail）
フィールド head：次に読む
フィールド tail：次に書く
操作 push 入れる：tail に書く｜O(1)
不変：head と tail は SLOTS より小さい

## os.copy  要求の列
置き場・src/queue.mln の Ring
形：[[os.ring]]
フィールド head：
フィールド tail：

## os.state  State
列挙・src/queue.mln の State
状態の欄：Job.state
移る はじめ → Idle：reset
移る Idle → Busy：start
移る Busy → Done：finish
"""


class DsaTest(AtlasTest):
    def setUp(self):
        super().setUp()
        self.fx.edit('src/queue.mln', 'namespace queue;\n', 'namespace queue;\n' + DSA_CODE)
        self.fx.write(self.fx.docs / 'layers' / 'os.md', (self.fx.docs / 'layers' / 'os.md').read_text(encoding='utf-8') + DSA_NODES)

    def test_shapes_and_states_come_from_the_code(self):
        rep, (_, _, nodes, _, _) = self.fx.check()
        self.assertEqual(self.messages(rep), [])
        shape = nodes['os.ring']['shape']
        self.assertEqual((shape['kind'], shape['roles']['n'], shape['roles']['read']), ('ring', {'name': 'SLOTS', 'num': 8}, {'name': 'head'}))
        self.assertEqual(nodes['os.copy']['shape'], {'of': 'os.ring'})
        self.assertEqual([v for v, _ in nodes['os.state']['values']], ['Idle', 'Busy', 'Done'])
        self.assertEqual([m['to'] for m in nodes['os.state']['states']['moves']], ['Idle', 'Busy', 'Done'])

    def test_a_move_the_text_leaves_out_is_reported(self):
        self.fx.edit('docs/atlas/layers/os.md', '移る はじめ → Idle：reset\n', '')
        rep, _ = self.fx.check()
        self.assertIn('os.state: reset も Job.state を Idle にするが、移る に無い', self.messages(rep, 'warning'))

    def test_a_move_the_code_does_not_make_is_an_error(self):
        self.fx.edit('docs/atlas/layers/os.md', '移る Busy → Done：finish', '移る Busy → Done：finish・start')
        rep, _ = self.fx.check()
        self.assertIn('os.state: start は Job.state を Done にしていない', self.messages(rep))

    def test_names_sizes_operations_and_invariants_are_checked(self):
        self.fx.edit('docs/atlas/layers/os.md', '枠 SLOTS、', '枠 SIZE、')
        self.fx.edit('docs/atlas/layers/os.md', '操作 push 入れる', '操作 pull 回す')
        self.fx.edit('docs/atlas/layers/os.md', '不変：head と tail は SLOTS より小さい', '不変：length は SLOTS より小さい')
        rep, _ = self.fx.check()
        errors = self.messages(rep)
        self.assertIn('os.ring: src/queue.mln に SIZE の大きさが無い（定数・配列・entity の max）', errors)
        self.assertTrue(any('操作 pull は src/queue.mln の関数に無い' in m for m in errors))
        self.assertTrue(any('操作 pull の 回す は、ring では 入れる・出す のどれか' in m for m in errors))
        self.assertIn('os.ring: 不変の length が src/queue.mln に無い', errors)

    def test_a_step_names_what_it_does_to_a_structure(self):
        self.fx.edit('docs/atlas/flows/send.md', '   アプリが列に入れる\n', '   アプリが列に入れる\n   操作：[[os.copy]] 入れる／[[os.push]] 入れる\n')
        rep, (_, _, _, flows, _) = self.fx.check()
        self.assertEqual(flows[0]['steps'][0]['ops'], [{'node': 'os.copy', 'kind': '入れる'}, {'node': 'os.push', 'kind': '入れる'}])
        self.assertIn('手順の操作 [[os.push]] は、形のある節にする', self.messages(rep))


class CodeTest(unittest.TestCase):
    def test_mylang_function_skips_calls_and_comments(self):
        text = '// f(x) { is a comment\nvoid g() { f(1); }\ni32 f(i32 x) {\n  return x;\n}\n'
        self.assertEqual(code_mylang.find_function(text, 'f'), 'i32 f(i32 x)')
        self.assertEqual(code_mylang.params_of('void (borrow T t) show(i32 a, Map<K, V> m)'), ['t', 'a', 'm'])

    def test_rust_parameters_are_names_not_types(self):
        self.assertEqual(code_rust.params_of('fn f(&mut self, a: u32, mut b: Vec<(u8, u8)>) -> Result<(), E>'),
                         ['self', 'a', 'b'])

    def test_a_field_run(self):
        self.assertEqual(field_matches('a0 … a2', ['a0', 'a1', 'a2', 'a3']), ['a0', 'a1', 'a2'])
        self.assertEqual(field_matches('*s0', ['*s0']), ['*s0'])

    def test_mylang_sizes_from_constants_arrays_and_entities(self):
        text = 'u32 BASE = 0x1F;\nu8 buf[ 16 ];\nentity Task max 64 {\n}\n// LIMIT = 9;\ni32 MORE = n;\n'
        self.assertEqual(code_mylang.find_number(text, 'BASE'), 31)
        self.assertEqual(code_mylang.find_number(text, 'buf'), 16)
        self.assertEqual(code_mylang.find_number(text, 'Task'), 64)
        self.assertIsNone(code_mylang.find_number(text, 'LIMIT'))   # only in a comment
        self.assertIsNone(code_mylang.find_number(text, 'MORE'))    # not a number

    def test_mylang_namespace(self):
        self.assertEqual(code_mylang.namespace_of('// a queue\n  namespace queue ;\n'), 'queue')
        self.assertIsNone(code_mylang.namespace_of('void f() {}'))
        self.assertIsNone(code_mylang.namespace_of(None))

    def test_mylang_enum_values_carry_data_and_generics(self):
        self.assertEqual(code_mylang.find_enum('enum Event { Key(u8), Pair(Map<i32, i32>), Quit, }', 'Event'),
                         ['Key', 'Pair', 'Quit'])
        self.assertEqual(code_mylang.find_enum('enum E {}', 'E'), [])
        self.assertIsNone(code_mylang.find_enum('struct E { i32 a; };', 'E'))

    def test_mylang_stores_are_assignments_not_comparisons(self):
        text = """enum State { Idle, Busy(i32), Done }
void start(Job j) { j.state = State::Busy(1); }
void finish(Job j) {
  if (x) { j.state = State::Done; }
  log(j.state == State::Idle);
}
Job make() { return Job { state: State::Idle }; }
"""
        self.assertEqual(code_mylang.stores(text, 'State', 'state'), [('start', 'Busy'), ('finish', 'Done'), ('make', 'Idle')])


class CliTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='myatlas-test-')
        self.fx = Fixture(Path(self.temporary.name))

    def tearDown(self):
        self.temporary.cleanup()

    def run_main(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = main(['--root', str(self.fx.root), *argv])
        return code, out.getvalue(), err.getvalue()

    def test_check_exits_1_only_on_an_error(self):
        code, out, err = self.run_main('check')
        self.assertEqual((code, err), (0, '0 errors, 1 warnings\n'))
        self.assertIn('warning: os.kind: Kind の POP に説明が無い', out)
        self.fx.edit('docs/atlas/flows/send.md', '1. app → push', '1. app → pull')
        code, out, err = self.run_main('check')
        self.assertEqual((code, err), (1, '1 errors, 1 warnings\n'))
        self.assertIn('docs/atlas/flows/send.md:8: error: 手順の箱 pull が無い', out)

    def test_build_writes_to_the_default_path(self):
        code, out, _ = self.run_main('build')
        self.assertEqual(code, 0)
        self.assertIn('wrote build/atlas/index.html (6 nodes, 1 flows, 1 papers)', out)
        self.assertIn('<title>小さな地図</title>', (self.fx.root / 'build' / 'atlas' / 'index.html').read_text(encoding='utf-8'))

    def test_build_writes_a_film_of_each_flow_and_links_it(self):
        code, out, _ = self.run_main('build')
        self.assertEqual(code, 0)
        self.assertIn('wrote build/atlas/film/send.html (1 steps)', out)
        film = (self.fx.root / 'build' / 'atlas' / 'film' / 'send.html').read_text(encoding='utf-8')
        self.assertNotIn('__FILM_', film)
        data = json.loads(film.split('<script type="application/json" id="film-data">', 1)[1].split('</script>', 1)[0])
        self.assertEqual((data['flow']['id'], data['map']), ('send', '../index.html#flow=send'))
        self.assertIn('function autoLayout(', film)
        viewer = (self.fx.root / 'build' / 'atlas' / 'index.html').read_text(encoding='utf-8')
        self.assertNotIn('__ATLAS_LAYOUT__', viewer)
        self.assertIn('function autoLayout(', viewer)
        self.assertIn('"films":{"send":"film/send.html"}', viewer)
        # the map and its films as one set, for `artifact publish build/atlas`
        sets = json.loads((self.fx.root / 'build' / 'atlas' / 'artifact-set.json').read_text(encoding='utf-8'))
        self.assertEqual(sets['set'], 'atlas')
        self.assertEqual([(p['key'], p['entry'], p.get('parent')) for p in sets['pages']],
                         [('map', 'index.html', None), ('film/send', 'film/send.html', 'map')])
        self.assertIn('アプリが列に入れる', sets['pages'][1]['text'])
        self.assertEqual(sets['source']['repo'], self.fx.root.name)

    def test_the_map_and_the_film_link_the_pages_that_teach_a_flow(self):
        self.fx.page('learn-queue', '第 3 章 列')
        self.fx.edit('docs/atlas/flows/send.md', '入口：app\n', '入口：app\n学ぶ：第 3 章「列」 learn-queue.html\n')
        code, out, _ = self.run_main('build')
        self.assertEqual(code, 0, out)
        atlas = self.fx.root / 'build' / 'atlas'
        viewer = (atlas / 'index.html').read_text(encoding='utf-8')
        data = json.loads(viewer.split('const DATA = ', 1)[1].split(';\n', 1)[0])
        self.assertEqual(data['pages'], {'learn-queue': 'page/learn-queue.html'})
        self.assertEqual(data['flows'][0]['learn'], [{'label': '第 3 章「列」', 'page': 'learn-queue'}])
        self.assertTrue((atlas / 'page' / 'learn-queue.html').is_file())
        film = (atlas / 'film' / 'send.html').read_text(encoding='utf-8')
        film_data = json.loads(film.split('<script type="application/json" id="film-data">', 1)[1].split('</script>', 1)[0])
        self.assertEqual(film_data['pages'], {'learn-queue': '../page/learn-queue.html'})
        self.assertEqual(film_data['flow']['learn'], [{'label': '第 3 章「列」', 'page': 'learn-queue'}])
        self.assertIn('<p class="learn" id="learn" hidden></p>', film)
        sets = json.loads((atlas / 'artifact-set.json').read_text(encoding='utf-8'))
        self.assertTrue(sets['pages'][1]['text'].endswith('\nコードを読みながら学ぶ：第 3 章「列」'))
        # A film written alone has no pages beside it to link.
        code, _, _ = self.run_main('film', str(self.fx.root / 'alone'))
        alone = (self.fx.root / 'alone' / 'send.html').read_text(encoding='utf-8')
        self.assertEqual((code, json.loads(alone.split('id="film-data">', 1)[1].split('</script>', 1)[0])['pages']), (0, {}))

    def hand_drawn(self, script):
        """A film of the flow send drawn by hand, and a run through it with one picture of the screen."""
        events = [{'seq': 0, 'ev': 'enter', 'fn': 'queue.push', 'thread': 1, 'program': 'app', 'instr': 5, 'clock': 7},
                  {'seq': 1, 'ev': 'swap', 'fn': None, 'thread': 1, 'instr': 9, 'frame': 0}]
        self.fx.write(self.fx.docs / 'traces' / 'run.json', json.dumps({
            'title': '1 回', 'watched': [{'fn': 'queue.push', 'program': 'app'}],
            'run': {'pictures': {'folder': 'run.frames'}}, 'events': events}))
        (self.fx.docs / 'traces' / 'run.frames').mkdir(parents=True)
        (self.fx.docs / 'traces' / 'run.frames' / 'window-0.png').write_bytes(b'png')
        self.fx.write(self.fx.docs / 'films' / 'send' / 'page.html',
                      '<title>__FILM_TITLE__</title><script id="d">__FILM_DATA__</script><script>__FILM_SCRIPT__</script>')
        self.fx.write(self.fx.docs / 'films' / 'send' / 'page.js', script)

    def test_a_flow_can_have_a_film_drawn_by_hand(self):
        self.hand_drawn("const at = find(enter('queue.push'));\n")
        self.fx.page('learn-queue', '第 3 章 列')
        self.fx.edit('docs/atlas/flows/send.md', '入口：app\n', '入口：app\n学ぶ：第 3 章「列」 learn-queue.html\n')
        code, out, _ = self.run_main('build')
        self.assertEqual(code, 0)
        self.assertIn('wrote build/atlas/film/send.html (drawn by hand: docs/atlas/films/send)', out)
        film = (self.fx.root / 'build' / 'atlas' / 'film' / 'send.html').read_text(encoding='utf-8')
        self.assertNotIn('__FILM_', film)
        self.assertIn('<title>送る（流れの動画）</title>', film)
        self.assertIn("find(enter('queue.push'))", film)
        self.assertIn('function createFilm(', film)
        data = json.loads(film.split('<script id="d">', 1)[1].split('</script>', 1)[0])
        self.assertEqual(data['trace']['events'][1], {'seq': 1, 'instr': 9, 'thread': 1, 'fn': None, 'ev': 'swap', 'frame': 0})
        self.assertEqual((data['trace']['id'], data['trace']['watched']), ('run', ['queue.push']))
        self.assertEqual(data['frames'], {'window-0': 'data:image/png;base64,cG5n'})
        self.assertEqual(data['map'], '../index.html#flow=send')
        # the pages its 学ぶ lines name, for the page to link where its story ends
        self.assertEqual((data['flow']['learn'][0]['page'], data['pages']), ('learn-queue', {'learn-queue': '../page/learn-queue.html'}))
        # it takes the flow's place in the set
        sets = json.loads((self.fx.root / 'build' / 'atlas' / 'artifact-set.json').read_text(encoding='utf-8'))
        self.assertEqual([p['entry'] for p in sets['pages']], ['index.html', 'film/send.html', 'page/learn-queue.html'])

    def test_check_finds_what_a_film_drawn_by_hand_can_no_longer_play(self):
        self.hand_drawn("need('a', enter('queue.push'));\nneed('b', exit('queue.pop'));\n")
        self.fx.write(self.fx.docs / 'films' / 'nope' / 'page.html', '')
        self.fx.write(self.fx.docs / 'films' / 'bare' / 'page.html', '')
        self.fx.edit('docs/atlas/atlas.md', '流れ：send', '流れ：send bare')
        self.fx.write(self.fx.docs / 'flows' / 'bare.md', FLOW.replace('# 送る', '# 空'))
        code, out, _ = self.run_main('check')
        self.assertEqual(code, 1)
        self.assertIn('docs/atlas/films/send/page.js:2: error: 記録 run は queue.pop を見張っていない', out)
        self.assertIn('docs/atlas/films/nope: error: 手描きの動画 nope の流れが無い', out)
        self.assertIn('docs/atlas/films/bare: error: 手描きの動画に page.js が無い', out)
        self.assertNotIn('queue.push を見張っていない', out)
        code, _, _ = self.run_main('build')
        self.assertEqual(code, 1)

    def test_a_page_drawn_by_hand_is_built_with_its_data_and_put_in_the_set(self):
        self.fx.write(self.fx.docs / 'pages' / 'look' / 'page.html',
                      '<title>見る &amp; 知る</title><meta name="description" content="一言">'
                      '<p>本文</p><script id="d">__PAGE_DATA__</script><script>__PAGE_SCRIPT__</script>')
        self.fx.write(self.fx.docs / 'pages' / 'look' / 'page.js', 'const look = 1;')
        self.fx.write(self.fx.docs / 'pages' / 'look' / 'data' / 'a.json', '{"n": 1}')
        self.fx.write(self.fx.docs / 'pages' / 'look' / 'data' / 'b.txt', 'text')
        (self.fx.docs / 'pages' / 'look' / 'data' / 'c.png').write_bytes(b'png')
        (self.fx.docs / 'pages' / '__pycache__').mkdir()
        self.fx.write(self.fx.docs / 'pages' / 'record.py', '')
        code, out, _ = self.run_main('build')
        self.assertEqual(code, 0)
        self.assertIn('wrote build/atlas/page/look.html (見る & 知る)', out)
        page = (self.fx.root / 'build' / 'atlas' / 'page' / 'look.html').read_text(encoding='utf-8')
        self.assertNotIn('__PAGE_', page)
        self.assertIn('const look = 1;', page)
        self.assertIn('function createFilm(', page)
        data = json.loads(page.split('<script id="d">', 1)[1].split('</script>', 1)[0])
        self.assertEqual(data['data'], {'a.json': {'n': 1}, 'b.txt': 'text', 'c.png': 'data:image/png;base64,cG5n'})
        self.assertEqual(data['map'], '../index.html')
        sets = json.loads((self.fx.root / 'build' / 'atlas' / 'artifact-set.json').read_text(encoding='utf-8'))
        self.assertEqual(sets['pages'][-1], {'key': 'page/look', 'title': '見る & 知る', 'entry': 'page/look.html',
                                             'parent': 'map', 'text': '見る & 知る 本文', 'description': '一言'})

    def test_pages_of_one_family_include_shared_parts_from_an_underscore_folder(self):
        self.fx.write(self.fx.docs / 'pages' / '_kit' / 'look.css', 'body { color: red; }')
        self.fx.write(self.fx.docs / 'pages' / '_kit' / 'bar.html', '<nav>章</nav>')
        self.fx.write(self.fx.docs / 'pages' / '_kit' / 'kit.js', 'const kit = 2;')
        self.fx.write(self.fx.docs / 'pages' / 'one' / 'page.html',
                      '<title>一</title><style>\n/* include: _kit/look.css */\n</style>\n  <!-- include: _kit/bar.html -->\n'
                      '<p>本文</p><script id="d">__PAGE_DATA__</script><script>__PAGE_SCRIPT__</script>')
        self.fx.write(self.fx.docs / 'pages' / 'one' / 'page.js', '// include: _kit/kit.js\nconst one = kit + 1;')
        code, out, _ = self.run_main('build')
        self.assertEqual(code, 0, out)
        page = (self.fx.root / 'build' / 'atlas' / 'page' / 'one.html').read_text(encoding='utf-8')
        self.assertIn('<style>\nbody { color: red; }\n</style>\n<nav>章</nav>\n<p>本文</p>', page)
        self.assertIn('const kit = 2;\nconst one = kit + 1;', page)
        self.assertNotIn('include:', page)
        self.assertFalse((self.fx.root / 'build' / 'atlas' / 'page' / '_kit.html').exists())

    def test_check_finds_an_include_that_is_missing_or_not_shared(self):
        self.fx.write(self.fx.docs / 'pages' / 'look' / 'notshared.js', 'x')
        self.fx.write(self.fx.docs / 'pages' / 'two' / 'page.html', '<title>二</title>\n<!-- include: _kit/none.html -->')
        self.fx.write(self.fx.docs / 'pages' / 'two' / 'page.js', '// include: look/notshared.js')
        code, out, _ = self.run_main('check')
        self.assertEqual(code, 1)
        self.assertIn('docs/atlas/pages/two/page.html: error: 取り込む _kit/none.html が無い', out)
        self.assertIn('docs/atlas/pages/two/page.js: error: 取り込む look/notshared.js が無い', out)

    def test_check_finds_a_page_without_its_files(self):
        self.fx.write(self.fx.docs / 'pages' / 'half' / 'page.html', '<title>半分</title>')
        self.fx.write(self.fx.docs / 'pages' / 'nameless' / 'page.html', '<p>x</p>')
        self.fx.write(self.fx.docs / 'pages' / 'nameless' / 'page.js', '')
        code, out, _ = self.run_main('check')
        self.assertEqual(code, 1)
        self.assertIn('docs/atlas/pages/half: error: ページに page.js が無い', out)
        self.assertIn('docs/atlas/pages/nameless/page.html: error: ページに <title> が無い', out)

    def test_film_writes_only_the_flows_named(self):
        code, _, _ = self.run_main('film', str(self.fx.root / 'films'), '--flow', 'send')
        self.assertEqual(code, 0)
        self.assertTrue((self.fx.root / 'films' / 'send.html').is_file())
        code, out, _ = self.run_main('film', str(self.fx.root / 'films'), '--flow', 'nope')
        self.assertEqual((code, out.strip().splitlines()[-1]), (1, 'no such flow: nope'))

    def test_build_writes_no_page_on_an_error(self):
        self.fx.edit('docs/atlas/flows/send.md', '1. app → push', '1. app → pull')
        code, _, _ = self.run_main('build', str(self.fx.root / 'out.html'))
        self.assertEqual(code, 1)
        self.assertFalse((self.fx.root / 'out.html').exists())

    def test_a_missing_index_stops_with_a_message(self):
        (self.fx.docs / 'atlas.md').unlink()
        with self.assertRaises(SystemExit) as stop:
            self.run_main('check')
        self.assertEqual(str(stop.exception), f'{self.fx.docs / "atlas.md"} does not exist')


class FilmTest(unittest.TestCase):
    def test_a_step_takes_the_next_event_at_its_far_box(self):
        flow = {'boxes': [{'id': 'a', 'node': 'n.a'}, {'id': 'b', 'node': 'n.b'}],
                'steps': [{'kind': 'call', 'from': 'a', 'to': 'b'}, {'kind': 'return', 'from': 'b', 'to': 'a'},
                          {'kind': 'call', 'from': 'a', 'to': 'b', 'alt': {'when': '満杯'}}]}
        trace = {'events': [{'seq': 1, 'instr': 10, 'ev': 'enter', 'n': 'n.a'}, {'seq': 2, 'instr': 20, 'ev': 'enter', 'n': 'n.b'},
                            {'seq': 3, 'instr': 30, 'ev': 'enter', 'n': 'n.a'}, {'seq': 4, 'instr': 40, 'ev': 'exit', 'n': 'n.a'}]}
        self.assertEqual([s and s['instr'] for s in match(flow, trace)], [20, 40, None])


def git(where, *args):
    return subprocess.run(['git', '-C', str(where), '-c', 'user.name=t', '-c', 'user.email=t@example.com', *args],
                          capture_output=True, text=True, check=True).stdout.strip()


class SourceTest(unittest.TestCase):
    """What the set says it was made from: the map's commit, the repository's name and MyAtlas's own commit."""

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='myatlas-source-')
        self.top = Path(self.temporary.name) / 'Outer'
        self.fx = Fixture(self.top)
        git(self.top, 'init', '-q')
        git(self.top, 'add', '.')
        git(self.top, 'commit', '-q', '-m', 'map')

    def tearDown(self):
        self.temporary.cleanup()

    def test_a_checkout_gives_its_commit_marked_when_docs_change(self):
        rev = git(self.top, 'rev-parse', '--short', 'HEAD')
        self.assertEqual(stamp(self.top), rev)
        self.fx.edit('docs/atlas/atlas.md', '小さな地図', '小さな地図 2')
        self.assertEqual(stamp(self.top), rev + '+dirty')

    def test_the_repository_is_named_after_its_origin_or_its_folder(self):
        self.assertEqual(repo_name(self.top), 'Outer')
        git(self.top, 'remote', 'add', 'origin', 'git@github.com:Someone/MyComputer.git')
        self.assertEqual(repo_name(self.top), 'MyComputer')

    def test_a_copy_inside_a_checkout_does_not_take_its_commit(self):
        # A copy of the map exported into the checkout's build directory: git would answer for the checkout around it.
        copy = self.top / 'build' / 'export'
        Fixture(copy)
        self.assertIsNone(stamp(copy))
        self.assertEqual(repo_name(copy), 'export')
        self.assertIsNone(own_rev(copy))

    def test_a_copy_of_myatlas_without_its_checkout_is_at_the_commit_the_repository_pins(self):
        pinned = 'b' * 40
        git(self.top, 'update-index', '--add', '--cacheinfo', f'160000,{pinned},tools/MyAtlas')
        git(self.top, 'commit', '-q', '-m', 'pin MyAtlas')
        (self.top / 'tools' / 'MyAtlas').mkdir(parents=True)
        self.assertEqual(own_rev(self.top / 'tools' / 'MyAtlas'), pinned[:7])
        # Its own checkout says its own commit.
        git(self.top / 'tools' / 'MyAtlas', 'init', '-q')
        git(self.top / 'tools' / 'MyAtlas', 'commit', '-q', '--allow-empty', '-m', 'own')
        self.assertEqual(own_rev(self.top / 'tools' / 'MyAtlas'), git(self.top / 'tools' / 'MyAtlas', 'rev-parse', '--short', 'HEAD'))


if __name__ == '__main__':
    unittest.main()
