"use strict";

let indexPromise;
let corePromise;
let pubmedPromise;
let jifPromise;

function loadPubmedJournals() {
  pubmedPromise ??= fetch(chrome.runtime.getURL("data/pubmed-journals.json"))
    .then(response => {
      if (!response.ok) throw new Error("Could not load the PubMed journal abbreviations");
      return response.json();
    })
    .then(data => new Map(Object.entries(data)))
    .catch(() => {
      pubmedPromise = undefined;
      return null;
    });
  return pubmedPromise;
}

function matchJournal(index, candidate, journalIdentity, options) {
  const direct = () => CCJcr.matchWithEvidence(index, candidate, options);
  if (journalIdentity === null) return candidate.issn ? direct() : null;
  if (!journalIdentity) return direct();
  const [venue, ...issns] = journalIdentity;
  if (candidate.issn && !issns.includes(candidate.issn)) return direct();
  const identifiers = candidate.issn ? [candidate.issn] : issns;
  const lookups = identifiers.length ? identifiers.map(issn => ({ ...candidate, venue, issn }))
    : [{ ...candidate, venue }];
  const matches = new Map();
  for (const lookup of lookups) {
    const hit = CCJcr.matchWithEvidence(index, lookup, options);
    if (hit) matches.set(hit.journal, hit);
  }
  if (matches.size !== 1) return null;
  const hit = matches.values().next().value;
  return { ...hit, method: candidate.issn && hit.method === "issn" ? "issn" : "abbreviation" };
}

function journalIndexes() {
  indexPromise ??= chrome.storage.local.get([CCJcr.storageKey, CCJcr.customKey, CCJcr.customListKey])
    .then(values => {
      const directory = values[CCJcr.storageKey];
      const customs = CCJcr.customDirectories(values)
        .map(entry => ({ id: entry.id, name: entry.name, index: CCJcr.index(entry) }));
      return [CCJcr.index(directory), customs];
    })
    .catch(error => {
      indexPromise = undefined;
      throw error;
    });
  return indexPromise;
}

function impactIndexes() {
  jifPromise ??= chrome.storage.local.get(CCJcr.jifStorageKey)
    .then(values => values[CCJcr.jifStorageKey] ?? [])
    .then(datasets => datasets.map(CCJcr.index).sort((a, b) => b.year - a.year))
    .catch(() => {
      jifPromise = undefined;
      return [];
    });
  return jifPromise;
}

function coreIndex() {
  if (!corePromise) {
    const lookup = chrome.storage.local.get(CCCnkiCore.storageKeys)
      .then(CCCnkiCore.buildLookup)
      .catch(() => {
        if (corePromise === lookup) corePromise = undefined;
        return null;
      });
    corePromise = lookup;
  }
  return corePromise;
}

function coreMatch(core, venue) {
  const hit = core && CCCnkiCore.match(core.index, venue);
  if (!hit) return null;
  return [hit[0], hit[1], CCCnkiCore.key(hit[0]) === CCCnkiCore.key(venue) ? "title" : "alias"];
}

function directoryMatches([indexed, customIndexes], candidate, identity, useHint = false, source = "") {
  const hit = matchJournal(indexed, candidate, identity);
  const jcr = hit?.journal;
  // An ISSN match supplies a full name for custom lists that omit ISSNs.
  const identifiers = [candidate.issn, ...(candidate.issns ?? [])];
  const issn = identifiers.find(id => id && jcr?.[1].includes(id)) || (useHint ? candidate.hint : "");
  const fromIssn = Boolean(issn && jcr?.[1].includes(issn));
  const customCandidate = fromIssn ? { ...candidate, venue: jcr[0], issn } : candidate;
  const custom = [];
  for (const entry of customIndexes) {
    const hint = useHint && (!jcr || jcr[1].includes(candidate.hint));
    const match = matchJournal(entry.index, customCandidate, identity, { allowTruncated: false, hint });
    if (match) custom.push({ id: entry.id, name: entry.name, journal: match.journal,
      method: source || (fromIssn && match.method === "title" ? (candidate.issn ? "issn" : "doi-issn") : match.method) });
  }
  const partition = jcr?.[2].length ? jcr : null;
  return { jcr: partition, jcrMethod: partition ? source || hit.method : "", custom: custom.length ? custom : null };
}

async function lookupScholarJournal(paper, truncated) {
  const enabled = await chrome.storage.local.get({ [CCJournalPreferences.crossrefKey]: true });
  if (!enabled[CCJournalPreferences.crossrefKey]) return null;
  const [directories, impacts] = await Promise.all([journalIndexes(), impactIndexes()]);
  if (!truncated && !directories[0].names.length && !directories[1].some(entry => entry.index.names.length)
    && !impacts.some(index => index.names.length)) return null;
  const identity = await CCScholarCrossref.lookup(paper);
  if (!identity) return null;
  const candidate = { venue: identity[0], issn: "" };
  return { ...directoryMatches(directories, candidate, identity, false, "crossref"),
    impact: impactFor(impacts, candidate, identity, "crossref"), journalName: identity[0] };
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[CCJcr.storageKey] || changes[CCJcr.customKey] || changes[CCJcr.customListKey]) indexPromise = undefined;
  if (changes[CCJcr.jifStorageKey]) jifPromise = undefined;
  if (CCCnkiCore.storageKeys.some(key => changes[key])) corePromise = undefined;
});

function selectedJournalDetails(directories, impacts, core, candidate) {
  const { jcr, jcrMethod, custom } = directoryMatches(directories, candidate);
  const impact = impactFor(impacts, candidate);
  const cnki = coreMatch(core, candidate.venue) || coreMatch(core, jcr?.[0] || impact?.name || custom?.[0]?.journal[0]);
  if (!jcr && !impact && !cnki && !custom) return null;
  return { journal: jcr ? { name: jcr[0], subjects: jcr[2], method: jcrMethod } : null, core: cnki, custom, impact };
}

function closestSelectedJournal([jcr, customs], impacts, core, venue) {
  const query = CCJcr.journalKey(venue).replace(/^the /u, "");
  const letters = query.replace(/[^a-z]/gu, "").length;
  if (letters < 3) return null;
  let distance = letters >= 20 ? 3 : letters >= 12 ? 2 : 1;
  let closest = null;
  let ambiguous = false;

  function consider(key, title = key) {
    const missing = key.length - query.length;
    if (missing < 0 || missing > distance) return;
    let matched = 0;
    // Only skip missing Latin letters. The remaining characters must stay in
    // order, including spaces and digits.
    for (let i = 0; i < key.length; i++) {
      if (key[i] === query[matched]) matched++;
      else if (!/[a-z]/u.test(key[i])) return;
    }
    if (matched !== query.length) return;

    const identity = key.replace(/^the /u, "");
    if (!closest || missing < distance) {
      closest = { identity, venue: title };
      distance = missing;
      ambiguous = false;
    } else if (identity !== closest.identity) {
      ambiguous = true;
    } else if (title !== key) {
      // Prefer a directory's original spelling when it is available.
      closest.venue = title;
    }
  }

  for (const index of [jcr, ...impacts, ...customs.map(entry => entry.index)]) {
    for (const name of index.names) consider(name);
  }
  for (const journals of core?.index.exact.values() ?? []) {
    for (const [title] of journals) {
      const key = CCJcr.journalKey(title);
      consider(key, title);
      if (key.startsWith("the ")) consider(key.slice(4), title);
    }
  }
  // An existing exact title may have no data to display or may itself be ambiguous.
  if (!closest || distance === 0) return null;
  return ambiguous ? { ambiguous: true } : { venue: closest.venue };
}

function replyWithJournalLookup(venue, issn, reply) {
  if (!venue && !issn) return false;
  const candidate = { venue, issn };
  void Promise.all([journalIndexes(), impactIndexes(), coreIndex()]).then(([directories, impacts, core]) => {
    let details = selectedJournalDetails(directories, impacts, core, candidate);
    let approximate = false;
    let ambiguous = false;
    if (!details && !issn) {
      // Older selections may include a parenthetical citation qualifier.
      const baseVenue = venue.replace(/\s*\([^()]*$/u, "").trim();
      if (baseVenue && baseVenue !== venue) {
        details = selectedJournalDetails(directories, impacts, core, { venue: baseVenue });
      }
      if (!details) {
        const closest = closestSelectedJournal(directories, impacts, core, venue);
        ambiguous = closest?.ambiguous === true;
        if (closest?.venue) {
          details = selectedJournalDetails(directories, impacts, core, closest);
          approximate = Boolean(details);
        }
      }
    }
    reply({
      hasData: Boolean(directories[0].names.length || impacts.some(index => index.names.length)
        || directories[1].some(entry => entry.index.names.length) || core?.index.exact.size),
      year: directories[0].year,
      coreVersions: core?.versions,
      ...details,
      approximate,
      ambiguous,
    });
  }).catch(() => reply({ error: true }));
  return true;
}

// The selection menu runs on any page, independently of the academic site list.
function lookupSelectedJournal(message, sender, reply) {
  try {
    if (!CCPdfReader.isExtensionPage(sender.url, CCPdfReader.viewerPath)
        && (!sender.tab || sender.frameId !== 0 || !/^https?:$/.test(new URL(sender.url).protocol))) return false;
  } catch {
    return false;
  }
  const venue = typeof message.venue === "string" ? CCJcr.clean(message.venue).slice(0, 256) : "";
  const issn = typeof message.issn === "string" ? CCJcr.issnKey(message.issn) : "";
  return replyWithJournalLookup(venue, issn, reply);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type === "lookup-selected-journal") return lookupSelectedJournal(message, sender, reply);
  if (message?.type === "lookup-manual-journal") {
    if (sender.url !== chrome.runtime.getURL("popup.html") || typeof message.query !== "string") return false;
    const query = CCJcr.clean(message.query).slice(0, 256);
    const issn = CCJcr.issnKey(query.normalize("NFKC").replace(/^(?:e-?issn|issn)\s*:?\s*/iu, "").replace(/\p{Pd}/gu, "-"));
    return replyWithJournalLookup(issn ? "" : query, issn, reply);
  }
  if (message?.type === "lookup-pdf-journal") {
    if (!CCPdfReader.isExtensionPage(sender.url, CCPdfReader.viewerPath)
        || typeof message.venue !== "string") return false;
    const venue = CCJcr.clean(message.venue).slice(0, 160);
    if (!venue || CCJcr.truncation(venue)) return false;
    void Promise.all([journalIndexes(), impactIndexes(), coreIndex()]).then(([directories, impacts, core]) => {
      const match = selectedJournalDetails(directories, impacts, core, { venue, issn: "" });
      reply({ ...match, year: directories[0].year, coreVersions: core?.versions });
    }, () => reply(null));
    return true;
  }
  if (message?.type === "lookup-article-journal") {
    if (sender.url !== chrome.runtime.getURL("popup.html")) return false;
    const venue = typeof message.venue === "string" ? CCJcr.clean(message.venue).slice(0, 256) : "";
    const [issn = "", ...issns] = Array.isArray(message.issns)
      ? [...new Set(message.issns.slice(0, 8).map(CCJcr.issnKey).filter(Boolean))] : [];
    void Promise.all([journalIndexes(), impactIndexes(), coreIndex()]).then(([directories, impacts, core]) => {
      const result = selectedJournalDetails(directories, impacts, core, { venue, issn, issns });
      reply({ ...result, year: directories[0].year, coreVersions: core?.versions });
    }, () => reply(null));
    return true;
  }
  if (message?.type === "lookup-mirror-journals") {
    void CCMirrorBackground.allows(sender, message.site).then(allowed => {
      if (!allowed || !lookupPageJournals(message.site === "scholar" ? "scholar-search" : message.site, message, reply)) {
        reply({ error: true });
      }
    }, () => reply({ error: true }));
    return true;
  }
  if (message?.type !== "lookup-journals" && message?.type !== "lookup-scholar-journal") return false;
  const site = allowedSite(sender);
  if (!site) return false;
  if (message.type === "lookup-scholar-journal") {
    if (!isScholarResults(site)) return false;
    void lookupScholarJournal(message.paper, message.truncated === true).then(match => reply({ match }), () => reply({ match: null }));
    return true;
  }
  return lookupPageJournals(site, message, reply);
});

function isScholarResults(site) {
  return site === "scholar-search" || site === "scholar-labs";
}

function lookupPageJournals(site, message, reply) {
  if (!Array.isArray(message.candidates) || message.candidates.length > 200) return false;
  const indexes = journalIndexes();
  const coreLookup = site === "cnki" ? coreIndex() : null;
  const pubmed = site === "pubmed" ? loadPubmedJournals() : null;
  const impacts = site === "wos" ? [] : impactIndexes();
  const scholarResults = isScholarResults(site);
  void Promise.all([indexes, coreLookup, pubmed, impacts]).then(([directories, core, pubmedJournals, localImpacts]) => {
    const results = message.candidates.map(candidate => {
      if (!validCandidate(candidate)) return null;
      const pubmedJournal = pubmedJournals?.get(CCJcr.journalKey(candidate.venue));
      const cnki = coreMatch(core, candidate.venue);
      return {
        ...directoryMatches(directories, candidate, pubmedJournal, scholarResults),
        core: cnki,
        impact: impactFor(localImpacts, candidate, pubmedJournal),
      };
    });

    if (!scholarResults) completeTruncatedVenues(message.candidates, results);
    reply({ year: directories[0].year, coreVersions: core?.versions, matches: results });
  }, () => reply({ error: true }));
  return true;
}

function completeTruncatedVenues(candidates, results) {
  const named = new Map();
  for (const match of results) {
    if (match?.jcr) named.set(CCJcr.journalKey(match.jcr[0]), match.jcr);
  }
  if (!named.size) return;
  results.forEach((match, index) => {
    if (!match || match.jcr) return;
    const truncated = CCJcr.truncation(candidates[index]?.venue);
    if (!truncated?.key) return;
    const hits = [...named].filter(([name]) => truncated.head && truncated.tail
      ? name.includes(truncated.key)
      : truncated.head ? name.endsWith(truncated.key) : name.startsWith(truncated.key));
    if (hits.length === 1) results[index] = { ...match, jcr: hits[0][1], jcrMethod: "truncated" };
  });
}

function impactFor(indexes, candidate, journalIdentity, source = "") {
  let latest;
  const position = indexes.findIndex(index => {
    latest = matchJournal(index, candidate, journalIdentity);
    return latest !== null;
  });
  if (position === -1 || !latest.journal[2]) return null;
  const [name, issns, value] = latest.journal;
  const values = [[indexes[position].year, value]];
  for (const index of indexes.slice(position + 1)) {
    const prior = new Set(issns.map(issn => CCJcr.match(index, { venue: name, issn })).filter(Boolean));
    if (!issns.length) {
      const hit = CCJcr.match(index, { venue: name });
      if (hit) prior.add(hit);
    }
    if (prior.size !== 1) continue;
    const [, , historicalValue] = prior.values().next().value;
    if (historicalValue) values.push([index.year, historicalValue]);
  }
  return { name, values, method: source || latest.method };
}

function allowedSite(sender) {
  if (!sender.url || !sender.tab || sender.frameId !== 0) return "";
  const url = new URL(sender.url);
  if (url.protocol !== "https:") return "";
  const host = url.hostname;
  const path = url.pathname;
  if (host === "cnki.net" || host.endsWith(".cnki.net")) return "cnki";
  if (host === "webofscience.com" || host.endsWith(".webofscience.com") || host === "webofscience.clarivate.cn") {
    return /^\/wos(?:\/|$)/.test(path) ? "wos" : "";
  }
  if (host === "scholar.google.com") {
    if (path === "/scholar") return "scholar-search";
    if (/^\/scholar_labs(?:\/|$)/.test(path)) return "scholar-labs";
    return /^\/citations(?:\/|$)/.test(path) ? "scholar" : "";
  }
  if (host === "www.connectedpapers.com") return /^\/main(?:\/|$)/.test(path) ? "connected-papers" : "";
  if (host === "www.jstor.org") return "jstor";
  if (host === "pubmed.ncbi.nlm.nih.gov") return "pubmed";
  if (CCSitePage.official(url) === "ebsco") return "ebsco";
  if (host === "proquest.com" || host.endsWith(".proquest.com")) return "proquest";
  if (host === "scopus.com" || host.endsWith(".scopus.com")) return "scopus";
  if (host === "www.semanticscholar.org" || host === "semanticscholar.org" || host === "ieeexplore.ieee.org" || host === "dblp.org"
    || host === "dblp.dagstuhl.de" || /^dblp[2-4]?\.uni-trier\.de$/.test(host)) return host;
  if (publisherHost(host)) return "publisher";
  return "";
}

// Publisher article pages read their journal name from citation_* / PRISM meta.
function publisherHost(host) {
  return CCSitePage.isEmeraldHost(host) || host === "link.springer.com"
    || host === "nature.com" || host.endsWith(".nature.com")
    || host === "pubs.acs.org"
    || host === "pubs.rsc.org"
    || host === "tandfonline.com" || host.endsWith(".tandfonline.com")
    || host === "onlinelibrary.wiley.com" || host.endsWith(".onlinelibrary.wiley.com")
    || host === "mdpi.com" || host.endsWith(".mdpi.com")
    || host === "iopscience.iop.org"
    || host === "journals.sagepub.com" || host === "sage.cnpereading.com"
    || host === "academic.oup.com"
    || host === "frontiersin.org" || host.endsWith(".frontiersin.org")
    || host === "www.science.org"
    || host === "pubs.aip.org"
    || host === "journals.aps.org"
    || host === "cambridge.org" || host.endsWith(".cambridge.org")
    || host === "degruyter.com" || host.endsWith(".degruyter.com")
    || host === "degruyterbrill.com" || host.endsWith(".degruyterbrill.com")
    || host === "journals.plos.org"
    || host === "www.cell.com"
    || host === "sciencedirect.com" || host.endsWith(".sciencedirect.com");
}

function validCandidate(candidate) {
  return typeof candidate?.venue === "string" && candidate.venue.length <= 256
    && typeof candidate.issn === "string" && candidate.issn.length <= 16
    && (candidate.issns == null || (Array.isArray(candidate.issns) && candidate.issns.length <= 15
      && candidate.issns.every(issn => typeof issn === "string" && issn.length <= 16)))
    && (candidate.hint == null || (typeof candidate.hint === "string" && candidate.hint.length <= 16));
}
