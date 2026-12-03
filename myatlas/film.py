"""Writing films: each flow of the map as a page that plays its steps one by one (film/flow.html).

The boxes and lines are where the map puts them (layout.js, shared with viewer.html). A step sends what it
passes from one box to the other; the context that runs it lights up. When a recorded run (traces/) went
through the flow, each step also says how many instructions the run had executed when it got there.
"""
import html
import json
import re
import subprocess
from pathlib import Path

from .build import public
from .check import load
from .project import Report
from .traces import load_traces

HERE = Path(__file__).resolve().parents[1]
TEMPLATE = HERE / 'film' / 'flow.html'
SCRIPTS = (HERE / 'film' / 'film.js', HERE / 'layout.js', HERE / 'film' / 'flow.js')
PLACES = ('__FILM_DATA__', '__FILM_TITLE__', '__FILM_SCRIPT__')


def stamp(root):
    """The commit the map was read at, marked when docs/ has changes not committed."""
    try:
        rev = subprocess.run(['git', '-C', str(root), 'rev-parse', '--short', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(['git', '-C', str(root), 'status', '--porcelain', '--', 'docs'], capture_output=True, text=True).stdout.strip()
        return rev + ('+dirty' if dirty else '')
    except (OSError, subprocess.CalledProcessError):
        return None


def match(flow, trace):
    """For each step, the first event after the previous step's that reaches the step's far box: its function
    entered (an exit for a return). None where the run has no such event, so the step says nothing."""
    node_of = {b['id']: b['node'] for b in flow['boxes']}
    last, out = -1, []
    for st in flow['steps']:
        if st.get('alt'):
            out.append(None)
            continue
        want = ('exit',) if st['kind'] == 'return' else ('enter', 'irq')
        n = node_of.get(st['to'])
        hit = next((e for e in trace['events'] if e['seq'] > last and e.get('n') == n and e['ev'] in want), None)
        if hit:
            last = hit['seq']
            out.append({'seq': hit['seq'], 'instr': hit['instr'], 'thread': hit.get('thread')})
        else:
            out.append(None)
    return out


def trace_for(flow, traces):
    """The run that reaches most of the flow's steps, if any reaches two."""
    best = None
    for tr in traces:
        steps = match(flow, tr)
        hits = sum(1 for s in steps if s)
        if hits >= 2 and (best is None or hits > best[0]):
            best = (hits, tr, steps)
    if not best:
        return None
    _, tr, steps = best
    return {'title': tr.get('title', tr['id']), 'date': tr.get('date', ''), 'steps': steps}


def nodes_for(flow, nodes):
    """The nodes the page shows: the boxes', the steps', what they carry, and every execution context (the
    colours of who runs are given by order among all of them, as in the viewer)."""
    want = {b['node'] for b in flow['boxes']} | {r['node'] for r in flow.get('regions', [])}
    for st in flow['steps']:
        want.add(st.get('ref'))
        if st.get('data', {}).get('schema'):
            want.add(st['data']['schema'])
        for op in st.get('ops', []):
            want.add(op['node'])
    keep = ('kind', 'title', 'layer', 'run', 'kernel', 'shape', 'code')
    return {k: {f: v for f, v in n.items() if f in keep} for k, n in nodes.items() if k in want or n['kind'] == 'context'}


def page(project, index, layers, nodes, flow, traces, rev, back=None):
    trace = trace_for(flow, traces)
    rel = project.rel(project.docs / 'flows' / f'{flow["id"]}.md')
    sources = [f'流れは {rel} に書いた手順です（{index["title"]}{"、" + rev if rev else ""}）。'
               '箱の置き場所と線の道筋は、地図と同じ計算（MyAtlas の layout.js）で決めています。',
               '札に出るのは、手順の「渡す」に書いたデータの名前です。札が動く速さと順番は見やすさのためで、かかる時間ではありません。',
               '色は、そのとき CPU で走っているもの（実行の文脈の「走る」）で、地図の「色：誰が走っているか」と同じです。']
    if trace:
        sources.append(f'「ここまで n 命令」は、記録「{trace["title"]}」（{trace["date"][:10]}）の始まりから、'
                       'その手順の行き先の関数に入るまでに CPU が実行した命令の数です（戻りは、戻った時）。')
    data = {'title': index['title'], 'layers': layers, 'nodes': public(nodes_for(flow, nodes)), 'flow': public(flow),
            'trace': trace, 'sources': sources, 'map': f'{back}#flow={flow["id"]}' if back else None}
    text = TEMPLATE.read_text(encoding='utf-8')
    blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    script = '(() => {\n' + '\n'.join(p.read_text(encoding='utf-8') for p in SCRIPTS) + '\n})();'
    values = {'__FILM_DATA__': blob, '__FILM_TITLE__': html.escape(f'{flow["tab"]}（流れの動画）'), '__FILM_SCRIPT__': script}
    return re.sub('|'.join(PLACES), lambda m: values[m.group(0)], text)


def films(project, out_dir, only=None, back=None):
    """Write a film of each flow (or of those named) into out_dir. back is the map's page, relative to out_dir."""
    rep = Report()
    index, layers, nodes, flows, _papers = load(project, rep)
    if rep.errors():
        rep.show()
        return 1
    traces = load_traces(project, nodes, rep)
    rep.show()
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    rev = stamp(project.root)
    chosen = [f for f in flows if not only or f['id'] in only]
    if only and len(chosen) != len(set(only)):
        print(f'no such flow: {", ".join(sorted(set(only) - {f["id"] for f in chosen}))}')
        return 1
    for f in chosen:
        out = out_dir / f'{f["id"]}.html'
        out.write_text(page(project, index, layers, nodes, f, traces, rev, back), encoding='utf-8')
        print(f'wrote {project.rel(out)} ({sum(1 for s in f["steps"] if not s.get("alt"))} steps)')
    return 0
