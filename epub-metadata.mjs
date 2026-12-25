// Only inflate the container and package metadata. Never load book content or external resources.
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 2 * 1024 * 1024;

function archive(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = offset => view.getUint16(offset, true);
  const u32 = offset => view.getUint32(offset, true);
  let end = data.length - 22;
  while (end >= Math.max(0, data.length - 65557) && u32(end) !== 0x06054b50) end--;
  if (end < 0 || u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== data.length) return null;
  const count = u16(end + 10);
  let pos = u32(end + 16);
  if (count > 20000 || pos + u32(end + 12) !== end) return null;
  const index = new Map();
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) return null;
    const name = decoder.decode(data.subarray(pos + 46, pos + 46 + u16(pos + 28)));
    if (index.has(name)) return null;
    index.set(name, pos);
    pos += 46 + u16(pos + 28) + u16(pos + 30) + u16(pos + 32);
  }
  const read = async name => {
    const entry = index.get(name);
    if (entry === undefined || u16(entry + 8) & 1) return "";
    const method = u16(entry + 10), size = u32(entry + 24), compressed = u32(entry + 20);
    const local = u32(entry + 42);
    if (size > limit || compressed > limit || u32(local) !== 0x04034b50) return "";
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + compressed > end) return "";
    const bytes = data.subarray(start, start + compressed);
    if (!method && compressed === size) return decoder.decode(bytes);
    if (method !== 8) return "";
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const result = new Uint8Array(size);
    let offset = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return offset === size ? decoder.decode(result) : "";
        result.set(value, offset);
        offset += value.length;
      }
    } finally { await reader.cancel(); }
  };
  read.has = name => index.has(name);
  return read;
}

function parse(text, root) {
  if (!text || /<!DOCTYPE|<!ENTITY/iu.test(text)) return null;
  const xml = new DOMParser().parseFromString(text, "application/xml");
  return xml.documentElement.localName === root && !xml.querySelector("parsererror") ? xml : null;
}

export async function epubMetadata(data) {
  const read = archive(data);
  if (!read || (await read("mimetype")).trim() !== "application/epub+zip") return null;
  const container = parse(await read("META-INF/container.xml"), "container");
  const path = container?.getElementsByTagNameNS("*", "rootfile")[0]?.getAttribute("full-path");
  if (!path) return null;
  const opf = parse(await read(path), "package");
  const metadata = opf?.getElementsByTagNameNS("*", "metadata")[0];
  if (!metadata) return null;
  const nodes = [...metadata.children];
  const editors = new Set(nodes.filter(node => node.getAttribute("property") === "role" && node.textContent.trim() === "edt")
    .map(node => node.getAttribute("refines")));
  const values = name => nodes.filter(node => node.localName === name && (name !== "contributor" ||
    node.getAttributeNS("http://www.idpf.org/2007/opf", "role") === "edt" || editors.has("#" + node.id)))
    .map(node => node.textContent.trim().slice(0, 1000)).filter(Boolean);
  const creators = values("creator");
  const ids = new Set(values("identifier").map(value => CCPdfRename.doi(value.replace(/^(?:urn:)?doi:\s*/iu, ""))).filter(Boolean));
  if (ids.size > 1) return { conflict: true };
  return {
    title: values("title")[0] || "",
    authors: (creators.length ? creators : values("contributor")).slice(0, 30),
    year: values("date").join(" ").match(/\b(?:18|19|20)\d{2}\b/u)?.[0] || "",
    doi: [...ids][0] || "",
  };
}

