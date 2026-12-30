# Margin

Mark up any web page in Safari. Highlight it, comment on it, write in the margins, draw a star next to the good part. Everything saves as plain files on your Mac.

[![Margin marking up the Wikipedia page for the toco toucan](media/margin.webp)](https://cdn.jsdelivr.net/gh/pierrev34/margin@v1.0.0/media/margin.mp4)

[Watch it full size](https://cdn.jsdelivr.net/gh/pierrev34/margin@v1.0.0/media/margin.mp4) (40 seconds, no sound)

## What it does

- **Highlight** text, and comment on it
- **Write** anywhere on the page
- **Draw** with a lightly smoothed pen. A mark next to a highlight counts as "this one matters"
- **Ask** a question about what you're reading and keep the answer as a note (optional, see below)
- **Projects** group pages you're reading for the same thing
- **Library** keeps a full copy of every page you mark, so your notes survive the page changing or going away
- **Copy for chat** turns a whole project's notes into text you can paste into any AI chat

PDFs and Safari's Reader view don't work, because Safari doesn't run extensions there.

## Install

You need a Mac with Apple silicon, macOS 14.4 or later, Apple's Command Line Tools (`xcode-select --install`), and an Apple Development certificate. A free Apple ID works for the certificate: in Xcode, go to Settings > Accounts, add your Apple ID, then Manage Certificates > + > Apple Development.

```bash
git clone https://github.com/pierrev34/margin.git
cd margin
./build.sh
open ~/Applications/Margin.app
```

Then turn on Margin in Safari > Settings > Extensions and allow it on every website. Reload any tabs that were already open.

## Where your notes live

`~/Margin/pages/<page>/` has `notes.json` and `page.html`, the saved copy. Nothing is uploaded unless you use Ask. Removed pages move to `~/Margin/Removed`.

`helper/margin.py` works on the same files from the command line. It needs `beautifulsoup4` and `lxml`, Node, and poppler for PDFs.

```bash
python3 helper/margin.py add https://en.wikipedia.org/wiki/Toucan --project Toucans
python3 helper/margin.py read --project Toucans
```

It looks for the code in `~/Margin/source`, so clone it there (or link it) if you want `add`.

## Ask

Ask runs through [Blob](https://blob.cloud), so it needs your own account. Everything else works without it. Publish `ask-app` as a private app, put its ID in `~/Margin/ask-app.txt`, and keep `helper/ask.py` running. Asking sends that page's text to the model. The app has no tools, so words on a page can't make it do anything.

## Security

- Web pages can't message the extension, and the native half can only read and write `~/Margin`
- Saved copies have their scripts removed and a policy that blocks any from running
- What you type into Margin is caught before the page's own scripts can see it
- Cookies are only used to save images and styles from the site you're on
- A page can tell which of its own words you highlighted, since Safari shares highlights with the page

## Credits

The demo marks up Wikipedia's [Toco toucan](https://en.wikipedia.org/wiki/Toco_toucan) article (text under CC BY-SA 4.0, photos credited on their Wikimedia pages).

## License

The code is [MIT](LICENSE). Wikipedia's text and photos in the demo keep their own licenses.
