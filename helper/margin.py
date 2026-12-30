#!/usr/bin/env python3
"""Adds pages to Margin and reads back what you marked. Works on the same files the extension does.

  margin.py add URL --project P [--title T] [--file saved.html|paper.pdf] [--select CSS]
  margin.py read [--project P]     your highlights, comments and drawings, as text
  margin.py list                   every page, its project and how many notes

A PDF becomes a plain page, figures kept, so it can be marked in the Library.
Adding a page that has notes is refused, so nothing you wrote is ever lost.
"""
import argparse, base64, html, ipaddress, json, os, re, socket, statistics, subprocess, sys, tempfile, time, urllib.request
from urllib.parse import parse_qsl, quote, urlencode, urljoin, urlsplit, urlunsplit

ROOT = os.path.expanduser("~/Margin")
PAGES = os.path.join(ROOT, "pages")
AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
STYLE = """body{font:16px/1.6 Verdana,sans-serif;color:#444;background:#fff;max-width:720px;margin:auto;padding:24px 20px 80px}
h1,h2,h3{color:#222;line-height:1.3}h1{font-size:1.5em}h2{font-size:1.2em;margin-top:2em}h3{font-size:1.05em}a{color:#3273dc}
img{max-width:100%;height:auto}table{border-collapse:collapse;font-size:.85em;max-width:100%}td,th{border:1px solid #ddd;padding:4px 8px;vertical-align:top}
.from{font-size:.8em;color:#777}.pg{font-size:.75em;color:#aaa;margin:2em 0 .5em}"""

LOCK = """<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">"""


def page_id(url):
    """The extension's own idOf(cleanUrl(url)), run by node so the two can't disagree on a page's folder."""
    source = open(os.path.join(ROOT, "source/ext/background.js")).read()
    part = source[source.index("const TRACKING") : source.index("// One change at a time")]
    code = part + ";const u=cleanUrl(process.argv[1]);console.log(JSON.stringify([u,idOf(u)]))"
    return json.loads(subprocess.run(["node", "-e", code, url], capture_output=True, text=True, check=True).stdout)


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".new", "w") as f:
        f.write(text)
    os.replace(path + ".new", path)


def public(url):
    """Refuses anything but a public web address, since a page picks its pictures' addresses and
    could name a file on this Mac (file:///...) or something on the home network."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError(f"Not a web address: {url[:80]}")
    for found in socket.getaddrinfo(parts.hostname, parts.port or 443, type=socket.SOCK_STREAM):
        if not ipaddress.ip_address(found[4][0].split("%")[0]).is_global:
            raise ValueError(f"Not a public address: {parts.hostname}")


class Redirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        public(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


# Built by hand, with no way to open file:, ftp: or data: addresses.
WEB = urllib.request.OpenerDirector()
for part in (urllib.request.ProxyHandler, urllib.request.HTTPHandler, urllib.request.HTTPSHandler, urllib.request.HTTPDefaultErrorHandler, urllib.request.HTTPErrorProcessor, Redirects):
    WEB.add_handler(part())


def fetch(url):
    public(url)
    with WEB.open(urllib.request.Request(url, headers={"User-Agent": AGENT}), timeout=40) as r:
        return r.read()


def image_kind(data):
    """What picture the bytes are, or None when they aren't one."""
    if data[:4] == b"\x89PNG":
        return "image/png"
    if data[:3] == b"GIF":
        return "image/gif"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:12] in (b"ftypavif", b"ftypavis"):
        return "image/avif"


def picture(data, kind):
    return f"data:{kind};base64,{base64.b64encode(data).decode()}"


def article(raw, url, select):
    from bs4 import BeautifulSoup, Comment

    soup = BeautifulSoup(raw, "lxml")
    title = soup.title.get_text(" ", strip=True) if soup.title else ""
    body = soup.select_one(select) if select else (soup.find("article") or soup.find("main") or soup.body)
    if not body:
        sys.exit(f"Nothing on the page matches {select}")
    for node in body.find_all(["script", "style", "noscript", "iframe", "form", "button", "svg", "nav", "aside", "input", "video", "object", "embed", "template", "link", "meta"]):
        node.decompose()
    for node in body.find_all(string=lambda s: isinstance(s, Comment)):
        node.extract()
    for node in body.find_all(True):
        level = re.match(r"Heading(\d)", " ".join(node.get("class", [])))
        if node.name == "p" and level:
            node.name = "h2" if level[1] == "1" else "h3"
        keep = {k: node[k] for k in ("href", "src", "alt", "colspan", "rowspan", "id") if node.has_attr(k)}
        if keep.get("href") and not keep["href"].startswith("#"):
            keep["href"] = urljoin(url, re.sub(r"[\x00-\x20\x7f-\xa0]", "", keep["href"]))
            if not re.match(r"(https?|mailto|tel):", keep["href"], re.I):
                del keep["href"]
        node.attrs = keep
        if node.name == "img":
            try:
                src = urljoin(url, keep["src"])
                data = b"" if src.startswith("data:") else fetch(src)
                kind = image_kind(data)
                if kind and len(data) > 3000:
                    node["src"] = picture(data, kind)
                else:
                    node.decompose()
            except Exception:
                if node.attrs is not None:
                    node.decompose()
    return title, str(body)


def pdf(path):
    """Lines of the PDF, joined back into paragraphs, with a picture of whatever sits under each figure's caption."""
    from bs4 import BeautifulSoup

    xml = subprocess.run(["pdftohtml", "-xml", "-i", "-hidden", "-stdout", path], capture_output=True).stdout
    soup = BeautifulSoup(xml, "xml")
    fonts = {f["id"]: int(f["size"]) for f in soup.find_all("fontspec")}
    pages, weight = [], {}
    for page in soup.find_all("page"):
        rows = []
        for t in page.find_all("text"):
            text = t.get_text()
            if not text.strip():
                continue
            top, left, size = int(t["top"]), int(t["left"]), fonts.get(t["font"], 12)
            rows.append(dict(top=top, left=left, right=left + int(t["width"]), h=int(t["height"]), size=size, bold=t.find("b") is not None, text=text))
            weight[size] = weight.get(size, 0) + len(text)
        # Words on one line can sit a point or two apart, so gather lines before reading across.
        rows.sort(key=lambda r: r["top"])
        level = -99
        for r in rows:
            if r["top"] - level > max(3, r["h"] * 0.3):
                level = r["top"]
            r["row"] = level
        rows.sort(key=lambda r: (r["row"], r["left"]))
        long = [round(r["left"] / 4) * 4 for r in rows if len(r["text"]) > 40]
        edge = statistics.mode(long) if long else 0
        lines = []
        for r in rows:
            last = lines[-1] if lines else None
            if last and r["row"] == last["row"] and r["left"] - last["right"] < 24 and not (last["left"] < edge - 80 and abs(r["left"] - edge) < 12):
                last["text"] += ("" if last["text"].endswith(" ") or r["left"] - last["right"] < 3 else " ") + r["text"]
                last["right"], last["bold"] = max(last["right"], r["right"]), last["bold"] and r["bold"]
            else:
                lines.append(r)
        # A bare number is a footnote's mark.
        lines = [l for l in lines if not re.fullmatch(r"\s*\d{1,2}\s*", l["text"])]
        pages.append((int(page["number"]), int(page["height"]), int(page["width"]), lines))
    # What repeats at the top or bottom of page after page is a header or footer.
    bare = lambda l: re.sub(r"[\W\d_]+", "", l["text"]).lower()
    edges = [{bare(l) for l in lines if l["top"] < h * 0.09 or l["top"] > h * 0.9} for _, h, _, lines in pages]
    often = {t for e in edges for t in e if sum(t in other for other in edges) >= 3}
    pages = [(n, h, w, [l for l in lines if not ((l["top"] < h * 0.09 or l["top"] > h * 0.9) and bare(l) in often)]) for n, h, w, lines in pages]
    normal = max(weight, key=weight.get)
    out, para = [], ""

    def end():
        nonlocal para
        if para.strip():
            tag, text = ("li", para.lstrip("• ").strip()) if para.lstrip().startswith("•") else ("p", para.strip())
            out.append(f"<{tag}>{html.escape(text)}</{tag}>" if tag == "p" else f"<ul><li>{html.escape(text)}</li></ul>")
        para = ""

    for number, height, width, lines in pages:
        mains = [round(l["left"] / 4) * 4 for l in lines if len(l["text"]) > 40]
        edge = statistics.mode(mains) if mains else 0
        below = 0
        # Headings out in the side margin read as one, just above the words they're beside.
        side = [l for l in lines if l["right"] < edge + 12 and l["left"] < edge - 80]
        lines = [l for l in lines if l not in side]
        groups = []
        for l in side:
            if groups and l["top"] - groups[-1]["end"] < l["h"] * 1.3:
                groups[-1]["text"] += " " + l["text"].strip()
                groups[-1]["end"] = l["top"]
            else:
                groups.append(dict(l, end=l["top"], text=l["text"].strip(), side=True))
        for g in groups:
            at = next((i for i, l in enumerate(lines) if l["top"] >= g["top"] - 6), len(lines))
            lines.insert(at, g)
        gaps = [b["top"] - a["top"] for a, b in zip(lines, lines[1:]) if 0 < b["top"] - a["top"] < 60]
        step = statistics.median(gaps) if gaps else 20
        fresh = True
        for i, line in enumerate(lines):
            text, before = line["text"], lines[i - 1] if i else None
            gap = line["top"] - before["top"] if before else 0
            if line["top"] < below:
                continue
            after = lines[i + 1] if i + 1 < len(lines) else None
            heading = line.get("side") or len(text) < 110 and (line["size"] >= normal + 2 or (line["bold"] and not text.strip().endswith(".")))
            runs_on = text.rstrip().endswith("-") or (after and after["text"].lstrip()[:1].islower() and after["top"] - line["top"] < line["h"] * 1.6)
            heading = heading and (line.get("side") or not runs_on)
            if heading and re.fullmatch(r"\s*References\s*", text):
                end()
                return "\n".join(out + ["<h2>References</h2><p>Left out here. They're in the PDF.</p>"])
            starts = (not before and para.lstrip().startswith("•") and para.rstrip().endswith(".")) or text.lstrip().startswith("•") or (before and gap > step * 1.45) or (before and edge + 8 < line["left"] < edge + 60 and before["left"] <= edge + 8 and not para.lstrip().startswith("•") and (not after or after["left"] <= edge + 8)) or (before and abs(before["size"] - line["size"]) > 2 and not para.endswith("-"))
            if heading or starts:
                end()
            if fresh:
                mark = f'<div class="pg">page {number}</div>'
                fresh = False
                if not para:
                    out.append(mark)
            if heading:
                figure = re.match(r"\s*(Figure|Table) \d+", text)
                joined = out and out[-1].startswith("<h2>") and before and gap < line["h"] * 1.5 and not figure and not line.get("side")
                if joined:
                    out[-1] = out[-1][:-5] + " " + html.escape(text.strip()) + "</h2>"
                else:
                    out.append(f"<{'h3' if figure else 'h2'}>{html.escape(text.strip())}</{'h3' if figure else 'h2'}>")
                if figure:
                    top = line["top"] + line["h"]
                    under = next((l["top"] for l in lines[i + 1 :] if l["size"] >= normal - 3 and len(l["text"]) > 45), int(height * 0.93))
                    if under - top > 60:
                        k, name = 150 / 108 * 1.0, tempfile.mktemp()
                        subprocess.run(["pdftoppm", "-r", "150", "-f", str(number), "-l", str(number), "-x", "0", "-y", str(int(top * k)), "-W", str(int(width * k)), "-H", str(int((under - top) * k)), "-jpeg", "-singlefile", path, name], check=True)
                        out.append(f'<p><img alt="{html.escape(text.strip())}" src="{picture(open(name + ".jpg", "rb").read(), "image/jpeg")}"></p>')
                        os.remove(name + ".jpg")
                        below = under - 4
                continue
            word = text.strip()
            para = para[:-1] + word if re.search(r"[a-z]-$", para) and word[:1].islower() else f"{para} {word}" if para else word
    end()
    return "\n".join(out)


def records():
    found = []
    for name in sorted(os.listdir(PAGES)):
        try:
            found.append(json.load(open(os.path.join(PAGES, name, "notes.json"))))
        except (OSError, ValueError):
            pass
    return sorted(found, key=lambda r: -r.get("updated", 0))


def add(a):
    url, ident = page_id(a.url)
    folder = os.path.join(PAGES, ident)
    path = os.path.join(folder, "notes.json")
    if os.path.exists(path):
        old = json.load(open(path))
        if old.get("notes") or old.get("pageNote"):
            sys.exit(f"Already in Margin with notes, so left alone: {old['title']}")
    raw = open(a.file, "rb").read() if a.file else fetch(a.url)
    if raw[:4] == b"%PDF":
        with tempfile.NamedTemporaryFile(suffix=".pdf") as f:
            f.write(raw)
            f.flush()
            found, body = "", pdf(f.name)
    else:
        found, body = article(raw, a.url, a.select)
    title = a.title or found or url
    now = int(time.time() * 1000)
    write(os.path.join(folder, "page.html"), f'<!doctype html>\n<html lang="en"><head><meta charset="utf-8">{LOCK}<title>{html.escape(title)}</title><style>{STYLE}</style></head><body><h1>{html.escape(title)}</h1><p class="from"><a href="{html.escape(url)}">{html.escape(url)}</a></p>\n{body}</body></html>')
    names_path = os.path.join(ROOT, "projects.json")
    names = json.load(open(names_path)) if os.path.exists(names_path) else []
    if a.project and a.project not in names:
        write(names_path, json.dumps(names + [a.project], indent=2))
    write(path, json.dumps(dict(id=ident, url=url, title=title, created=now, updated=now, project=a.project, notes=[], pageNote="", copies=[dict(file="page.html", saved=now)]), indent=2))
    print(f"Added {title} ({len(re.sub('<[^>]+>', ' ', body).split())} words)")


def read(a):
    for r in records():
        if (a.project and r.get("project") != a.project) or not (r["notes"] or r.get("pageNote")):
            continue
        print(f"\n## {r['title']}\n{r['url']}")
        if r.get("pageNote"):
            print(f"Whole page: {r['pageNote']}")
        by = {n["id"]: n for n in r["notes"]}
        marked = {n.get("by") for n in r["notes"] if n.get("kind") == "drawing"}
        for n in r["notes"]:
            if n.get("kind") == "drawing":
                if n.get("by") not in by and n["at"].get("quote"):
                    print(f'Drew a mark by: "{n["at"]["quote"]["exact"]}"')
            elif n.get("kind") == "text":
                print(f"Wrote: {n['comment']}" + (f'  (beside "{n["at"]["quote"]["exact"]}")' if (n.get("at") or {}).get("quote") else ""))
            else:
                print(f'> {" ".join(n["quote"]["exact"].split())}' + ("\n  (Drew a mark by this one, so it matters)" if n["id"] in marked else "") + (f"\n  Comment: {n['comment']}" if n.get("comment") else ""))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="do", required=True)
    s = sub.add_parser("add")
    s.add_argument("url")
    s.add_argument("--project", default="")
    for name in ("title", "file", "select"):
        s.add_argument("--" + name)
    sub.add_parser("read").add_argument("--project")
    sub.add_parser("list")
    a = p.parse_args()
    if a.do == "list":
        for r in records():
            print(f"{r.get('project') or '-'} | {len(r['notes'])} notes | {r['title']} | {r['url']}")
    else:
        dict(add=add, read=read)[a.do](a)


main()
