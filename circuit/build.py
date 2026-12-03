"""Inline the data, the trace, the listing and the script into index.html."""
import json
from pathlib import Path

here = Path(__file__).resolve().parent
def blob(name):
    return json.dumps(json.loads((here / name).read_text()), ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
html = (here / "page_head.html").read_text() + (here / "page_body.html").read_text()
html = (html.replace("__DATA__", blob("data.json")).replace("__TRACE__", blob("trace.json"))
            .replace("__LISTING__", blob("listing.json")).replace("__SCRIPT__", (here.parent / "film" / "film.js").read_text() + "\n" + (here / "page.js").read_text()))
(here / "site").mkdir(exist_ok=True)
(here / "site" / "index.html").write_text(html)
print(f"site/index.html {len(html.encode()):,} bytes")
