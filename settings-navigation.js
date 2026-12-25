(() => {
  const root = document.documentElement;
  const nav = document.getElementById("settings-nav");
  const trigger = document.querySelector(".settings-nav-trigger");
  const entries = Array.from(nav.querySelectorAll("a"), link => ({
    link,
    section: document.getElementById(link.hash.slice(1)),
  }));
  const compact = window.matchMedia("(max-width: 41rem)");
  const hashTarget = () => document.getElementById(location.hash.slice(1));
  let current = entries[0];
  let frame;
  let initialTarget = hashTarget();
  let anchorTarget = initialTarget;

  function updateNavMode() {
    nav.toggleAttribute("popover", compact.matches);
  }

  function setCurrent(next) {
    if (current === next) return;
    current.link.removeAttribute("aria-current");
    next.link.setAttribute("aria-current", "location");
    trigger.textContent = next.link.textContent;
    current = next;
  }

  function updateCurrent() {
    frame = undefined;
    const scrollTop = window.scrollY;
    const viewportHeight = root.clientHeight;
    const scrollLimit = root.scrollHeight - viewportHeight;

    if (anchorTarget) {
      const margin = parseFloat(getComputedStyle(anchorTarget).scrollMarginBlockStart);
      const anchorTop = scrollTop + anchorTarget.getBoundingClientRect().top - margin;
      const landing = Math.min(scrollLimit, Math.max(0, anchorTop));
      const entry = entries.find(({ section }) => section.contains(anchorTarget));
      // Honor an explicit destination, including links clamped near the bottom.
      if (entry && Math.abs(scrollTop - landing) <= 2) {
        setCurrent(entry);
        return;
      }
      anchorTarget = null;
    }

    if (scrollLimit > 2 && scrollTop >= scrollLimit - 2) {
      setCurrent(entries.at(-1));
      return;
    }

    const sectionOffset = parseFloat(getComputedStyle(entries[0].section).scrollMarginBlockStart);
    // The reading area starts below the sticky header in the compact layout.
    const readingLine = sectionOffset + Math.min(120, Math.max(0, viewportHeight - sectionOffset) / 5);
    const next = entries.findLast(({ section }) => section.getBoundingClientRect().top <= readingLine);
    setCurrent(next ?? entries[0]);
  }

  function scheduleUpdate() {
    frame ??= requestAnimationFrame(updateCurrent);
  }

  function updateLayout() {
    // Storage-backed lists can grow after Chrome first positions a direct link.
    if (initialTarget) {
      anchorTarget = initialTarget;
      initialTarget.scrollIntoView({ block: "start" });
    }
    scheduleUpdate();
  }

  function stopTrackingInitialLink() {
    initialTarget = null;
  }

  compact.addEventListener("change", updateNavMode);
  updateNavMode();
  nav.addEventListener("click", event => {
    const link = event.target.closest("a");
    if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const entry = entries.find(item => item.link === link);
    anchorTarget = entry.section;
    setCurrent(entry);
    if (nav.matches(":popover-open")) nav.hidePopover();
    scheduleUpdate();
  });

  for (const type of ["pointerdown", "keydown", "wheel"]) {
    window.addEventListener(type, stopTrackingInitialLink, { passive: true, once: true });
  }
  const observer = new ResizeObserver(updateLayout);
  observer.observe(document.querySelector(".settings-content"));
  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("hashchange", () => {
    stopTrackingInitialLink();
    anchorTarget = hashTarget();
    scheduleUpdate();
  });
  window.addEventListener("resize", updateLayout);
  scheduleUpdate();
})();
