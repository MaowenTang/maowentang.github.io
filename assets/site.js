(() => {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const initialURL = new URL(location.href);
  const initialEntry = history.state?.siteNavigation;
  const visitType = performance.getEntriesByType("navigation")[0]?.type;
  const initialScroll = ["reload", "back_forward"].includes(visitType) ? initialEntry?.scroll : null;
  const storage = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* Storage is optional. */ } },
  };
  const animations = new Set();
  const positions = new Map();
  const archiveStates = new Map();
  let controller;
  let navigation = 0;
  let renderedURL = new URL(location.href);
  let currentKey;
  let tocLinks = [];
  let pageSections = [];
  let scrollFrame = 0;
  let scrollSaveTimer = 0;
  let lastScrollSave = -Infinity;
  let selectReadingMode;
  let archiveUI;

  function syncSidebarTags(filters = archiveUI?.getState()) {
    let selected = false;
    document.querySelectorAll('.sidebar-tag').forEach((link) => {
      const active = document.body.dataset.finderPane === "documents" && Boolean(filters)
        && (link.hasAttribute('data-sidebar-untagged') ? filters.untagged
          : !filters.untagged && filters.tag === link.dataset.sidebarTag);
      link.toggleAttribute('data-active', active);
      if (active) { link.setAttribute('aria-current', 'page'); selected = true; }
      else link.removeAttribute('aria-current');
    });
    if (selected) document.querySelector('.nav a[href="/#archive"]')?.removeAttribute('aria-current');
  }

  function syncFinderView(url = new URL(location.href)) {
    const about = document.querySelector(".home-about");
    const archive = document.querySelector(".archive-section");
    const isAbout = Boolean(about && (url.hash === "#about" || (!url.hash && url.pathname === "/about/")));
    if (about) about.hidden = !isAbout;
    if (archive) archive.hidden = isAbout;
    document.body.dataset.finderPane = isAbout ? "about" : archive ? "documents" : "article";
    const label = isAbout ? "About Me" : "Documents";
    document.querySelectorAll("[data-finder-title], [data-finder-path]").forEach((item) => { item.textContent = label; });
    document.querySelector(".profile-shortcut")?.toggleAttribute("data-active", isAbout);
    const profile = document.querySelector(".profile-shortcut");
    if (isAbout) profile?.setAttribute("aria-current", "page");
    else profile?.removeAttribute("aria-current");
    document.querySelectorAll('.nav a[href="/#archive"]').forEach((link) => {
      if (isAbout) link.removeAttribute("aria-current");
      else link.setAttribute("aria-current", "page");
    });
    syncSidebarTags();
  }

  const entryKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const stateWith = (key, scroll) => ({ ...history.state, siteNavigation: { key, scroll } });
  const desktopWindow = matchMedia('(min-width: 701px)');
  const scrollSurface = () => desktopWindow.matches ? document.getElementById('content') : window;
  const scrollPosition = () => {
    const surface = scrollSurface();
    return surface === window ? { x: scrollX, y: scrollY } : { x: surface.scrollLeft, y: surface.scrollTop };
  };
  const scrollViewport = () => {
    const surface = scrollSurface();
    return surface === window ? { top: 0, bottom: innerHeight, height: innerHeight } : surface.getBoundingClientRect();
  };
  function scrollToTarget(target, behavior = 'instant') {
    const surface = scrollSurface();
    if (surface === window) target.scrollIntoView({ behavior, block: 'start' });
    else {
      const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
      surface.scrollTo({ top: target === surface ? 0 : surface.scrollTop + target.getBoundingClientRect().top - surface.getBoundingClientRect().top - margin, behavior });
    }
  }
  function onContentScroll() {
    persistScroll();
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateTOC);
  }
  const samePage = (a, b) => a.pathname === b.pathname && a.search === b.search;
  const hashTarget = (hash) => {
    if (!hash || hash === "#") return null;
    try { return document.getElementById(decodeURIComponent(hash.slice(1))); } catch { return null; }
  };

  function saveScroll() {
    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = 0;
    const scroll = scrollPosition();
    positions.set(currentKey, scroll);
    const filters = archiveUI?.getState();
    if (filters && currentKey) archiveStates.set(currentKey, filters);
    if (currentKey && history.state?.siteNavigation?.key === currentKey) {
      const saved = history.state.siteNavigation.scroll;
      const filtersChanged = filters && JSON.stringify(filters) !== JSON.stringify(history.state.archiveFilters);
      if (saved?.x !== scroll.x || saved?.y !== scroll.y || filtersChanged) {
        const nextState = stateWith(currentKey, scroll);
        if (filters) nextState.archiveFilters = filters;
        history.replaceState(nextState, "");
        lastScrollSave = performance.now();
      }
    }
  }

  function persistScroll() {
    positions.set(currentKey, scrollPosition());
    if (scrollSaveTimer) return;
    const remaining = 500 - (performance.now() - lastScrollSave);
    if (remaining <= 0) saveScroll();
    else scrollSaveTimer = setTimeout(saveScroll, remaining);
  }

  function animate(element, frames, options, group) {
    if (reducedMotion.matches || !element.animate) return Promise.resolve();
    const animation = element.animate(frames, options);
    animations.add(animation);
    group?.add(animation);
    return animation.finished.catch(() => {}).finally(() => {
      animations.delete(animation);
      group?.delete(animation);
      animation.cancel();
    });
  }

  function stopNavigation() {
    controller?.abort();
    controller = null;
    animations.forEach((animation) => animation.cancel());
    animations.clear();
    document.getElementById("content")?.removeAttribute("aria-busy");
    return ++navigation;
  }

  function updateSectionNavigation() {
    const sections = pageSections.filter((section) => section.getClientRects().length);
    if (!sections.length) return;
    const viewport = scrollViewport();
    const threshold = viewport.top + Math.min(300, Math.max(160, viewport.height * 0.35));
    let active = sections[0];
    sections.forEach((section) => {
      if (section.getBoundingClientRect().top <= threshold) active = section;
    });
    const last = sections[sections.length - 1];
    const lastBounds = last.getBoundingClientRect();
    const surface = scrollSurface();
    const scroll = scrollPosition();
    const contentHeight = surface === window ? document.documentElement.scrollHeight : surface.scrollHeight;
    const atBottom = scroll.y > 1 && scroll.y + viewport.height >= contentHeight - 2;
    if (atBottom && lastBounds.top < viewport.bottom && lastBounds.bottom > viewport.top) active = last;
    document.querySelectorAll(".nav a").forEach((link) => {
      if (hashTarget(link.hash) === active) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    syncSidebarTags();
  }

  function updateTOC() {
    scrollFrame = 0;
    const visible = tocLinks.filter(({ link, target }) => link.getClientRects().length && target?.getClientRects().length);
    let active = visible[0];
    visible.forEach((item) => {
      if (item.target.getBoundingClientRect().top <= (desktopWindow.matches ? scrollViewport().top + 40 : 140)) active = item;
    });
    tocLinks.forEach(({ link }) => {
      if (link === active?.link) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    updateSectionNavigation();
  }

  function normalizeArchiveQuery(value) {
    return String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
  }

  function matchesArchiveEntry(entry, filters, tokens) {
    return (!filters.year || entry.year === filters.year)
      && (filters.untagged ? entry.tags.length === 0 : !filters.tag || entry.tags.includes(filters.tag))
      && tokens.every((token) => entry.search.includes(token));
  }

  function initializeArchive() {
    archiveUI = null;
    const archive = document.getElementById("archive");
    const controls = archive?.querySelector("[data-archive-controls]");
    const search = controls?.querySelector("[data-archive-search]");
    const year = controls?.querySelector("[data-archive-year]");
    if (!controls || !search || !year) return;
    const tagButtons = [...controls.querySelectorAll("[data-archive-filter], [data-archive-untagged]")];
    tagButtons.forEach((button) => {
      const sidebar = [...document.querySelectorAll('.sidebar-tag')].find((link) =>
        button.hasAttribute('data-archive-untagged') ? link.hasAttribute('data-sidebar-untagged')
          : link.dataset.sidebarTag === button.dataset.archiveFilter);
      if (sidebar) button.dataset.tagColor = sidebar.dataset.tagColor;
    });
    const reset = controls.querySelector("[data-archive-reset]");
    const result = archive.querySelector("[data-archive-result]");
    const empty = archive.querySelector("[data-archive-empty]");
    const rows = [...archive.querySelectorAll("[data-archive-entry]")].map((element) => {
      let tags;
      try { tags = JSON.parse(element.dataset.tags || "[]"); } catch { tags = []; }
      return { element, year: element.dataset.year, tags: Array.isArray(tags) ? tags : [], search: normalizeArchiveQuery(element.dataset.search) };
    });
    const groupSelector = "[data-archive-year-group], [data-archive-month-group]";
    const groups = [...archive.querySelectorAll(groupSelector)].map((element) => ({
      element,
      rows: [...element.querySelectorAll("[data-archive-entry]")],
      counts: [...element.querySelectorAll("[data-archive-group-count]")].filter((count) => count.closest(groupSelector) === element),
    }));
    let filters = { query: "", year: "", tag: "", untagged: false };

    function apply(interactive = false) {
      const before = controls.getBoundingClientRect();
      const viewport = scrollViewport();
      const wasVisible = before.top < viewport.bottom && before.bottom > viewport.top;
      const query = normalizeArchiveQuery(filters.query);
      const tokens = query ? query.split(" ") : [];
      let count = 0;
      rows.forEach((row) => {
        row.element.hidden = !matchesArchiveEntry(row, filters, tokens);
        if (!row.element.hidden) count += 1;
      });
      groups.forEach((group) => {
        const visible = group.rows.filter((row) => !row.hidden).length;
        group.element.hidden = visible === 0;
        group.counts.forEach((label) => { label.textContent = String(visible); });
      });
      tagButtons.forEach((button) => {
        const selected = button.hasAttribute("data-archive-untagged")
          ? filters.untagged : !filters.untagged && button.dataset.archiveFilter === filters.tag;
        button.setAttribute("aria-pressed", String(selected));
      });
      tagButtons.forEach((button) => {
        const untagged = button.hasAttribute("data-archive-untagged");
        const matching = rows.filter((row) => matchesArchiveEntry(row, {
          ...filters, tag: button.dataset.archiveFilter || "", untagged,
        }, tokens));
        const count = button.querySelector("[data-archive-filter-count]");
        if (count) count.textContent = matching.length;
      });
      const active = Boolean(query || filters.year || filters.tag || filters.untagged);
      if (reset) reset.hidden = !active;
      if (result) result.textContent = active ? `${count} of ${rows.length} posts` : `${count} ${count === 1 ? "post" : "posts"}`;
      if (empty) empty.hidden = count > 0 || rows.length === 0;
      updateTOC();
      syncSidebarTags(filters);
      if (interactive) {
        if (currentKey) archiveStates.set(currentKey, { ...filters });
        persistScroll();
        if (wasVisible) requestAnimationFrame(() => {
          if (!controls.isConnected) return;
          const top = controls.getBoundingClientRect().top;
          if (top >= viewport.bottom - 40 && top > before.top + 24) {
            scrollSurface().scrollBy({ top: Math.min(top - viewport.top - 40, viewport.height * 0.75), behavior: "instant" });
          }
        });
      }
    }

    function restore(saved) {
      const allowedYears = [...year.options].map((option) => option.value);
      const allowedTags = tagButtons.filter((button) => button.hasAttribute("data-archive-filter")).map((button) => button.dataset.archiveFilter);
      const untagged = saved?.untagged === true && tagButtons.some((button) => button.hasAttribute("data-archive-untagged"));
      filters = {
        query: typeof saved?.query === "string" ? saved.query : "",
        year: allowedYears.includes(saved?.year) ? saved.year : "",
        tag: !untagged && allowedTags.includes(saved?.tag) ? saved.tag : "",
        untagged,
      };
      search.value = filters.query;
      year.value = filters.year;
      apply();
    }

    search.addEventListener("input", () => { filters.query = search.value; apply(true); });
    search.addEventListener("blur", saveScroll);
    year.addEventListener("change", () => { filters.year = year.value; apply(true); saveScroll(); });
    controls.addEventListener("click", (event) => {
      const button = event.target.closest?.("[data-archive-filter], [data-archive-untagged], [data-archive-reset]");
      if (!button || !controls.contains(button)) return;
      event.preventDefault();
      if (button.hasAttribute("data-archive-reset")) {
        restore();
        search.focus({ preventScroll: true });
      } else {
        const closing = button.getAttribute("aria-pressed") === "true";
        filters.untagged = !closing && button.hasAttribute("data-archive-untagged");
        filters.tag = closing || filters.untagged ? "" : button.dataset.archiveFilter;
        apply(true);
      }
      saveScroll();
    });
    controls.addEventListener("submit", (event) => { event.preventDefault(); saveScroll(); });
    archive.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (!filters.tag && !filters.untagged) return;
      event.preventDefault();
      filters.tag = "";
      filters.untagged = false;
      apply(true);
      search.focus({ preventScroll: true });
      saveScroll();
    });
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); saveScroll(); }
    });
    archiveUI = { getState: () => ({ ...filters }), restore };
    controls.hidden = false;
    const params = new URL(location.href).searchParams;
    const linkedFilters = params.has('tag') || params.has('untagged')
      ? { tag: params.get('tag') || '', untagged: params.get('untagged') === '1' } : null;
    restore(archiveStates.get(currentKey) || history.state?.archiveFilters || linkedFilters);
  }

  function initializeContent() {
    const main = document.getElementById('content');
    main?.addEventListener('scroll', onContentScroll, { passive: true });
    main?.addEventListener('scrollend', persistScroll);
    syncFinderView();
    pageSections = [...document.querySelectorAll("[data-page-section][id]")];
    initializeArchive();
    const tabs = [...document.querySelectorAll("[data-reading-mode]")];
    const panels = [...document.querySelectorAll("[data-reading-panel]")];
    const panelAnimations = new Set();
    let activeMode;
    const setMode = (mode, withMotion = false) => {
      const changed = activeMode !== mode;
      activeMode = mode;
      panelAnimations.forEach((animation) => animation.cancel());
      panelAnimations.clear();
      tabs.forEach((tab) => {
        const selected = tab.dataset.readingMode === mode;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
      });
      panels.forEach((panel) => { panel.hidden = panel.dataset.readingPanel !== mode; });
      document.querySelectorAll("[data-reading-toc]").forEach((toc) => {
        toc.hidden = toc.dataset.readingToc !== mode;
      });
      const active = tabs.find((tab) => tab.dataset.readingMode === mode);
      const time = document.querySelector(".reading-time");
      if (active && time) time.textContent = `${active.dataset.readingMinutes} min read`;
      storage.set("readingMode", mode);
      updateTOC();
      const panel = panels.find((item) => item.dataset.readingPanel === mode);
      if (changed && withMotion && panel) {
        void animate(panel, [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }], {
          duration: 200, easing: "ease-out",
        }, panelAnimations);
      }
    };
    selectReadingMode = setMode;
    tabs.forEach((tab, index) => {
      const panel = panels.find((item) => item.dataset.readingPanel === tab.dataset.readingMode);
      if (!panel) return;
      tab.id ||= `reading-tab-${index}`;
      panel.id ||= `reading-panel-${index}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.tabIndex = 0;
      tab.addEventListener("click", () => setMode(tab.dataset.readingMode, true));
      tab.addEventListener("keydown", (event) => {
        let next;
        if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
        if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = tabs.length - 1;
        if (next === undefined) return;
        event.preventDefault();
        setMode(tabs[next].dataset.readingMode, true);
        tabs[next].focus();
      });
    });
    tocLinks = [...document.querySelectorAll('.toc a[href^="#"]')].map((link) => ({
      link, target: hashTarget(link.hash),
    }));
    if (tabs.length) {
      const targetPanel = hashTarget(location.hash)?.closest("[data-reading-panel]");
      const preferred = targetPanel?.dataset.readingPanel || storage.get("readingMode");
      setMode(tabs.some((tab) => tab.dataset.readingMode === preferred) ? preferred : tabs[0].dataset.readingMode);
    }
    updateTOC();
    requestAnimationFrame(updateTOC);
  }

  function updatePageDetails(nextDocument) {
    document.title = nextDocument.title;
    document.documentElement.lang = nextDocument.documentElement.lang || "en";
    const metadata = 'meta[name="description"], meta[property^="og:"], link[rel="canonical"]';
    document.head.querySelectorAll(metadata).forEach((element) => element.remove());
    nextDocument.head.querySelectorAll(metadata).forEach((element) => document.head.append(element.cloneNode(true)));
    const nextLinks = [...nextDocument.querySelectorAll(".nav a")];
    document.querySelectorAll(".nav a").forEach((link) => {
      const next = nextLinks.find((item) => item.getAttribute("href") === link.getAttribute("href"));
      const current = next?.getAttribute("aria-current");
      if (current) link.setAttribute("aria-current", current);
      else link.removeAttribute("aria-current");
    });
  }

  function revealHashTarget(url) {
    syncFinderView(url);
    const target = hashTarget(url.hash);
    const panel = target?.closest("[data-reading-panel]");
    if (panel?.hidden) selectReadingMode?.(panel.dataset.readingPanel);
    return target;
  }

  function restorePosition(url, position, focus) {
    const main = document.getElementById("content");
    if (focus) main?.focus({ preventScroll: true });
    const target = revealHashTarget(url);
    if (position) scrollSurface().scrollTo({ left: position.x, top: position.y, behavior: "instant" });
    else if (target) scrollToTarget(target);
    else scrollSurface().scrollTo({ left: 0, top: 0, behavior: "instant" });
    updateTOC();
  }

  function archiveFiltersForNavigation(url, hasArchive) {
    if (hasArchive && (url.searchParams.has('tag') || url.searchParams.has('untagged'))) {
      return { tag: url.searchParams.get('tag') || '', untagged: url.searchParams.get('untagged') === '1' };
    }
    const articleRoute = /^\/posts\/[^/]+\/?$/;
    if (archiveUI && articleRoute.test(url.pathname)) return archiveUI.getState();
    if (articleRoute.test(renderedURL.pathname) && hasArchive && (url.hash === "#archive" || url.pathname === "/archive/")) {
      return history.state?.archiveFilters;
    }
    return null;
  }

  async function navigate(url, { pop = false, state = null } = {}) {
    saveScroll();
    const request = stopNavigation();
    const saved = state?.siteNavigation;
    const position = pop ? positions.get(saved?.key) || saved?.scroll : null;
    if (pop && samePage(url, renderedURL)) {
      currentKey = saved?.key || entryKey();
      history.replaceState(stateWith(currentKey, position || scrollPosition()), "");
      renderedURL = url;
      archiveUI?.restore(archiveStates.get(currentKey) || state?.archiveFilters);
      restorePosition(url, position, false);
      return;
    }
    controller = new AbortController();
    const main = document.getElementById("content");
    main?.setAttribute("aria-busy", "true");
    try {
      const response = await fetch(url.href, { signal: controller.signal, headers: { Accept: "text/html" } });
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw new Error("Page unavailable");
      const finalURL = new URL(response.url);
      if (finalURL.origin !== location.origin) throw new Error("External redirect");
      finalURL.hash = url.hash;
      const nextDocument = new DOMParser().parseFromString(await response.text(), "text/html");
      const nextMain = nextDocument.getElementById("content");
      if (!main || !nextMain || !nextDocument.title) throw new Error("Unsupported page");
      if (request !== navigation) return;
      await animate(main, [{ opacity: 1, transform: "translateY(0)" }, { opacity: 0, transform: "translateY(-6px)" }], {
        duration: 140, easing: "ease-out", fill: "forwards",
      });
      if (request !== navigation) return;
      saveScroll();
      const carriedFilters = !pop && archiveFiltersForNavigation(finalURL, Boolean(nextDocument.getElementById("archive")));
      nextMain.tabIndex = -1;
      main.replaceWith(nextMain);
      updatePageDetails(nextDocument);
      currentKey = pop ? saved?.key || entryKey() : entryKey();
      const nextState = stateWith(currentKey, position || { x: 0, y: 0 });
      if (pop && archiveStates.has(currentKey)) nextState.archiveFilters = archiveStates.get(currentKey);
      else if (carriedFilters) nextState.archiveFilters = carriedFilters;
      else if (!pop) delete nextState.archiveFilters;
      if (pop) history.replaceState(nextState, "", finalURL.href);
      else history.pushState(nextState, "", finalURL.href);
      renderedURL = finalURL;
      initializeContent();
      restorePosition(finalURL, position, true);
      void animate(nextMain, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "translateY(0)" }], {
        duration: 400, easing: "cubic-bezier(.22, 1, .36, 1)",
      });
    } catch (error) {
      if (request !== navigation || error.name === "AbortError") return;
      if (pop) location.reload();
      else location.assign(url.href);
    } finally {
      if (request === navigation) {
        controller = null;
        document.getElementById("content")?.removeAttribute("aria-busy");
      }
    }
  }

  initializeContent();
  if (!window.fetch || !window.DOMParser || !history.pushState) return;
  currentKey = initialEntry?.key || entryKey();
  history.replaceState(stateWith(currentKey, initialScroll || scrollPosition()), "");
  history.scrollRestoration = "manual";
  if (initialScroll || initialURL.hash) {
    const restoreInitialPosition = () => requestAnimationFrame(() => {
      if (navigation || location.href !== initialURL.href) return;
      restorePosition(initialURL, initialScroll, false);
      saveScroll();
    });
    if (document.readyState === "complete") restoreInitialPosition();
    else window.addEventListener("load", restoreInitialPosition, { once: true });
  }

  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.hasAttribute("download") || (link.target && link.target !== "_self") || link.relList.contains("external")) return;
    const url = new URL(link.href, location.href);
    if (link.matches('.sidebar-tag')) {
      url.pathname = '/';
      url.search = '';
      url.hash = '#archive';
      if (link.hasAttribute('data-sidebar-untagged')) url.searchParams.set('untagged', '1');
      else url.searchParams.set('tag', link.dataset.sidebarTag);
    }
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return;
    const segment = url.pathname.split("/").pop();
    if (segment.includes(".") && !/\.html?$/i.test(segment)) return;
    if (samePage(url, renderedURL) && url.href.includes("#")) {
      event.preventDefault();
      saveScroll();
      stopNavigation();
      if (url.href !== location.href) {
        currentKey = entryKey();
        history.pushState(stateWith(currentKey, scrollPosition()), "", url.href);
      }
      renderedURL = url;
      const target = revealHashTarget(url);
      if (link.matches('.sidebar-tag')) {
        archiveUI?.restore({ tag: link.dataset.sidebarTag || '', untagged: link.hasAttribute('data-sidebar-untagged') });
        saveScroll();
      }
      const behavior = reducedMotion.matches ? "instant" : "smooth";
      if (target) {
        if (!target.hasAttribute("tabindex")) {
          target.tabIndex = -1;
          target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
        }
        target.focus({ preventScroll: true });
        scrollToTarget(target, behavior);
      } else if (!url.hash) scrollSurface().scrollTo({ left: 0, top: 0, behavior });
      return;
    }
    event.preventDefault();
    void navigate(url);
  });
  window.addEventListener("popstate", (event) => { void navigate(new URL(location.href), { pop: true, state: event.state }); });
  window.addEventListener("hashchange", () => {
    if (controller || location.href === renderedURL.href) return;
    currentKey = entryKey();
    renderedURL = new URL(location.href);
    syncFinderView(renderedURL);
    history.replaceState(stateWith(currentKey, scrollPosition()), "");
    updateTOC();
  });
  window.addEventListener("pagehide", saveScroll);
  window.addEventListener("scroll", onContentScroll, { passive: true });
  window.addEventListener("scrollend", persistScroll);
  window.addEventListener("resize", () => {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateTOC);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveScroll();
  });
  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches) animations.forEach((animation) => animation.cancel());
  });

  if (!location.hash && !initialScroll?.y) {
    [...document.querySelectorAll(".intro, .section-heading, .post-card, .page-head, .profile-about, .article-header, .archive-row")]
      .filter((element) => element.getBoundingClientRect().top < innerHeight)
      .slice(0, 8)
      .forEach((element, index) => {
        void animate(element, [{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "translateY(0)" }], {
          duration: 480, delay: index * 45, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "backwards",
        });
      });
  }
})();
