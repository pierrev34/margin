// The page being read. The marking itself is in annotator.js.
(() => {
  if (!document.body || !(document.documentElement instanceof HTMLElement)) return;
  globalThis.marginStop?.();

  const ask = async (type, fields = {}) => {
    const answer = await browser.runtime.sendMessage({ type, url: location.href, title: document.title, ...fields });
    if (!answer || answer.error) throw new Error(answer?.error ?? "Margin isn't responding. Open this page in a new tab.");
    return answer.value;
  };
  let madeHere = null;
  const saveCopy = onceAtATime(async (record, pins) => {
    const url = location.href;
    try {
      const { html, missing } = await MarginSnapshot.make(record, document, pins());
      if (url !== location.href) return;
      // A page that has lost some of its marked text since gets a new copy, and the old one stays.
      const newest = record.copies.at(-1)?.file;
      const file = missing && newest ? (madeHere ?? `page-${Date.now()}.html`) : (newest ?? "page.html");
      await writeMarginCopy(ask, record.id, file, html);
      madeHere = file;
      const { copies } = await ask("copyMade", { file });
      if (page.record?.id === record.id) page.record.copies = copies;
      page.quietToast("Saved");
    } catch (error) {
      page.toast(`Your note is saved, but the page copy isn't: ${error.message}`);
    }
  });
  const page = createMarginAnnotator({ doc: document, ask, saveCopy, build: Number("__BUILD__") || 0 });

  globalThis.marginTyping = page; // for guard.js

  let address = location.href;
  async function refresh() {
    const asked = location.href;
    const found = await ask("get");
    if (asked === location.href) page.use(found);
  }
  // The toolbar button and the right-click menu call this.
  globalThis.marginDo = (message) => {
    if (message.type === "toggle") page.toggleBar();
    else page[message.action]?.();
    return true;
  };

  // Sites that change page without loading one, and notes changed in another tab.
  const timer = setInterval(() => {
    if (location.href === address) return;
    const moved = location.href.split("#")[0] !== address.split("#")[0] || /^#!?\//.test(location.hash);
    address = location.href;
    if (!moved) return;
    madeHere = null;
    page.reset();
    refresh().catch(() => {});
  }, 800);
  const seen = () => !document.hidden && !page.busy && refresh().catch(() => {});
  document.addEventListener("visibilitychange", seen);
  refresh().catch((error) => console.warn("Margin:", error.message));

  globalThis.marginStop = () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", seen);
    page.destroy();
  };
})();
