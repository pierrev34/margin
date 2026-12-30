// Makes one self-contained HTML file of the page as it looks now, with the notes marked in it.
var MarginSnapshot = (() => {
  const MAX_TOTAL = 40e6;
  const absolute = (url, base) => {
    try {
      return new URL(url, base).href;
    } catch {
      return url;
    }
  };
  const fixCss = (css, base) =>
    css
      .replace(/url\(\s*(['"]?)(?!data:|#|blob:)([^'")]+)\1\s*\)/gi, (_, q, u) => `url("${absolute(u.trim(), base)}")`)
      .replace(/@import\s+(['"])([^'"]+)\1/gi, (_, q, u) => `@import "${absolute(u, base)}"`)
      .replace(/<\/style/gi, "<\\/style");
  const rulesOf = (sheet) => {
    try {
      return [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
    } catch {
      return "";
    }
  };
  const fetchVia = (url, kind) =>
    Promise.race([
      browser.runtime.sendMessage({ type: "fetch", url, kind }).then((answer) => answer?.value ?? null, () => null),
      new Promise((done) => setTimeout(done, 12000, null)),
    ]);
  async function eachAtOnce(items, limit, work) {
    const queue = [...items];
    await Promise.all(
      Array.from({ length: limit }, async () => {
        while (queue.length) await work(queue.shift());
      }),
    );
  }
  const el = (tag, text, style) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (style) node.setAttribute("style", style);
    return node;
  };

  // pins are the texts and drawings on the page: { note, quote, node, dx, dy }, each placed from its quote.
  async function make(record, document = globalThis.document, pins = [], base = document.baseURI) {
    const live = document.documentElement;
    const copy = live.cloneNode(true);
    const body = copy.querySelector("body");

    // The clone matches the page element for element until it's changed, so pair them up first.
    const pair = (selector) => {
      const copies = copy.querySelectorAll(selector);
      return [...live.querySelectorAll(selector)].map((node, i) => [node, copies[i]]);
    };
    const images = pair("img");
    const canvases = pair("canvas");
    const links = pair('link[rel~="stylesheet"]');
    const styles = pair("style");

    // Notes, last first so earlier offsets stay true as text nodes split.
    const { nodes, text } = MarginAnchor.index(body);
    const placed = [];
    const missing = [];
    for (const note of record.notes) {
      if (note.kind || !note.quote) continue;
      const at = MarginAnchor.locate(text, note.quote);
      if (at < 0) missing.push(note);
      else placed.push({ note, found: MarginAnchor.pieces(nodes, at, at + note.quote.exact.length) });
    }
    const cuts = new Map();
    for (const { note, found } of placed)
      for (const piece of found) {
        if (!cuts.has(piece.node)) cuts.set(piece.node, []);
        cuts.get(piece.node).push({ ...piece, note });
      }
    for (const [node, list] of cuts) {
      const data = node.data;
      const edges = [...new Set([0, data.length, ...list.flatMap((c) => [c.from, c.to])])].sort((a, b) => a - b);
      const out = document.createDocumentFragment();
      for (let i = 0; i + 1 < edges.length; i++) {
        const slice = data.slice(edges[i], edges[i + 1]);
        const on = list.filter((c) => c.from <= edges[i] && c.to >= edges[i + 1]);
        if (!on.length) {
          out.append(slice);
          continue;
        }
        const comment = on.map((c) => c.note.comment).filter(Boolean).join("\n\n");
        const mark = el("mark", slice, `background:${comment ? "#ffc98a" : "#ffe27a"};color:#1a1a1a;padding:0;margin:0`);
        mark.dataset.margin = on.map((c) => c.note.id).join(" ");
        if (comment) mark.title = comment;
        out.append(mark);
      }
      node.replaceWith(out);
    }

    // Texts and drawings go in beside the words they were placed by, so they follow them at any width.
    if (pins.length) {
      const now = MarginAnchor.index(body);
      const spots = pins
        .map((pin) => ({ pin, at: pin.quote ? MarginAnchor.locate(now.text, pin.quote) : -1 }))
        .filter(({ at }) => at >= 0)
        .sort((a, b) => b.at - a.at);
      for (const { pin, at } of spots) {
        const [spot] = MarginAnchor.pieces(now.nodes, at, at + 1);
        const hold = el("span", "", "position:relative;display:inline;padding:0;margin:0;border:0");
        hold.dataset.marginPin = pin.note.id;
        const inner = el("span", "", `position:absolute;left:${Math.round(pin.dx)}px;top:${Math.round(pin.dy)}px;z-index:2147483000`);
        inner.append(document.importNode(pin.node, true));
        hold.append(inner);
        // After the first letter, inside the word, so a line can't break between them.
        if (spot.to < spot.node.data.length) spot.node.splitText(spot.to);
        spot.node.after(hold);
      }
    }

    // Styles, in place, so their order holds.
    for (const [node, twin] of styles)
      twin.textContent = fixCss(node.textContent.trim() ? node.textContent : node.sheet ? rulesOf(node.sheet) : "", base);
    await eachAtOnce(links, 6, async ([node, twin]) => {
      if (node.disabled || !node.href) return twin.remove();
      const css = (await fetchVia(node.href, "css")) ?? (node.sheet ? rulesOf(node.sheet) : "");
      if (!css) return void (twin.href = node.href);
      const style = el("style");
      if (node.media) style.media = node.media;
      style.textContent = fixCss(css, node.href);
      twin.replaceWith(style);
    });
    for (const sheet of document.adoptedStyleSheets ?? []) {
      const style = el("style");
      style.textContent = fixCss(rulesOf(sheet), base);
      copy.querySelector("head").append(style);
    }

    // Pictures, kept inside the file; one that can't be fetched keeps its address.
    let total = 0;
    const kept = new Map();
    const get = (src) => {
      if (!kept.has(src)) kept.set(src, total > MAX_TOTAL ? Promise.resolve(null) : fetchVia(src, "image"));
      return kept.get(src);
    };
    await eachAtOnce(images, 6, async ([node, twin]) => {
      const src = node.currentSrc || node.src || node.dataset.src;
      for (const name of ["srcset", "sizes", "loading", "crossorigin"]) twin.removeAttribute(name);
      if (!src) return;
      const first = !kept.has(src);
      const data = src.startsWith("data:") ? src : await get(src);
      if (data && first) total += data.length;
      twin.setAttribute("src", data || absolute(src, base));
    });
    for (const source of copy.querySelectorAll("picture source")) source.remove();
    for (const [node, twin] of canvases) {
      try {
        const image = el("img");
        image.src = node.toDataURL();
        image.className = node.className;
        image.setAttribute("style", `${node.getAttribute("style") ?? ""};width:${node.clientWidth}px;height:${node.clientHeight}px`);
        twin.replaceWith(image);
      } catch {
        // A canvas holding another site's picture can't be read.
      }
    }

    // Nothing in the copy runs, redirects, or loads another page.
    for (const frame of copy.querySelectorAll("iframe, frame, object, embed")) {
      const src = frame.getAttribute("src") || frame.getAttribute("data");
      if (!src || !/^(https?:|\/)/.test(src)) {
        frame.remove();
        continue;
      }
      const link = el("a", "Embedded content");
      link.href = absolute(src, base);
      frame.replaceWith(link);
    }
    for (const node of copy.querySelectorAll(
      'script, noscript, template, base, meta[http-equiv], meta[charset], link:not([rel~="stylesheet"]), #margin-notes-ui, #margin-notes-style',
    ))
      node.remove();
    // Browsers skip spaces, line breaks and control characters inside "javascript:", so this does too.
    const runs = (value) => /(^|;)(java|vb)script:/i.test(value.replace(/[\u0000-\u0020\u007f-\u00a0]/g, ""));
    for (const node of copy.querySelectorAll("*"))
      for (const { name, value } of [...node.attributes]) {
        if (/^on/i.test(name) || runs(value)) node.removeAttribute(name);
        else if (name === "href" && !value.startsWith("#") && /^(a|area)$/i.test(node.nodeName)) {
          const address = absolute(value, base);
          if (/^(https?|mailto|tel):/i.test(address)) node.setAttribute("href", address);
          else node.removeAttribute("href");
        }
      }
    const charset = el("meta");
    charset.setAttribute("charset", "utf-8");
    // Says the same to whatever opens the file, such as from Finder.
    const lock = el("meta");
    lock.setAttribute("http-equiv", "Content-Security-Policy");
    lock.setAttribute("content", "script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'");
    copy.querySelector("head").prepend(charset, lock);

    // The notes again as a list at the end, for when the file is opened on its own.
    const list = el(
      "section",
      "",
      "all:initial;display:block;clear:both;position:relative;z-index:2147483647;background:#fff;color:#1a1a1a;border-top:2px solid #ffc98a;padding:24px;font:14px/1.5 -apple-system,sans-serif",
    );
    list.id = "margin-notes-list";
    list.append(el("div", `Notes on ${record.title}`, "font-weight:600"));
    list.append(el("div", `${record.url}, saved ${new Date().toLocaleString()}`, "color:#666;overflow-wrap:anywhere"));
    if (record.pageNote) list.append(el("p", record.pageNote, "white-space:pre-wrap"));
    for (const note of record.notes) {
      if (note.kind && note.kind !== "text") continue;
      if (note.kind === "text") {
        list.append(el("div", note.comment, "margin-top:14px;white-space:pre-wrap"));
        continue;
      }
      list.append(el("div", note.quote.exact, "margin-top:14px;padding-left:10px;border-left:3px solid #ffe27a;color:#444"));
      if (note.comment) list.append(el("div", note.comment, "margin-top:4px;white-space:pre-wrap"));
    }
    body.append(list);
    return { html: `<!doctype html>\n${copy.outerHTML}`, missing: missing.length };
  }
  return { make };
})();
