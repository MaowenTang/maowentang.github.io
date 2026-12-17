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
  const actions = document.querySelector('.toolbar-actions');
  const countLabel = document.querySelector('[data-document-count]');
  const frame = document.querySelector('.finder-window');
  const launcher = document.querySelector('.restore-window');
  const historyKeys = [];
  const historyButtons = document.querySelectorAll('[data-history]');
  function syncHistory() {
    const index = historyKeys.indexOf(currentKey);
    historyButtons[0].disabled = index <= 0;
    historyButtons[1].disabled = index < 0 || index === historyKeys.length - 1;
  }
  function pushPage(state, url) {
    const previous = historyKeys.indexOf(history.state?.siteNavigation?.key);
    historyKeys.splice(previous + 1, Infinity, currentKey);
    history.pushState(state, '', url);
    syncHistory();
  }
  document.querySelector('.history-tools').hidden = false;
  historyButtons.forEach(button => button.addEventListener('click', () => history.go(Number(button.dataset.history))));

  const expandButton = document.querySelector('[data-window="expand"]');
  function syncWindow() {
    const expanded = Boolean(document.fullscreenElement) || frame.classList.contains('maximized');
    expandButton.setAttribute('aria-pressed', String(expanded));
    expandButton.title = expanded ? 'Exit full screen' : 'Full screen';
    expandButton.setAttribute('aria-label', expandButton.title);
  }
  document.addEventListener('fullscreenchange', syncWindow);
  document.querySelector('.window-lights').addEventListener('click', async event => {
    const action = event.target.closest('button')?.dataset.window;
    if (!action) return;
    if (action === 'expand') {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (frame.classList.contains('maximized')) frame.classList.remove('maximized');
      else {
        try { await frame.requestFullscreen(); }
        catch { frame.classList.add('maximized'); }
      }
    } else {
      if (document.fullscreenElement) await document.exitFullscreen();
      frame.classList.remove('maximized');
      frame.hidden = true;
      launcher.hidden = false;
      launcher.classList.toggle('minimized', action === 'minimize');
      launcher.focus();
    }
    syncWindow();
  });
  function reopen() {
    frame.hidden = false;
    launcher.hidden = true;
    document.getElementById('content').focus({preventScroll:true});
    updateTOC();
  }
  launcher.addEventListener('click', reopen);
  document.addEventListener('click', event => {
    actions.querySelectorAll('details[open]').forEach(menu => {
      if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false;
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      const menu = actions.querySelector('details[open]');
      if (menu) {
        menu.open = false;
        menu.querySelector('summary').focus();
      } else if (frame.hidden) reopen();
      else { frame.classList.remove('maximized'); syncWindow(); }
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !actions.hidden) {
      const search = actions.querySelector('input');
      if (search) { event.preventDefault(); search.focus(); search.select(); }
    }
  });
  function showView(view) {
    const mode = view === 'grid' ? 'grid' : 'list';
    document.body.dataset.view = mode;
    actions.querySelectorAll('[data-view]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.view === mode));
    });
  }
  function filtersFrom(url) {
    return { tag:url.searchParams.get('tag') || '', untagged:url.searchParams.get('untagged') === '1',
      query:url.searchParams.get('q') || '', year:url.searchParams.get('year') || '' };
  }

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
    const isAbout = Boolean(about && (["#about", "#experience"].includes(url.hash) || (!url.hash && url.pathname === "/about/")));
    if (about) about.hidden = !isAbout;
    if (archive) archive.hidden = isAbout;
    document.body.dataset.finderPane = isAbout ? "about" : archive ? "documents" : "article";
    actions.hidden = isAbout;
    countLabel.hidden = isAbout || !archive;
    const label = isAbout ? "About Me" : archive ? "Documents" : document.querySelector(".article") ? "Reading" : "Documents";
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
    if (currentKey && history.state?.siteNavigation?.key === currentKey) {
      const saved = history.state.siteNavigation.scroll;
      if (saved?.x !== scroll.x || saved?.y !== scroll.y) {
        const nextState = stateWith(currentKey, scroll);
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
    const previous = document.querySelector('.toc [aria-current]');
    const visible = tocLinks.filter(({ link, target }) => link.getClientRects().length && target?.getClientRects().length);
    let active = visible[0];
    visible.forEach((item) => {
      if (item.target.getBoundingClientRect().top <= (desktopWindow.matches ? scrollViewport().top + 40 : 140)) active = item;
    });
    tocLinks.forEach(({ link }) => {
      if (link === active?.link) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    if (active && previous !== active.link) {
      const toc = active.link.closest('.toc');
      const bounds = toc.getBoundingClientRect();
      const row = active.link.getBoundingClientRect();
      if (row.top < bounds.top || row.bottom > bounds.bottom) {
        toc.scrollTop += row.top - bounds.top - (bounds.height - row.height) / 2;
      }
    }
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
    actions.append(controls);
    const tagColors = new Map([...document.querySelectorAll('.sidebar-tag')].map(link => [link.pathname, link.dataset.tagColor]));
    archive.querySelectorAll('.archive-entry .tag').forEach(link => {
      link.dataset.tagColor = tagColors.get(link.pathname) || 'gray';
    });
    showView(storage.get('documentsView'));
    const reset = archive.querySelector("[data-archive-reset]");
    const menu = controls.querySelector('details');
    controls.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
      showView(button.dataset.view);
      storage.set('documentsView', button.dataset.view);
    }));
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
      reset.parentElement.hidden = !active;
      const topic = tagButtons.find(button => button.getAttribute('aria-pressed') === 'true');
      const summary = [filters.tag || filters.untagged ? topic?.firstChild.textContent.trim() : '', filters.year,
        query ? '“' + filters.query.trim() + '”' : ''].filter(Boolean);
      result.textContent = [...summary, count + (count === 1 ? ' article' : ' articles')].join(' · ');
      countLabel.textContent = count + (count === 1 ? ' item' : ' items');
      menu.classList.toggle('active', summary.length > 0);
      if (empty) {
        empty.hidden = count > 0 || rows.length === 0;
        empty.textContent = filters.tag && !query && !filters.year && !count
          ? "No articles here yet." : "No posts match. Try another tag or search term.";
      }
      updateTOC();
      syncSidebarTags(filters);
      if (interactive) {
        const url = new URL(location.href);
        for (const [name, value] of Object.entries({ q:filters.query, year:filters.year, tag:filters.tag, untagged:filters.untagged ? '1' : '' })) {
          if (value) url.searchParams.set(name, value);
          else url.searchParams.delete(name);
        }
        renderedURL = url;
        history.replaceState(history.state, '', url.href);
        scrollSurface().scrollTo({ top:0, behavior:'instant' });
        persistScroll();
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
    year.addEventListener("change", () => {
      filters.year = year.value;
      apply(true);
      menu.open = false;
      menu.querySelector('summary').focus();
    });
    reset.addEventListener('click', () => {
      restore();
      apply(true);
      menu.querySelector('summary').focus({ preventScroll: true });
    });
    tagButtons.forEach(button => button.addEventListener('click', () => {
      const closing = button.getAttribute('aria-pressed') === 'true';
      filters.untagged = !closing && button.hasAttribute('data-archive-untagged');
      filters.tag = closing || filters.untagged ? '' : button.dataset.archiveFilter;
      apply(true);
      menu.open = false;
      menu.querySelector('summary').focus();
    }));
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (!desktopWindow.matches) search.blur();
        saveScroll();
      }
    });
    archiveUI = { getState: () => ({ ...filters }), restore };
    controls.hidden = false;
    restore(filtersFrom(new URL(location.href)));
  }

  function initializeContent() {
    actions.replaceChildren();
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
      populateOutline();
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
    function populateOutline() {
      if (!tocLinks.length) return;
      const menu = document.createElement('details');
      menu.className = 'outline-menu';
      const summary = document.createElement('summary');
      summary.textContent = 'Contents';
      const links = document.createElement('div');
      links.className = 'filter-panel';
      tocLinks.filter(item => !item.link.closest('[hidden]')).forEach(item => links.append(item.link.cloneNode(true)));
      menu.append(summary, links);
      actions.replaceChildren(menu);
    }
    populateOutline();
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

  async function navigate(url, { pop = false, state = null } = {}) {
    saveScroll();
    const request = stopNavigation();
    const saved = state?.siteNavigation;
    const position = pop ? positions.get(saved?.key) || saved?.scroll : null;
    if (pop && samePage(url, renderedURL)) {
      currentKey = saved?.key || entryKey();
      history.replaceState(stateWith(currentKey, position || scrollPosition()), "");
      renderedURL = url;
      archiveUI?.restore(filtersFrom(url));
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

      nextMain.tabIndex = -1;
      main.replaceWith(nextMain);
      updatePageDetails(nextDocument);
      currentKey = pop ? saved?.key || entryKey() : entryKey();
      const nextState = stateWith(currentKey, position || { x: 0, y: 0 });
      if (pop) history.replaceState(nextState, "", finalURL.href);
      else pushPage(nextState, finalURL.href);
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
  historyKeys.push(currentKey);
  syncHistory();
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
    if (link.matches('.sidebar-tag, .archive-entry .tag')) {
      const sidebar = link.matches('.sidebar-tag') ? link :
        [...document.querySelectorAll('.sidebar-tag')].find(item => item.pathname === link.pathname);
      if (!sidebar) return;
      url.pathname = '/';
      url.search = '';
      url.hash = '#archive';
      const existing = document.body.dataset.finderPane === 'documents' && archiveUI?.getState();
      if (existing?.query) url.searchParams.set('q', existing.query);
      if (existing?.year) url.searchParams.set('year', existing.year);
      if (sidebar.hasAttribute('data-sidebar-untagged')) url.searchParams.set('untagged', '1');
      else url.searchParams.set('tag', sidebar.dataset.sidebarTag);
    }
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return;
    const segment = url.pathname.split("/").pop();
    if (segment.includes(".") && !/\.html?$/i.test(segment)) return;
    if ((samePage(url, renderedURL) || (archiveUI && url.pathname === renderedURL.pathname)) && url.href.includes("#")) {
      event.preventDefault();
      saveScroll();
      stopNavigation();
      if (url.href !== location.href) {
        currentKey = entryKey();
        pushPage(stateWith(currentKey, scrollPosition()), url.href);
      }
      renderedURL = url;
      const target = revealHashTarget(url);
      if (url.hash === '#archive') {
        archiveUI?.restore(filtersFrom(url));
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
  window.addEventListener("popstate", async event => {
    if (frame.hidden) reopen();
    await navigate(new URL(location.href), { pop:true, state:event.state });
    syncHistory();
  });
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
