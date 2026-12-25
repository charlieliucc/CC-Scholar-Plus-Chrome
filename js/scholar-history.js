(() => {
  "use strict";

  const resolve = () => CCSearchHistory.scholarSearch(new URL(location.href));
  const initial = resolve();
  // Scholar Labs turns a query into a session URL in place, so the adapter has
  // to start before any session id exists.
  const site = initial?.site ?? (location.hostname === "scholar.google.com"
    && location.pathname.startsWith("/scholar_labs/") ? "labs" : null);
  if (!site && !globalThis.CCMirrorPage) return;
  const languages = {
    lang_zh: "中文", "lang_zh-CN": "简体中文", "lang_zh-TW": "繁体中文",
    lang_en: "英文", lang_ja: "日文", lang_ko: "韩文", lang_de: "德文",
    lang_fr: "法文", lang_es: "西班牙文", lang_ru: "俄文",
  };
  let signature;
  let timer;
  let autoSaveEnabled = false;
  let lastHref = location.href;
  let labsSubmission;
  let labsEntry;
  let labsResultContext;

  function clean(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  // Follow-up queries in a session get their own indexed chip, each with its own
  // "Evaluated N top results" status; the trailing chip is the next-query box.
  function labsQuestions() {
    const indexed = [...document.querySelectorAll(".gs_as_np_t[data-idx] .gs_as_np_tq")];
    const chips = indexed.length ? indexed : [...document.querySelectorAll(".gs_as_np_tq")];
    const queries = chips.map(chip => clean(chip.textContent))
      .filter((text, index, all) => text && all.indexOf(text) === index);
    if (queries.length) return queries;

    const box = document.querySelector(".gs_as_np_tc");
    if (!box) return [];
    // The status line ("Evaluated 138 top results") lives in the same box.
    const copy = box.cloneNode(true);
    copy.querySelectorAll(".gs_as_np_ts").forEach(node => node.remove());
    const text = clean(copy.textContent);
    return text ? [text] : [];
  }

  function labsText(questions = labsQuestions()) {
    let text = questions[0] || "";
    for (const question of questions.slice(1)) {
      if (text.length + question.length + 1 > 17000) break;
      text += "\n" + question;
    }
    return text;
  }

  function labsResults() {
    const cards = [...document.querySelectorAll(".gs_ri, .gs_as_res_card")]
      .filter(card => card.getClientRects().length && !card.querySelector(".gs_ri"));
    const statuses = [...document.querySelectorAll('.gs_as_np_ts, [role="status"], [aria-live="polite"]')]
      .filter(node => node.getClientRects().length)
      .map(node => clean(node.textContent)).filter(text => text.length <= 160);
    const totals = statuses.map(text => text.match(/^Found\s+(\d[\d,]*)\s+relevant results?\b/i)
      || text.match(/^(?:(?:已)?(?:找到|发现|發現|搜尋到)\s*)(\d[\d,]*)\s*(?:条|條|项|項|篇|个|個)?\s*(?:相关|相關)(?:结果|結果|文献|文獻)/));
    const reported = totals.filter(Boolean).map(match => Number(match[1].replaceAll(",", "")));
    const empty = reported.includes(0) || statuses.some(text =>
      /^(?:No relevant results|(?:未找到|没有找到|沒有找到|找不到)(?:任何)?(?:相关|相關)(?:结果|結果|文献|文獻))[.!。]?$/i.test(text));
    const confirmed = empty || reported.some(count => count > 0);
    return {
      ready: cards.length > 0 || confirmed,
      cardCount: cards.length,
      empty,
      confirmed,
      firstCard: cards[0],
      titles: JSON.stringify(cards.map(card => clean(card.querySelector("h3")?.textContent || card.textContent).slice(0, 512))),
      status: JSON.stringify([reported, empty]),
    };
  }

  function labsCardsChanged(before, after) {
    return after.cardCount > 0 && (before.firstCard !== after.firstCard || before.titles !== after.titles);
  }

  function labsOutcomeChanged(before, after) {
    return labsCardsChanged(before, after) || (after.confirmed && before.status !== after.status);
  }

  function labsCapture(search) {
    const questions = labsQuestions();
    const results = labsResults();
    if (!results.ready) return null;
    if (labsSubmission && Date.now() > labsSubmission.expires && !labsEntry) labsSubmission = undefined;
    let first = clean(questions[0]);
    if (labsSubmission?.before && first && first !== clean(labsSubmission.query)) {
      // A new omnibox submission can briefly leave the previous results visible.
      if (!labsEntry) return null;
      labsSubmission = undefined;
    }
    if (labsSubmission?.before && !labsEntry && !labsOutcomeChanged(labsSubmission.before, results)) return null;
    if (labsSubmission && labsEntry?.questionVisible && !first) return null;
    const questionVisible = Boolean(first);
    if (labsSubmission) {
      first ||= clean(labsSubmission.query);
      questions[0] = labsSubmission.query;
    }
    if (!first) return null;

    const previous = labsEntry;
    const sameQuestion = previous?.first === first;
    if (previous && !sameQuestion && !labsOutcomeChanged(previous.results, results)) return null;
    if (!search.queryId && sameQuestion && previous.sessionId && !previous.localId) return null;
    const localId = (sameQuestion && previous.localId) || labsSubmission?.id || (search.queryId ? null : crypto.randomUUID());
    const before = labsSubmission?.before || (sameQuestion ? previous.before : previous?.results);
    const cardCount = !before || labsCardsChanged(before, results) ? results.cardCount : 0;
    const count = cardCount || (results.empty ? 0 : null);
    labsEntry = { first, localId, results, before, questionVisible, sessionId: search.queryId || (sameQuestion && previous.sessionId) };
    return { text: labsText(questions), count, localId, originalQuery: labsSubmission?.query };
  }

  function queryText(search, params) {
    const typed = ["q", "as_q", "as_epq", "as_oq"].map(name => params.get(name)).find(Boolean) ?? "";
    if (search.site === "labs") return labsText() || clean(typed);
    if (typed) return clean(typed);
    const box = document.querySelector("#gs_hdr_tsi, input[name='q']");
    return clean(box?.value);
  }

  function resultCount(search) {
    if (search.site === "labs") {
      // Labs streams its cards; the rendered cards are the only available total.
      return document.querySelectorAll(".gs_ri").length || null;
    }
    const summary = clean(document.querySelector("#gs_ab_md")?.textContent);
    const counted = summary.match(/(\d[\d,]*)\s*(?:条|results?)/i);
    if (counted) return Number(counted[1].replace(/,/g, ""));
    const body = clean(document.querySelector("#gs_res_ccl, #gs_bdy")?.textContent).slice(0, 800);
    if (/did not match any articles|找不到和您查询|没有找到|未找到符合/i.test(body)) return 0;
    return null;
  }

  function filters(params) {
    const labels = [];
    const from = Number(params.get("as_ylo")) || null;
    const to = Number(params.get("as_yhi")) || null;
    if (from && to) labels.push(from + "–" + to + " 年");
    else if (from) labels.push(from + " 年以后");
    else if (to) labels.push("截至 " + to + " 年");
    if (params.get("as_occt") === "title") labels.push("仅标题");
    if (params.get("as_rr") === "1") labels.push("仅评论性文章");
    if (params.get("as_vis") === "1") labels.push("含引用");
    const language = params.getAll("lr").join("|").match(/lang_[A-Za-z-]+/g)?.map(code => languages[code]).filter(Boolean) ?? [];
    if (language.length) labels.push("语言：" + [...new Set(language)].slice(0, 3).join(" / "));
    const sort = params.get("scisbd") === "1" ? "按日期排序" : "";
    if (sort) labels.push(sort);
    return { labels, from, to, sort };
  }

  function snapshot(search, labs) {
    const params = new URL(location.href).searchParams;
    const count = labs ? labs.count : resultCount(search);
    const text = labs ? labs.text : queryText(search, params);
    if ((!labs || count !== null) && (!Number.isSafeInteger(count) || count < 0) || !text) return null;
    const { labels, from, to, sort } = filters(params);
    const url = new URL(location.href);
    url.searchParams.delete("sgst");
    url.searchParams.delete("ntpr");
    if (labs) url.hash = "";
    return {
      site: search.site,
      database: CCSearchHistory.sites[search.site].label,
      query: null,
      queryId: search.queryId,
      queryText: text,
      filters: [],
      filterLabels: labels,
      scope: { timespan: { start: from ?? "", end: to ?? "" }, sort: sort || "relevance" },
      sets: [],
      resultCount: count,
      url: url.toString(),
    };
  }

  if (globalThis.CCMirrorPage) {
    globalThis.CCScholarMirrorSnapshot = site => {
      const search = { site };
      const params = new URL(location.href).searchParams;
      const text = (site === "scholar" ? clean(document.querySelector("#gs_hdr_tsi, #gs_hdr_frm input[name=q]")?.value) : "")
        || queryText(search, params);
      const labels = filters(params).labels;
      for (const active of document.querySelectorAll("#gs_bdy_sb .gs_sel, #gs_bdy_sb [aria-current=true]")) {
        const label = clean(active.textContent);
        if (label) labels.push(label);
      }
      return { queryText: text, resultCount: resultCount(search), filterLabels: labels, queryCapture: "as-typed" };
    };
    return;
  }

  if (site === "labs") {
    globalThis.CCScholarLabsSubmitted = (id, query) => {
      labsEntry = undefined;
      labsSubmission = { id, query, before: labsResults(), expires: Date.now() + 180000 };
      schedule();
      return () => {
        const current = resolve();
        return labsSubmission?.id === id && current && Boolean(labsCapture(current));
      };
    };
    if (initial?.queryId) {
      labsResultContext = chrome.runtime.sendMessage({ type: "labs-quick-search-result" }).then(result => {
        if (!result?.query || resolve()?.queryId !== initial.queryId || labsSubmission) return;
        labsSubmission = { id: result.token, query: result.query, expires: Date.now() + 180000 };
        schedule();
      }).catch(() => {});
    }
  }

  async function save(mode) {
    if (mode === "auto" && !autoSaveEnabled) return { ok: true, skipped: true };
    if (labsResultContext) {
      await labsResultContext;
      if (mode === "auto" && !autoSaveEnabled) return { ok: true, skipped: true };
    }
    const search = resolve();
    if (!search) return { ok: false, reason: "not-ready" };
    const labs = search.site === "labs" ? labsCapture(search) : null;
    if (search.site === "labs" && !labs) return { ok: false, reason: "not-ready" };
    const data = snapshot(search, labs);
    if (!data) return { ok: false, reason: "not-ready" };
    const current = JSON.stringify([data, labs?.localId]);
    if (mode === "auto" && current === signature) return { ok: true };
    if (!chrome.runtime?.id) return { ok: false, reason: "not-ready" };
    try {
      const response = await chrome.runtime.sendMessage({
        type: "save-search", mode, data, pageUrl: location.href,
        ...(labs?.localId ? { labsLocalId: labs.localId } : {}),
        ...(labs?.originalQuery ? { labsOriginalQuery: labs.originalQuery } : {}),
      });
      if (response?.ok) signature = current;
      return response ?? { ok: false, reason: "storage" };
    } catch {
      return { ok: false, reason: "storage" };
    }
  }

  function schedule() {
    if (!autoSaveEnabled) return;
    clearTimeout(timer);
    timer = setTimeout(() => void save("auto"), 700);
  }

  // The Labs page rewrites its own URL, which fires no navigation event here.
  function watchHref() {
    if (!autoSaveEnabled || location.href === lastHref) return;
    lastHref = location.href;
    signature = undefined;
    schedule();
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type !== "save-current-search") return false;
    void save("manual").then(reply);
    return true;
  });

  void CCSearchHistory.observeAutoSave([site], (_site, enabled) => {
    autoSaveEnabled = enabled;
    signature = undefined;
    lastHref = location.href;
    if (enabled) schedule();
    else clearTimeout(timer);
  }).catch(() => {});

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true, subtree: true, ...(site === "labs" ? { characterData: true } : {}),
  });
  setInterval(watchHref, 1000);
  window.addEventListener("popstate", schedule);
})();
