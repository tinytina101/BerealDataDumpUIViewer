# BeReal Export Folder and How the UI Uses It

The viewer reads an **unzipped** BeReal export from the folder you select in the browser. The export stays on your device; the viewer does not upload its files to a server.

## Typical folder layout

An export can contain more files and folders than the viewer needs. The copy used while developing this UI had a layout like this:

```text
BeReal export/
├── posts.json
├── memories.json
├── user.json
├── friends.json
├── comments.json
├── realmojis.json
├── other account/export JSON files...
├── Photos/
│   ├── bereal/
│   ├── post/                 # Can contain behind-the-scenes MP4 videos
│   ├── profile/
│   └── realmoji/
└── conversations/
    └── <conversation-id>/
        ├── chat_log.json
        └── media files...
```

Folder names and available files can vary by export. The viewer needs `posts.json` or `memories.json` to find dated posts. Photo files are matched using the media paths in those records, commonly paths under `Photos/`.

## Files the UI reads

| Export file | How the UI uses it |
| --- | --- |
| `posts.json` | Supplies post timestamps and camera media references. |
| `memories.json` | Supplies saved-memory records. Read alongside posts when present; overlapping entries are deduplicated. |
| `user.json` | Uses an available full name for the greeting. |
| `comments.json` | Adds comments to posts when a post ID matches. When an ID is absent, a timestamp can match only if exactly one post exists on that local calendar day. Unmatched comments remain available in the Comments view without an invented post/date. |
| `realmojis.json` | Supplies RealMoji reactions, optional reaction images, and reaction timestamps for the RealMojis view and day view. |
| Files under `Photos/` | Provides the local image bytes referenced by post and reaction metadata. |
| `btsMedia` video path in a post/memory record | Matches behind-the-scenes video files, such as MP4s under `Photos/post/`, and displays them in an inline player on that post. |

`friends.json`, conversation logs, and other export JSON files are not currently used by the viewer.

## How camera photos map to posts

Each post or memory typically has a timestamp and one or two media objects. Export variants use different field names:

```json
{
  "primary": { "path": "/Photos/example-back.webp" },
  "secondary": { "path": "/Photos/example-front.webp" },
  "takenAt": "2026-03-19T18:15:44.123Z"
}
```

Some exports use `backImage` and `frontImage` instead of `primary` and `secondary`, and may use `takenTime` instead of `takenAt`. The UI treats `primary`/`backImage` as the **back camera** and `secondary`/`frontImage` as the **front camera**. It uses the export timestamp rather than a file's modified date, then displays the post on the corresponding date in the browser's local timezone.

Some post and memory records also include a `btsMedia` object with a video path and a `mediaType` such as `video`. The viewer matches that file to the selected export and provides an inline video player with browser-native controls. The video remains local and is not included in photo metadata editing or EXIF-tagged downloads.

The media object's `path` is used to find the image in the selected folder. The viewer normalizes leading slashes and path separators, tries an exact or unique suffix path match, and can fall back to a unique filename match. If a filename is ambiguous or the referenced media is missing, it leaves that photo unlinked rather than guessing.

## How the UI uses the imported data

1. Select or drop the unzipped export folder in the app.
2. The browser reads the recognized JSON files and indexes the selected files by their relative paths.
3. Post and memory records are combined and deduplicated by exported ID, or by timestamp and camera paths if no ID exists.
4. The UI binds available camera images to each dated post. Posts with both images show back and front views side by side; clicking an image opens the original image in the viewer.
5. Captions and matched comments appear with their posts. Referenced behind-the-scenes videos play inline. Dated RealMoji records are shown for their associated date; unreferenced files under `Photos/realmoji/` can appear without a date.
6. The same imported records are used by the calendar/feed views. The app does not import conversation chat logs or present a conversation browser.

The Settings option to remember an archive stores selected files locally in the browser's IndexedDB. That setting is optional and can be turned off in the app.
