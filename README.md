# Grosz

A fast expense and income log that works offline. It is an installable web app (PWA), so one codebase runs on Android and iOS and can be moved between them.

**App:** https://rafal.github.io/grosz/

Logging takes one tap and two Enters: tap a category, type the amount, press Enter, type the note, press Enter. Note chips under the field reuse your most common notes for that category. Tapping a chip after typing the amount saves straight away. Amounts accept `12+8,5`.

- **Categories:** this month's totals per category. Long-press a tile to edit, recolour, reorder or delete it.
- **History:** month, year or all time. Filter by type or category and search notes. **By note** totals spending per note, such as per shop or per item.
- **Stats:** per-category split for a month, a year (with a monthly chart) or all time. Tap a category to see its notes.

## Install

- **Android (Chrome):** open the app link, then menu ⋮ → *Add to Home screen / Install app*.
- **iOS (Safari):** open the app link, then Share → *Add to Home Screen*.

Data lives in the browser's storage on the device. Turn on sync or export backups so that clearing browser data cannot lose it.

## Sync (free, via GitHub)

All data is one JSON file, `grosz.json`, in the private repo [`rafal/grosz-data`](https://github.com/rafal/grosz-data). Each device merges its changes into that file. Edits made offline on two phones combine, and the newer edit of the same transaction wins.

One-time setup per device:

1. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with *Repository access: only `rafal/grosz-data`* and *Permissions → Contents: Read and write*. Set an expiry you are happy with.
2. In the app go to **Settings → Sync**, paste the token and tap **Save & sync**.

The dot in the top right shows sync state: green synced, blue syncing, orange offline (it retries when back online), red error (tap it to retry, the message is in Settings). The token stays on the device and is never synced.

Moving to iOS later: install on the iPhone, paste a token and sync. Without sync, use **Export backup (JSON)** on the old phone and **Restore backup** on the new one.

## Importing from 1Money

1. In 1Money, export transactions to CSV. 1Money may save it as `1Money.html`, it is still CSV and imports fine. The `1Money_BACKUP_…` file is 1Money's own database for restoring into 1Money, not something Grosz reads.
2. In Grosz go to **Settings → Import from 1Money** and pick the file. A preview shows how many rows are new and how many were already imported before anything is written.

You can keep using 1Money and import a newer export at any time. Only transactions not yet imported are added.

- Each imported row gets a fingerprint: date, type, 1Money category, amount, currency and note. Re-importing counts how many times each fingerprint is in the file and how many are already in Grosz, and adds only the difference. Two identical 50 zł Biedronka purchases on the same day both import, and neither is duplicated later.
- Deleting an imported transaction in Grosz is remembered. Re-importing will not bring it back.
- Renaming a category in Grosz is fine. Rows from the 1Money category it came from still land in it.
- Transfers between accounts are skipped. Accounts are not modelled.
- Editing a transaction **in 1Money** after importing it changes its fingerprint, so the next import adds the edited version as new. Delete the old one in Grosz by hand.
- Slash dates such as `03/04/2026` are read day-first unless the file proves otherwise. The preview lets you switch.
- On the first import, built-in categories you never used are removed so your 1Money categories replace them.

Totals add amounts in all currencies together. That is fine for single-currency use.

## Develop

No build step. Plain ES modules.

```bash
npm start   # serves on http://localhost:8080
npm test    # import dedup and sync merge tests
```

After changing any app file, bump `CACHE` in `sw.js`. Installed copies reload onto the new version on their next launch, and Settings shows the version they run.
