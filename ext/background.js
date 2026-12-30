// Notes and saved pages live as files in ~/Margin/pages; the extension's native half reads and writes them.
const native = async (message) => {
  const answer = await browser.runtime.sendNativeMessage("dev.pierrev.margin", message);
  if (!answer || answer.error) throw new Error(answer?.error ?? "Margin couldn't reach its files.");
  return answer;
};

const TRACKING = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|igshid)$/i;
function cleanUrl(raw) {
  const url = new URL(raw);
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  if (!/^#!?\//.test(url.hash)) url.hash = "";
  return url.href;
}
function hash(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, "0") + (a >>> 0).toString(16).padStart(8, "0");
}
const idOf = (url) =>
  `${new URL(url).hostname.replace(/^www\./, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${hash(url)}`;

// One change at a time, so two tabs on one page never overwrite each other.
let last = Promise.resolve();
const inTurn = (work) => (last = last.catch(() => {}).then(work));

async function load(rawUrl) {
  const url = cleanUrl(rawUrl);
  const { record } = await native({ op: "get", id: idOf(url) });
  if (record) return record;
  // A new page joins the project being worked on, until it's changed or cleared.
  const { project = "" } = await browser.storage.local.get("project");
  return { id: idOf(url), url, title: url, created: Date.now(), project, notes: [], pageNote: "", copies: [] };
}
const startOf = (note) => (note.quote ?? note.at?.quote)?.start ?? 0;
const change = (message, edit) =>
  inTurn(async () => {
    const record = await load(message.url);
    if (message.title) record.title = message.title;
    edit(record);
    record.updated = Date.now();
    await native({ op: "put", id: record.id, record });
    return record;
  });

async function projects() {
  const [{ names }, { records }] = await Promise.all([native({ op: "getProjects" }), native({ op: "list" })]);
  return [...new Set([...names, ...records.map((record) => record.project).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
}
const addProject = (name) =>
  inTurn(async () => {
    const { names } = await native({ op: "getProjects" });
    if (name && !names.includes(name)) await native({ op: "putProjects", names: [...names, name] });
  });
// Moving a page isn't a change to its notes, so it keeps its place in the list.
const move = (url, project) =>
  inTurn(async () => {
    const record = await load(url);
    record.project = project;
    await native({ op: "put", id: record.id, record });
    return record;
  });

// Whether an address is on the page's own site: the same host, or one under it.
function sameSite(url, page) {
  const [a, b] = [url, page].map((one) => new URL(one).hostname.replace(/^www\./, ""));
  return a === b || a.endsWith(`.${b}`);
}
// Cookies go only to the page's own site, and never along a redirect, which could lead anywhere.
async function fetchFor({ url, kind }, page) {
  if (!/^https?:/.test(url)) return null;
  let response = null;
  if (/^https?:/.test(page ?? "") && sameSite(url, page)) response = await fetch(url, { credentials: "include", redirect: "error" }).catch(() => null);
  if (!response?.ok) response = await fetch(url, { credentials: "omit" });
  if (!response.ok) return null;
  const type = response.headers.get("content-type") ?? "";
  if (kind === "css") return /css/.test(type) ? response.text() : null;
  if (!/^image\//.test(type)) return null;
  const blob = await response.blob();
  if (blob.size > 8e6) return null;
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
}

const HANDLERS = {
  get: (m) => load(m.url),
  saveNote: (m) =>
    change(m, (record) => {
      const at = record.notes.findIndex((note) => note.id === m.note.id);
      if (at < 0) record.notes.push(m.note);
      else record.notes[at] = m.note;
      record.notes.sort((a, b) => startOf(a) - startOf(b));
    }),
  deleteNote: (m) => change(m, (record) => (record.notes = record.notes.filter((note) => note.id !== m.noteId))),
  pageNote: (m) => change(m, (record) => (record.pageNote = m.text)),
  // The page's project, and the one new pages join from now on.
  setProject: async (m) => {
    await browser.storage.local.set({ project: m.project });
    await addProject(m.project);
    const record = await load(m.url);
    return record.updated ? move(m.url, m.project) : record;
  },
  movePage: (m) => move(m.url, m.project),
  projects: () => projects(),
  addProject: async (m) => {
    await addProject(m.name);
    return projects();
  },
  // Renames a project, or, with no new name, takes its pages out of it and drops it.
  renameProject: async (m) => {
    const { records } = await native({ op: "list" });
    for (const record of records) if (record.project === m.name) await move(record.url, m.to);
    await inTurn(async () => {
      const { names } = await native({ op: "getProjects" });
      await native({ op: "putProjects", names: [...new Set([...names.filter((name) => name !== m.name), m.to].filter(Boolean))] });
    });
    const { project } = await browser.storage.local.get("project");
    if (project === m.name) await browser.storage.local.set({ project: m.to });
    return projects();
  },
  openLibrary: () => browser.tabs.create({ url: browser.runtime.getURL("library.html") }).then(() => null),
  askBlob: (m) => native({ op: "ask", id: m.id, question: m.question }),
  readAnswer: (m) => native({ op: "answer", id: m.id }),
  // A page that has lost some of its notes' text since gets a new copy, and the old one stays.
  copyMade: (m) =>
    change(m, (record) => {
      record.copies = [...record.copies.filter((copy) => copy.file !== m.file), { file: m.file, saved: Date.now() }];
    }),
  chunk: (m) => native({ op: "chunk", id: m.id, file: m.file, text: m.text, first: m.first, last: m.last }),
  list: () => native({ op: "list" }),
  readCopy: (m) => native({ op: "read", id: m.id, file: m.file, offset: m.offset }),
  trash: (m) => inTurn(() => native({ op: "trash", id: m.id })),
  fetch: (m, sender) => fetchFor(m, sender?.url).catch(() => null),
};
browser.runtime.onMessage.addListener((message, sender, reply) => {
  const handler = HANDLERS[message?.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(message, sender))
    .then(
      (value) => reply({ value: value ?? null }),
      (error) => reply({ error: String(error?.message ?? error) }),
    );
  return true;
});

// ---- Reaching the page. One opened before Margin was installed or updated has no working script
// yet, so it's loaded there first. This calls the page's script directly: a message sent to a page
// with nobody listening is lost in Safari without an error.
async function tell(tab, message) {
  const target = { tabId: tab.id };
  const call = async () => {
    const [done] = await browser.scripting.executeScript({ target, func: (m) => globalThis.marginDo?.(m) ?? false, args: [message] });
    return done?.result;
  };
  if (await call()) return;
  await browser.scripting.insertCSS({ target, files: ["content.css"] });
  await browser.scripting.executeScript({ target, files: ["guard.js", "anchor.js", "snapshot.js", "annotator.js", "content.js"] });
  if (!(await call())) throw new Error("Margin can't run on this page.");
}
// The toolbar button shows and hides the markup bar.
browser.action.onClicked.addListener(async (tab) => {
  try {
    await tell(tab, { type: "toggle" });
  } catch (error) {
    console.warn("Margin:", error);
    const web = /^https?:/.test(tab.url ?? "");
    await browser.tabs.create({ url: browser.runtime.getURL(`library.html${web ? "?cant" : ""}`) });
  }
});

// ---- The right-click menu, on selected text.
const MENU = { highlight: "Highlight", comment: "Comment", askAbout: "Ask Blob", unmark: "Remove Highlight" };
browser.contextMenus.removeAll(() => {
  for (const [id, title] of Object.entries(MENU))
    browser.contextMenus.create({ id, title, contexts: ["selection"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
});
browser.contextMenus.onClicked.addListener((info, tab) => {
  if (tab) tell(tab, { type: "menu", action: info.menuItemId }).catch(() => {});
});
