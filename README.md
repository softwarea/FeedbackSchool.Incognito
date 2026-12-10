# FeedbackSchool Incognito

Incognito replaces the people in documents with invented ones, entirely on your own computer.
It is the companion tool of [FeedbackSchool](https://feedbackschool.com): before a school hands a
timetable, a staff list or a protocol to FeedbackSchool, it runs the file through Incognito, looks at
the copy, and uploads only what it is happy with.

- **One HTML file.** Download it, double-click it, it opens in your browser. No installation, no
  server, no account.
- **Nothing leaves your computer.** The page forbids itself every network connection
  (Content-Security-Policy). Switch your internet off and it works just the same.
- **No AI.** Fixed rules and word lists: names, initials (teacher codes), e-mail addresses, phone
  numbers, IBANs, street addresses, dates of birth, the name of the school, and any words you add.
- **Same format out as in.** Word, Excel, PowerPoint, OpenDocument, PDF, CSV, text, HTML, scans and
  photos. Classes, subjects, rooms and times stay as they are.
- **You decide.** Original and copy side by side, every replacement listed, each one can be changed
  or left as it is. Invented names or neutral labels ("Lehrkraft 3"). A large view shows both side
  by side over the whole window, zoomable and scrolled together.
- **You choose what goes.** A switch for each kind (names, initials, e-mail addresses, …) and the
  preset "For setting up FeedbackSchool": names and private details go, the initials and e-mail
  addresses of the staff stay, so FeedbackSchool can still link teachers to classes and prepare
  accounts. Kept addresses that give a name away ("anna.mueller@…") are pointed out.

Incognito pseudonymises; it does not guarantee complete anonymity. What only follows from the
meaning of a sentence it cannot see. Look at the copy before you pass it on.

## Build

```sh
npm install
npm run build        # dist/FeedbackSchool-Incognito.html, the file people download
node scripts/build-cli.mjs
node dist/incognito-cli.mjs -o out/ <files or folders>   # the same core on the command line
node dist/incognito-cli.mjs --preset feedbackschool --generic -o out/ <files>
```

`INCOGNITO_LANGS=deu,eng,tur npm run build` packs further OCR languages (any
`@tesseract.js-data/<code>` package that is installed).

## How it works

1. **Read** every document (`src/core/formats`). Scans and photos go through Tesseract, several
   times: cleaned, plain, and straightened when the page lies askew.
2. **Collect** across all documents into one registry (`src/core/collect.ts`, `registry.ts`):
   tables with name, initials and e-mail columns, "Frau Müller", "Anna Müller (MÜL)", sign-offs,
   e-mail addresses, school names. A person gets the same replacement in every file.
3. **Write** each copy (`render`): text is replaced inside the original structure (Word runs, Excel
   cells, HTML text nodes); in PDFs and pictures the old text is removed (MuPDF redaction) and the
   replacement drawn in its place. Document metadata (author, company) is cleared.

The core (`src/core`) runs unchanged in the browser (`src/web`) and on the command line (`src/cli`).

## Licence

GNU Affero General Public License v3.0 or later, see [LICENSE](LICENSE). Incognito contains
MuPDF (AGPL-3.0, Artifex Software), Tesseract and tesseract.js (Apache-2.0), fflate (MIT),
Plus Jakarta Sans (SIL Open Font License 1.1) and Material Symbols (Apache-2.0).

"FeedbackSchool" and the FeedbackSchool logo are trademarks of softwarea GmbH. The licence covers
the code, not the use of the name or the logo for other products. The mask in `src/web/logo.svg` is
the Material Symbols glyph "domino_mask" (Apache-2.0).
