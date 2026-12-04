"""Command line for MyAtlas."""
import argparse
from pathlib import Path

from .build import build
from .film import check_films, films
from .pages import check_pages
from .check import load
from .project import Project, Report


def parser():
    root = argparse.ArgumentParser(prog='myatlas', description='Check a document map against the code, and build its viewer.')
    root.add_argument('--root', type=Path, default=Path.cwd(),
                      help='the directory the code paths in the text are relative to (default: the current one)')
    root.add_argument('--docs', type=Path, help='the map (default: ROOT/docs/atlas)')
    commands = root.add_subparsers(dest='command', required=True)
    commands.add_parser('check', help='report what no longer matches; exit 1 on an error')
    page = commands.add_parser('build', help='write the viewer, one HTML page')
    page.add_argument('out', type=Path, nargs='?', help='default: ROOT/build/atlas/index.html')
    film = commands.add_parser('film', help='write each flow as a page that plays its steps, one page per flow')
    film.add_argument('out', type=Path, nargs='?', help='the directory (default: ROOT/build/atlas/film)')
    film.add_argument('--flow', action='append', help='only this flow (may repeat)')
    return root


def main(argv=None):
    args = parser().parse_args(argv)
    project = Project(args.root, args.docs)
    if not project.index.is_file():
        raise SystemExit(f'{project.index} does not exist')
    if args.command == 'check':
        rep = Report()
        _index, _layers, nodes, flows, _papers = load(project, rep)
        check_films(project, flows, nodes, rep)
        check_pages(project, rep)
        rep.show()
        return 1 if rep.errors() else 0
    if args.command == 'film':
        return films(project, args.out or project.root / 'build' / 'atlas' / 'film', args.flow)
    return build(project, args.out or project.root / 'build' / 'atlas' / 'index.html')
