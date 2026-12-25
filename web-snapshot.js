"use strict";

const heading = document.getElementById("snapshot-title");
const time = document.getElementById("snapshot-time");
const original = document.getElementById("snapshot-original");
const versions = document.getElementById("snapshot-versions");
const download = document.getElementById("snapshot-download");
const preview = document.getElementById("snapshot-preview");
const snapshotStatus = document.getElementById("snapshot-status");
const dateFormat = new Intl.DateTimeFormat(document.documentElement.lang, {
  year: "numeric", month: "numeric", day: "numeric",
});
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
const displayDate = value => {
  const date = new Date(value);
  return dateFormat.format(date) + ", " + timeFormat.format(date);
};
let previewUrl;
let installed;
let version = 0;

async function showSnapshot(id) {
  const revision = ++version;
  download.disabled = true;
  preview.hidden = true;
  snapshotStatus.hidden = false;
  snapshotStatus.textContent = "正在打开网页快照…";
  try {
    const [snapshot, archive] = await Promise.all([CCWebSnapshots.get(id), CCWebSnapshots.archive(id)]);
    if (!snapshot || !archive) throw new Error("Missing snapshot");
    const [html, siblings] = await Promise.all([
      CCWebSnapshotHTML.render(archive, snapshot), CCWebSnapshots.forRecord(snapshot.recordKey),
    ]);
    if (revision !== version) return;
    heading.textContent = snapshot.title;
    document.title = snapshot.title + " · 网页快照";
    time.dateTime = snapshot.capturedAt;
    time.textContent = displayDate(snapshot.capturedAt);
    time.hidden = false;
    original.href = snapshot.url;
    original.hidden = false;
    siblings.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
    versions.replaceChildren(...siblings.map(entry => new Option(displayDate(entry.capturedAt), entry.id)));
    versions.value = id;
    versions.hidden = siblings.length < 2;

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(html);
    preview.src = previewUrl;
    installed = snapshot;
    preview.hidden = false;
    download.disabled = false;
    snapshotStatus.hidden = true;
  } catch {
    if (revision !== version) return;
    snapshotStatus.textContent = "无法打开网页快照。快照可能已删除或网页存档无法读取。";
  }
}

versions.addEventListener("change", () => {
  history.replaceState(null, "", "?id=" + encodeURIComponent(versions.value));
  void showSnapshot(versions.value);
});
download.addEventListener("click", () => {
  if (!installed || !previewUrl) return;
  const link = document.createElement("a");
  const name = installed.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim().slice(0, 80) || "网页快照";
  link.href = previewUrl;
  link.download = name + " - " + installed.capturedAt.slice(0, 10) + ".html";
  document.body.append(link);
  link.click();
  link.remove();
});
window.addEventListener("pagehide", event => {
  if (!event.persisted && previewUrl) URL.revokeObjectURL(previewUrl);
});
void showSnapshot(new URLSearchParams(location.search).get("id") ?? "");
