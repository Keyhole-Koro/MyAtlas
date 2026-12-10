"""Writing the viewer: one HTML page with the whole map in it."""
import html
import json
import re
from pathlib import Path

from .check import load
from .pages import learn_pages
from .project import Report
from .traces import load_traces

TEMPLATE = Path(__file__).resolve().parents[1] / 'viewer.html'
# The map's geometry, which the films share (layout.js); the viewer takes it in where it says __ATLAS_LAYOUT__.
LAYOUT = Path(__file__).resolve().parents[1] / 'layout.js'
PLACES = ('__ATLAS_DATA__', '__ATLAS_TITLE__', '__ATLAS_DOCS__', '__ATLAS_LAYOUT__')


def public(obj):
    """Drop what only the reader and the checker use (keys starting with _)."""
    if isinstance(obj, dict):
        return {k: public(v) for k, v in obj.items() if not k.startswith('_')}
    if isinstance(obj, list):
        return [public(v) for v in obj]
    return obj


def page(project, rep, template=TEMPLATE, films=False):
    """The viewer's HTML, or None when the map has errors. With films, each flow links to its film (film/<flow>.html),
    and a flow or paper to the pages its 学ぶ lines name (page/<name>.html), which are written with the films."""
    index, layers, nodes, flows, papers = load(project, rep)
    if rep.errors():
        return None
    traces = load_traces(project, nodes, rep)
    data = {'title': index['title'], 'docs': project.rel(project.docs), 'how': index['how'], 'layers': layers,
            'nodes': public(nodes), 'flows': public(flows), 'papers': public(papers), 'traces': traces}
    if films:
        data['films'] = {f['id']: f'film/{f["id"]}.html' for f in flows}
        data['pages'] = learn_pages(flows + list(papers.values()), 'page/')
    text = Path(template).read_text(encoding='utf-8')
    missing = [p for p in PLACES if p not in text]
    if missing:
        rep.error(str(template), f'{", ".join(missing)} が雛形に無い')
        return None
    # Every < as \u003c: the same string to the script, and nothing in it the HTML parser can take for
    # </script> or <!--, which would end or swallow the script element.
    blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    values = {'__ATLAS_DATA__': blob, '__ATLAS_TITLE__': html.escape(index['title']), '__ATLAS_DOCS__': html.escape(data['docs']),
              '__ATLAS_LAYOUT__': LAYOUT.read_text(encoding='utf-8')}
    # One pass, so a title or docs path that spells a placeholder stays text.
    text = re.sub('|'.join(PLACES), lambda m: values[m.group(0)], text)
    return text, (len(nodes), len(flows), len(papers))


def build(project, out, films=True):
    """The viewer, and beside it a film of each flow (film/), which the viewer links to."""
    rep = Report()
    result = page(project, rep, films=films)
    rep.show()
    if result is None:
        return 1
    text, (n, f, p) = result
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding='utf-8')
    print(f'wrote {project.rel(out)} ({n} nodes, {f} flows, {p} papers)')
    if films:
        from .film import films as write_films, set_file
        from .pages import set_pages, write_pages
        code = write_films(project, out.parent / 'film', back='../index.html', pages='../page/')
        index, _layers, nodes, flows, _papers = load(project, Report())
        written = write_pages(project, index, out.parent / 'page', back='../index.html') if code == 0 else None
        if written is None:
            return 1
        if out.name == 'index.html':
            # The map, its films and the pages, as one set for `artifact publish <dir>`.
            sets = set_file(project, index, nodes, flows)
            sets['pages'] += set_pages(project)
            (out.parent / 'artifact-set.json').write_text(json.dumps(sets, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
            more = f' and {written} pages' if written else ''
            print(f'wrote {project.rel(out.parent / "artifact-set.json")} (the map, {len(flows)} films{more} as one set)')
        return 0
    return 0
