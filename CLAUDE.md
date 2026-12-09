# FeedbackSchool Incognito: rules for working here

1. **Everything in this repository is public (AGPL-3.0).** Never copy code, texts, keys,
   configuration or data from FeedbackSchool (the private repository in the folder above) into
   this one. Write it anew here. The test documents in `../tools/TimetableBench/Samples` are used
   from outside and never committed here.
2. **No network, no AI.** The page must work offline and says "Kein Server, keine KI, kein Konto,
   keine Datenübertragung". Do not add anything that fetches, phones home or uses a language
   model. If that ever changes, the texts in `src/web/i18n.ts` change with it.
3. **One core.** Detection and replacement live in `src/core` and run unchanged in the browser
   and on the command line. No browser- or Node-only code in `src/core`.
4. **Leak check before every commit that touches detection:**
   `node scripts/build-cli.mjs && node dist/incognito-cli.mjs -o test-output/all <samples>` and
   `node dist/leakcheck.mjs test-output/all <expect.json>`; look at the picture outputs yourself.
5. **Texts for users** in German and English (`src/web/i18n.ts`), active voice, no em dashes,
   "Schaltfläche" rather than "Knopf".
6. Code, comments and identifiers in English.
