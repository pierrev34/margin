// Keeps what's typed into Margin from the page it's on. This runs before any of the page's own
// scripts, so it hears each key first, and stops the ones meant for Margin from going any further.
if (!globalThis.marginGuarded) {
  globalThis.marginGuarded = true;
  for (const type of ["keydown", "keypress", "keyup", "beforeinput", "input", "textInput", "compositionstart", "compositionupdate", "compositionend", "paste", "copy", "cut", "drop"])
    addEventListener(
      type,
      (event) => {
        const mine = globalThis.marginTyping;
        if (!mine || event.target !== mine.host) return;
        event.stopImmediatePropagation();
        mine.typed(event);
      },
      true,
    );
}
