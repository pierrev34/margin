const $ = (id) => document.getElementById(id);
const day = (ms) => new Date(ms).toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" });
const when = (ms) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const host = (url) => new URL(url).hostname.replace(/^www\./, "");
const count = (n) => `${n} ${n === 1 ? "note" : "notes"}`;
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
async function ask(type, fields = {}) {
  const answer = await browser.runtime.sendMessage({ type, ...fields });
  if (!answer || answer.error) throw new Error(answer?.error ?? "Margin isn't responding.");
  return answer.value;
}
const say = (text) => {
  $("message").textContent = text;
  $("message").hidden = !text;
};
// Every click that can fail says so where the person is looking.
const tried = (run) => async (...args) => {
  try {
    await run(...args);
  } catch (error) {
    if (open) $("about").textContent = error.message;
    else say(error.message);
  }
};
// A button that asks once more before it acts.
function twice(node, run) {
  const label = node.textContent;
  let timer = 0;
  const reset = () => {
    clearTimeout(timer);
    timer = 0;
    node.textContent = label;
  };
  node.addEventListener("click", () => {
    if (!timer) {
      node.textContent = "Sure?";
      timer = setTimeout(reset, 4000);
      return;
    }
    reset();
    run();
  });
  return reset;
}

const ALL = null;
let records = [];
let names = [];
let project = ALL; // null for every page, "" for pages in no project
let shown = [];
let open = null;
let colors = "";
let page = null; // the annotator over the copy being read

// ---- The list.
const inProject = (name) => records.filter((record) => (record.project ?? "") === name);
async function movePage(record, to) {
  Object.assign(record, await ask("movePage", { url: record.url, project: to }));
  draw();
}
function projectChoices(select, record) {
  select.replaceChildren(new Option("No project", ""), ...names.map((name) => new Option(name, name)));
  select.value = record.project ?? "";
  select.onchange = tried(() => movePage(record, select.value));
}
function drawList() {
  if (project && !names.includes(project)) project = ALL;
  const link = (label, value) => {
    const node = make("button", { onclick: () => ((project = value), closeName(), drawList()) }, label);
    node.setAttribute("aria-current", String(project === value));
    if (value === ALL) return node;
    // A page dropped on a project moves there.
    node.addEventListener("dragover", (event) => (event.preventDefault(), node.classList.add("over")));
    node.addEventListener("dragleave", () => node.classList.remove("over"));
    node.addEventListener("drop", tried(async (event) => {
      event.preventDefault();
      node.classList.remove("over");
      const record = records.find((r) => r.id === event.dataTransfer.getData("text/plain"));
      if (record) await movePage(record, value);
    }));
    return node;
  };
  $("projects").replaceChildren(
    link(`All (${records.length})`, ALL),
    ...names.map((name) => link(`${name} (${inProject(name).length})`, name)),
    ...(names.length && inProject("").length ? [link(`No project (${inProject("").length})`, "")] : []),
    make("button", { onclick: () => askName("") }, "+ New project"),
  );
  $("rename").hidden = $("drop").hidden = !project;

  const words = $("search").value.toLowerCase().split(/\s+/).filter(Boolean);
  shown = records.filter((record) => {
    if (project !== ALL && (record.project ?? "") !== project) return false;
    const text = [record.title, record.url, record.project, record.pageNote, ...record.notes.flatMap((n) => [n.quote?.exact, n.comment])].join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  $("pages").replaceChildren(
    ...shown.map((record) => {
      const select = make("select", { title: "Move to a project", ariaLabel: `Project for ${record.title}` });
      projectChoices(select, record);
      const node = make("li", { draggable: true },
        make("time", {}, day(record.updated)),
        make("div", {},
          make("a", { href: `#${record.id}`, draggable: false }, record.title || record.url),
          make("div", { className: "under quiet" }, make("span", {}, host(record.url)), make("span", {}, count(record.notes.length)), select)));
      node.addEventListener("dragstart", (event) => event.dataTransfer.setData("text/plain", record.id));
      return node;
    }),
  );
  $("copy-notes").hidden = !shown.length;
  say(shown.length ? "" : words.length ? "Nothing matches." : project ? "No pages here yet. Drag one onto this project, or pick it in the bar while you read." : "Nothing saved yet. Select text on any page to start.");
}

// ---- Projects.
let renaming = "";
const closeName = () => ($("name-row").hidden = true);
function askName(current) {
  renaming = current;
  $("name").value = current;
  $("name-row").hidden = false;
  $("name").focus();
}
const saveName = tried(async () => {
  const name = $("name").value.trim();
  if (!name) return;
  if (renaming && name !== renaming) {
    names = await ask("renameProject", { name: renaming, to: name });
    records = (await ask("list")).records;
    sort();
  } else if (!renaming) names = await ask("addProject", { name });
  project = name;
  closeName();
  drawList();
});
const sort = () => records.sort((a, b) => b.updated - a.updated);
$("name-save").addEventListener("click", saveName);
$("name-cancel").addEventListener("click", closeName);
$("name").addEventListener("keydown", (event) => {
  if (event.key === "Enter") saveName();
  else if (event.key === "Escape") closeName();
});
$("rename").addEventListener("click", () => askName(project));
const calmDrop = twice($("drop"), tried(async () => {
  names = await ask("renameProject", { name: project, to: "" });
  records = (await ask("list")).records;
  sort();
  project = ALL;
  drawList();
}));

// Everything shown, as Markdown to paste anywhere.
function asMarkdown() {
  const line = (text) => text.replace(/\s+/g, " ").trim();
  const pages = shown.map((record) =>
    [
      `## [${line(record.title).replace(/([[\]])/g, "\\$1")}](${record.url})`,
      record.pageNote,
      ...record.notes.map((note) => {
        if (note.kind === "drawing") return note.at.quote && !record.notes.some((n) => n.id === note.by) ? `> ${line(note.at.quote.exact)}\n\n(marked)` : "";
        if (note.kind === "text") return `${note.at.quote ? `> ${line(note.at.quote.exact)}\n\n` : ""}${note.comment}`;
        return [`> ${line(note.quote.exact)}`, record.notes.some((n) => n.by === note.id) && "(marked)", note.comment].filter(Boolean).join("\n\n");
      }),
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
  return `${pages.join("\n\n")}\n`;
}

// ---- A saved copy, which can be marked up like the page itself.
async function readCopy(id, file) {
  const parts = [];
  let offset = 0;
  for (;;) {
    const { data, size } = await ask("readCopy", { id, file, offset });
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    parts.push(bytes);
    offset += bytes.length;
    if (offset >= size || !bytes.length) break;
  }
  return new Blob(parts).text();
}
const PLAIN = (text) => `<p style="font:16px Verdana,sans-serif;color:#444;padding:24px">${text}</p>`;
// The copy holds no scripts, and this keeps it so whatever its HTML says.
const LOCK = `<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'">`;

function closeCopy() {
  page?.destroy();
  page = null;
  $("copy").onload = null;
}
async function showCopy(record, file) {
  const frame = $("copy");
  closeCopy();
  frame.srcdoc = PLAIN("Loading\u2026");
  let html = "";
  try {
    if (file) html = await readCopy(record.id, file);
  } catch (error) {
    console.warn(error);
  }
  if (open !== record) return;
  frame.onload = () => {
    frame.onload = null;
    if (html && open === record) markCopy(record, file, frame.contentDocument);
  };
  frame.srcdoc = html ? LOCK + html : PLAIN(file ? "Couldn't open the copy." : "This page's copy wasn't saved. Your notes are on the right.");
}
function markCopy(record, file, doc) {
  // The marks drawn into the file give way to live ones.
  for (const node of doc.querySelectorAll("#margin-notes-list, [data-margin-pin]")) node.remove();
  for (const mark of doc.querySelectorAll("mark[data-margin]")) mark.replaceWith(...mark.childNodes);
  doc.body.normalize();
  for (const link of doc.querySelectorAll("a[href]")) if (!link.getAttribute("href").startsWith("#")) link.target = "_blank";
  // Its highlights' colors, written in, since a saved copy can't load the extension's files.
  const style = doc.createElement("style");
  style.id = "margin-notes-style";
  style.textContent = colors;
  doc.head.append(style);

  const here = (type, fields = {}) => ask(type, { url: record.url, title: record.title, ...fields });
  const saveCopy = onceAtATime(async (now, pins) => {
    try {
      const { html } = await MarginSnapshot.make(now, doc, pins(), record.url);
      await writeMarginCopy(here, record.id, file, html);
      page?.quietToast("Saved");
    } catch (error) {
      page?.toast(`Your note is saved, but the page copy isn't: ${error.message}`);
    }
  });
  page = createMarginAnnotator({
    doc,
    ask: here,
    saveCopy,
    isCopy: true,
    onRecord: (now) => {
      Object.assign(record, now);
      drawNotes(record);
    },
  });
  page.use(record);
  page.showBar();
}
function drawNotes(record) {
  $("page-note").textContent = record.pageNote;
  $("notes").replaceChildren(
    ...record.notes.map((note) => {
      const jump = make("button", { onclick: () => page?.goTo(note.id) });
      if (!note.kind) jump.append(make("div", { className: "quote" }, note.quote.exact));
      if (note.comment) jump.append(make("div", { className: "said" }, note.comment));
      if (note.kind === "drawing") jump.append(MarginAnchor.drawingName(note, record.notes));
      const cross = make("button", { title: "Remove", ariaLabel: "Remove note", onclick: tried(async () => {
        if (page) await page.remove(note.id);
        else {
          Object.assign(record, await ask("deleteNote", { url: record.url, noteId: note.id }));
          drawNotes(record);
        }
      }) }, "\u00d7");
      return make("div", { className: "note" }, jump, cross);
    }),
  );
}

function draw() {
  calmTrash();
  calmDrop();
  const was = open;
  open = records.find((record) => record.id === location.hash.slice(1)) ?? null;
  $("list").hidden = !!open;
  $("reader").hidden = !open;
  document.title = open ? open.title : "Margin";
  if (!open) {
    closeCopy();
    $("copy").srcdoc = "";
    return drawList();
  }
  const record = open;
  $("title").textContent = record.title;
  $("about").textContent = `${host(record.url)}, ${when(record.updated)}`;
  projectChoices($("move"), record);
  if (was === open) return;
  drawNotes(record);
  $("copies").replaceChildren(
    ...(record.copies.length > 1 ? record.copies : []).map((copy) => make("button", { onclick: () => showCopy(record, copy.file) }, when(copy.saved))),
  );
  showCopy(record, record.copies.at(-1)?.file);
}

$("search").addEventListener("input", drawList);
$("copy-notes").addEventListener("click", tried(async () => {
  await navigator.clipboard.writeText(asMarkdown());
  $("copy-notes").textContent = "Copied";
  setTimeout(() => ($("copy-notes").textContent = "Copy as Markdown"), 1500);
}));
$("back").addEventListener("click", () => (location.hash = ""));
// The notes beside a saved page can be put away, to read it at full width.
function notesShown(shown) {
  document.querySelector("aside").hidden = !shown;
  $("show-notes").hidden = shown;
  $(shown ? "hide-notes" : "show-notes").focus({ preventScroll: true });
}
$("hide-notes").addEventListener("click", () => notesShown(false));
$("show-notes").addEventListener("click", () => notesShown(true));
$("original").addEventListener("click", () => browser.tabs.create({ url: open.url }));
// Removed pages move to ~/Margin/Removed.
const calmTrash = twice($("trash"), tried(async () => {
  await ask("trash", { id: open.id });
  records = records.filter((record) => record !== open);
  location.hash = "";
}));
addEventListener("hashchange", draw);
async function load() {
  const [list, all] = await Promise.all([ask("list"), ask("projects")]);
  records = list.records;
  names = all;
  sort();
}
// Notes made in another tab show up on coming back to the list.
document.addEventListener("visibilitychange", () => !document.hidden && !open && load().then(drawList, () => {}));
(async () => {
  $("cant").hidden = location.search !== "?cant";
  try {
    colors = await (await fetch("content.css")).text();
    await load();
    draw();
  } catch (error) {
    say(`Couldn't load your pages: ${error.message}`);
  }
})();
