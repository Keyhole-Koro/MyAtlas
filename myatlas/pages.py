"""Pages drawn by hand that belong to no flow: pages/<name>/ in the map's directory.

A page explains one part of the system in whatever form suits it: an inspector, a zoomable chart, a map. It is
page.html (its own <title>, and __PAGE_DATA__ and __PAGE_SCRIPT__ where the build puts them) and page.js, which
runs after film.js, with the files in data/ that something recorded from the system: each JSON file parsed,
each picture as a data: URL, anything else as text, by file name. The build writes it to page/<name>.html and
the set puts it under the map.

Pages of one family can share parts: a line that says only `include: _folder/file` (as `<!-- … -->`, `/* … */`
or `// …`) in page.html or page.js is replaced by that file, from a folder of the pages' directory whose name
starts with _ (so the folder itself is no page).

A flow's 学ぶ lines name the pages that teach it, a course's chapters for example; the map and the film link them.
"""
import base64
import html
import json
import re
from pathlib import Path

from .project import Report

HERE = Path(__file__).resolve().parents[1]
FILES = ('page.html', 'page.js')
PLACES = ('__PAGE_DATA__', '__PAGE_SCRIPT__')
PICTURES = {'.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml'}
TAGS = re.compile(r'<(script|style)\b.*?</\1>|<[^>]+>', re.S)
MAX_TEXT = 100_000
INCLUDE = re.compile(r'^[ \t]*(?://|/\*|<!--)[ \t]*include:[ \t]*(\S+?)[ \t]*(?:\*/|-->)?[ \t]*$', re.M)


def folders(project):
    """Every pages/<name>/, in name order."""
    return sorted(p for p in project.pages.iterdir() if p.is_dir() and p.name[0] not in '._') if project.pages.is_dir() else []


def shared(project, name):
    """The shared file a page includes, or None when name is not one: a file under a _folder of the pages' directory."""
    parts = Path(name).parts
    if not parts or Path(name).is_absolute() or '..' in parts or not parts[0].startswith('_') or len(parts) < 2:
        return None
    path = project.pages / name
    return path if path.is_file() else None


def expand(project, text):
    return INCLUDE.sub(lambda m: shared(project, m.group(1)).read_text(encoding='utf-8'), text)


def check_pages(project, rep):
    for folder in folders(project):
        missing = [f for f in FILES if not (folder / f).is_file()]
        if missing:
            rep.error(project.rel(folder), f'ページに {"、".join(missing)} が無い')
            continue
        if not title_of(folder):
            rep.error(project.rel(folder / 'page.html'), 'ページに <title> が無い')
        for f in FILES:
            for name in INCLUDE.findall((folder / f).read_text(encoding='utf-8')):
                if not shared(project, name):
                    rep.error(project.rel(folder / f), f'取り込む {name} が無い（pages の _ で始まるフォルダのファイルだけ取り込める）')


def title_of(folder):
    m = re.search(r'<title>(.*?)</title>', (folder / 'page.html').read_text(encoding='utf-8'), re.S)
    return html.unescape(m.group(1).strip()) if m else ''


def description_of(folder):
    m = re.search(r'<meta\s+name="description"\s+content="([^"]*)"', (folder / 'page.html').read_text(encoding='utf-8'))
    return html.unescape(m.group(1)) if m else None


def text_of(folder):
    """What the page says, for search: its text without the markup."""
    body = (folder / 'page.html').read_text(encoding='utf-8')
    return re.sub(r'\s+', ' ', html.unescape(TAGS.sub(' ', body))).strip()[:MAX_TEXT]


def data_of(folder):
    out = {}
    data = folder / 'data'
    for p in sorted(data.iterdir()) if data.is_dir() else []:
        if not p.is_file():
            continue
        if p.suffix == '.json':
            out[p.name] = json.loads(p.read_text(encoding='utf-8'))
        elif p.suffix in PICTURES:
            out[p.name] = f'data:{PICTURES[p.suffix]};base64,' + base64.b64encode(p.read_bytes()).decode('ascii')
        else:
            out[p.name] = p.read_text(encoding='utf-8')
    return out


def page(project, index, folder, back=None):
    data = {'title': index['title'], 'map': back, 'data': data_of(folder)}
    blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    own = expand(project, (folder / 'page.js').read_text(encoding='utf-8'))
    script = '(() => {\n' + (HERE / 'film' / 'film.js').read_text(encoding='utf-8') + '\n' + own + '\n})();'
    values = {'__PAGE_DATA__': blob, '__PAGE_SCRIPT__': script}
    return re.sub('|'.join(PLACES), lambda m: values[m.group(0)], expand(project, (folder / 'page.html').read_text(encoding='utf-8')))


def write_pages(project, index, out_dir, back=None):
    """Write page/<name>.html for each page. Returns how many, or None on an error."""
    rep = Report()
    check_pages(project, rep)
    rep.show()
    if rep.errors():
        return None
    out_dir = Path(out_dir)
    written = 0
    for folder in folders(project):
        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / f'{folder.name}.html'
        out.write_text(page(project, index, folder, back), encoding='utf-8')
        print(f'wrote {project.rel(out)} ({title_of(folder)})')
        written += 1
    return written


def learn_pages(flows, where):
    """The address of each page the flows' 学ぶ lines name, seen from a page whose pages are in the folder `where`
    ('page/' from the map, '../page/' from a film); none without it, when no pages are written beside that page."""
    return {ln['page']: f'{where}{ln["page"]}.html' for f in flows for ln in f.get('learn', [])} if where else {}


def set_pages(project):
    """The pages' entries in the set, under the map."""
    out = []
    for folder in folders(project):
        entry = {'key': f'page/{folder.name}', 'title': title_of(folder), 'entry': f'page/{folder.name}.html',
                 'parent': 'map', 'text': text_of(folder)}
        if description_of(folder):
            entry['description'] = description_of(folder)
        out.append(entry)
    return out
