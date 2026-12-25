"use strict";

function normalizeJournalPeriod(kind, value) {
  const text = String(value ?? "").normalize("NFKC").trim();
  const match = /^((?:19|20)[0-9]{2})(?:\s*年)?(?:\s*[-–—~至到]\s*((?:19|20)[0-9]{2})(?:\s*年)?)?$/.exec(text);
  if (!match) return "";
  const [, start, end] = match;
  if (!end) return start;
  if ((kind !== "core" && kind !== "custom") || end < start) return "";
  return start === end ? start : start + "–" + end;
}

function clearJournalPeriodError(event) {
  event.currentTarget.removeAttribute("aria-invalid");
}

function configureJournalPeriod(input, label, kind, value = "", suffix = "") {
  const acceptsRange = kind === "core" || kind === "custom";
  label.textContent = (acceptsRange ? "数据年份或范围" : "数据年份") + suffix;
  input.inputMode = acceptsRange ? "text" : "numeric";
  input.placeholder = acceptsRange ? "例如 2025 或 2025–2026" : "例如 2025";
  input.value = normalizeJournalPeriod(kind, value);
  input.setAttribute("aria-required", "true");
  input.removeAttribute("aria-invalid");
  input.addEventListener("input", clearJournalPeriodError);
}

function requireJournalPeriod(input, kind) {
  const period = normalizeJournalPeriod(kind, input.value);
  if (!period) {
    input.setAttribute("aria-invalid", "true");
    input.focus();
    throw new Error(kind === "core" || kind === "custom"
      ? "请输入有效年份或从早到晚的年份范围，例如 2025 或 2025–2026。"
      : "请输入 1900–2099 的四位数据年份。");
  }
  input.value = period;
  return period;
}
