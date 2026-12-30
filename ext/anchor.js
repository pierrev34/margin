// Finds a note's text in a page again. Text nodes are walked in document order, so the same
// offsets work on the live page and on a clone of it.
var MarginAnchor = (() => {
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "TEMPLATE"]);
  const CONTEXT = 40;

  function index(body) {
    const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    const parts = [];
    let length = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (SKIP.has(node.parentNode.nodeName.toUpperCase())) continue;
      nodes.push({ node, start: length });
      parts.push(node.data);
      length += node.data.length;
    }
    return { nodes, text: parts.join("") };
  }

  // A selection's place, as text plus what surrounds it.
  function describe(range, body) {
    const { nodes, text } = index(body);
    let start = -1;
    let end = -1;
    for (const { node, start: at } of nodes) {
      if (!range.intersectsNode(node)) continue;
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.data.length;
      if (to <= from) continue;
      if (start < 0) start = at + from;
      end = at + to;
    }
    if (start < 0) return null;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (start === end) return null;
    return quote(text, start, end);
  }
  const quote = (text, start, end) => ({
    start,
    exact: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(end, end + CONTEXT),
  });

  function sameEnd(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
    return n;
  }
  function sameStart(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n;
  }

  // Where the note is now: the match whose surroundings fit best, nearest first on a tie.
  function locate(text, quote) {
    let best = -1;
    let bestScore = -1;
    for (let at = text.indexOf(quote.exact); at >= 0; at = text.indexOf(quote.exact, at + 1)) {
      const end = at + quote.exact.length;
      const score =
        sameEnd(text.slice(Math.max(0, at - CONTEXT), at), quote.prefix) +
        sameStart(text.slice(end, end + CONTEXT), quote.suffix) -
        Math.min(1, Math.abs(at - quote.start) / 1e7);
      if (score > bestScore || best < 0) {
        best = at;
        bestScore = score;
      }
    }
    return best;
  }

  // The pieces of text nodes that [start, end) covers.
  function pieces(nodes, start, end) {
    const found = [];
    for (const { node, start: at } of nodes) {
      const from = Math.max(start, at);
      const to = Math.min(end, at + node.data.length);
      if (from < to) found.push({ node, from: from - at, to: to - at });
      if (at >= end) break;
    }
    return found;
  }

  function toRange(nodes, start, end) {
    const found = pieces(nodes, start, end);
    if (!found.length) return null;
    const last = found[found.length - 1];
    const range = found[0].node.ownerDocument.createRange();
    range.setStart(found[0].node, found[0].from);
    range.setEnd(last.node, last.to);
    return range;
  }

  // What a drawing is by: the highlight beside it, or else the nearest words.
  function drawingName(note, notes) {
    const by = (notes.find((n) => n.id === note.by)?.quote ?? note.at.quote)?.exact.replace(/\s+/g, " ").trim();
    return by?.length > 2 ? `Drawing by "${by.length > 60 ? `${by.slice(0, 58).trimEnd()}\u2026` : by}"` : "Drawing";
  }

  return { index, describe, drawingName, quote, locate, pieces, toRange };
})();
