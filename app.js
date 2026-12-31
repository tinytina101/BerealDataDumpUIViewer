(() => {
  "use strict";

  const state = {
    posts: [],
    current: new Date(),
    view: "month",
    feedShown: 8,
    feedGrouping: "day",
    feedObserver: null,
    urls: new Map(),
    objectUrls: [],
    reactions: [],
    comments: [],
    fullName: "",
    importedFiles: [],
    rememberArchive: false,
    settings: {},
  };
  const byId = (id) => document.getElementById(id);
  const picker = byId("folder-picker");
  const dropzone = byId("dropzone");
  const settingsStorageKey = "bereal-memory-dump-settings";
  const archiveDatabaseName = "bereal-memory-dump";

  function openArchiveDatabase() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("This browser does not support local archive storage."));
        return;
      }
      const request = window.indexedDB.open(archiveDatabaseName, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("archiveFiles")) {
          database.createObjectStore("archiveFiles", { keyPath: "path" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open local archive storage."));
      request.onblocked = () => reject(new Error("Local archive storage is busy in another tab. Close that tab and retry."));
    });
  }

  async function saveArchiveLocally(files, pathForFile) {
    const database = await openArchiveDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction("archiveFiles", "readwrite");
      const store = transaction.objectStore("archiveFiles");
      store.clear();
      for (const file of files) {
        store.put({
          path: pathForFile(file),
          name: file.name,
          type: file.type,
          lastModified: file.lastModified,
          blob: file,
        });
      }
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => {
        database.close();
        reject(transaction.error || new Error("Could not save this archive in browser storage."));
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error || new Error("Saving the archive was interrupted."));
      };
    });
  }

  async function readArchiveLocally() {
    const database = await openArchiveDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction("archiveFiles", "readonly");
      const request = transaction.objectStore("archiveFiles").getAll();
      request.onsuccess = () => {
        database.close();
        resolve(request.result || []);
      };
      request.onerror = () => {
        database.close();
        reject(request.error || new Error("Could not restore the saved archive."));
      };
    });
  }

  async function clearArchiveLocally() {
    const database = await openArchiveDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction("archiveFiles", "readwrite");
      transaction.objectStore("archiveFiles").clear();
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => {
        database.close();
        reject(transaction.error || new Error("Could not remove the saved archive."));
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error || new Error("Removing the saved archive was interrupted."));
      };
    });
  }

  function filePath(file) {
    return (file.webkitRelativePath || file.name).replace(/\\/g, "/").replace(/^\/+/, "");
  }

  function cleanPath(path) {
    return String(path || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/^\.\//, "");
  }

  function indexFiles(files, fileHandles = new Map(), pathsByFile = new Map(), allowBasenameFallback = true) {
    const exact = new Map();
    const basenames = new Map();
    const pathForFile = (file) => pathsByFile.get(file) || filePath(file);
    for (const file of files) {
      const path = pathForFile(file);
      exact.set(path.toLowerCase(), file);
      const base = path.split("/").pop().toLowerCase();
      if (!basenames.has(base)) basenames.set(base, []);
      basenames.get(base).push(file);
    }
    const resolve = (path) => {
      const wanted = cleanPath(path).toLowerCase();
      if (!wanted) return null;
      if (exact.has(wanted)) return exact.get(wanted);
      const suffixMatches = Array.from(exact.entries()).filter(([candidate]) => candidate.endsWith(`/${wanted}`));
      if (suffixMatches.length === 1) return suffixMatches[0][1];
      if (!allowBasenameFallback) return null;
      const baseMatches = basenames.get(wanted.split("/").pop()) || [];
      return baseMatches.length === 1 ? baseMatches[0] : null;
    };
    resolve.handleFor = (file) => fileHandles.get(file) || null;
    return resolve;
  }

  function readJson(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          resolve(JSON.parse(String(reader.result)));
        } catch (error) {
          reject(new Error(`${filePath(file)} is not valid JSON: ${error.message}`));
        }
      };
      reader.onerror = () => reject(new Error(`Could not read ${filePath(file)}.`));
      reader.readAsText(file);
    });
  }

  function listFromJson(value) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== "object") return [];
    for (const key of ["posts", "memories", "comments", "realmojis", "items", "data"]) {
      if (Array.isArray(value[key])) return value[key];
    }
    return Object.values(value).filter((entry) => entry && typeof entry === "object");
  }

  function firstValue(...values) {
    return values.find((value) => value !== undefined && value !== null && value !== "");
  }

  function userFullName(user) {
    if (!user || typeof user !== "object") return "";
    const profiles = [user, user.profile, user.user, user.account, user.data]
      .filter((profile) => profile && typeof profile === "object" && !Array.isArray(profile));
    for (const profile of profiles) {
      const name = firstValue(profile.fullName, profile.fullname, profile.displayName, profile.display_name, profile.name);
      if (typeof name === "string" && name.trim()) return name.trim();
      const first = firstValue(profile.firstName, profile.first_name, profile.givenName, profile.given_name);
      const last = firstValue(profile.lastName, profile.last_name, profile.familyName, profile.family_name);
      if (typeof first === "string" || typeof last === "string") {
        const combined = [first, last].filter((part) => typeof part === "string" && part.trim()).join(" ");
        if (combined) return combined;
      }
    }
    return "";
  }

  function updateGreeting(fullName) {
    state.fullName = fullName;
    byId("page-greeting").textContent = fullName ? `Hi ${fullName}` : "Hi there";
  }

  function mediaPath(media) {
    if (typeof media === "string") return media;
    if (!media || typeof media !== "object") return "";
    return firstValue(media.path, media.url, media.uri, media.filePath, media.file, "") || "";
  }

  function objectUrlFor(file) {
    if (!state.urls.has(file)) {
      const url = URL.createObjectURL(file);
      state.urls.set(file, url);
      state.objectUrls.push(url);
    }
    return state.urls.get(file);
  }

  function mediaUrl(media, resolveFile) {
    const path = mediaPath(media);
    if (!path) return "";
    if (/^(https?:|data:|blob:)/i.test(path)) return path;
    const file = resolveFile(path);
    if (!file) return "";
    return objectUrlFor(file);
  }

  function timestamp(entry) {
    const value = firstValue(entry.takenAt, entry.takenTime, entry.taken_at, entry.createdAt, entry.created_at, entry.postedAt, entry.reactedAt, entry.reactionTime, entry.sentAt, entry.timestamp, entry.date);
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
  }

  function entryId(entry) {
    return firstValue(entry.id, entry.postId, entry.postID, entry._id, entry.uuid, "");
  }

  function postSignature(entry) {
    const date = timestamp(entry);
    const primary = mediaPath(firstValue(entry.primary, entry.backImage, entry.back, entry.rearImage, ""));
    const secondary = mediaPath(firstValue(entry.secondary, entry.frontImage, entry.front, entry.selfieImage, ""));
    const video = mediaPath(firstValue(entry.btsMedia, entry.behindTheScenes, ""));
    return `${date ? date.toISOString() : ""}|${primary}|${secondary}|${video}`;
  }

  function normalizePosts(entries, resolveFile) {
    const seen = new Set();
    const posts = [];
    for (const raw of entries) {
      if (!raw || typeof raw !== "object") continue;
      const date = timestamp(raw);
      if (!date) continue;
      const signature = entryId(raw) ? `id:${entryId(raw)}` : `sig:${postSignature(raw)}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      const primary = firstValue(raw.primary, raw.backImage, raw.back, raw.rearImage, null);
      const secondary = firstValue(raw.secondary, raw.frontImage, raw.front, raw.selfieImage, null);
      const btsMedia = firstValue(raw.btsMedia, raw.behindTheScenes, null);
      const primaryPath = mediaPath(primary);
      const secondaryPath = mediaPath(secondary);
      const behindTheScenesPath = mediaPath(btsMedia);
      const isBehindTheScenesVideo = Boolean(btsMedia && (
        /video/i.test(firstValue(btsMedia.mediaType, btsMedia.mimeType, "")) ||
        /\.mp4(?:$|[?#])/i.test(behindTheScenesPath)
      ));
      const primaryFile = /^(https?:|data:|blob:)/i.test(primaryPath) ? null : resolveFile(primaryPath);
      const secondaryFile = /^(https?:|data:|blob:)/i.test(secondaryPath) ? null : resolveFile(secondaryPath);
      const inlineComments = Array.isArray(raw.comments) ? raw.comments : [];
      const inlineReactions = Array.isArray(raw.realmojis) ? raw.realmojis : (Array.isArray(raw.reactions) ? raw.reactions : []);
      posts.push({
        id: entryId(raw),
        date,
        primary: mediaUrl(primary, resolveFile),
        secondary: mediaUrl(secondary, resolveFile),
        behindTheScenes: isBehindTheScenesVideo ? mediaUrl(btsMedia, resolveFile) : "",
        behindTheScenesPath: isBehindTheScenesVideo ? behindTheScenesPath : "",
        primaryPath,
        secondaryPath,
        primaryFile,
        secondaryFile,
        primaryHandle: primaryFile ? resolveFile.handleFor(primaryFile) : null,
        secondaryHandle: secondaryFile ? resolveFile.handleFor(secondaryFile) : null,
        caption: firstValue(raw.caption, raw.text, ""),
        late: raw.isLate === true,
        moment: firstValue(raw.berealMoment, raw.berealTime, ""),
        location: raw.location,
        music: raw.music,
        comments: inlineComments.slice(),
        reactions: inlineReactions.slice(),
        raw,
      });
    }
    return posts.sort((a, b) => a.date - b.date);
  }

  function findRelatedPost(record, posts) {
    const linkId = firstValue(record.postId, record.postID, record.post_id, record.targetPostId, record.targetId, record.post && entryId(record.post));
    if (linkId) return posts.find((post) => String(post.id) === String(linkId)) || null;
    const date = timestamp(record);
    if (!date) return null;
    const sameDay = posts.filter((post) => sameLocalDay(post.date, date));
    return sameDay.length === 1 ? sameDay[0] : null;
  }

  function attachRecords(posts, records, kind) {
    for (const record of records) {
      if (!record || typeof record !== "object") continue;
      const post = findRelatedPost(record, posts);
      if (!post) continue;
      if (kind === "comment") post.comments.push(record);
      else post.reactions.push(record);
    }
  }

  function normalizeReactions(records, posts, resolveFile) {
    return records.flatMap((record) => {
      if (!record || typeof record !== "object") return [];
      const post = findRelatedPost(record, posts);
      const date = timestamp(record) || (post && post.date);
      if (!date) return [];
      const image = firstValue(record.media, record.image, record.photo, record.realmoji, record.path, null);
      return [{
        date,
        label: reactionText(record) || "RealMoji",
        image: mediaUrl(image, resolveFile),
        target: firstValue(record.recipientUsername, record.targetUsername, record.toUsername, ""),
      }];
    });
  }

  function sameLocalDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function hasReactionDate(reaction) {
    return reaction.date instanceof Date && !Number.isNaN(reaction.date.getTime());
  }

  function textOf(record, keys) {
    if (typeof record === "string" || typeof record === "number") return String(record);
    if (!record || typeof record !== "object") return "";
    const value = firstValue(...keys.map((key) => record[key]));
    if (typeof value === "string" || typeof value === "number") return String(value);
    if (value && typeof value === "object") return String(firstValue(value.name, value.text, value.type, value.emoji, ""));
    return "";
  }

  function commentText(comment) {
    return textOf(comment, ["text", "content", "message", "comment", "body"]);
  }

  function commentAuthor(comment) {
    if (!comment || typeof comment !== "object") return "";
    const author = firstValue(comment.author, comment.username, comment.userName, comment.user);
    if (typeof author === "string") return author;
    return author && typeof author === "object" ? String(firstValue(author.username, author.name, author.firstName, "")) : "";
  }

  function reactionText(reaction) {
    return textOf(reaction, ["emoji", "type", "reaction", "name", "realmoji", "text", "content"]);
  }

  function formatDate(date, options) {
    return new Intl.DateTimeFormat(undefined, options).format(date);
  }

  function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function groupByDay(posts) {
    const groups = new Map();
    for (const post of posts) {
      const key = dateKey(post.date);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(post);
    }
    return groups;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
  }

  function inlinePair(post, className = "tiny-pair") {
    const images = [post.primary, post.secondary].filter(Boolean);
    if (!images.length) return `<div class="${className}" aria-label="No photos found"></div>`;
    return `<div class="${className}">${images.map((url) => `<img src="${escapeHtml(url)}" alt="" loading="lazy">`).join("")}</div>`;
  }

  function renderMonth(groups) {
    const year = state.current.getFullYear();
    const month = state.current.getMonth();
    const first = new Date(year, month, 1);
    const start = new Date(year, month, 1 - first.getDay());
    const days = [];
    for (let i = 0; i < 42; i += 1) {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      days.push(date);
    }
    const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return `<div class="month-grid">${weekdays.map((day) => `<div class="weekday">${day}</div>`).join("")}${days.map((date) => {
      const posts = groups.get(dateKey(date)) || [];
      const outside = date.getMonth() !== month;
      const today = sameLocalDay(date, new Date());
      const preview = posts[0];
      return `<div class="month-cell${outside ? " outside" : ""}${today ? " is-today" : ""}" data-date="${dateKey(date)}" role="button" tabindex="0" aria-label="${escapeHtml(formatDate(date, { dateStyle: "full" }))}${posts.length ? `, ${posts.length} posts` : ""}">
        <span class="day-number">${date.getDate()}</span>
        ${preview ? `<div class="day-preview">${inlinePair(preview)}${preview.caption ? `<span class="cell-caption">${escapeHtml(preview.caption)}</span>` : ""}${posts.length > 1 ? `<span class="cell-count">+${posts.length - 1} more</span>` : ""}</div>` : ""}
      </div>`;
    }).join("")}</div>`;
  }

  function startOfWeek(date) {
    const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    result.setDate(result.getDate() - result.getDay());
    return result;
  }

  function renderWeek(groups) {
    const first = startOfWeek(state.current);
    return `<div class="week-grid">${Array.from({ length: 7 }, (_, index) => {
      const date = new Date(first);
      date.setDate(first.getDate() + index);
      const posts = groups.get(dateKey(date)) || [];
      return `<div class="week-column${sameLocalDay(date, new Date()) ? " is-today" : ""}">
        <div class="week-day-head">${formatDate(date, { weekday: "short" })}<strong>${formatDate(date, { month: "short", day: "numeric" })}</strong></div>
        ${posts.length ? posts.map((post, postIndex) => `<div class="week-post" data-date="${dateKey(date)}" data-post-index="${postIndex}" role="button" tabindex="0" aria-label="Open post from ${escapeHtml(formatDate(date, { dateStyle: "long" }))}">${inlinePair(post)}<span>${escapeHtml(post.caption || formatDate(post.date, { hour: "numeric", minute: "2-digit" }))}</span></div>`).join("") : `<p class="week-empty">No posts</p>`}
      </div>`;
    }).join("")}</div>`;
  }

  function renderYear(groups) {
    const year = state.current.getFullYear();
    return `<div class="year-grid">${Array.from({ length: 12 }, (_, month) => {
      const first = new Date(year, month, 1);
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      const active = Array.from({ length: daysInMonth }, (_, i) => {
        const date = new Date(year, month, i + 1);
        return (groups.get(dateKey(date)) || []).length > 0;
      });
      return `<button type="button" class="year-month" data-month="${month}"><strong>${formatDate(first, { month: "long" })}</strong><small>${active.filter(Boolean).length} ${active.filter(Boolean).length === 1 ? "day" : "days"} with memories</small><span class="year-dots">${active.map((hasPosts) => `<span class="${hasPosts ? "has-post" : ""}"></span>`).join("")}</span></button>`;
    }).join("")}</div>`;
  }

  function locationText(location) {
    if (!location || typeof location !== "object") return "";
    const latitude = firstValue(location.latitude, location.lat);
    const longitude = firstValue(location.longitude, location.lng, location.lon);
    return latitude !== undefined && longitude !== undefined ? `${latitude}, ${longitude}` : "";
  }

  function exifAscii(value) {
    const ascii = String(value).replace(/[^\x20-\x7e]/g, "?");
    return new TextEncoder().encode(`${ascii}\0`);
  }

  function exifRational(numerator, denominator = 1) {
    const bytes = new Uint8Array(8);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, numerator, true);
    view.setUint32(4, denominator, true);
    return bytes;
  }

  function gpsCoordinates(location) {
    if (!location || typeof location !== "object") return null;
    const latitude = Number(firstValue(location.latitude, location.lat));
    const longitude = Number(firstValue(location.longitude, location.lng, location.lon));
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    const toDms = (value) => {
      const absolute = Math.abs(value);
      const degrees = Math.floor(absolute);
      const minutesFloat = (absolute - degrees) * 60;
      let minutes = Math.floor(minutesFloat);
      let seconds = Math.round((minutesFloat - minutes) * 60 * 10000);
      if (seconds >= 600000) {
        minutes += 1;
        seconds = 0;
      }
      let roundedDegrees = degrees;
      if (minutes >= 60) {
        roundedDegrees += 1;
        minutes = 0;
      }
      return [
        exifRational(roundedDegrees),
        exifRational(minutes),
        exifRational(seconds, 10000),
      ];
    };
    return {
      latitudeRef: latitude < 0 ? "S" : "N",
      latitude: toDms(latitude),
      longitudeRef: longitude < 0 ? "W" : "E",
      longitude: toDms(longitude),
    };
  }

  function buildExifTiff(post) {
    const dateTime = `${post.date.getUTCFullYear()}:${String(post.date.getUTCMonth() + 1).padStart(2, "0")}:${String(post.date.getUTCDate()).padStart(2, "0")} ${String(post.date.getUTCHours()).padStart(2, "0")}:${String(post.date.getUTCMinutes()).padStart(2, "0")}:${String(post.date.getUTCSeconds()).padStart(2, "0")}`;
    const exifEntries = [
      { tag: 0x9003, type: 2, data: exifAscii(dateTime) },
      { tag: 0x9004, type: 2, data: exifAscii(dateTime) },
      { tag: 0x9011, type: 2, data: exifAscii("+00:00") },
    ];
    const gps = gpsCoordinates(post.location);
    const gpsEntries = gps ? [
      { tag: 0x0000, type: 1, data: new Uint8Array([2, 3, 0, 0]) },
      { tag: 0x0001, type: 2, data: exifAscii(gps.latitudeRef) },
      { tag: 0x0002, type: 5, data: new Uint8Array(gps.latitude.flatMap((part) => Array.from(part))) },
      { tag: 0x0003, type: 2, data: exifAscii(gps.longitudeRef) },
      { tag: 0x0004, type: 5, data: new Uint8Array(gps.longitude.flatMap((part) => Array.from(part))) },
      { tag: 0x0012, type: 2, data: exifAscii("WGS-84") },
    ] : [];
    const description = (post.caption ? `BeReal capture: ${post.caption}` : "BeReal capture").slice(0, 1000);
    const ifd0Entries = [
      { tag: 0x010e, type: 2, data: exifAscii(description) },
      { tag: 0x0132, type: 2, data: exifAscii(dateTime) },
      { tag: 0x8769, type: 4, pointer: "exif" },
      ...(gps ? [{ tag: 0x8825, type: 4, pointer: "gps" }] : []),
    ].sort((a, b) => a.tag - b.tag);
    const sortTags = (entries) => entries.sort((a, b) => a.tag - b.tag);
    sortTags(exifEntries);
    sortTags(gpsEntries);
    const ifdSize = (entries) => 2 + entries.length * 12 + 4;
    const ifd0Offset = 8;
    const exifOffset = ifd0Offset + ifdSize(ifd0Entries);
    const gpsOffset = gps ? exifOffset + ifdSize(exifEntries) : 0;
    const ifds = gps ? [ifd0Entries, exifEntries, gpsEntries] : [ifd0Entries, exifEntries];
    const starts = gps ? [ifd0Offset, exifOffset, gpsOffset] : [ifd0Offset, exifOffset];
    let dataOffset = starts[starts.length - 1] + ifdSize(ifds[ifds.length - 1]);
    for (const entries of ifds) {
      for (const entry of entries) {
        if (entry.data && entry.data.length > 4) {
          entry.dataOffset = dataOffset;
          dataOffset += entry.data.length;
        }
      }
    }

    const tiff = new Uint8Array(dataOffset);
    const view = new DataView(tiff.buffer);
    tiff.set([0x49, 0x49]);
    view.setUint16(2, 42, true);
    view.setUint32(4, ifd0Offset, true);
    ifd0Entries.find((entry) => entry.pointer === "exif").pointerValue = exifOffset;
    if (gps) ifd0Entries.find((entry) => entry.pointer === "gps").pointerValue = gpsOffset;
    ifds.forEach((entries, ifdIndex) => {
      let cursor = starts[ifdIndex];
      view.setUint16(cursor, entries.length, true);
      cursor += 2;
      for (const entry of entries) {
        view.setUint16(cursor, entry.tag, true);
        view.setUint16(cursor + 2, entry.type, true);
        const count = entry.data ? (entry.type === 5 ? entry.data.length / 8 : entry.data.length) : 1;
        view.setUint32(cursor + 4, count, true);
        if (entry.pointerValue !== undefined) view.setUint32(cursor + 8, entry.pointerValue, true);
        else if (entry.data.length <= 4) tiff.set(entry.data, cursor + 8);
        else {
          view.setUint32(cursor + 8, entry.dataOffset, true);
          tiff.set(entry.data, entry.dataOffset);
        }
        cursor += 12;
      }
      view.setUint32(cursor, 0, true);
    });
    return tiff;
  }

  function concatBytes(parts) {
    const length = parts.reduce((total, part) => total + part.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      output.set(part, offset);
      offset += part.length;
    }
    return output;
  }

  function jpegWithExif(bytes, tiff) {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("This JPEG file is malformed.");
    const exifHeader = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0]);
    const payload = concatBytes([exifHeader, tiff]);
    if (payload.length + 2 > 0xffff) throw new Error("The photo metadata is too large to embed in this JPEG.");
    const segment = new Uint8Array(payload.length + 4);
    segment.set([0xff, 0xe1]);
    new DataView(segment.buffer).setUint16(2, payload.length + 2, false);
    segment.set(payload, 4);
    const parts = [bytes.subarray(0, 2)];
    let cursor = 2;
    let inserted = false;
    while (cursor < bytes.length) {
      const start = cursor;
      if (bytes[cursor] !== 0xff) throw new Error("This JPEG file has an invalid marker structure.");
      while (bytes[cursor] === 0xff) cursor += 1;
      const marker = bytes[cursor++];
      if (marker === 0xda || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        if (!inserted) {
          parts.push(segment);
          inserted = true;
        }
        parts.push(bytes.subarray(start));
        break;
      }
      if (cursor + 2 > bytes.length) throw new Error("This JPEG file has a truncated marker.");
      const segmentLength = new DataView(bytes.buffer, bytes.byteOffset + cursor, 2).getUint16(0, false);
      const end = cursor + segmentLength;
      if (segmentLength < 2 || end > bytes.length) throw new Error("This JPEG file has a truncated segment.");
      const isExif = marker === 0xe1 && end - cursor >= 8
        && bytes[cursor + 2] === 0x45 && bytes[cursor + 3] === 0x78
        && bytes[cursor + 4] === 0x69 && bytes[cursor + 5] === 0x66
        && bytes[cursor + 6] === 0 && bytes[cursor + 7] === 0;
      if (!inserted && marker !== 0xe0) {
        parts.push(segment);
        inserted = true;
      }
      if (!isExif) parts.push(bytes.subarray(start, end));
      cursor = end;
    }
    if (!inserted) parts.push(segment);
    return concatBytes(parts);
  }

  function webpWithExif(bytes, tiff) {
    if (String.fromCharCode(...bytes.subarray(0, 4)) !== "RIFF" || String.fromCharCode(...bytes.subarray(8, 12)) !== "WEBP") {
      throw new Error("This WebP file is malformed.");
    }
    const chunks = [];
    let cursor = 12;
    while (cursor + 8 <= bytes.length) {
      const size = new DataView(bytes.buffer, bytes.byteOffset + cursor + 4, 4).getUint32(0, true);
      const end = cursor + 8 + size + (size % 2);
      if (end > bytes.length) throw new Error("This WebP file has a truncated chunk.");
      const type = String.fromCharCode(...bytes.subarray(cursor, cursor + 4));
      if (type !== "EXIF") chunks.push({ type, raw: bytes.slice(cursor, end), data: bytes.subarray(cursor + 8, cursor + 8 + size) });
      cursor = end;
    }
    if (cursor !== bytes.length) throw new Error("This WebP file has an invalid chunk structure.");
    const makeChunk = (type, data) => {
      const chunk = new Uint8Array(8 + data.length + (data.length % 2));
      chunk.set(new TextEncoder().encode(type));
      new DataView(chunk.buffer).setUint32(4, data.length, true);
      chunk.set(data, 8);
      return chunk;
    };
    const vp8xIndex = chunks.findIndex((chunk) => chunk.type === "VP8X");
    if (vp8xIndex >= 0) {
      if (vp8xIndex !== 0 || chunks[vp8xIndex].data.length !== 10) throw new Error("This WebP file has an invalid extended header.");
      chunks[vp8xIndex].raw[8] |= 0x08;
    } else {
      const imageChunk = chunks.find((chunk) => chunk.type === "VP8 " || chunk.type === "VP8L");
      if (!imageChunk) throw new Error("This WebP file does not contain a supported image frame.");
      let width;
      let height;
      let hasAlpha = chunks.some((chunk) => chunk.type === "ALPH");
      if (imageChunk.type === "VP8 " && imageChunk.data.length >= 10
        && imageChunk.data[3] === 0x9d && imageChunk.data[4] === 0x01 && imageChunk.data[5] === 0x2a) {
        const frame = new DataView(imageChunk.data.buffer, imageChunk.data.byteOffset, imageChunk.data.byteLength);
        width = frame.getUint16(6, true) & 0x3fff;
        height = frame.getUint16(8, true) & 0x3fff;
      } else if (imageChunk.type === "VP8L" && imageChunk.data.length >= 5 && imageChunk.data[0] === 0x2f) {
        const frame = imageChunk.data;
        width = 1 + frame[1] + ((frame[2] & 0x3f) << 8);
        height = 1 + ((frame[2] >> 6) | (frame[3] << 2) | ((frame[4] & 0x0f) << 10));
        hasAlpha = hasAlpha || (frame[4] & 0x10) !== 0;
      } else {
        throw new Error("Could not read the WebP image dimensions needed to embed metadata.");
      }
      if (!width || !height || width > 0x1000000 || height > 0x1000000) throw new Error("This WebP image has invalid dimensions.");
      const vp8x = new Uint8Array(10);
      vp8x[0] = 0x08 | (hasAlpha ? 0x10 : 0);
      vp8x[4] = (width - 1) & 0xff;
      vp8x[5] = ((width - 1) >> 8) & 0xff;
      vp8x[6] = ((width - 1) >> 16) & 0xff;
      vp8x[7] = (height - 1) & 0xff;
      vp8x[8] = ((height - 1) >> 8) & 0xff;
      vp8x[9] = ((height - 1) >> 16) & 0xff;
      chunks.unshift({ type: "VP8X", raw: makeChunk("VP8X", vp8x), data: vp8x });
    }
    const exifData = concatBytes([new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0]), tiff]);
    const payload = concatBytes([...chunks.map((chunk) => chunk.raw), makeChunk("EXIF", exifData)]);
    const header = new Uint8Array(bytes.subarray(0, 12));
    new DataView(header.buffer).setUint32(4, payload.length + 4, true);
    return concatBytes([header, payload]);
  }

  function pngChunk(type, data) {
    const chunk = new Uint8Array(12 + data.length);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, data.length, false);
    const typeBytes = new TextEncoder().encode(type);
    chunk.set(typeBytes, 4);
    chunk.set(data, 8);
    let crc = 0xffffffff;
    for (const byte of chunk.subarray(4, 8 + data.length)) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0, false);
    return chunk;
  }

  function pngWithExif(bytes, tiff) {
    if (bytes[0] !== 0x89 || String.fromCharCode(...bytes.subarray(1, 4)) !== "PNG") {
      throw new Error("This PNG file is malformed.");
    }
    const chunks = [];
    let cursor = 8;
    let inserted = false;
    while (cursor + 12 <= bytes.length) {
      const size = new DataView(bytes.buffer, bytes.byteOffset + cursor, 4).getUint32(0, false);
      const end = cursor + 12 + size;
      if (end > bytes.length) throw new Error("This PNG file has a truncated chunk.");
      const type = String.fromCharCode(...bytes.subarray(cursor + 4, cursor + 8));
      if (type === "IEND") {
        chunks.push(pngChunk("eXIf", tiff));
        inserted = true;
      } else if (type !== "eXIf") chunks.push(bytes.subarray(cursor, end));
      cursor = end;
    }
    if (!inserted || cursor !== bytes.length) throw new Error("This PNG file has an invalid chunk structure.");
    return concatBytes([bytes.subarray(0, 8), ...chunks]);
  }

  async function metadataPhotoBlob(post, camera) {
    const file = post[`${camera}File`];
    if (!file) throw new Error("The original local photo file is unavailable for download.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const tiff = buildExifTiff(post);
    let output;
    let mime;
    let extension;
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      output = jpegWithExif(bytes, tiff);
      mime = "image/jpeg";
      extension = ".jpg";
    } else if (String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF") {
      output = webpWithExif(bytes, tiff);
      mime = "image/webp";
      extension = ".webp";
    } else if (bytes[0] === 0x89 && String.fromCharCode(...bytes.subarray(1, 4)) === "PNG") {
      output = pngWithExif(bytes, tiff);
      mime = "image/png";
      extension = ".png";
    } else {
      throw new Error("Metadata downloads are supported for JPEG, WebP, and PNG images.");
    }
    const dayPosts = groupByDay(state.posts).get(dateKey(post.date)) || [];
    const postNumber = dayPosts.indexOf(post) + 1;
    if (!postNumber) throw new Error("Could not assign this post a unique number for its download filename.");
    const cameraLabel = camera === "primary" ? "back" : "front";
    const filename = `beReal_${dateKey(post.date)}_${String(postNumber).padStart(2, "0")}_${cameraLabel}${extension}`;
    return { blob: new Blob([output], { type: mime }), filename };
  }

  async function downloadPostPhoto(post, camera) {
    const { blob, filename } = await metadataPhotoBlob(post, camera);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  }

  async function writePostPhotoToOriginal(post, camera) {
    const handle = post[`${camera}Handle`];
    if (!handle) throw new Error("This photo was not imported with original-file edit access.");
    const permission = await handle.queryPermission({ mode: "readwrite" });
    const granted = permission === "granted" || await handle.requestPermission({ mode: "readwrite" }) === "granted";
    if (!granted) throw new Error(`Write permission was not granted for ${handle.name}.`);
    const { blob, filename } = await metadataPhotoBlob(post, camera);
    const writable = await handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (error) {
      try {
        await writable.abort();
      } catch (abortError) {
        throw new Error(`${error.message || "Could not write the photo."} The browser also could not cancel the pending write: ${abortError.message || "unknown error"}`);
      }
      throw error;
    }
    return filename;
  }

  function writablePostPhotos() {
    const byHandle = new Map();
    const conflicts = new Set();
    for (const post of state.posts) {
      for (const camera of ["primary", "secondary"]) {
        const handle = post[`${camera}Handle`];
        if (!handle) continue;
        const existing = byHandle.get(handle);
        if (existing && (existing.post.date.getTime() !== post.date.getTime()
          || locationText(existing.post.location) !== locationText(post.location)
          || String(existing.post.caption || "") !== String(post.caption || ""))) {
          conflicts.add(handle);
        } else if (!existing) byHandle.set(handle, { post, camera, handle });
      }
    }
    return {
      entries: Array.from(byHandle.values()).filter((entry) => !conflicts.has(entry.handle)),
      conflicts: conflicts.size,
    };
  }

  async function updateAllOriginalMetadata() {
    const button = byId("folder-action");
    const { entries, conflicts } = writablePostPhotos();
    if (!entries.length) {
      showError("No unambiguous original post photos with write access were found.");
      return;
    }
    const skipped = state.posts.reduce((count, post) => count + Number(Boolean(post.primary) && !post.primaryHandle)
      + Number(Boolean(post.secondary) && !post.secondaryHandle), 0);
    byId("import-status").classList.remove("error", "success");
    byId("import-status").classList.add("working");
    byId("import-status").textContent = `Ready to update ${entries.length} original photos. Review the confirmation dialog to continue.`;
    const skippedMessage = skipped
      ? ` ${skipped} referenced photo${skipped === 1 ? " is" : "s are"} missing or not matched and will be skipped.`
      : "";
    byId("metadata-confirm-message").textContent = `This will update metadata in ${entries.length} original photo file${entries.length === 1 ? "" : "s"} in the selected folder. The image pixels will not change.${skippedMessage} Make sure you have a backup before continuing.`;
    const confirmation = byId("metadata-confirm-dialog");
    let confirmed;
    try {
      confirmed = await new Promise((resolve) => {
        confirmation.addEventListener("close", () => resolve(confirmation.returnValue === "update"), { once: true });
        confirmation.showModal();
      });
    } catch (error) {
      showError(error.message || "Could not open the confirmation dialog. No original photos were changed.");
      return;
    }
    if (!confirmed) {
      byId("import-status").classList.remove("working", "success");
      byId("import-status").textContent = "Update cancelled. No original photos were changed.";
      return;
    }
    button.disabled = true;
    byId("import-status").classList.remove("error", "success");
    byId("import-status").classList.add("working");
    let updated = 0;
    const failures = [];
    try {
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        byId("import-status").textContent = `Updating original photo metadata (${index + 1} of ${entries.length})…`;
        try {
          await writePostPhotoToOriginal(entry.post, entry.camera);
          updated += 1;
        } catch (error) {
          failures.push(`${entry.handle.name}: ${error.message || "write failed"}`);
        }
      }
      const summary = [
        `Updated ${updated} of ${entries.length} original photos.`,
        skipped ? `Skipped ${skipped} photo${skipped === 1 ? "" : "s"} without write access.` : "",
        conflicts ? `Skipped ${conflicts} ambiguous file${conflicts === 1 ? "" : "s"} linked to different BeReal posts.` : "",
        failures.length ? `${failures.length} failed: ${failures.slice(0, 3).join("; ")}${failures.length > 3 ? "; more failures omitted" : ""}` : "",
      ].filter(Boolean).join(" ");
      byId("import-status").textContent = summary;
      const hadIssues = failures.length > 0 || conflicts > 0 || skipped > 0;
      byId("import-status").classList.remove("working");
      byId("import-status").classList.toggle("error", hadIssues);
      byId("import-status").classList.toggle("success", !hadIssues);
    } finally {
      button.disabled = false;
    }
  }

  function renderPost(post, index) {
    const reactions = post.reactions.map(reactionText).filter(Boolean);
    const comments = post.comments.map((comment) => ({ text: commentText(comment), author: commentAuthor(comment) })).filter((comment) => comment.text);
    const music = post.music && typeof post.music === "object"
      ? [post.music.track, post.music.artist].filter(Boolean).join(" — ")
      : (typeof post.music === "string" ? post.music : "");
    const location = locationText(post.location);
    const imageButton = (url, label) => url
      ? `<button type="button" class="photo-button" data-post-index="${index}" data-date="${dateKey(post.date)}" aria-label="View original ${label} photo"><img src="${escapeHtml(url)}" alt="${label} camera photo" loading="lazy"><span class="camera-label">${label}</span></button>`
      : `<div class="photo-button"><div class="missing-photo">${label} photo not found in export</div><span class="camera-label">${label}</span></div>`;
    const behindTheScenes = post.behindTheScenes
      ? `<div class="post-video"><span class="post-video-label">Behind the scenes</span><video controls preload="metadata" playsinline src="${escapeHtml(post.behindTheScenes)}" aria-label="BeReal behind-the-scenes video"></video></div>`
      : (post.behindTheScenesPath
        ? `<div class="post-video-missing">Behind-the-scenes video not found in export</div>`
        : "");
    return `<article class="post-card">
      <div class="post-media">${imageButton(post.primary, "Back")}${imageButton(post.secondary, "Front")}</div>
      ${behindTheScenes}
      <div class="post-details">
        <div class="post-detail-head"><span class="post-time">${formatDate(post.date, { hour: "numeric", minute: "2-digit" })}</span>${post.late ? `<span class="late-badge">Posted late</span>` : ""}</div>
        ${post.caption ? `<p class="post-caption">${escapeHtml(post.caption)}</p>` : ""}
        ${(reactions.length || music || location) ? `<div class="post-context">${reactions.length ? `<span class="post-reactions" title="Reactions">♡ ${reactions.map(escapeHtml).join(" ")}</span>` : ""}${music ? `<span>♫ ${escapeHtml(music)}</span>` : ""}${location ? `<span>⌖ ${escapeHtml(location)}</span>` : ""}</div>` : ""}
        ${comments.length ? `<ul class="post-comments">${comments.map((comment) => `<li>${comment.author ? `<strong>${escapeHtml(comment.author)}: </strong>` : ""}${escapeHtml(comment.text)}</li>`).join("")}</ul>` : ""}
      </div>
    </article>`;
  }

  function renderReactionSection(reactions) {
    if (!reactions.length) return "";
    return `<section class="reaction-day"><h4>Your realmojis <span>${reactions.length}</span></h4><div class="reaction-list">${reactions.map((reaction) => {
      const index = state.reactions.indexOf(reaction);
      const image = reaction.image
        ? `<button type="button" class="realmoji-thumb" data-reaction-index="${index}" aria-label="View RealMoji full size"><img src="${escapeHtml(reaction.image)}" alt="" loading="lazy"></button>`
        : `<span class="reaction-symbol">♡</span>`;
      return `<div class="reaction-item">${image}<span>${escapeHtml(reaction.label)}</span>${reaction.target ? `<small>to ${escapeHtml(reaction.target)}</small>` : ""}<time>${formatDate(reaction.date, { hour: "numeric", minute: "2-digit" })}</time></div>`;
    }).join("")}</div></section>`;
  }

  function renderDay(groups) {
    const key = dateKey(state.current);
    const posts = groups.get(key) || [];
    const reactions = state.reactions.filter((reaction) => hasReactionDate(reaction) && dateKey(reaction.date) === key);
    const title = formatDate(state.current, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    const reactionSection = renderReactionSection(reactions);
    if (!posts.length) return `<div class="day-view"><div class="day-intro"><h3>${escapeHtml(title)}</h3><span>${reactions.length ? "No posts on this day" : "No posts or reactions on this day"}</span></div>${reactionSection}<div class="empty-day"><div>Nothing here just yet<span>Try another day, or enjoy the quiet.</span></div></div></div>`;
    return `<div class="day-view"><div class="day-intro"><h3>${escapeHtml(title)}</h3><span>${posts.length} ${posts.length === 1 ? "post" : "posts"}</span></div>${reactionSection}${posts.map((post, index) => renderPost(post, index)).join("")}</div>`;
  }

  function renderFeedDay(key, groups, yearHeading = "") {
    const posts = groups.get(key) || [];
    const reactions = state.reactions.filter((reaction) => hasReactionDate(reaction) && dateKey(reaction.date) === key);
    const date = new Date(`${key}T12:00:00`);
    const title = formatDate(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    const countLabel = `${posts.length} ${posts.length === 1 ? "post" : "posts"}`;
    return `<section class="feed-day" aria-label="${escapeHtml(title)}, ${countLabel}">
      ${yearHeading}
      <header class="feed-day-header"><h3>${escapeHtml(title)}</h3><span>${countLabel}</span></header>
      ${renderReactionSection(reactions)}
      ${posts.map((post, index) => renderPost(post, index)).join("")}
    </section>`;
  }

  function renderFeedYears(keys, groups, includeInitialYear) {
    let previousYear = includeInitialYear ? null : Number(keys[0] && keys[0].slice(0, 4));
    return keys.map((key) => {
      const year = Number(key.slice(0, 4));
      let markup = "";
      if (state.feedGrouping === "year" && year !== previousYear) {
        const yearDays = new Set([
          ...Array.from(groups.keys()).filter((day) => Number(day.slice(0, 4)) === year),
          ...state.reactions.filter(hasReactionDate).map((reaction) => dateKey(reaction.date)).filter((day) => Number(day.slice(0, 4)) === year),
        ]);
        const postsInYear = Array.from(groups.entries())
          .filter(([day]) => Number(day.slice(0, 4)) === year)
          .reduce((count, [, posts]) => count + posts.length, 0);
        markup = `<header class="feed-year-header"><h3>${year}</h3><span>${postsInYear} ${postsInYear === 1 ? "post" : "posts"} · ${yearDays.size} ${yearDays.size === 1 ? "day" : "days"}</span></header>`;
      }
      markup = renderFeedDay(key, groups, markup);
      previousYear = year;
      return markup;
    }).join("");
  }

  function renderRealmojiArchive() {
    if (!state.reactions.length) return `<div class="empty-day"><div>No RealMojis found<span>Your export didn’t contain dated RealMoji activity.</span></div></div>`;
    const groups = new Map();
    state.reactions.forEach((reaction, index) => {
      const key = hasReactionDate(reaction) ? dateKey(reaction.date) : "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ reaction, index });
    });
    return `<div class="realmoji-archive">${Array.from(groups.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([key, entries]) => {
        const date = key ? new Date(`${key}T12:00:00`) : null;
        const title = date ? formatDate(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "Date unavailable";
        return `<section class="realmoji-date-group">
          ${date ? `<button type="button" class="realmoji-date-link" data-date="${key}" aria-label="View BeReal posts from ${escapeHtml(title)}"><strong>${escapeHtml(title)}</strong><span>View that day’s BeReal posts →</span></button>` : `<div class="realmoji-date-link is-undated"><strong>${escapeHtml(title)}</strong></div>`}
          <div class="realmoji-archive-grid">${entries.map(({ reaction, index }) => `<article class="realmoji-archive-card">
            ${reaction.image ? `<button type="button" class="realmoji-gallery-image" data-reaction-index="${index}" aria-label="View RealMoji full size"><img src="${escapeHtml(reaction.image)}" alt="RealMoji" loading="lazy"></button>` : `<div class="realmoji-gallery-missing">Photo not found</div>`}
            <div class="realmoji-gallery-caption"><strong>${escapeHtml(reaction.label)}</strong>${date ? `<time>${formatDate(reaction.date, { hour: "numeric", minute: "2-digit" })}</time>` : ""}</div>
          </article>`).join("")}</div>
        </section>`;
      }).join("")}</div>`;
  }

  function renderCommentsArchive() {
    const comments = state.comments
      .map((comment) => ({
        text: commentText(comment),
        author: commentAuthor(comment),
        post: findRelatedPost(comment, state.posts),
      }))
      .filter((comment) => comment.text);
    if (!comments.length) return `<div class="empty-day"><div>No comments found<span>Your export didn’t contain comments.</span></div></div>`;
    return `<section class="comments-archive">
      <header class="comments-archive-header"><h3>All comments</h3><span>${comments.length}</span></header>
      <p class="comments-archive-note">Comments with a matching post are dated below. The rest are undated because the export doesn’t include a matching post ID or comment date.</p>
      <ol>${comments.map((comment) => `<li>${comment.post ? `<button type="button" class="comment-date-link" data-date="${dateKey(comment.post.date)}" aria-label="View BeReal posts from ${escapeHtml(formatDate(comment.post.date, { dateStyle: "long" }))}">${formatDate(comment.post.date, { dateStyle: "medium" })}</button>` : `<span class="comment-date-missing">Date unavailable</span>`}<p>${comment.author ? `<strong>${escapeHtml(comment.author)}: </strong>` : ""}${escapeHtml(comment.text)}</p></li>`).join("")}</ol>
    </section>`;
  }

  function renderFeed(groups) {
    if (state.feedObserver) state.feedObserver.disconnect();
    const days = new Set([...groups.keys(), ...state.reactions.filter(hasReactionDate).map((reaction) => dateKey(reaction.date))]);
    const orderedDays = Array.from(days).sort((a, b) => b.localeCompare(a));
    if (!orderedDays.length) return `<div class="empty-day"><div>No memories found<span>Your export didn’t contain dated posts or reactions.</span></div></div>`;
    const visibleDays = orderedDays.slice(0, state.feedShown);
    const hasMore = visibleDays.length < orderedDays.length;
    return `<div class="feed-list" data-days="${orderedDays.length}">
      ${renderFeedYears(visibleDays, groups, true)}
      ${hasMore ? `<div class="feed-end"><span class="feed-sentinel" aria-hidden="true"></span><button type="button" class="button button-light" data-action="load-more">Load older days</button></div>` : `<p class="feed-end-note">You’re all caught up.</p>`}
    </div>`;
  }

  function bindPhotoButtons(root) {
    root.querySelectorAll(".photo-button[data-post-index]").forEach((button) => {
      if (button.dataset.photoBound) return;
      button.dataset.photoBound = "true";
      button.addEventListener("click", () => openPhoto(Number(button.dataset.postIndex), button.dataset.date));
    });
  }

  function bindRealmojiButtons(root) {
    root.querySelectorAll(".realmoji-thumb[data-reaction-index], .realmoji-gallery-image[data-reaction-index]").forEach((button) => {
      if (button.dataset.realmojiBound) return;
      button.dataset.realmojiBound = "true";
      button.addEventListener("click", () => openRealmoji(Number(button.dataset.reactionIndex)));
    });
  }

  function bindRealmojiDates(root) {
    root.querySelectorAll(".realmoji-date-link[data-date]").forEach((button) => {
      button.addEventListener("click", () => {
        state.current = new Date(`${button.dataset.date}T12:00:00`);
        state.view = "day";
        renderCalendar();
      });
    });
  }

  function bindCommentDates(root) {
    root.querySelectorAll(".comment-date-link[data-date]").forEach((button) => {
      button.addEventListener("click", () => {
        state.current = new Date(`${button.dataset.date}T12:00:00`);
        state.view = "day";
        renderCalendar();
      });
    });
  }

  function loadMoreFeed(groups) {
    const content = byId("calendar-content");
    const list = content.querySelector(".feed-list");
    if (!list) return;
    const days = new Set([...groups.keys(), ...state.reactions.filter(hasReactionDate).map((reaction) => dateKey(reaction.date))]);
    const orderedDays = Array.from(days).sort((a, b) => b.localeCompare(a));
    const nextEnd = Math.min(state.feedShown + 8, orderedDays.length);
    const additions = renderFeedYears(orderedDays.slice(state.feedShown, nextEnd), groups, false);
    const endMarker = list.querySelector(".feed-end, .feed-end-note");
    if (endMarker) endMarker.insertAdjacentHTML("beforebegin", additions);
    bindPhotoButtons(list);
    bindRealmojiButtons(list);
    state.feedShown = nextEnd;
    if (state.feedObserver) state.feedObserver.disconnect();
    const newEnd = nextEnd < orderedDays.length
      ? `<div class="feed-end"><span class="feed-sentinel" aria-hidden="true"></span><button type="button" class="button button-light" data-action="load-more">Load older days</button></div>`
      : `<p class="feed-end-note">You’re all caught up.</p>`;
    const currentEnd = list.querySelector(".feed-end, .feed-end-note");
    if (currentEnd) currentEnd.outerHTML = newEnd;
    setupFeedLoading(groups);
  }

  function setupFeedLoading(groups) {
    const list = byId("calendar-content").querySelector(".feed-list");
    if (!list) return;
    const button = list.querySelector('[data-action="load-more"]');
    if (button) button.addEventListener("click", () => loadMoreFeed(groups));
    const sentinel = list.querySelector(".feed-sentinel");
    if (sentinel && "IntersectionObserver" in window) {
      state.feedObserver = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMoreFeed(groups);
      }, { rootMargin: "500px 0px" });
      state.feedObserver.observe(sentinel);
    }
  }

  function periodTitle() {
    const date = state.current;
    if (state.view === "feed") return "All memories";
    if (state.view === "realmojis") return "Your RealMojis";
    if (state.view === "comments") return "Comments";
    if (state.view === "year") return String(date.getFullYear());
    if (state.view === "month") return formatDate(date, { month: "long", year: "numeric" });
    if (state.view === "day") return formatDate(date, { month: "long", year: "numeric" });
    const first = startOfWeek(date);
    const last = new Date(first);
    last.setDate(first.getDate() + 6);
    if (first.getMonth() === last.getMonth()) return `${formatDate(first, { month: "long" })} ${first.getDate()}–${last.getDate()}, ${first.getFullYear()}`;
    return `${formatDate(first, { month: "short", day: "numeric" })} – ${formatDate(last, { month: "short", day: "numeric", year: "numeric" })}`;
  }

  function renderCalendar() {
    const groups = groupByDay(state.posts);
    if (state.view !== "feed" && state.feedObserver) {
      state.feedObserver.disconnect();
      state.feedObserver = null;
    }
    byId("period-title").textContent = periodTitle();
    const feedView = state.view === "feed";
    const allItemsView = feedView || state.view === "realmojis" || state.view === "comments";
    byId("feed-group-control").hidden = !feedView;
    byId("feed-grouping").value = state.feedGrouping;
    byId("previous-period").hidden = allItemsView;
    byId("next-period").hidden = allItemsView;
    byId("go-today").hidden = allItemsView;
    document.querySelectorAll(".view-switcher [data-view]").forEach((button) => {
      button.classList.toggle("selected", button.dataset.view === state.view);
      button.setAttribute("aria-pressed", String(button.dataset.view === state.view));
    });
    document.querySelectorAll(".comments-archive-link").forEach((button) => {
      button.classList.toggle("selected", state.view === "comments");
      button.setAttribute("aria-pressed", String(state.view === "comments"));
    });
    const content = byId("calendar-content");
    if (state.view === "feed") {
      content.innerHTML = renderFeed(groups);
      bindPhotoButtons(content);
      bindRealmojiButtons(content);
      setupFeedLoading(groups);
      return;
    } else if (state.view === "realmojis") {
      content.innerHTML = renderRealmojiArchive();
      bindRealmojiButtons(content);
      bindRealmojiDates(content);
      return;
    } else if (state.view === "comments") {
      content.innerHTML = renderCommentsArchive();
      bindCommentDates(content);
      return;
    }
    if (state.view === "month") content.innerHTML = renderMonth(groups);
    else if (state.view === "week") content.innerHTML = renderWeek(groups);
    else if (state.view === "year") content.innerHTML = renderYear(groups);
    else content.innerHTML = renderDay(groups);
    content.querySelectorAll(".month-cell").forEach((cell) => {
      const open = () => {
        state.current = new Date(`${cell.dataset.date}T12:00:00`);
        state.view = "day";
        renderCalendar();
      };
      cell.addEventListener("click", open);
      cell.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
      });
    });
    content.querySelectorAll(".year-month").forEach((button) => button.addEventListener("click", () => {
      state.current = new Date(state.current.getFullYear(), Number(button.dataset.month), 1, 12);
      state.view = "month";
      renderCalendar();
    }));
    content.querySelectorAll(".week-post").forEach((card) => {
      const open = () => {
        state.current = new Date(`${card.dataset.date}T12:00:00`);
        state.view = "day";
        renderCalendar();
      };
      card.addEventListener("click", open);
      card.addEventListener("keydown", (event) => { if (event.key === "Enter") open(); });
    });
    bindPhotoButtons(content);
    bindRealmojiButtons(content);
  }

  function updateArchiveYears() {
    const years = Array.from(new Set(state.posts.map((post) => post.date.getFullYear()))).sort((a, b) => b - a);
    byId("archive-years").innerHTML = years.length ? years.map((year) => {
      const count = state.posts.filter((post) => post.date.getFullYear() === year).length;
      return `<button type="button" data-year="${year}"><span>${year}</span><small>${count}</small></button>`;
    }).join("") : `<p class="sidebar-empty">Your years will show up here.</p>`;
    const commentCount = state.comments.map(commentText).filter(Boolean).length;
    if (commentCount) {
      byId("archive-years").insertAdjacentHTML("beforeend", `<button type="button" class="comments-archive-link${state.view === "comments" ? " selected" : ""}" data-view="comments" aria-pressed="${state.view === "comments"}"><span class="nav-icon">☷</span><span class="nav-text">Comments</span><small>${commentCount}</small></button>`);
    }
    byId("archive-years").querySelectorAll("[data-year]").forEach((button) => button.addEventListener("click", () => {
      state.current = new Date(Number(button.dataset.year), 0, 1, 12);
      state.view = "year";
      renderCalendar();
    }));
    byId("archive-years").querySelectorAll('[data-view="comments"]').forEach((button) => button.addEventListener("click", () => {
      state.view = "comments";
      renderCalendar();
    }));
  }

  function showCalendar() {
    byId("welcome").hidden = true;
    byId("calendar-section").hidden = false;
    byId("archive-stats").hidden = false;
    byId("dropzone").classList.add("compact-dropzone");
    byId("post-count").textContent = String(state.posts.length);
    byId("date-count").textContent = String(groupByDay(state.posts).size);
    updateArchiveYears();
    renderCalendar();
  }

  function showError(message) {
    const status = byId("import-status");
    status.textContent = message;
    status.classList.remove("working", "success");
    status.classList.add("error");
  }

  function setSettingsStatus(message, type = "") {
    const status = byId("settings-status");
    status.textContent = message;
    status.classList.remove("error", "success");
    if (type) status.classList.add(type);
  }

  function persistSettings() {
    state.settings.rememberArchive = state.rememberArchive;
    window.localStorage.setItem(settingsStorageKey, JSON.stringify(state.settings));
  }

  async function handleRememberArchiveChange() {
    const checkbox = byId("remember-archive");
    const enabled = checkbox.checked;
    const previous = state.rememberArchive;
    state.rememberArchive = enabled;
    try {
      persistSettings();
    } catch (error) {
      state.rememberArchive = previous;
      checkbox.checked = previous;
      setSettingsStatus(`Could not save this setting: ${error.message || "local storage is unavailable"}`, "error");
      return;
    }

    if (!enabled) {
      try {
        await clearArchiveLocally();
        setSettingsStatus("Remembering is off and the saved archive was removed.", "success");
      } catch (error) {
        setSettingsStatus(`Remembering is off, but saved data could not be removed: ${error.message || "storage error"}`, "error");
      }
      return;
    }

    if (!state.importedFiles.length) {
      setSettingsStatus("Setting saved. Choose an archive to store a local copy.", "success");
      return;
    }

    setSettingsStatus("Saving the current archive on this device…");
    try {
      const paths = new Map(state.importedFiles.map(({ file, path }) => [file, path]));
      await saveArchiveLocally(state.importedFiles.map(({ file }) => file), (file) => paths.get(file) || filePath(file));
      setSettingsStatus("Archive saved on this device and will restore after refresh.", "success");
    } catch (error) {
      state.rememberArchive = false;
      checkbox.checked = false;
      try {
        persistSettings();
      } catch (settingsError) {
        setSettingsStatus(`Archive could not be saved: ${error.message || "browser storage failed"}. The setting could not be reset: ${settingsError.message || "local storage is unavailable"}.`, "error");
        return;
      }
      setSettingsStatus(`Archive could not be saved: ${error.message || "browser storage failed"}. The setting was turned off.`, "error");
    }
  }

  async function clearImportedArchive() {
    const errors = [];
    setSettingsStatus("Clearing imported data from this browser…");
    if (state.rememberArchive || window.indexedDB) {
      try {
        await clearArchiveLocally();
      } catch (error) {
        errors.push(`The saved archive could not be removed: ${error.message || "browser storage failed"}.`);
      }
    }

    state.rememberArchive = false;
    byId("remember-archive").checked = false;
    try {
      persistSettings();
    } catch (error) {
      errors.push(`The remember setting could not be updated: ${error.message || "local storage is unavailable"}.`);
    }

    if (state.feedObserver) {
      state.feedObserver.disconnect();
      state.feedObserver = null;
    }
    state.objectUrls.forEach((url) => URL.revokeObjectURL(url));
    state.urls = new Map();
    state.objectUrls = [];
    state.posts = [];
    state.reactions = [];
    state.comments = [];
    state.importedFiles = [];
    state.current = new Date();
    state.view = "month";
    state.feedShown = 8;
    updateGreeting("");

    picker.value = "";
    byId("folder-action").dataset.mode = "import";
    byId("folder-action").textContent = "Choose folder";
    byId("folder-action").disabled = false;
    byId("clear-archive").hidden = true;
    byId("calendar-section").hidden = true;
    byId("calendar-content").innerHTML = "";
    byId("welcome").hidden = false;
    byId("archive-stats").hidden = true;
    byId("post-count").textContent = "0";
    byId("date-count").textContent = "0";
    byId("dropzone").classList.remove("compact-dropzone");
    document.querySelectorAll(".nav-item").forEach((item) => {
      item.classList.toggle("active", item.dataset.action === "today");
    });
    updateArchiveYears();

    if (errors.length) {
      const message = `Imported data was cleared from the current view. Storage cleanup issue: ${errors.join(" ")}`;
      showError(message);
      setSettingsStatus(message, "error");
      return;
    }

    const message = "Imported data was cleared from this view and this browser.";
    const status = byId("import-status");
    status.textContent = message;
    status.classList.remove("working", "error");
    status.classList.add("success");
    setSettingsStatus(message, "success");
  }

  async function restoreRememberedArchive() {
    byId("import-status").classList.remove("error", "success");
    byId("import-status").classList.add("working");
    byId("import-status").textContent = "Restoring your saved archive…";
    try {
      const records = await readArchiveLocally();
      if (!records.length) {
        byId("import-status").classList.remove("working");
        byId("import-status").textContent = "No saved archive was found. Choose your BeReal folder to import it.";
        setSettingsStatus("No saved archive found; your next imported archive will be remembered.", "success");
        return;
      }
      const files = [];
      const paths = new Map();
      for (const record of records) {
        const file = new File([record.blob], record.name, { type: record.type, lastModified: record.lastModified });
        files.push(file);
        paths.set(file, record.path);
      }
      setSettingsStatus("Saved archive restored from this device.", "success");
      await importFiles(files, new Map(), paths, false);
    } catch (error) {
      showError(`Could not restore the saved archive: ${error.message || "browser storage failed"}.`);
      setSettingsStatus(`Could not restore the saved archive: ${error.message || "browser storage failed"}.`, "error");
    }
  }

  function initializeSettings() {
    try {
      const stored = window.localStorage.getItem(settingsStorageKey);
      const parsed = stored ? JSON.parse(stored) : {};
      state.settings = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      state.rememberArchive = state.settings.rememberArchive === true;
      byId("remember-archive").checked = state.rememberArchive;
    } catch (error) {
      setSettingsStatus(`Could not read settings: ${error.message || "local storage is unavailable"}`, "error");
      return;
    }
    if (state.rememberArchive) restoreRememberedArchive();
  }

  async function importFiles(inputFiles, fileHandles = new Map(), pathsByFile = new Map(), saveForPersistence = true) {
    const files = Array.from(inputFiles || []);
    if (!files.length) return;
    const pathForFile = (file) => pathsByFile.get(file) || filePath(file);
    byId("import-status").classList.remove("error", "success");
    byId("import-status").classList.add("working");
    byId("import-status").textContent = "Reading your archive…";
    let previousUrls = null;
    let previousObjectUrls = null;
    const jsonFiles = files.filter((file) => /\.json$/i.test(file.name));
    const matching = jsonFiles.filter((file) => /(^|\/)(posts|memories|comments|realmojis|user)\.json$/i.test(pathForFile(file)));
    const findNamed = (name) => matching.find((file) => new RegExp(`(^|/)${name}\\.json$`, "i").test(pathForFile(file)));
    const postsFile = findNamed("posts");
    const memoriesFile = findNamed("memories");
    if (!postsFile && !memoriesFile) {
      showError("I couldn’t find posts.json or memories.json. Choose the unzipped BeReal export folder.");
      return;
    }
    try {
      const parsed = await Promise.all(matching.map(async (file) => [pathForFile(file).toLowerCase().split("/").pop(), await readJson(file)]));
      const jsonByName = new Map(parsed);
      const entries = [
        ...(postsFile ? listFromJson(jsonByName.get("posts.json")) : []),
        ...(memoriesFile ? listFromJson(jsonByName.get("memories.json")) : []),
      ];
      const resolveFile = indexFiles(files, fileHandles, pathsByFile);
      previousUrls = state.urls;
      previousObjectUrls = state.objectUrls;
      state.urls = new Map();
      state.objectUrls = [];
      const posts = normalizePosts(entries, resolveFile);
      const comments = jsonByName.has("comments.json") ? listFromJson(jsonByName.get("comments.json")) : [];
      const reactions = jsonByName.has("realmojis.json") ? listFromJson(jsonByName.get("realmojis.json")) : [];
      const fullName = userFullName(jsonByName.get("user.json"));
      attachRecords(posts, comments, "comment");
      attachRecords(posts, reactions, "reaction");
      const normalizedReactions = normalizeReactions(reactions, posts, resolveFile);
      const referencedImages = new Set(normalizedReactions.map((reaction) => reaction.image).filter(Boolean));
      files.filter((file) => /(^|\/)Photos\/realmoji\//i.test(pathForFile(file))).forEach((file) => {
        const image = objectUrlFor(file);
        if (!referencedImages.has(image)) {
          normalizedReactions.push({ date: null, label: "RealMoji photo", image, target: "" });
        }
      });
      if (!posts.length) {
        state.objectUrls.forEach((url) => URL.revokeObjectURL(url));
        state.urls = previousUrls;
        state.objectUrls = previousObjectUrls;
        showError("The export files were found, but no posts with readable capture dates were present.");
        return;
      }
      previousObjectUrls.forEach((url) => URL.revokeObjectURL(url));
      state.posts = posts;
      state.reactions = normalizedReactions;
      state.comments = comments;
      state.importedFiles = files.map((file) => ({ file, path: pathForFile(file) }));
      updateGreeting(fullName);
      const hasWritablePhotos = posts.some((post) => post.primaryHandle || post.secondaryHandle);
      const canRequestWriteAccess = !hasWritablePhotos && editAccessSupported;
      byId("folder-action").dataset.mode = hasWritablePhotos ? "update" : canRequestWriteAccess ? "request-write" : "import";
      byId("folder-action").textContent = hasWritablePhotos
        ? "Update all original photo metadata"
        : canRequestWriteAccess
          ? "Select folder to update originals"
          : "Choose folder";
      byId("folder-action").disabled = false;
      byId("clear-archive").hidden = false;
      state.current = new Date(posts[posts.length - 1].date);
      state.view = "month";
      state.feedShown = 8;
      showCalendar();
      let persistenceMessage = "";
      let persistenceFailed = false;
      if (state.rememberArchive && saveForPersistence) {
        byId("import-status").textContent = "Archive loaded. Saving a local copy…";
        try {
          await saveArchiveLocally(files, pathForFile);
          persistenceMessage = " A local copy is saved for refresh.";
          setSettingsStatus("Archive saved on this device.", "success");
        } catch (error) {
          persistenceFailed = true;
          persistenceMessage = ` The archive loaded, but could not be saved: ${error.message || "browser storage failed"}`;
          setSettingsStatus(persistenceMessage.trim(), "error");
        }
      }
      const editingHint = hasWritablePhotos
        ? " Original photo editing is available."
        : (canRequestWriteAccess
          ? " Click the same button to select this folder again and write metadata to its original photos."
          : " Use the photo viewer to download metadata-tagged copies.");
      byId("import-status").textContent = `${posts.length} ${posts.length === 1 ? "post" : "posts"} ready. Your photos have not left this device.${editingHint}${persistenceMessage}`;
      byId("import-status").classList.remove("working");
      byId("import-status").classList.toggle("error", persistenceFailed);
      byId("import-status").classList.toggle("success", !persistenceFailed);
    } catch (error) {
      if (previousUrls) {
        state.objectUrls.forEach((url) => URL.revokeObjectURL(url));
        state.urls = previousUrls;
        state.objectUrls = previousObjectUrls;
      }
      showError(error.message || "Something went wrong while reading the export.");
    }
  }

  function getPostForButton(index, key = dateKey(state.current)) {
    const posts = groupByDay(state.posts).get(key) || [];
    return posts[index];
  }

  async function collectDirectoryFiles(directory, parentPath, files, fileHandles, pathsByFile) {
    for await (const [name, handle] of directory.entries()) {
      const path = parentPath ? `${parentPath}/${name}` : name;
      if (handle.kind === "directory") {
        await collectDirectoryFiles(handle, path, files, fileHandles, pathsByFile);
      } else {
        const file = await handle.getFile();
        files.push(file);
        fileHandles.set(file, handle);
        pathsByFile.set(file, path);
        if (files.length % 20 === 0) {
          byId("import-status").textContent = `Scanning selected folder… ${files.length} files found.`;
          await new Promise((resolve) => window.setTimeout(resolve, 0));
        }
      }
    }
  }

  function openPhoto(index, key) {
    const post = getPostForButton(index, key);
    if (!post) return;
    const dialog = byId("photo-dialog");
    const postDateKey = key || dateKey(post.date);
    const comments = post.comments.map((comment) => ({ text: commentText(comment), author: commentAuthor(comment) })).filter((comment) => comment.text);
    const reactions = post.reactions.map(reactionText).filter(Boolean);
    const images = [
      post.primary ? `<img src="${escapeHtml(post.primary)}" alt="Original back camera photo">` : "",
      post.secondary ? `<img src="${escapeHtml(post.secondary)}" alt="Original front camera photo">` : "",
    ].filter(Boolean);
    dialog.classList.toggle("single-image-open", images.length === 1);
    const downloads = [
      post.primary ? `<button type="button" class="photo-download-button" data-download-camera="primary" data-post-index="${index}" data-date="${postDateKey}">Download back photo</button>` : "",
      post.secondary ? `<button type="button" class="photo-download-button" data-download-camera="secondary" data-post-index="${index}" data-date="${postDateKey}">Download front photo</button>` : "",
    ].filter(Boolean);
    byId("dialog-content").innerHTML = `<div class="dialog-images${images.length === 1 ? " single-image" : ""}">${images.length ? images.join("") : `<div class="missing-photo">No photos found</div>`}</div>
      ${downloads.length ? `<div class="download-actions">${downloads.join("")}<span class="photo-download-status" role="status"></span></div>` : ""}
      <div class="dialog-meta"><h3>${formatDate(post.date, { dateStyle: "full", timeStyle: "short" })}</h3>
      ${post.caption ? `<p>${escapeHtml(post.caption)}</p>` : ""}
      ${reactions.length ? `<p>Reactions: ${reactions.map(escapeHtml).join(" ")}</p>` : ""}
      ${comments.map((comment) => `<p>${comment.author ? `<strong>${escapeHtml(comment.author)}: </strong>` : ""}${escapeHtml(comment.text)}</p>`).join("")}</div>`;
    dialog.showModal();
  }

  function openRealmoji(index) {
    const reaction = state.reactions[index];
    if (!reaction || !reaction.image) return;
    const dialog = byId("photo-dialog");
    dialog.classList.add("single-image-open");
    byId("dialog-content").innerHTML = `<div class="dialog-images realmoji-dialog-image"><img src="${escapeHtml(reaction.image)}" alt="Full-size RealMoji"></div>
      <div class="dialog-meta"><h3>Your RealMoji</h3><p>${hasReactionDate(reaction) ? formatDate(reaction.date, { dateStyle: "full", timeStyle: "short" }) : "Date unavailable in export"}</p>
      <p>${escapeHtml(reaction.label)}</p>${reaction.target ? `<p>To ${escapeHtml(reaction.target)}</p>` : ""}</div>`;
    dialog.showModal();
  }

  function navigatePeriod(direction) {
    const date = new Date(state.current);
    if (state.view === "year") date.setFullYear(date.getFullYear() + direction);
    else if (state.view === "month") date.setMonth(date.getMonth() + direction);
    else if (state.view === "week") date.setDate(date.getDate() + direction * 7);
    else date.setDate(date.getDate() + direction);
    state.current = date;
    renderCalendar();
  }

  const editAccessSupported = window.isSecureContext && typeof window.showDirectoryPicker === "function";
  function openNativeFolderPicker() {
    if (typeof picker.showPicker === "function") picker.showPicker();
    else picker.click();
  }

  function startFolderImport() {
    try {
      openNativeFolderPicker();
    } catch (error) {
      showError(error.message || "Could not open a folder picker.");
    }
  }

  async function requestWriteAccessAndUpdate() {
    if (!editAccessSupported) {
      showError("This browser cannot write metadata into the original folder. Use the per-photo download buttons instead.");
      return;
    }
    let directory;
    byId("import-status").classList.remove("error", "success");
    byId("import-status").classList.add("working");
    byId("import-status").textContent = "Select the same BeReal export folder to continue. The app will confirm before changing its photos.";
    try {
      directory = await window.showDirectoryPicker({ mode: "readwrite" });
    } catch (error) {
      if (error.name === "AbortError") {
        byId("import-status").classList.remove("working");
        byId("import-status").textContent = "No folder selected; no photos were changed.";
        return;
      }
      showError(error.message || "Could not open the folder again with edit access.");
      return;
    }

    try {
      const files = [];
      const fileHandles = new Map();
      const pathsByFile = new Map();
      await collectDirectoryFiles(directory, "", files, fileHandles, pathsByFile);
      if (!files.length) {
        showError("The selected folder is empty. No original photos were changed.");
        return;
      }
      if (!Array.from(pathsByFile.values()).some((path) => /(^|\/)(posts|memories)\.json$/i.test(path))) {
        showError("That folder does not contain posts.json or memories.json. No original photos were changed.");
        return;
      }
      const resolveFile = indexFiles(files, fileHandles, pathsByFile);
      for (const post of state.posts) {
        const primaryFile = resolveFile(post.primaryPath);
        const secondaryFile = resolveFile(post.secondaryPath);
        post.primaryFile = primaryFile;
        post.primaryHandle = primaryFile ? resolveFile.handleFor(primaryFile) : null;
        post.secondaryFile = secondaryFile;
        post.secondaryHandle = secondaryFile ? resolveFile.handleFor(secondaryFile) : null;
      }
      if (!state.posts.some((post) => post.primaryHandle || post.secondaryHandle)) {
        showError("Could not match the selected folder to the imported BeReal photos. No originals were changed.");
        return;
      }
      byId("folder-action").dataset.mode = "update";
      byId("folder-action").textContent = "Update all original photo metadata";
      await updateAllOriginalMetadata();
    } catch (error) {
      showError(error.message || "Could not access the selected folder.");
    }
  }
  byId("folder-action").addEventListener("click", () => {
    const mode = byId("folder-action").dataset.mode;
    if (mode === "update") updateAllOriginalMetadata();
    else if (mode === "request-write") requestWriteAccessAndUpdate();
    else startFolderImport();
  });
  document.querySelectorAll('[data-action="import"]').forEach((button) => button.addEventListener("click", startFolderImport));
  byId("sidebar-toggle").addEventListener("click", () => {
    const collapsed = document.querySelector(".app-shell").classList.toggle("sidebar-collapsed");
    const label = collapsed ? "Expand sidebar" : "Collapse sidebar";
    byId("sidebar-toggle").setAttribute("aria-label", label);
    byId("sidebar-toggle").setAttribute("title", label);
    byId("sidebar-toggle").setAttribute("aria-expanded", String(!collapsed));
    byId("sidebar-toggle").textContent = collapsed ? "›" : "‹";
  });
  document.querySelectorAll('[data-action="today"]').forEach((button) => button.addEventListener("click", () => {
    state.current = new Date();
    if (state.posts.length) { state.view = "day"; renderCalendar(); }
  }));
  picker.addEventListener("change", () => {
    const files = Array.from(picker.files);
    picker.value = "";
    importFiles(files);
  });
  byId("previous-period").addEventListener("click", () => navigatePeriod(-1));
  byId("next-period").addEventListener("click", () => navigatePeriod(1));
  byId("go-today").addEventListener("click", () => {
    state.current = new Date();
    state.view = "day";
    renderCalendar();
  });
  document.querySelectorAll(".view-switcher [data-view]").forEach((button) => button.addEventListener("click", () => {
    if (button.dataset.view === "feed") state.feedShown = 8;
    state.view = button.dataset.view;
    renderCalendar();
  }));
  byId("feed-grouping").addEventListener("change", () => {
    state.feedGrouping = byId("feed-grouping").value;
    renderCalendar();
  });
  byId("close-dialog").addEventListener("click", () => byId("photo-dialog").close());
  byId("photo-dialog").addEventListener("close", () => byId("photo-dialog").classList.remove("single-image-open"));
  byId("dialog-content").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-download-camera]");
    if (!button) return;
    const post = getPostForButton(Number(button.dataset.postIndex), button.dataset.date);
    if (!post) return;
    const status = byId("dialog-content").querySelector(".photo-download-status");
    button.disabled = true;
    if (status) status.textContent = "Embedding capture details…";
    try {
      const filename = await downloadPostPhoto(post, button.dataset.downloadCamera);
      if (status) status.textContent = `Downloaded ${filename} with capture time${gpsCoordinates(post.location) ? " and GPS location" : ""}.`;
    } catch (error) {
      if (status) status.textContent = error.message || "Could not prepare this photo for download.";
    } finally {
      button.disabled = false;
    }
  });
  byId("photo-dialog").addEventListener("click", (event) => {
    if (event.target === byId("photo-dialog")) byId("photo-dialog").close();
  });

  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone.addEventListener("dragleave", (event) => {
    if (!(event.relatedTarget instanceof Node) || !dropzone.contains(event.relatedTarget)) dropzone.classList.remove("drag-over");
  });

  function readEntry(entry) {
    return new Promise((resolve, reject) => {
      if (entry.isFile) {
        entry.file((file) => resolve([{
          file,
          path: String(entry.fullPath || file.name).replace(/^\/+/, ""),
        }]), reject);
        return;
      }
      if (!entry.isDirectory) { resolve([]); return; }
      const reader = entry.createReader();
      const allEntries = [];
      const readBatch = () => {
        try {
          reader.readEntries(async (batch) => {
            if (!batch.length) {
              try {
                const nested = await Promise.all(allEntries.map(readEntry));
                resolve(nested.flat());
              } catch (error) { reject(error); }
              return;
            }
            allEntries.push(...batch);
            readBatch();
          }, reject);
        } catch (error) { reject(error); }
      };
      readBatch();
    });
  }

  async function readDroppedHandle(handle, parentPath = "") {
    const path = parentPath ? `${parentPath}/${handle.name}` : handle.name;
    if (handle.kind === "file") return [{ file: await handle.getFile(), path }];
    const files = [];
    for await (const [, child] of handle.entries()) {
      files.push(...await readDroppedHandle(child, path));
    }
    return files;
  }

  async function readDroppedItems(dataTransfer) {
    const files = [];
    const pathsByFile = new Map();
    const errors = [];
    const items = Array.from(dataTransfer.items || []);
    for (const item of items) {
      if (item.kind && item.kind !== "file") continue;
      let records = null;
      let itemError = null;
      if (typeof item.getAsFileSystemHandle === "function") {
        try {
          const handle = await item.getAsFileSystemHandle();
          if (handle) records = await readDroppedHandle(handle);
        } catch (error) {
          itemError = error;
        }
      }
      if (!records) {
        const entry = item.webkitGetAsEntry && item.webkitGetAsEntry();
        if (entry) {
          try {
            records = await readEntry(entry);
          } catch (error) {
            itemError = error;
          }
        }
      }
      if (records) {
        for (const record of records) {
          files.push(record.file);
          pathsByFile.set(record.file, record.path);
        }
      } else {
        const file = item.getAsFile && item.getAsFile();
        if (file) files.push(file);
        else if (itemError) errors.push(itemError);
      }
    }
    if (errors.length) {
      const fallbackFiles = Array.from(dataTransfer.files || []);
      if (fallbackFiles.length) return { files: fallbackFiles, pathsByFile: new Map() };
      throw errors[0];
    }
    if (!files.length) return { files: Array.from(dataTransfer.files || []), pathsByFile: new Map() };
    return { files, pathsByFile };
  }

  dropzone.addEventListener("drop", async (event) => {
    event.preventDefault();
    dropzone.classList.remove("drag-over");
    try {
      const dropped = await readDroppedItems(event.dataTransfer);
      if (!dropped.files.length) {
        showError("No readable files were found in the dropped item. Try choosing the unzipped folder with the folder button.");
        return;
      }
      await importFiles(dropped.files, new Map(), dropped.pathsByFile);
    } catch (error) {
      showError(`Could not read the dropped item: ${error.message || "file access failed"}. Try choosing the unzipped folder with the folder button.`);
    }
  });

  const settingsDialog = byId("settings-dialog");
  [byId("open-settings"), byId("open-settings-mobile")].forEach((button) => {
    button.addEventListener("click", () => settingsDialog.showModal());
  });
  byId("remember-archive").addEventListener("change", handleRememberArchiveChange);
  byId("clear-archive").addEventListener("click", clearImportedArchive);
  settingsDialog.addEventListener("click", (event) => {
    if (event.target === settingsDialog) settingsDialog.close();
  });
  const backToTopButton = byId("back-to-top");
  window.addEventListener("scroll", () => {
    backToTopButton.hidden = window.scrollY < 320;
  }, { passive: true });
  backToTopButton.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  initializeSettings();
})();
