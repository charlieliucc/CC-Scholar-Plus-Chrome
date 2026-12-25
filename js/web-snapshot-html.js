"use strict";

// Convert Chromium's single-tab archive into a static document. Only use
// resources present in the archive, with clickable HTTP(S) links kept separate.
globalThis.CCWebSnapshotHTML = (() => {
  const policy = [
    "default-src 'none'", "img-src data:", "font-src data:", "frame-src 'self'", "style-src 'unsafe-inline'",
    "form-action 'none'", "base-uri 'none'",
  ].join("; ");
  const rasterOrFont = /^(?:image\/[\w.+-]+|font\/[\w.+-]+|application\/(?:font-[\w.+-]+|vnd\.ms-fontobject|x-font-[\w.+-]+))$/i;

  function splitHeaders(source) {
    const separator = /\r?\n\r?\n/.exec(source);
    if (!separator) return { headers: new Map(), body: source };
    const headers = new Map();
    const lines = source.slice(0, separator.index).replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/);
    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon > 0) headers.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
    }
    return { headers, body: source.slice(separator.index + separator[0].length) };
  }

  function quotedBytes(text) {
    const value = text.replace(/=\r?\n/g, "");
    const bytes = new Uint8Array(value.length);
    let length = 0;
    for (let index = 0; index < value.length; index++) {
      const pair = value.slice(index + 1, index + 3);
      if (value[index] === "=" && /^[\da-f]{2}$/i.test(pair)) {
        bytes[length++] = Number.parseInt(pair, 16);
        index += 2;
      } else {
        bytes[length++] = value.charCodeAt(index);
      }
    }
    return bytes.subarray(0, length);
  }

  function readParts(source) {
    const { headers, body } = splitHeaders(source);
    const token = /(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(headers.get("content-type") ?? "");
    if (!token) throw new Error("Missing archive boundary");
    const boundary = (token[1] ?? token[2]).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const delimiters = [...body.matchAll(new RegExp("(?:^|\\r?\\n)--" + boundary + "(--)?[ \\t]*(?:\\r?\\n|$)", "g"))];
    return delimiters.slice(0, -1).map((start, index) => {
      const part = splitHeaders(body.slice(start.index + start[0].length, delimiters[index + 1].index));
      const type = part.headers.get("content-type") ?? "";
      const transfer = part.headers.get("content-transfer-encoding")?.toLowerCase();
      return {
        mime: type.split(";")[0].trim().toLowerCase(),
        charset: /charset="?([^;"\s]+)/i.exec(type)?.[1] ?? "utf-8",
        location: part.headers.get("content-location"),
        contentId: part.headers.get("content-id")?.replace(/^<|>$/g, ""),
        base64: transfer === "base64" ? part.body.replace(/\s/g, "") : null,
        bytes: () => transfer === "base64" ? Uint8Array.from(atob(part.body), value => value.charCodeAt(0))
          : transfer === "quoted-printable" ? quotedBytes(part.body) : new TextEncoder().encode(part.body),
      };
    });
  }

  function text(part) {
    let decoder;
    try { decoder = new TextDecoder(part.charset); } catch { decoder = new TextDecoder(); }
    return decoder.decode(part.bytes());
  }

  function address(value, from) {
    const url = value && URL.parse(value, from);
    if (!url) return null;
    url.hash = "";
    return url.href;
  }

  function resourceStore(parts, base) {
    const resources = new Map();
    for (const part of parts) {
      const location = address(part.location, base);
      if (location) resources.set(location, part);
      if (part.contentId) resources.set("cid:" + part.contentId, part);
    }
    return {
      get: (value, from) => resources.get(address(value, from)),
      data(value, from) {
        if (!value || value.startsWith("#")) return value || "";
        if (/^data:(?:image|font)\/[\w.+-]+[;,]/i.test(value)) return value;
        const asset = resources.get(address(value, from));
        if (!asset || !rasterOrFont.test(asset.mime)) return "";
        if (!asset.dataUrl) {
          let encoded = asset.base64;
          if (!encoded) {
            const bytes = asset.bytes();
            const chunks = [];
            for (let offset = 0; offset < bytes.length; offset += 8192) {
              chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
            }
            encoded = btoa(chunks.join(""));
          }
          asset.dataUrl = "data:" + asset.mime + ";base64," + encoded;
        }
        return asset.dataUrl;
      },
    };
  }

  function inlineCSS(input, from, resources, seen = new Set()) {
    return input.replace(/@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)|"([^"]*)"|'([^']*)')\s*([^;]*);|url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)/gi,
      (_match, a, b, c, d, e, media, f, g, h) => {
        if (media !== undefined) {
          const url = address(a ?? b ?? c ?? d ?? e, from);
          const part = resources.get(url, from);
          if (!part || part.mime !== "text/css" || seen.has(part) || seen.size >= 12) return "";
          const css = inlineCSS(text(part), url, resources, new Set([...seen, part]));
          return media ? "@media " + media + " {\n" + css + "\n}" : css;
        }
        const url = resources.data(f ?? g ?? h, from);
        return url ? "url(" + JSON.stringify(url) + ")" : "none";
      });
  }

  function linkTarget(value, base) {
    if (value?.startsWith("#")) return value;
    const url = value && URL.parse(value, base);
    return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  }

  function sanitizeElement(node, base, resources) {
    const tag = node.localName.toLowerCase();
    const svg = node.namespaceURI === "http://www.w3.org/2000/svg";
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name === "style") {
        node.setAttribute(attr.name, inlineCSS(value, base, resources));
      } else if (name === "src" || name === "poster" || (svg && ["use", "image"].includes(tag)
        && (name === "href" || name === "xlink:href"))) {
        const resource = resources.data(value, base);
        if (resource) node.setAttribute(attr.name, resource);
        else node.removeAttribute(attr.name);
      } else if (name === "href" && ["a", "area"].includes(tag)) {
        const link = linkTarget(value, base);
        if (link) {
          node.setAttribute(attr.name, link);
          if (!link.startsWith("#")) node.setAttribute("target", "_blank");
          node.setAttribute("rel", "noopener noreferrer");
        } else node.removeAttribute(attr.name);
      } else if (name.startsWith("on") || [
        "action", "archive", "attributionsrc", "background", "codebase", "contenteditable", "data",
        "download", "formaction", "href", "integrity", "nonce", "ping", "srcdoc", "srcset", "target", "xlink:href",
      ].includes(name)) {
        node.removeAttribute(attr.name);
      }
    }
  }

  const isHTML = part => part && ["text/html", "application/xhtml+xml"].includes(part.mime);

  function staticDocument(part, base, resources, parents) {
    const doc = new DOMParser().parseFromString(text(part), "text/html");
    const baseAttribute = doc.querySelector("base[href]")?.getAttribute("href");
    const pageBase = linkTarget(baseAttribute, base) || base;

    for (const sheet of doc.querySelectorAll("link[rel~=stylesheet][href], style")) {
      if (sheet.localName === "link") {
        const url = address(sheet.getAttribute("href"), pageBase);
        const resource = resources.get(url, pageBase);
        if (resource?.mime !== "text/css") continue;
        const style = doc.createElement("style");
        style.textContent = inlineCSS(text(resource), url, resources, new Set([resource])).replace(/<\/style/gi, "\\3c /style");
        if (sheet.media) style.media = sheet.media;
        sheet.replaceWith(style);
      } else {
        sheet.textContent = inlineCSS(sheet.textContent, pageBase, resources).replace(/<\/style/gi, "\\3c /style");
      }
    }

    const frames = [...doc.querySelectorAll("iframe")].map(node => {
      const child = resources.get(node.getAttribute("src"), pageBase);
      if (!isHTML(child) || parents.size >= 4 || parents.has(child)) return [node, null];
      const location = URL.parse(child.location ?? "", pageBase);
      if (!location || !["http:", "https:", "about:"].includes(location.protocol)) return [node, null];
      const childBase = location.protocol === "about:" ? pageBase : location.href;
      return [node, staticDocument(child, childBase, resources, new Set([...parents, child]))];
    });

    for (const node of doc.querySelectorAll(
      "script, noscript, frame, frameset, object, embed, portal, fencedframe, base, meta, link, template, " +
      "input[type=password], input[type=hidden], foreignObject, animate, animateMotion, animateTransform, set, audio, video, source"
    )) node.remove();

    for (const node of doc.querySelectorAll("*")) sanitizeElement(node, pageBase, resources);
    for (const [node, child] of frames) {
      if (!child) {
        node.remove();
        continue;
      }
      node.removeAttribute("src");
      node.setAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
      node.setAttribute("srcdoc", "<!doctype html>\n" + child.documentElement.outerHTML);
      if (!node.title) node.title = child.title || "已保存的内嵌网页";
    }
    for (const node of doc.querySelectorAll("input, button, select, textarea")) node.disabled = true;
    const charset = doc.createElement("meta");
    charset.setAttribute("charset", "utf-8");
    const csp = doc.createElement("meta");
    csp.httpEquiv = "Content-Security-Policy";
    csp.content = policy;
    doc.head.prepend(charset, csp);
    return doc;
  }

  async function render(archive, metadata) {
    const parts = readParts(await archive.text());
    const firstHTML = parts.find(isHTML);
    if (!firstHTML) throw new Error("Missing archived page");
    const base = address(firstHTML.location, metadata.url) ?? metadata.url;
    if (URL.parse(base)?.origin !== URL.parse(metadata.url)?.origin) throw new Error("Unexpected archived page");
    const doc = staticDocument(firstHTML, base, resourceStore(parts, base), new Set([firstHTML]));
    doc.title = metadata.title;
    return new Blob(["<!doctype html>\n", doc.documentElement.outerHTML], { type: "text/html;charset=utf-8" });
  }

  return { render };
})();
