"""Writing films: each flow of the map as a page that plays its steps one by one (film/flow.html).

The boxes and lines are where the map puts them (layout.js, shared with viewer.html). A step sends what it
passes from one box to the other; the context that runs it lights up. When a recorded run (traces/) went
through the flow, each step also says how many instructions the run had executed when it got there.

A flow's 学ぶ lines name the map's pages that teach it (a course's chapters); the film links them on its last step.

A flow can instead have a film drawn by hand for it, in films/<flow>/: page.html and page.js, with a figure
shaped for that flow rather than boxes and lines. It is given the run that goes through the flow most, every
event as recorded, and the pictures of the screen kept with the run, and it says itself where the run no
longer tells its story. Its page takes the flow's place in the set, so its address stays the same.
"""
import base64
import html
import json
import re
import subprocess
from pathlib import Path

from .build import public
from .check import load
from .pages import learn_pages
from .project import Report, leaves
from .traces import load_traces

HERE = Path(__file__).resolve().parents[1]
TEMPLATE = HERE / 'film' / 'flow.html'
SCRIPTS = (HERE / 'film' / 'film.js', HERE / 'layout.js', HERE / 'film' / 'flow.js')
PLACES = ('__FILM_DATA__', '__FILM_TITLE__', '__FILM_SCRIPT__')


def git(where, *args):
    """What a git command in `where` prints, or None when there is no git or no repository."""
    try:
        return subprocess.run(['git', '-C', str(where), *args], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def toplevel(path):
    """Whether path is the top of a git work tree (a checkout, a worktree, a submodule). A folder inside one is not:
    git would answer for the repository around it, as for a copy of the map exported into its build directory."""
    top = git(path, 'rev-parse', '--show-toplevel')
    return bool(top) and Path(top).resolve() == Path(path).resolve()


def stamp(root):
    """The commit the map was read at, marked when docs/ has changes not committed; None outside a checkout."""
    rev = git(root, 'rev-parse', '--short', 'HEAD') if toplevel(root) else None
    if not rev:
        return None
    return rev + ('+dirty' if git(root, 'status', '--porcelain', '--', 'docs') else '')


def repo_name(root):
    """The repository's name, as the artifact CLI names projects: from the origin remote, else the folder of the main
    checkout (a worktree's folder is named for its task), else the root's folder."""
    if toplevel(root):
        url = git(root, 'remote', 'get-url', 'origin')
        name = re.sub(r'\.git$', '', re.split(r'[/:]', url.rstrip('/'))[-1]) if url else ''
        if name:
            return name
        common = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir')
        if common:
            common = Path(common)
            name = common.parent.name if common.name == '.git' else re.sub(r'\.git$', '', common.name)
            if name:
                return name
    return Path(root).resolve().name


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


def best_trace(flow, traces, least=2):
    """(hits, run, steps) for the run that reaches most of the flow's steps, if any reaches `least`."""
    best = None
    for tr in traces:
        steps = match(flow, tr)
        hits = sum(1 for s in steps if s)
        if hits >= least and (best is None or hits > best[0]):
            best = (hits, tr, steps)
    return best


def trace_for(flow, traces):
    """The run that reaches most of the flow's steps, if any reaches two."""
    best = best_trace(flow, traces)
    if not best:
        return None
    _, tr, steps = best
    return {'title': tr.get('title', tr['id']), 'date': tr.get('date', ''), 'steps': steps}


# ---- films drawn by hand ----

HANDMADE_FILES = ('page.html', 'page.js')
# What a hand-drawn film is given of each event: as recorded, but for what only MyProfiler reads.
RAW_KEEP = ('seq', 'instr', 'clock', 'thread', 'program', 'fn', 'ev', 'cause', 'trap', 'syscall', 'service',
            'interrupted', 'frame', 'method', 'from', 'unwound')
# The functions a hand-drawn film looks for in its run: enter('ns.fn') and exit('ns.fn') in its page.js.
USES = re.compile(r"""\b(?:enter|exit)\(\s*['"]([\w.]+)['"]\s*\)""")


def handmade(project, flow_id):
    """films/<flow>/, when a film has been drawn by hand for the flow."""
    folder = project.films / flow_id
    return folder if (folder / 'page.html').is_file() else None


def raw_trace(project, trace_id):
    return json.loads((project.traces / f'{trace_id}.json').read_text(encoding='utf-8'))


def check_films(project, flows, nodes, rep, traces=None):
    """Each films/<name>/ is a flow's, has both its files, and looks only for functions its run watched."""
    if not project.films.is_dir():
        return
    by_id = {f['id']: f for f in flows}
    for folder in sorted(p for p in project.films.iterdir() if p.is_dir()):
        where = project.rel(folder)
        if folder.name not in by_id:
            rep.error(where, f'手描きの動画 {folder.name} の流れが無い（films/ の下の名前は流れの名前）')
            continue
        missing = [f for f in HANDMADE_FILES if not (folder / f).is_file()]
        if missing:
            rep.error(where, f'手描きの動画に {"、".join(missing)} が無い')
            continue
        if traces is None:
            traces = load_traces(project, nodes, Report())
        best = best_trace(by_id[folder.name], traces, least=1)
        if not best:
            rep.error(where, f'手描きの動画が再生する記録が無い（流れ {folder.name} を通る記録を traces/ に置く）')
            continue
        tid = best[1]['id']
        watched = {w.get('fn') for w in raw_trace(project, tid).get('watched', []) if isinstance(w, dict)}
        script = folder / 'page.js'
        for no, line in enumerate(script.read_text(encoding='utf-8').splitlines(), 1):
            for name in USES.findall(line):
                if name not in watched:
                    rep.error(f'{project.rel(script)}:{no}', f'記録 {tid} は {name} を見張っていない（記録を取り直すか、ページを直す）')


def pictures(project, run):
    """The pictures of the screen kept with a run (run.pictures.folder, beside the trace), as data: URLs."""
    folder = (run.get('pictures') or {}).get('folder')
    if not folder or leaves(folder):
        return {}
    path = project.traces / folder
    return {p.stem: 'data:image/png;base64,' + base64.b64encode(p.read_bytes()).decode('ascii')
            for p in sorted(path.glob('*.png'))} if path.is_dir() else {}


def handmade_page(project, index, nodes, flow, traces, folder, back=None, pages=None):
    """films/<flow>/page.html with film.js and its page.js, given the flow, its run as recorded and the pictures, and
    where the pages its 学ぶ lines name are."""
    _, tr, _ = best_trace(flow, traces, least=1)
    raw = raw_trace(project, tr['id'])
    run = raw.get('run', {}) if isinstance(raw.get('run'), dict) else {}
    trace = {'id': tr['id'], 'title': raw.get('title', tr['id']), 'date': raw.get('date', ''), 'build': raw.get('build', {}),
             'run': run, 'threads': raw.get('threads', {}),
             'watched': [w.get('fn') for w in raw.get('watched', []) if isinstance(w, dict)],
             'events': [{k: e[k] for k in RAW_KEEP if k in e} for e in raw.get('events', []) if isinstance(e, dict)]}
    data = {'title': index['title'], 'flow': public(flow), 'nodes': public(nodes_for(flow, nodes)), 'trace': trace,
            'frames': pictures(project, run), 'map': f'{back}#flow={flow["id"]}' if back else None,
            'pages': learn_pages([flow], pages)}
    blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    script = '(() => {\n' + (HERE / 'film' / 'film.js').read_text(encoding='utf-8') + '\n' + (folder / 'page.js').read_text(encoding='utf-8') + '\n})();'
    values = {'__FILM_DATA__': blob, '__FILM_TITLE__': html.escape(f'{flow["tab"]}（流れの動画）'), '__FILM_SCRIPT__': script}
    return re.sub('|'.join(PLACES), lambda m: values[m.group(0)], (folder / 'page.html').read_text(encoding='utf-8'))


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


def page(project, index, layers, nodes, flow, traces, back=None, pages=None):
    trace = trace_for(flow, traces)
    rel = project.rel(project.docs / 'flows' / f'{flow["id"]}.md')
    # Which commit it was made from is the set's to say (the bar above the page), so the film stays the same
    # from commit to commit until what it shows changes.
    sources = [f'流れは {rel} に書いた手順です（{index["title"]}）。'
               '箱の置き場所と線の道筋は、地図と同じ計算（MyAtlas の layout.js）で決めています。',
               '札に出るのは、手順の「渡す」に書いたデータの名前です。札が動く速さと順番は見やすさのためで、かかる時間ではありません。',
               '色は、そのとき CPU で走っているもの（実行の文脈の「走る」）で、地図の「色：誰が走っているか」と同じです。']
    if trace:
        sources.append(f'「ここまで n 命令」は、記録「{trace["title"]}」（{trace["date"][:10]}）の始まりから、'
                       'その手順の行き先の関数に入るまでに CPU が実行した命令の数です（戻りは、戻った時）。')
    data = {'title': index['title'], 'layers': layers, 'nodes': public(nodes_for(flow, nodes)), 'flow': public(flow),
            'trace': trace, 'sources': sources, 'map': f'{back}#flow={flow["id"]}' if back else None,
            'pages': learn_pages([flow], pages)}
    text = TEMPLATE.read_text(encoding='utf-8')
    blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    script = '(() => {\n' + '\n'.join(p.read_text(encoding='utf-8') for p in SCRIPTS) + '\n})();'
    values = {'__FILM_DATA__': blob, '__FILM_TITLE__': html.escape(f'{flow["tab"]}（流れの動画）'), '__FILM_SCRIPT__': script}
    return re.sub('|'.join(PLACES), lambda m: values[m.group(0)], text)


LINK = re.compile(r'!?\[\[([\w.\-]+)\]\]')
MAX_TEXT = 100_000


def plain(text, nodes):
    """Text with each [[id]] as the node's title, as a reader sees it."""
    return LINK.sub(lambda m: nodes[m.group(1)]['title'] if m.group(1) in nodes else m.group(1), text or '')


# What the film and the map say before the pages a flow's 学ぶ lines name.
LEARN_LEAD = 'コードを読みながら学ぶ：'


def flow_text(flow, nodes):
    """What a film says, for search: its title, then each step's words, then the pages that teach it."""
    lines = [flow['tab'], flow.get('title', '')]
    for i, st in enumerate(flow['steps']):
        lines.append(f'{i + 1}. {st.get("verb", "")} {plain(st.get("label", ""), nodes)} {plain((st.get("data") or {}).get("note", ""), nodes)}'.strip())
    if flow.get('learn'):
        lines.append(LEARN_LEAD + '・'.join(ln['label'] for ln in flow['learn']))
    return '\n'.join(x for x in lines if x)[:MAX_TEXT]


def map_text(index, nodes, flows):
    """What the map says, for search: every node's title and text, then the flows."""
    lines = [index['title']]
    for nid, n in nodes.items():
        lines.append(f'{n["title"]}（{nid}） {plain(n.get("text", ""), nodes)}'.strip())
    lines += [flow_text(f, nodes) for f in flows]
    return '\n'.join(lines)[:MAX_TEXT]


def own_rev(here=HERE):
    """MyAtlas's own commit: its checkout's; in a copy without one (exported at a commit), the commit the repository
    around it pins it at as a submodule; else None."""
    if toplevel(here):
        return git(here, 'rev-parse', '--short', 'HEAD')
    top = git(here, 'rev-parse', '--show-toplevel')
    try:
        rel = Path(here).resolve().relative_to(Path(top).resolve()) if top else None
    except ValueError:
        rel = None
    pinned = (git(top, 'ls-tree', 'HEAD', '--', str(rel)) or '').split() if rel else []
    return pinned[2][:7] if len(pinned) >= 3 and pinned[1] == 'commit' else None


def set_file(project, index, nodes, flows):
    """artifact-set.json: the map and its films as pages of one set, so `artifact publish build/atlas` makes each a
    page of its own (the films under the map) and publishing again updates the same pages."""
    rev, mine = stamp(project.root), own_rev()
    source = {'repo': repo_name(project.root), 'generator': f'MyAtlas {mine}' if mine else 'MyAtlas'}
    if rev:
        source['commit'] = rev.split('+')[0]
        if rev.endswith('+dirty'):
            source['dirty'] = True
    pages = [{'key': 'map', 'title': index['title'], 'entry': 'index.html', 'text': map_text(index, nodes, flows)}]
    for f in flows:
        pages.append({'key': f'film/{f["id"]}', 'title': f'{f["tab"]}（流れの動画）', 'description': f.get('title') or f['tab'],
                      'entry': f'film/{f["id"]}.html', 'parent': 'map', 'text': flow_text(f, nodes)})
    return {'set': 'atlas', 'title': index['title'], 'source': source, 'pages': pages}


def films(project, out_dir, only=None, back=None, pages=None):
    """Write a film of each flow (or of those named) into out_dir. back is the map's page and pages the folder of
    the pages, both relative to out_dir."""
    rep = Report()
    index, layers, nodes, flows, _papers = load(project, rep)
    if rep.errors():
        rep.show()
        return 1
    traces = load_traces(project, nodes, rep)
    check_films(project, flows, nodes, rep, traces)
    rep.show()
    if rep.errors():
        return 1
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    chosen = [f for f in flows if not only or f['id'] in only]
    if only and len(chosen) != len(set(only)):
        print(f'no such flow: {", ".join(sorted(set(only) - {f["id"] for f in chosen}))}')
        return 1
    for f in chosen:
        out = out_dir / f'{f["id"]}.html'
        folder = handmade(project, f['id'])
        if folder:
            out.write_text(handmade_page(project, index, nodes, f, traces, folder, back, pages), encoding='utf-8')
            print(f'wrote {project.rel(out)} (drawn by hand: {project.rel(folder)})')
            continue
        out.write_text(page(project, index, layers, nodes, f, traces, back, pages), encoding='utf-8')
        print(f'wrote {project.rel(out)} ({sum(1 for s in f["steps"] if not s.get("alt"))} steps)')
    return 0
