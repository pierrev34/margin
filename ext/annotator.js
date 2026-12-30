// Marks up one document: the page being read, or a saved copy shown in the library.
// ask(type, fields) reaches the notes' files; saveCopy(record, pins) makes the page's copy again.
var createMarginAnnotator = ({ doc, ask, saveCopy, onRecord = () => {}, isCopy = false, build = 0 }) => {
  const win = doc.defaultView;
  const SVG = "http://www.w3.org/2000/svg";
  const INK = "#c2410c";
  let record = null;
  let ranges = new Map(); // note id -> its Range in the page
  let anchors = new Map(); // a placed point -> the Range it was placed by
  let tool = "select";
  let alive = true;

  // ---- Small builders. Pages can forbid HTML strings, so everything is made node by node.
  const make = (tag, props = {}, ...children) => {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key in node && key !== "list") node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  };
  const draw = (tag, attributes, ...children) => {
    const node = doc.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  };
  doc.getElementById("margin-notes-ui")?.remove();
  const host = make("div", { id: "margin-notes-ui", "data-build": String(build) });
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new win.CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial !important; --bg: #fff; --text: #444; --strong: #222; --link: #3273dc; --line: #ddd; --quiet: #777; }
    @media (prefers-color-scheme: dark) { :host { --bg: #01242e; --text: #ddd; --strong: #eee; --link: #8cc2dd; --line: #2b4a53; --quiet: #9fb0b5; } }
    * { box-sizing: border-box; }
    .layer { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 2147483640; }
    .shield { position: fixed; inset: 0; z-index: 2147483641; cursor: crosshair; touch-action: none; }
    .ink { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; pointer-events: none; }
    .ink .hit { pointer-events: stroke; cursor: pointer; }
    .words { position: absolute; font: 13px/1.5 Verdana, sans-serif; color: ${INK}; background: rgba(255,255,255,.92);
      padding: 1px 5px; width: max-content; max-width: 240px; white-space: pre-wrap; overflow-wrap: anywhere; cursor: grab; }
    .words:hover { outline: 1px solid ${INK}; }
    textarea.words { cursor: text; border: 0; border-radius: 0; margin: 0; outline: 1px solid ${INK}; width: 220px; min-height: 22px; resize: none; overflow: hidden; }
    @supports (field-sizing: content) { textarea.words { field-sizing: content; width: max-content; min-width: 48px; } }
    .box, .bar, .pop, .toast { position: fixed; z-index: 2147483647; font: 13px/1.5 Verdana, sans-serif; color: var(--text); background: var(--bg); border: 1px solid var(--line); }
    button { font: inherit; color: var(--link); background: none; border: 0; margin: 0; padding: 4px 7px; cursor: pointer; }
    button:hover, button:focus-visible { text-decoration: underline; outline: none; }
    button:disabled { color: var(--quiet); text-decoration: none; cursor: default; }
    textarea.field, input { display: block; width: 100%; margin: 0; font: inherit; color: var(--text); background: var(--bg); border: 1px solid var(--line); border-radius: 0; padding: 6px 8px; outline: none; }
    textarea.field:focus, input:focus { border-color: var(--link); }
    textarea.field { min-height: 60px; resize: vertical; }
    .choices { display: flex; padding: 2px; }
    .edit { width: 290px; padding: 9px; }
    .row { display: flex; justify-content: flex-end; margin: 5px -7px -3px; }
    .left { margin-right: auto; }
    .bar { left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; padding: 3px 5px; white-space: nowrap; user-select: none; -webkit-user-select: none; }
    .bar button[aria-pressed="true"] { color: var(--strong); font-weight: bold; }
    .bar i { width: 1px; height: 14px; background: var(--line); margin: 0 5px; }
    .name { max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
    .pop { bottom: 58px; left: 50%; transform: translateX(-50%); width: 320px; max-height: min(440px, 70vh); overflow: auto; padding: 10px; }
    .item { display: flex; align-items: flex-start; }
    .item > button:first-child { flex: 1; min-width: 0; text-align: left; padding: 5px 0; color: var(--text); text-decoration: none; }
    .choice { display: block; width: 100%; text-align: left; padding: 3px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .choice[aria-checked="true"] { color: var(--strong); font-weight: bold; }
    .quote { border-left: 1px solid var(--strong); padding-left: 9px; font-style: italic; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
    .said { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--strong); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; overflow: hidden; }
    .quiet { color: var(--quiet); }
    .ask { width: 360px; padding: 10px; }
    .talk { max-height: min(320px, 45vh); overflow: auto; margin-bottom: 8px; }
    .talk > * { margin: 0 0 9px; white-space: pre-wrap; overflow-wrap: anywhere; }
    .talk .q { color: var(--strong); font-weight: bold; }
    .toast { left: 50%; transform: translateX(-50%); bottom: 16px; padding: 4px 11px; max-width: 360px; display: flex; align-items: center; }
    .toast.up { bottom: 58px; }
  `);
  root.adoptedStyleSheets = [sheet];
  const layer = make("div", { className: "layer" });
  root.append(layer);
  doc.documentElement.append(host);
  // After an update, Safari can go on running the version before it in the same page until it's
  // reopened. The newest keeps the page, and the others go.
  const rivals = new win.MutationObserver(() => {
    if (!alive) return;
    for (const other of doc.querySelectorAll("#margin-notes-ui")) {
      if (other === host) continue;
      if (Number(other.dataset.build ?? 0) > build) return api.destroy();
      other.remove();
    }
    if (!host.isConnected) doc.documentElement.append(host);
  });
  rivals.observe(doc.documentElement, { childList: true });
  // Typing here shouldn't set off the page's own shortcuts, or be heard by it. On a live page
  // guard.js catches the keys before the page can and hands them over; elsewhere they come here.
  const fields = new WeakMap(); // a field -> what it does on each type of event
  const typing = (field, type, run) => fields.set(field, { ...fields.get(field), [type]: run });
  const typed = (event) => fields.get(root.activeElement)?.[event.type]?.(event);
  for (const type of ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"])
    host.addEventListener(type, (event) => {
      event.stopPropagation();
      typed(event);
    });

  // ---- Finding places in the page again.
  const isMark = (note) => !note.kind;
  const pointsOf = (note) => (note.at ? [note.at] : []);
  function blockOf(range) {
    let node = range.startContainer.parentElement;
    while (node.parentElement && node !== doc.body && win.getComputedStyle(node).display.startsWith("inline")) node = node.parentElement;
    return node;
  }
  function firstRect(range) {
    return range.getClientRects()[0] ?? range.getBoundingClientRect();
  }
  // Text that's on show and scrolls with the page, unlike a closed menu's or a pinned sidebar's.
  function steady(node, known) {
    if (known.has(node)) return known.get(node);
    let fine = node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) ?? true;
    for (let up = node; fine && up && up !== doc.documentElement; up = up.parentElement) fine = !/fixed|sticky/.test(win.getComputedStyle(up).position);
    known.set(node, fine);
    return fine;
  }
  // A point on the page, kept as its distance from the nearest line of text, so it follows the layout.
  function pointAt(clientX, clientY) {
    const origin = layer.getBoundingClientRect();
    const point = { x: clientX - origin.left, y: clientY - origin.top, quote: null };
    const { nodes, text } = MarginAnchor.index(doc.body);
    const probe = doc.createRange();
    let best = null;
    let bestAway = Infinity;
    const known = new Map();
    for (const entry of nodes) {
      const { length } = entry.node.data.trim();
      if (length < 3) continue;
      probe.selectNodeContents(entry.node);
      const r = probe.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const away = Math.max(r.top - clientY, 0, clientY - r.bottom) * 3 + Math.max(r.left - clientX, 0, clientX - r.right) + (length < 25 ? 150 : 0); // prose over labels
      if (away < bestAway && steady(entry.node.parentElement, known)) {
        best = entry;
        bestAway = away;
      }
    }
    if (!best) return point;
    // The line of that text level with the point.
    const { data } = best.node;
    let low = 0;
    let high = data.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      probe.setStart(best.node, middle);
      probe.setEnd(best.node, middle + 1);
      if (probe.getBoundingClientRect().bottom < clientY) low = middle + 1;
      else high = middle;
    }
    let from = low;
    while (from < data.length - 1 && /\s/.test(data[from])) from++;
    if (/\s/.test(data[from])) from = data.search(/\S/);
    const start = best.start + from;
    point.quote = MarginAnchor.quote(text, start, Math.min(start + 60, best.start + data.trimEnd().length));
    const range = doc.createRange();
    range.setStart(best.node, from);
    range.setEnd(best.node, from + 1);
    const block = blockOf(range).getBoundingClientRect();
    point.side = clientX > (block.left + block.right) / 2 ? "right" : "left";
    point.dx = clientX - block[point.side];
    point.dy = clientY - firstRect(range).top;
    return point;
  }
  function whereIs(point, origin) {
    const range = anchors.get(point);
    if (!range) return { x: point.x, y: point.y };
    const block = blockOf(range).getBoundingClientRect();
    return { x: block[point.side] + point.dx - origin.left, y: firstRect(range).top + point.dy - origin.top };
  }

  // ---- Drawing. Highlights are painted by the browser over the text, so the page itself isn't changed.
  // A line smoothed the way a hand meant it: curves run round, and sharp corners, a star's, stay sharp.
  function lineThrough(points) {
    let d = `M${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length - 1; i++) {
      const [before, at, after] = [points[i - 1], points[i], points[i + 1]];
      const turn = Math.abs(Math.atan2(after.y - at.y, after.x - at.x) - Math.atan2(at.y - before.y, at.x - before.x));
      const sharp = Math.min(turn, 2 * Math.PI - turn) > 1.2;
      const toward = (other) => {
        const far = Math.hypot(other.x - at.x, other.y - at.y) || 1;
        const step = sharp ? Math.min(2, far / 2) : far / 2;
        return `${at.x + ((other.x - at.x) * step) / far} ${at.y + ((other.y - at.y) * step) / far}`;
      };
      d += `L${toward(before)}Q${at.x} ${at.y} ${toward(after)}`;
    }
    return `${d}L${points.at(-1).x} ${points.at(-1).y}`;
  }
  // The line as it shows, over a wider unseen one that takes clicks.
  function inked(d) {
    const line = { d, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
    return [
      draw("path", { ...line, stroke: "transparent", "stroke-width": 8, class: "hit" }),
      draw("path", { ...line, stroke: INK, "stroke-width": 2 }),
    ];
  }
  // A drawing's strokes, each kept as steps from where the first began.
  const drawingShape = (strokes, from) => inked(strokes.map((stroke) => lineThrough(stroke.map(([x, y]) => ({ x: from.x + x, y: from.y + y })))).join(""));
  let editing = null; // the note whose words are being typed
  let placed = new Map(); // note id -> its element
  function place() {
    if (!record) return;
    const origin = layer.getBoundingClientRect();
    for (const note of record.notes) {
      const node = placed.get(note.id);
      if (!node || node.dataset?.moving) continue;
      if (note.kind === "text") {
        const at = whereIs(note.at, origin);
        // On a narrower window, words by the edge shift in rather than run off it.
        const most = doc.documentElement.clientWidth - origin.left - win.scrollX - node.offsetWidth - 4;
        node.style.left = `${Math.max(0, Math.min(at.x, most))}px`;
        node.style.top = `${at.y}px`;
      } else {
        // A star in a margin that's gone in a narrower window shifts in too.
        const at = whereIs(note.at, origin);
        const xs = note.strokes.flat().map(([x]) => x + at.x);
        const edge = -origin.left - win.scrollX;
        const over = Math.max(0, Math.max(...xs) + 3 - edge - doc.documentElement.clientWidth);
        at.x += Math.max(-over, edge + 3 - Math.min(...xs));
        node.replaceChildren(...drawingShape(note.strokes, at));
      }
    }
  }
  function paint() {
    if (!alive) return;
    ranges = new Map();
    anchors = new Map();
    const notes = record?.notes ?? [];
    if (notes.length) {
      const { nodes, text } = MarginAnchor.index(doc.body);
      const find = (quote, length = quote.exact.length) => {
        const at = MarginAnchor.locate(text, quote);
        return at < 0 ? null : MarginAnchor.toRange(nodes, at, at + length);
      };
      for (const note of notes) {
        if (isMark(note)) {
          const range = find(note.quote);
          if (range) ranges.set(note.id, range);
        } else
          for (const point of pointsOf(note)) {
            const range = point.quote && find(point.quote, 1);
            if (range) anchors.set(point, range);
          }
      }
    }
    const of = (commented) => notes.filter((n) => isMark(n) && !!n.comment === commented && ranges.has(n.id)).map((n) => ranges.get(n.id));
    win.CSS.highlights.set("margin-mark", new win.Highlight(...of(false)));
    win.CSS.highlights.set("margin-comment", new win.Highlight(...of(true)));
    for (const node of placed.values()) node.remove();
    placed = new Map();
    for (const note of notes) {
      if (!note.at || note === editing) continue;
      const node = note.kind === "text" ? wordsNode(note) : draw("svg", { class: "ink" });
      if (note.kind !== "text")
        node.addEventListener("click", (event) => choices([["Remove drawing", () => remove(note.id)]], new win.DOMRect(event.clientX, event.clientY, 0, 0)));
      layer.append(node);
      placed.set(note.id, node);
    }
    place();
  }
  function wordsNode(note) {
    const node = make("div", { className: "words", title: "Click to edit, drag to move" }, note.comment);
    node.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY, left: parseFloat(node.style.left), top: parseFloat(node.style.top) };
      let moved = false;
      const move = (now) => {
        const dx = now.clientX - start.x;
        const dy = now.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true;
        node.dataset.moving = "1";
        node.style.left = `${start.left + dx}px`;
        node.style.top = `${start.top + dy}px`;
      };
      const up = () => {
        node.removeEventListener("pointermove", move);
        delete node.dataset.moving;
        if (!moved) return write(note, false);
        const r = node.getBoundingClientRect();
        change("saveNote", { note: { ...note, at: pointAt(r.left, r.top) } });
      };
      node.addEventListener("pointermove", move);
      node.addEventListener("pointerup", up, { once: true });
      node.addEventListener("pointercancel", up, { once: true });
    });
    return node;
  }
  // What the saved copy needs to draw texts and drawings without a script.
  function pins() {
    const origin = layer.getBoundingClientRect();
    const out = [];
    for (const note of record.notes) {
      const range = note.at && anchors.get(note.at);
      if (!range) continue;
      const start = whereIs(note.at, origin);
      const r = firstRect(range);
      let node;
      if (note.kind === "text") {
        node = make("span", {}, note.comment);
        node.setAttribute("style", `display:block;width:max-content;max-width:240px;box-sizing:border-box;padding:1px 5px;background:#fff;color:${INK};font:13px/1.5 Verdana,sans-serif;white-space:pre-wrap;text-align:left`);
      } else {
        node = draw("svg", { width: 1, height: 1, style: "display:block;overflow:visible;position:static;max-width:none" }, drawingShape(note.strokes, { x: 0, y: 0 })[1]);
      }
      out.push({ note, quote: note.at.quote, node, dx: start.x + origin.left - r.right, dy: start.y + origin.top - r.top });
    }
    return out;
  }

  // Pages that draw themselves late, or again, or change size, keep their marks.
  let repaint = 0;
  const watcher = new win.MutationObserver(() => {
    if (!record?.notes.length || repaint) return;
    repaint = setTimeout(() => {
      repaint = 0;
      const gone = (range) => !range || range.collapsed || !range.startContainer.isConnected;
      const stale = record?.notes.some((note) => (isMark(note) ? gone(ranges.get(note.id)) : pointsOf(note).some((point) => point.quote && gone(anchors.get(point)))));
      if (stale) paint();
      else place();
    }, 700);
  });
  watcher.observe(doc.body, { childList: true, subtree: true, characterData: true });
  let frame = 0;
  const replace = () => {
    if (!frame && placed.size) frame = win.requestAnimationFrame(() => ((frame = 0), place()));
  };
  const sizes = new win.ResizeObserver(replace);
  sizes.observe(doc.body);
  const listeners = [];
  const on = (target, type, run, capture = false) => {
    target.addEventListener(type, run, capture);
    listeners.push(() => target.removeEventListener(type, run, capture));
  };
  on(win, "resize", replace);
  on(doc, "scroll", (event) => event.target !== doc && replace(), true);

  // ---- Changes.
  function use(next) {
    record = next;
    paint();
    redrawBar();
    pop?.fill?.();
    onRecord(record);
  }
  // The page's copy waits for a pause in drawing, since making one can hold up the pen.
  let copying = 0;
  function copyLater() {
    clearTimeout(copying);
    copying = setTimeout(() => (drawing ? copyLater() : record && saveCopy(record, pins)), 1500);
  }
  async function change(type, fields) {
    try {
      use(await ask(type, fields));
      // A star can come before the highlight it's for.
      if (type === "saveNote" && isMark(fields.note)) {
        const origin = layer.getBoundingClientRect();
        for (const note of record.notes.filter((n) => n.kind === "drawing" && !ranges.has(n.by))) {
          const by = highlightBeside(note, whereIs(note.at, origin), origin);
          if (by) use(await ask("saveNote", { note: { ...note, by } }));
        }
      }
      if (tool === "draw") copyLater();
      else saveCopy(record, pins);
      return true;
    } catch (error) {
      toast(`Couldn't save: ${error.message}`);
      paint();
      return false;
    }
  }
  async function remove(id) {
    const note = record.notes.find((n) => n.id === id);
    if (!note) return;
    close();
    drawn = drawn.filter((n) => n.id !== id);
    const undo = () => change("saveNote", { note });
    if (await change("deleteNote", { noteId: id })) toast("Removed", { label: "Undo", run: undo });
  }
  const newNote = (fields) => ({ id: win.crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`, comment: "", created: Date.now(), ...fields });

  // ---- Boxes that open beside something.
  let box = null;
  let pop = null;
  let popName = "";
  const close = () => {
    box?.remove();
    box = null;
  };
  const closePop = () => {
    pop?.save?.();
    pop?.remove();
    pop = null;
    popName = "";
  };
  let toastTimer = 0;
  function toast(text, action = null) {
    root.querySelector(".toast")?.remove();
    clearTimeout(toastTimer);
    const node = make("div", { className: bar ? "toast up" : "toast", role: "status" }, text);
    if (action) node.append(button(action.label, () => (node.remove(), action.run())));
    root.append(node);
    toastTimer = setTimeout(() => node.remove(), action ? 5000 : text === "Saved" ? 1200 : 6000);
  }
  // "Saved" never covers an Undo that's still on offer.
  const quietToast = (text) => !pop && !root.querySelector(".toast button") && toast(text);
  function button(label, run, className = "") {
    const node = make("button", { type: "button", className }, label);
    node.addEventListener("mousedown", (event) => event.preventDefault());
    node.addEventListener("click", run);
    return node;
  }
  // The lowest a box may reach: above the bar, when it shows.
  const floor = () => win.innerHeight - (bar ? 58 : 8);
  function show(node, rect) {
    close();
    box = node;
    root.append(node);
    const { width, height } = node.getBoundingClientRect();
    const below = rect.bottom + 8 + height < floor();
    node.style.left = `${Math.max(8, Math.min(win.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2))}px`;
    node.style.top = `${Math.max(8, below ? rect.bottom + 8 : rect.top - height - 8)}px`;
  }
  const choices = (list, rect) => show(make("div", { className: "box choices" }, ...list.map(([label, run]) => button(label, () => (close(), run())))), rect);

  function editor(note, rect, isNew) {
    const field = make("textarea", { className: "field", placeholder: "Comment", ariaLabel: "Comment", value: note.comment });
    const save = async () => {
      if (await change("saveNote", { note: { ...note, comment: field.value.trim() } })) close();
    };
    typing(field, "keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        save();
      } else if (event.key === "Escape") close();
    });
    const row = make("div", { className: "row" });
    if (!isNew) row.append(button("Remove highlight", () => remove(note.id), "left"));
    row.append(button("Cancel", close), button("Save", save));
    show(make("div", { className: "box edit" }, field, row), rect);
    field.focus();
  }

  // ---- Marking the selection.
  function selected() {
    const selection = doc.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || !selection.toString().trim()) return null;
    const range = selection.getRangeAt(0);
    const within = range.commonAncestorContainer;
    const element = within.nodeType === 1 ? within : within.parentElement;
    if (!doc.body.contains(element) || element.closest("input, textarea") || element.isContentEditable) return null;
    const quote = MarginAnchor.describe(range, doc.body);
    return quote && { selection, range, quote, rect: range.getBoundingClientRect() };
  }
  function highlight(found = selected()) {
    if (!found) return;
    found.selection.removeAllRanges();
    change("saveNote", { note: newNote({ quote: found.quote }) });
  }
  function comment(found = selected()) {
    if (found) editor(newNote({ quote: found.quote }), found.rect, true);
  }
  function touching(range) {
    return (record?.notes ?? []).filter((note) => {
      const mine = ranges.get(note.id);
      return mine && mine.compareBoundaryPoints(win.Range.END_TO_START, range) < 0 && mine.compareBoundaryPoints(win.Range.START_TO_END, range) > 0;
    });
  }
  function unmark() {
    const found = selected();
    const [note] = found ? touching(found.range) : [];
    if (!note) return toast("There's no highlight there.");
    found.selection.removeAllRanges();
    remove(note.id);
  }
  const noteAt = (x, y) =>
    (record?.notes ?? []).findLast((note) =>
      [...(ranges.get(note.id)?.getClientRects() ?? [])].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom),
    );

  on(doc, "mousedown", (event) => {
    if (event.target === host) return;
    closePop();
    redrawBar();
    // An unsaved comment or a conversation stays put when the page is clicked.
    const field = box?.querySelector("textarea");
    if (!box?.querySelector(".talk > *") && (!field || field.value.trim() === "")) close();
  }, true);
  on(doc, "mouseup", (event) => {
    if (event.target === host || event.button !== 0 || drawing) return;
    const { clientX, clientY } = event;
    setTimeout(() => {
      if (box || !alive) return;
      const found = selected();
      if (found) {
        if (tool === "highlight") return highlight(found);
        const list = [["Highlight", () => highlight(found)], ["Comment", () => comment(found)], ["Ask", () => askAbout(found)]];
        const [marked] = touching(found.range);
        if (marked) list.push(["Remove highlight", () => (found.selection.removeAllRanges(), remove(marked.id))]);
        return choices(list, found.rect);
      }
      const note = noteAt(clientX, clientY);
      if (note) editor(note, new win.DOMRect(clientX, clientY, 0, 0), false);
    }, 10);
  }, true);

  // ---- Asking Blob, about the selection or the whole page.
  function pageText(quote) {
    const MOST = 60000;
    const text = doc.body.innerText;
    if (text.length <= MOST) return text;
    const at = quote ? Math.max(0, text.indexOf(quote.exact.slice(0, 40))) : 0;
    const from = Math.max(0, Math.min(at - MOST / 2, text.length - MOST));
    return text.slice(from, from + MOST);
  }
  function askParts(found) {
    const talk = make("div", { className: "talk" });
    const field = make("input", { placeholder: found ? "Ask Blob about this" : "Ask Blob about this page", ariaLabel: "Question", maxLength: 2000 });
    const turns = [];
    const keep = button("Keep as note", async () => {
      const [q, a] = turns.slice(-2).map((turn) => turn.content);
      const words = `${q}\n${a}`;
      const kept = found
        ? await change("saveNote", { note: { ...note, comment: [note.comment, words].filter(Boolean).join("\n\n") } })
        : await change("pageNote", { text: [record?.pageNote, words].filter(Boolean).join("\n\n") });
      if (!kept) return;
      if (found) note = record.notes.find((n) => n.id === note.id) ?? note;
      keep.disabled = true;
      keep.textContent = "Kept";
    }, "left");
    let note = found && newNote({ quote: found.quote });
    const send = button("Ask", () => submit());
    const submit = async () => {
      const content = field.value.trim();
      if (!content || send.disabled) return;
      send.disabled = true;
      keep.hidden = true;
      field.value = "";
      const waiting = make("p", { className: "quiet" }, "Thinking\u2026");
      talk.append(make("p", { className: "q" }, content), waiting);
      talk.scrollTop = talk.scrollHeight;
      try {
        const notes = (record?.notes ?? []).filter((n) => n.comment || isMark(n)).map((n) => [isMark(n) && `"${n.quote.exact}"`, n.comment].filter(Boolean).join(": "));
        const answer = await askBlob({ quote: found?.quote.exact, text: pageText(found?.quote), notes: [record?.pageNote, ...notes].filter(Boolean).join("\n"), turns: [...turns, { role: "user", content }] });
        turns.push({ role: "user", content }, { role: "assistant", content: answer });
        waiting.className = "";
        waiting.textContent = answer;
        keep.hidden = keep.disabled = false;
        keep.textContent = "Keep as note";
        field.placeholder = "Ask a follow-up";
      } catch (error) {
        waiting.textContent = error.message;
        field.value = content;
      }
      send.disabled = false;
      if (box?.contains(field)) settle();
      talk.scrollTop = waiting.previousSibling.offsetTop - talk.offsetTop;
      field.focus({ preventScroll: true });
    };
    typing(field, "keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) submit();
      else if (event.key === "Escape") close(), closePop(), redrawBar();
    });
    keep.hidden = true;
    const row = make("div", { className: "row" }, keep);
    if (found) row.append(button("Close", close));
    row.append(send);
    return [talk, field, row];
  }
  async function askBlob(question) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const { title, url } = record ?? { title: doc.title, url: "" };
    await ask("askBlob", { id, question: { title, url, ...question } });
    const began = Date.now();
    for (;;) {
      await new Promise((next) => setTimeout(next, 400));
      const { answer, taken } = await ask("readAnswer", { id });
      if (answer?.text) return answer.text;
      if (answer) throw new Error(answer.error ?? "Blob didn't answer.");
      if (!taken && Date.now() - began > 8000) throw new Error("Blob isn't answering. Open the Blob app on this Mac and try again.");
      if (Date.now() - began > 100000) throw new Error("That took too long. Try again.");
    }
  }
  let settle = () => {};
  function askAbout(found = selected()) {
    if (!found) return;
    const node = make("div", { className: "box ask" }, ...askParts(found));
    show(node, found.rect);
    // Keeps the box on screen as the answer makes it taller.
    settle = () => {
      const over = node.getBoundingClientRect().bottom - floor();
      if (over > 0) node.style.top = `${Math.max(8, parseFloat(node.style.top) - over)}px`;
    };
    node.querySelector("input").focus({ preventScroll: true });
  }

  // ---- Text and drawings. A clear sheet over the page takes the click, so links under it don't.
  let shield = null;
  let drawing = false;
  function choose(next) {
    tool = next;
    shield?.remove();
    shield = null;
    close();
    closePop();
    drawn = [];
    if (tool === "text" || tool === "draw") {
      shield = make("div", { className: "shield" });
      // Words wait for the whole click, or the end of it would take the typing away.
      if (tool === "text") shield.addEventListener("click", startWords);
      else shield.addEventListener("pointerdown", startStroke);
      layer.after(shield);
      win.focus(); // so Esc reaches this page
    }
    if (tool === "draw") toast("Draw anywhere. \u2318Z undoes, Esc when done.");
    redrawBar();
  }
  function startWords(event) {
    if (event.button) return;
    event.preventDefault();
    const at = pointAt(event.clientX, event.clientY - 12);
    choose("select");
    write(newNote({ kind: "text", at }), true);
  }
  // Typing words where they'll sit.
  function write(note, isNew) {
    editing = note;
    paint();
    const origin = layer.getBoundingClientRect();
    if (isNew && note.at.quote) {
      const { nodes, text } = MarginAnchor.index(doc.body);
      const at = MarginAnchor.locate(text, note.at.quote);
      const range = at < 0 ? null : MarginAnchor.toRange(nodes, at, at + 1);
      if (range) anchors.set(note.at, range);
    }
    const spot = whereIs(note.at, origin);
    const field = make("textarea", { className: "words", ariaLabel: "Text on the page", rows: 1, value: note.comment });
    field.style.left = `${spot.x}px`;
    field.style.top = `${spot.y}px`;
    const fit = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight}px`;
    };
    let done = false;
    const finish = async (keep) => {
      if (done) return;
      done = true;
      const words = field.value.trim();
      editing = null;
      if (keep && words && words !== note.comment) await change("saveNote", { note: { ...note, comment: words } });
      else if (keep && !words && !isNew) await remove(note.id);
      else paint();
      field.remove();
    };
    typing(field, "input", fit);
    // Switching to another app blurs the box too, but leaves it the active one.
    field.addEventListener("blur", () => setTimeout(() => root.activeElement !== field && finish(true)));
    typing(field, "keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") finish(false);
    });
    layer.append(field);
    fit();
    field.focus({ preventScroll: true });
  }
  // The pen stays on for the next stroke. One made right after another and beside it, as in a
  // handwritten word, joins its drawing, so they move and go as one.
  let drawn = []; // the drawing each stroke since the pen was picked went into
  let lifted = 0; // when the last stroke ended
  function startStroke(event) {
    if (event.button || drawing) return;
    event.preventDefault();
    drawing = true;
    const sheetNode = event.currentTarget;
    sheetNode.setPointerCapture(event.pointerId);
    const soon = Date.now() - lifted < 1500;
    // Measured from the page, not the window, so scrolling midway doesn't bend the line.
    const spot = (now) => {
      const origin = layer.getBoundingClientRect();
      return { x: now.clientX - origin.left, y: now.clientY - origin.top };
    };
    const trail = [spot(event)];
    const preview = draw("svg", { class: "ink" });
    layer.append(preview);
    const move = (now) => {
      const next = spot(now);
      const last = trail.at(-1);
      if (Math.hypot(next.x - last.x, next.y - last.y) < 2) return;
      trail.push(next);
      preview.replaceChildren(...inked(lineThrough(straighten(trail))));
    };
    const end = async () => {
      sheetNode.removeEventListener("pointermove", move);
      sheetNode.removeEventListener("pointerup", end);
      sheetNode.removeEventListener("pointercancel", end);
      drawing = false;
      if (!record) return preview.remove();
      const origin = layer.getBoundingClientRect();
      const last = drawn.at(-1);
      const from = last && whereIs(record.notes.find((n) => n.id === last.id)?.at ?? last.at, origin);
      const near = 40;
      const beside = soon && last?.strokes.flat().some(([x, y]) => trail.some((p) => Math.hypot(p.x - from.x - x, p.y - from.y - y) < near));
      // A click by itself isn't a drawing; beside one, it's a dot.
      if (trail.length < 2 && !beside) return preview.remove();
      lifted = Date.now();
      const start = beside ? from : trail[0];
      const note = beside ? last : newNote({ kind: "drawing", at: pointAt(start.x + origin.left, start.y + origin.top), strokes: [] });
      const stroke = straighten(trail).map((p) => [Math.round(p.x - start.x), Math.round(p.y - start.y)]);
      note.strokes.push(stroke);
      note.by = highlightBeside(note, start, origin);
      drawn.push(note);
      await change("saveNote", { note });
      preview.remove();
    };
    sheetNode.addEventListener("pointermove", move);
    sheetNode.addEventListener("pointerup", end);
    sheetNode.addEventListener("pointercancel", end);
  }
  // The highlight a drawing is on or beside, such as one with a star in the margin next to it.
  function highlightBeside(note, from, origin) {
    const [xs, ys] = [0, 1].map((i) => note.strokes.flat().map((p) => p[i]));
    const [left, right] = [Math.min(...xs), Math.max(...xs)].map((x) => x + from.x + origin.left);
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)].map((y) => y + from.y + origin.top);
    let best = null;
    let least = 1;
    for (const [id, range] of ranges) {
      const block = blockOf(range).getBoundingClientRect();
      for (const r of range.getClientRects()) {
        if (r.width < 2) continue;
        const up = Math.max(r.top - bottom, top - r.bottom, 0);
        // Out in the margin, it's by whatever is level with it, wherever on the line that is.
        const margin = right < block.left + 8 || left > block.right - 8;
        const across = margin ? Math.max(block.left - right, left - block.right, 0) / 200 : Math.max(r.left - right, left - r.right, 0) / 60;
        const away = up / 14 + across;
        if (away < least) [best, least] = [id, away];
      }
    }
    return best;
  }
  function takeBack() {
    const note = drawn.pop();
    if (!note) return;
    note.strokes.pop();
    if (note.strokes.length) change("saveNote", { note });
    else change("deleteNote", { noteId: note.id });
  }
  // Drops the points a hand's wobble adds; a nearly straight line comes out as just its two ends.
  function straighten(points, slack = 1.5) {
    const [a, b] = [points[0], points.at(-1)];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const long = dx * dx + dy * dy;
    let most = 0;
    let at = 0;
    points.forEach((p, i) => {
      const [px, py] = [p.x - a.x, p.y - a.y];
      const along = long ? Math.max(0, Math.min(1, (px * dx + py * dy) / long)) : 0;
      const off = Math.hypot(px - along * dx, py - along * dy);
      if (off > most) [most, at] = [off, i];
    });
    if (most <= slack || points.length < 3) return [a, b];
    return [...straighten(points.slice(0, at + 1), slack), ...straighten(points.slice(at), slack).slice(1)];
  }

  // ---- The markup bar.
  let bar = null;
  function redrawBar() {
    if (!bar) return;
    const item = (label, title, pressed, run) => {
      const node = button("", run);
      node.append(make("span", { className: "name" }, label));
      node.title = title;
      node.setAttribute("aria-pressed", String(pressed));
      return node;
    };
    const toolItem = (name, label, title) => item(label, title, tool === name, () => choose(tool === name ? "select" : name));
    bar.replaceChildren(
      toolItem("highlight", "Highlight", "Highlight whatever you select"),
      toolItem("text", "Write", "Click anywhere to write"),
      toolItem("draw", "Draw", "Draw anywhere: a star, a circle, an underline"),
      item("Ask", "Ask Blob about this page", popName === "ask", () => openPop("ask")),
    );
    if (isCopy) return;
    const count = record?.notes.length ?? 0;
    bar.append(
      make("i"),
      item(record?.project || "No project", "Choose this page's project", popName === "folder", () => openPop("folder")),
      item(`${count} ${count === 1 ? "note" : "notes"}`, "Notes on this page", popName === "notes", () => openPop("notes")),
      item("Library", "All saved pages", false, () => ask("openLibrary").catch((error) => toast(error.message))),
      make("i"),
      item("\u00d7", "Close", false, () => setBar(false)),
    );
    bar.lastChild.ariaLabel = "Close";
  }
  function setBar(shown) {
    if (shown === !!bar) return;
    choose("select");
    if (shown) {
      bar = make("div", { className: "bar", role: "toolbar", ariaLabel: "Margin" });
      root.append(bar);
      redrawBar();
    } else {
      bar.remove();
      bar = null;
    }
  }
  async function openPop(name) {
    const again = popName === name;
    closePop();
    if (!again) {
      popName = name;
      pop = make("div", { className: "pop" });
      root.append(pop);
      if (name === "folder") await fillProjects();
      else if (name === "notes") fillNotes();
      else {
        pop.classList.add("ask");
        pop.append(...askParts(null));
        redrawBar();
        pop.querySelector("input").focus();
      }
    }
    redrawBar();
  }
  async function fillProjects() {
    const mine = pop;
    const names = await ask("projects").catch(() => []);
    if (pop !== mine) return;
    const pick = async (project) => {
      try {
        use(await ask("setProject", { project }));
        closePop();
        redrawBar();
      } catch (error) {
        toast(`Couldn't save: ${error.message}`);
      }
    };
    const now = record?.project ?? "";
    const field = make("input", { placeholder: "New project", ariaLabel: "New project", maxLength: 60 });
    typing(field, "keydown", (event) => {
      if (event.key === "Enter" && field.value.trim()) pick(field.value.trim());
      else if (event.key === "Escape") closePop(), redrawBar();
    });
    const list = ["", ...names].map((project) => {
      const node = button(project || "No project", () => pick(project), "choice");
      node.setAttribute("role", "radio");
      node.setAttribute("aria-checked", String(project === now));
      return node;
    });
    const row = make("div", { className: "row" }, button("Create", () => field.value.trim() && pick(field.value.trim())));
    pop.append(...list, make("div", { style: "height:6px" }), field, row);
  }
  function fillNotes() {
    const field = make("textarea", { className: "field", placeholder: "Note about the whole page", ariaLabel: "Note about the whole page", value: record?.pageNote ?? "" });
    pop.save = () => field.value.trim() !== (record?.pageNote ?? "") && change("pageNote", { text: field.value.trim() });
    pop.append(field, make("div", { style: "height:6px" }));
    const list = make("div");
    pop.append(list);
    pop.fill = () => list.replaceChildren(...noteRows());
    pop.fill();
  }
  function noteRows() {
    const notes = record?.notes ?? [];
    if (!notes.length) return [make("div", { className: "quiet" }, "Nothing marked yet. Select text, or pick a tool below.")];
    return notes.map((note) => {
      const label = make("button", { type: "button" });
      if (isMark(note)) label.append(make("div", { className: "quote" }, note.quote.exact));
      if (note.comment) label.append(make("div", { className: "said" }, note.comment));
      if (note.kind === "drawing") label.append(MarginAnchor.drawingName(note, notes));
      label.addEventListener("click", () => goTo(note.id) || toast("That spot isn't on the page anymore. It's still in your saved copy."));
      const row = make("div", { className: "item" }, label);
      const cross = button("\u00d7", () => remove(note.id));
      cross.title = cross.ariaLabel = "Remove";
      row.append(cross);
      return row;
    });
  }
  function goTo(id) {
    const note = record?.notes.find((n) => n.id === id);
    if (!note) return false;
    const range = isMark(note) ? ranges.get(id) : anchors.get(note.at);
    if (!range) return false;
    range.startContainer.parentElement.scrollIntoView({ block: "center", behavior: "smooth" });
    return true;
  }
  on(doc, "keydown", (event) => {
    if (tool === "draw" && event.key === "z" && event.metaKey && !event.shiftKey) {
      event.preventDefault();
      if (!drawing) takeBack();
      return;
    }
    if (event.key !== "Escape") return;
    close();
    closePop();
    if (tool !== "select") choose("select");
    else redrawBar();
  });

  const api = {
    use, host, typed,
    get record() { return record; },
    get busy() { return !!(box || editing || pop || drawing); },
    get missing() { return (record?.notes ?? []).filter((n) => isMark(n) && !ranges.has(n.id)).length; },
    pins, remove, goTo, highlight, comment, unmark, askAbout, toast, quietToast, change,
    toggleBar: () => setBar(!bar),
    showBar: () => setBar(true),
    reset() {
      close();
      closePop();
      clearTimeout(copying);
      drawn = [];
      record = null;
      paint();
      redrawBar();
    },
    destroy() {
      alive = false;
      clearTimeout(copying);
      watcher.disconnect();
      sizes.disconnect();
      rivals.disconnect();
      for (const off of listeners) off();
      host.remove();
    },
  };
  return api;
};

// Writes a copy a piece at a time, since a page with its pictures is too big for one message.
var writeMarginCopy = async (ask, id, file, html) => {
  const SIZE = 1e6;
  for (let at = 0; at < html.length || at === 0; ) {
    let end = Math.min(html.length, at + SIZE);
    if (end < html.length && /[\uD800-\uDBFF]/.test(html[end - 1])) end--;
    await ask("chunk", { id, file, text: html.slice(at, end), first: at === 0, last: end === html.length });
    at = end;
  }
};
// Runs one save at a time, and once more if something changed meanwhile.
var onceAtATime = (work) => {
  let running = null;
  let again = false;
  return (...args) => {
    if (running) {
      again = args;
      return running;
    }
    running = (async () => {
      let next = args;
      do {
        again = false;
        await work(...next);
        next = again;
      } while (again);
    })().finally(() => (running = null));
    return running;
  };
};
