# BeReal Memory Dump

Access it: https://tinytina101.github.io/BerealDataDumpUIViewer/

A static, client-side viewer for an unzipped BeReal data export. The app reads your selected folder in the browser; it has no backend and does not upload photos or JSON.

> [!NOTE]
> Personal creation to view my data. Cause how else am I going to view the data dump of files:)

## Use

1. Download your BeReal data export and unzip it on your device.
2. Open the hosted app and drop the unzipped export folder onto the import area, or choose it with the folder button. In supported browsers, a separate follow-up folder selection grants write access for bulk metadata updates.
3. Browse the archive in Feed, RealMojis, Day, Week, Month, or Year view. Feed shows all dates newest-first, loads older days as you scroll, and can group its sections by day or year. The RealMojis view groups images by posted date; selecting a date opens that day’s calendar view, and selecting a RealMoji opens it full-size. Comments are available from the sidebar.

The folder should include `posts.json` or `memories.json`. The app also reads `user.json`, `comments.json`, and `realmojis.json` when present. A full name in `user.json` is used for the “Hi [name]” greeting; if no full name is available, the app says “Hi there.” Photos are matched by the paths in the metadata; posts, memories, and comments are joined by IDs when the export provides them. Dated RealMoji activity is shown in the corresponding day view, including reactions to posts that are not in your own-post archive.

See [EXPORT_STRUCTURE.md](./EXPORT_STRUCTURE.md) for the expected folder layout and details on how each export file is used.

## Publish with GitHub Pages

1. Create a GitHub repository and add `index.html`, `styles.css`, `app.js`, and this README to its root.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select the branch containing the files and the `/ (root)` folder, then save.
4. Open the Pages URL GitHub provides.

No build step, backend, or package installation is required. The page uses Google Fonts for typography when available and falls back to system fonts. Import and photo viewing continue to work if fonts cannot be loaded.

## Notes

- The Settings gear can optionally remember the imported archive between refreshes. The preference is stored in `localStorage`; the photo and JSON files are stored locally in IndexedDB because browser `localStorage` cannot safely hold photo files. Turning the setting off deletes the saved archive. Browser storage limits may prevent saving very large exports.
- The **Clear** button beside the folder action unloads the imported archive and removes its remembered browser copy immediately. It does not modify the original export folder.
- Dates are displayed in the browser’s local timezone, using the export capture timestamp (`takenAt` or `takenTime`).
- Folder import uses the browser’s directory picker and drag-and-drop directory support. ZIP files are not extracted by this version; unzip the archive first.
- The folder button uses the standard folder selector to import and display the archive. In supported secure Chromium browsers it then becomes **Select folder to update originals**; choose the same export folder again, then confirm in the app before writing capture time and available GPS metadata into matched original back/front photos. Progress and a completion/failure summary appear below the import area. Make a backup first. Other browsers can use the per-photo download buttons to create metadata-tagged copies without changing the export.
- Comments are matched to posts by exported post ID. If an export omits the ID, a comment is only attached when it has a timestamp matching exactly one post on that local calendar day. Comments that cannot be matched are shown in the Comments view with no invented date. RealMoji activity with a timestamp is displayed on that local calendar day; loose files in `Photos/realmoji/` are included with an unavailable date if no record references them.
- Media that is absent from the chosen folder or has an ambiguous filename is left unlinked rather than guessed.
- Selecting a post photo opens the original image in a large viewer; a single-camera photo is centered and enlarged.
- The photo viewer can download each original camera image with embedded EXIF capture date/time (UTC, from the BeReal timestamp) and GPS coordinates when valid coordinates are present. JPEG, WebP, and PNG are supported; captions are also written as the image description. Downloaded copies use `beReal_YYYY-MM-DD_NN_back/front.ext`, where `NN` is that day's post order, so multiple posts on one day have distinct filenames and each post's front/back pair shares its number.
- BeReal `btsMedia` video references, including MP4 files, are shown with an inline player on the associated post. Videos are not changed by the photo metadata tools.
