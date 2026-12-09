# Concept

## Why

FeedbackSchool supports data-driven school development. Many documents a school could use for it
(timetables, staff lists, protocols) name people. Incognito lets the school replace those people
before anything reaches FeedbackSchool, with a tool that runs outside FeedbackSchool and can be
checked by anyone. In goes the original, out comes a copy; the school sees both and decides.

## Principles

- Runs only on the user's computer. A single HTML file with everything inside; the
  Content-Security-Policy forbids network connections. Works offline.
- No AI, only rules and word lists. Honest about the limit: it pseudonymises, it does not promise
  anonymity.
- Same format out as in. Classes, subjects, rooms and times stay.
- The user decides: every replacement is listed, can be changed or left; unsure words are asked
  about; own words can be added.
- Invented names (default) or neutral labels ("Lehrkraft 3", "L03").
- The mapping from real to invented is kept in memory only and never written anywhere.

## Recognition

| What | How |
|---|---|
| People in tables | Header row (Name, Vorname, Kürzel, E-Mail ...) gives the column roles |
| Initials (Kürzel) | 2 to 4 capitals in timetable-like documents, not a subject code, not after "Raum" |
| People in running text | "Frau/Herr X", "Anna Müller (MÜL)", "Name <mail>", known given names, sign-offs |
| E-mail addresses | Their form; "anna.mueller@" joins Anna Müller; function addresses keep their local part |
| Phone, IBAN, address, date of birth | Their form |
| School | "Gymnasium am Stadtpark", "Lindenhof-Schule", the e-mail domain |
| Scans and photos | Tesseract, read cleaned, plain and straightened; keys misread by one letter still count; pages hard to read are flagged |

## Formats

Word, Excel, PowerPoint, OpenDocument (XML inside the ZIP, replaced in place, metadata cleared),
HTML (text nodes and attributes), CSV and text (encoding kept), PDF (MuPDF: text removed by
redaction, replacement drawn in place; scanned pages via OCR), pictures (treated as one-page PDF,
written back in their format).

## Later

- Native programs (Windows, macOS, Linux) from the same core for large batches.
- More languages for word lists and OCR (`INCOGNITO_LANGS`).
