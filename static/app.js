(() => {
  "use strict";

  const PAGE_SIZE = 60;
  const FAV_KEY = "streamsphere_favorites_v1";
  const RECENT_KEY = "streamsphere_recent_v1";
  const PROXY_MODE_KEY = "streamsphere_proxy_mode_v1";
  const THEME_KEY = "streamsphere_theme_v1";
  const SIDEBAR_KEY = "streamsphere_sidebar_collapsed_v1";

  const state = {
    catalog: null,
    channelsById: new Map(),
    filtered: [],
    renderedCount: 0,
    favorites: new Set(JSON.parse(localStorage.getItem(FAV_KEY) || "[]")),
    recent: JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"),
    libraryMode: "all", // 'all' | 'favorites' | 'recent'
    collection: "",
    language: "",
    country: "",
    region: "",
    category: "",
    search: "",
    activeOnly: false,
    hdOnly: false,
    hideGeo: true,
    sort: "featured",
    viewMode: "grid",
    proxyMode: localStorage.getItem(PROXY_MODE_KEY) || "auto",
    activeChannelId: null,
    hls: null,
    dash: null,
    triedProxyFallback: false,
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  const els = {
    totalCountBadge: $("totalCountBadge"),
    allNavCount: $("allNavCount"),
    favNavCount: $("favNavCount"),
    recentNavCount: $("recentNavCount"),
    searchInput: $("searchInput"),
    activeOnlyBtn: $("activeOnlyBtn"),
    hdFilterBtn: $("hdFilterBtn"),
    hideGeoBtn: $("hideGeoBtn"),
    viewModeBtn: $("viewModeBtn"),
    themeToggleBtn: $("themeToggleBtn"),
    checkStreamsBtn: $("checkStreamsBtn"),
    checkStreamsLabel: $("checkStreamsLabel"),
    syncBtn: $("syncBtn"),
    menuToggleBtn: $("menuToggleBtn"),
    sidebarCloseBtn: $("sidebarCloseBtn"),
    sidebar: $("sidebar"),
    sidebarBackdrop: $("sidebarBackdrop"),
    sidebarCollectionsIndian: $("sidebarCollectionsIndian"),
    sidebarCollectionsGlobal: $("sidebarCollectionsGlobal"),
    langSearchInput: $("langSearchInput"),
    countrySearchInput: $("countrySearchInput"),
    langListWrap: $("langListWrap"),
    countryListWrap: $("countryListWrap"),
    regionListWrap: $("regionListWrap"),
    categoryListWrap: $("categoryListWrap"),
    quickPills: $("quickPills"),
    playerSection: $("playerSection"),
    videoEl: $("videoEl"),
    playerOverlay: $("playerOverlay"),
    playerStatusText: $("playerStatusText"),
    playerErrorActions: $("playerErrorActions"),
    retryProxyBtn: $("retryProxyBtn"),
    copyStreamFallbackBtn: $("copyStreamFallbackBtn"),
    nowPlayingLogoWrap: $("nowPlayingLogoWrap"),
    nowPlayingTitle: $("nowPlayingTitle"),
    nowPlayingRes: $("nowPlayingRes"),
    nowPlayingGeo: $("nowPlayingGeo"),
    nowPlayingSub: $("nowPlayingSub"),
    prevChannelBtn: $("prevChannelBtn"),
    nextChannelBtn: $("nextChannelBtn"),
    qualitySelect: $("qualitySelect"),
    proxyModeSelect: $("proxyModeSelect"),
    playerFavBtn: $("playerFavBtn"),
    pipBtn: $("pipBtn"),
    copyUrlBtn: $("copyUrlBtn"),
    downloadM3uBtn: $("downloadM3uBtn"),
    closePlayerBtn: $("closePlayerBtn"),
    relatedList: $("relatedList"),
    relatedSubtitle: $("relatedSubtitle"),
    activeViewTitle: $("activeViewTitle"),
    resultCountLabel: $("resultCountLabel"),
    activeFilterTags: $("activeFilterTags"),
    facetLangSelect: $("facetLangSelect"),
    facetCountrySelect: $("facetCountrySelect"),
    facetRegionSelect: $("facetRegionSelect"),
    facetCategorySelect: $("facetCategorySelect"),
    sortSelect: $("sortSelect"),
    resetFiltersBtn: $("resetFiltersBtn"),
    emptyResetBtn: $("emptyResetBtn"),
    channelContainer: $("channelContainer"),
    emptyState: $("emptyState"),
    loadMoreWrap: $("loadMoreWrap"),
    loadMoreBtn: $("loadMoreBtn"),
    toast: $("toast"),
    brandHome: $("brandHome"),
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 2800);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function monogramStyle(name) {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = (hash * 31 + name.charCodeAt(i)) | 0;
    }
    const hue = Math.abs(hash) % 360;
    return `background: linear-gradient(135deg, hsl(${hue}, 65%, 38%), hsl(${(hue + 45) % 360}, 70%, 26%));`;
  }

  function initials(name) {
    const words = (name || "TV").replace(/[^a-zA-Z0-9\s]/g, " ").trim().split(/\s+/);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return (words[0] || "TV").slice(0, 2).toUpperCase();
  }

  function buildLogoHtml(ch) {
    const ini = escapeHtml(initials(ch.name));
    const bg = monogramStyle(ch.name);
    if (ch.logo) {
      return `<img src="${escapeHtml(ch.logo)}" alt="${escapeHtml(ch.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'logo-fallback',style:'${bg}',textContent:'${ini}'}))">`;
    }
    return `<div class="logo-fallback" style="${bg}">${ini}</div>`;
  }

  function buildProxyUrl(ch) {
    const params = new URLSearchParams({ url: ch.url });
    if (ch.referrer) params.set("ref", ch.referrer);
    if (ch.userAgent) params.set("ua", ch.userAgent);
    return `/api/proxy?${params.toString()}`;
  }

  function persistFavorites() {
    localStorage.setItem(FAV_KEY, JSON.stringify([...state.favorites]));
    els.favNavCount.textContent = state.favorites.size.toLocaleString();
  }

  function addRecent(chId) {
    state.recent = [chId, ...state.recent.filter((id) => id !== chId)].slice(0, 40);
    localStorage.setItem(RECENT_KEY, JSON.stringify(state.recent));
    els.recentNavCount.textContent = state.recent.length.toLocaleString();
  }

  // Initialization
  function applyTheme(theme) {
    const resolved = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", resolved);
    localStorage.setItem(THEME_KEY, resolved);
    if (els.themeToggleBtn) {
      els.themeToggleBtn.textContent = resolved === "dark" ? "☀️" : "🌙";
      els.themeToggleBtn.title = resolved === "dark" ? "Switch to Light theme" : "Switch to Dark theme";
    }
  }

  let checkPollTimer = null;

  async function pollHealthStatus() {
    try {
      const res = await fetch("/api/check/status");
      const st = await res.json();
      if (st.running) {
        els.checkStreamsBtn.classList.add("spinning");
        const pct = st.total > 0 ? Math.round((st.done / st.total) * 100) : 0;
        els.checkStreamsLabel.textContent = st.total > 0 ? `Checking ${pct}%` : "Starting…";
        checkPollTimer = setTimeout(pollHealthStatus, 2000);
        return;
      }
      els.checkStreamsBtn.classList.remove("spinning");
      els.checkStreamsLabel.textContent = "Check Live";
      if (st.error) {
        showToast(`Health check error: ${st.error}`);
        return;
      }
      if (st.total > 0) {
        const catRes = await fetch("/api/catalog");
        hydrateCatalog(await catRes.json());
        showToast(`Checked ${st.total.toLocaleString()} channels: ${st.active.toLocaleString()} active, ${st.offline.toLocaleString()} unavailable`);
      }
    } catch (err) {
      els.checkStreamsBtn.classList.remove("spinning");
      els.checkStreamsLabel.textContent = "Check Live";
      showToast(`Check status error: ${err.message}`);
    }
  }

  async function checkOngoingHealthPoll() {
    try {
      const res = await fetch("/api/check/status");
      const st = await res.json();
      if (st.running) {
        els.checkStreamsBtn.classList.add("spinning");
        const pct = st.total > 0 ? Math.round((st.done / st.total) * 100) : 0;
        els.checkStreamsLabel.textContent = st.total > 0 ? `Checking ${pct}%` : "Checking…";
        clearTimeout(checkPollTimer);
        checkPollTimer = setTimeout(pollHealthStatus, 2000);
      }
    } catch {
      // ignore startup check error
    }
  }

  async function init() {
    applyTheme(localStorage.getItem(THEME_KEY) || "light");
    if (localStorage.getItem(SIDEBAR_KEY) === "1") {
      els.sidebar.classList.add("collapsed");
      els.menuToggleBtn.setAttribute("aria-expanded", "false");
    }
    els.proxyModeSelect.value = state.proxyMode;
    bindEvents();
    try {
      const resp = await fetch("/api/catalog");
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const catalog = await resp.json();
      hydrateCatalog(catalog);
      checkOngoingHealthPoll();
    } catch (err) {
      els.totalCountBadge.textContent = "Failed to load catalog";
      showToast(`Error loading channels: ${err.message}`);
    }
  }

  function hydrateCatalog(catalog) {
    state.catalog = catalog;
    state.channelsById.clear();

    for (const ch of catalog.channels) {
      ch._search = [
        ch.name,
        ch.countryName,
        ch.network,
        ch.languages.join(" "),
        ch.categoryNames.join(" "),
        ch.regions.join(" "),
      ]
        .join(" ")
        .toLowerCase();
      ch._colSet = new Set(ch.collections || []);
      ch._langSet = new Set(ch.languages || []);
      ch._catSet = new Set(ch.categoryNames || []);
      ch._regSet = new Set(ch.regions || []);
      state.channelsById.set(ch.id, ch);
    }

    if (catalog.meta.activeChannels !== undefined) {
      els.totalCountBadge.textContent = `${catalog.meta.activeChannels.toLocaleString()} active · ${catalog.meta.totalChannels.toLocaleString()} total`;
    } else {
      els.totalCountBadge.textContent = `${catalog.meta.totalChannels.toLocaleString()} live channels`;
    }
    els.allNavCount.textContent = catalog.meta.totalChannels.toLocaleString();
    els.favNavCount.textContent = state.favorites.size.toLocaleString();
    els.recentNavCount.textContent = state.recent.length.toLocaleString();

    renderSidebarCollections();
    renderQuickPills();
    renderFacetLists();
    populateDropdowns();
    applyFilters();
  }

  function renderSidebarCollections() {
    const indianCols = state.catalog.collections.filter((c) => c.group === "featured" || c.group === "indian");
    const globalCols = state.catalog.collections.filter((c) => c.group === "global");

    const makeBtn = (c) => `
      <button class="nav-item" data-filter-type="collection" data-filter-value="${escapeHtml(c.id)}">
        <span class="nav-left"><span class="nav-ico">${c.icon}</span><span>${escapeHtml(c.name)}</span></span>
        <span class="nav-count">${c.count.toLocaleString()}</span>
      </button>`;

    els.sidebarCollectionsIndian.innerHTML = indianCols.map(makeBtn).join("");
    els.sidebarCollectionsGlobal.innerHTML = globalCols.map(makeBtn).join("");
  }

  function renderQuickPills() {
    const allPill = `<button class="quick-pill ${!state.collection && state.libraryMode === "all" ? "active" : ""}" data-quick-col="">✨ All Channels</button>`;
    const pills = state.catalog.collections.map((c) => {
      const active = state.collection === c.id ? "active" : "";
      return `<button class="quick-pill ${active}" data-quick-col="${escapeHtml(c.id)}">${c.icon} ${escapeHtml(c.name)} <span style="opacity:.7;font-weight:500">${c.count}</span></button>`;
    });
    els.quickPills.innerHTML = allPill + pills.join("");
  }

  function renderFacetLists(langFilter = "", countryFilter = "") {
    const lq = langFilter.trim().toLowerCase();
    const cq = countryFilter.trim().toLowerCase();

    const langs = state.catalog.languages
      .filter((l) => !lq || l.name.toLowerCase().includes(lq))
      .slice(0, lq ? 80 : 30);

    els.langListWrap.innerHTML = langs
      .map(
        (l) => `
      <button class="nav-item ${state.language === l.name ? "active" : ""}" data-filter-type="language" data-filter-value="${escapeHtml(l.name)}">
        <span class="nav-left"><span class="nav-ico">💬</span><span>${escapeHtml(l.name)}</span></span>
        <span class="nav-count">${l.count.toLocaleString()}</span>
      </button>`
      )
      .join("");

    const countries = state.catalog.countries
      .filter((c) => !cq || c.name.toLowerCase().includes(cq))
      .slice(0, cq ? 100 : 35);

    els.countryListWrap.innerHTML = countries
      .map(
        (c) => `
      <button class="nav-item ${state.country === c.name ? "active" : ""}" data-filter-type="country" data-filter-value="${escapeHtml(c.name)}">
        <span class="nav-left"><span class="nav-ico">${c.flag || "🌐"}</span><span>${escapeHtml(c.name)}</span></span>
        <span class="nav-count">${c.count.toLocaleString()}</span>
      </button>`
      )
      .join("");

    els.regionListWrap.innerHTML = state.catalog.regions
      .map(
        (r) => `
      <button class="nav-item ${state.region === r.name ? "active" : ""}" data-filter-type="region" data-filter-value="${escapeHtml(r.name)}">
        <span class="nav-left"><span class="nav-ico">🗺️</span><span>${escapeHtml(r.name)}</span></span>
        <span class="nav-count">${r.count.toLocaleString()}</span>
      </button>`
      )
      .join("");

    els.categoryListWrap.innerHTML = state.catalog.categories
      .map(
        (cat) => `
      <button class="nav-item ${state.category === cat.name ? "active" : ""}" data-filter-type="category" data-filter-value="${escapeHtml(cat.name)}">
        <span class="nav-left"><span class="nav-ico">🏷️</span><span>${escapeHtml(cat.name)}</span></span>
        <span class="nav-count">${cat.count.toLocaleString()}</span>
      </button>`
      )
      .join("");
  }

  // Custom searchable dropdowns (prevents native <select> popup glitches below video)
  const dropdowns = {};
  let activeDropdown = null;

  function closeAllDropdowns() {
    if (activeDropdown) {
      activeDropdown.close();
      activeDropdown = null;
    }
  }

  function createFilterDropdown(container, { placeholder, searchable = true, onChange }) {
    container.innerHTML = `
      <button type="button" class="cselect-btn" aria-haspopup="listbox" aria-expanded="false">
        <span class="cselect-label">${escapeHtml(placeholder)}</span>
        <svg class="cselect-arrow" viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
          <path fill-rule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clip-rule="evenodd"/>
        </svg>
      </button>`;

    const btn = container.querySelector(".cselect-btn");
    const labelEl = container.querySelector(".cselect-label");
    let options = [];
    let currentValue = "";
    let menuEl = null;

    function syncButton() {
      const match = options.find((o) => o.value === currentValue);
      labelEl.textContent = match ? match.buttonLabel || match.label : placeholder;
      btn.classList.toggle("active", Boolean(currentValue && currentValue !== "featured"));
    }

    function positionMenu() {
      if (!menuEl) return;
      const rect = btn.getBoundingClientRect();
      const menuWidth = Math.max(240, Math.min(280, window.innerWidth - 24));
      menuEl.style.width = `${menuWidth}px`;

      const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12));
      menuEl.style.left = `${left}px`;

      const spaceBelow = window.innerHeight - rect.bottom - 14;
      const spaceAbove = rect.top - 14;
      const listEl = menuEl.querySelector(".cselect-list");
      const searchHeight = searchable ? 49 : 0;

      if (spaceBelow >= 210 || spaceBelow >= spaceAbove) {
        const maxH = Math.max(140, Math.min(300, spaceBelow - searchHeight));
        listEl.style.maxHeight = `${maxH}px`;
        menuEl.style.top = `${rect.bottom + 6}px`;
        menuEl.style.bottom = "auto";
      } else {
        const maxH = Math.max(140, Math.min(300, spaceAbove - searchHeight));
        listEl.style.maxHeight = `${maxH}px`;
        menuEl.style.top = "auto";
        menuEl.style.bottom = `${window.innerHeight - rect.top + 6}px`;
      }
    }

    function renderOptions(filterText = "") {
      if (!menuEl) return;
      const listEl = menuEl.querySelector(".cselect-list");
      const q = filterText.trim().toLowerCase();
      const visible = q
        ? options.filter((o) => o.label.toLowerCase().includes(q) || o.value === "")
        : options;

      if (!visible.length) {
        listEl.innerHTML = `<div class="cselect-empty">No matches</div>`;
        return;
      }

      listEl.innerHTML = visible
        .map((o) => {
          const sel = o.value === currentValue ? "selected" : "";
          const countHtml = o.count !== undefined ? `<span class="cselect-opt-count">${o.count}</span>` : "";
          return `
            <button type="button" class="cselect-option ${sel}" data-val="${escapeHtml(o.value)}">
              <span class="cselect-opt-main">${escapeHtml(o.label)}</span>
              ${countHtml}
            </button>`;
        })
        .join("");
    }

    function close() {
      if (menuEl) {
        menuEl.remove();
        menuEl = null;
      }
      btn.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
    }

    function open() {
      if (activeDropdown && activeDropdown !== api) {
        activeDropdown.close();
      }
      menuEl = document.createElement("div");
      menuEl.className = "cselect-menu";
      menuEl.setAttribute("role", "listbox");
      menuEl.innerHTML = `
        ${searchable ? `<div class="cselect-search-wrap"><input type="search" class="cselect-search" placeholder="Filter…" autocomplete="off" /></div>` : ""}
        <div class="cselect-list"></div>`;

      menuEl.addEventListener("click", (e) => {
        e.stopPropagation();
        const opt = e.target.closest(".cselect-option");
        if (!opt) return;
        const val = opt.dataset.val;
        currentValue = val;
        syncButton();
        close();
        activeDropdown = null;
        onChange(val);
      });

      if (searchable) {
        const searchInput = menuEl.querySelector(".cselect-search");
        searchInput.addEventListener("input", () => renderOptions(searchInput.value));
        searchInput.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            closeAllDropdowns();
            btn.focus();
          }
        });
      }

      document.body.appendChild(menuEl);
      renderOptions("");
      positionMenu();
      btn.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
      activeDropdown = api;

      const listEl = menuEl.querySelector(".cselect-list");
      listEl.scrollTop = 0;
      if (searchable && window.innerWidth > 768) {
        menuEl.querySelector(".cselect-search").focus();
      }
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (menuEl) {
        closeAllDropdowns();
      } else {
        open();
      }
    });

    const api = {
      setOptions(newOptions) {
        options = newOptions;
        syncButton();
      },
      setValue(val) {
        currentValue = val || "";
        syncButton();
      },
      close,
      isOpen: () => Boolean(menuEl),
      reposition: positionMenu,
    };
    return api;
  }

  function populateDropdowns() {
    dropdowns.lang.setOptions([
      { value: "", label: "All Languages" },
      ...state.catalog.languages.map((l) => ({
        value: l.name,
        label: l.name,
        count: l.count.toLocaleString(),
      })),
    ]);

    dropdowns.country.setOptions([
      { value: "", label: "All Countries" },
      ...state.catalog.countries.map((c) => ({
        value: c.name,
        label: `${c.flag || "🌐"} ${c.name}`,
        count: c.count.toLocaleString(),
      })),
    ]);

    dropdowns.region.setOptions([
      { value: "", label: "All Regions" },
      ...state.catalog.regions.map((r) => ({
        value: r.name,
        label: r.name,
        count: r.count.toLocaleString(),
      })),
    ]);

    dropdowns.category.setOptions([
      { value: "", label: "All Categories" },
      ...state.catalog.categories.map((cat) => ({
        value: cat.name,
        label: cat.name,
        count: cat.count.toLocaleString(),
      })),
    ]);

    dropdowns.sort.setOptions([
      { value: "featured", label: "Featured & India", buttonLabel: "Sort: Featured & India" },
      { value: "hd", label: "Highest Quality", buttonLabel: "Sort: Highest Quality" },
      { value: "az", label: "Name (A–Z)", buttonLabel: "Sort: Name (A–Z)" },
    ]);
  }

  function applyFilters() {
    if (!state.catalog) return;
    const q = state.search.trim().toLowerCase();
    const terms = q ? q.split(/\s+/) : [];

    let list;
    if (state.libraryMode === "recent") {
      list = state.recent.map((id) => state.channelsById.get(id)).filter(Boolean);
    } else {
      list = state.catalog.channels;
    }

    const filtered = [];
    for (const ch of list) {
      if (state.libraryMode === "favorites" && !state.favorites.has(ch.id)) continue;
      if (state.activeOnly && ch.status === "offline") continue;
      if (state.hideGeo && ch.geoBlocked) continue;
      if (state.hdOnly && ch.resNum < 720) continue;
      if (state.collection && !ch._colSet.has(state.collection)) continue;
      if (state.language && !ch._langSet.has(state.language)) continue;
      if (state.country && ch.countryName !== state.country) continue;
      if (state.region && !ch._regSet.has(state.region)) continue;
      if (state.category && !ch._catSet.has(state.category)) continue;

      if (terms.length) {
        let match = true;
        for (const t of terms) {
          if (!ch._search.includes(t)) {
            match = false;
            break;
          }
        }
        if (!match) continue;
      }
      filtered.push(ch);
    }

    if (state.libraryMode !== "recent") {
      if (state.sort === "featured") {
        filtered.sort((a, b) => {
          const aOff = a.status === "offline" ? 1 : 0;
          const bOff = b.status === "offline" ? 1 : 0;
          if (aOff !== bOff) return aOff - bOff;
          const aIn = a.country === "IN" ? 1 : 0;
          const bIn = b.country === "IN" ? 1 : 0;
          if (aIn !== bIn) return bIn - aIn;
          if (a.resNum !== b.resNum) return b.resNum - a.resNum;
          return a.name.localeCompare(b.name);
        });
      } else if (state.sort === "hd") {
        filtered.sort((a, b) => {
          const aOff = a.status === "offline" ? 1 : 0;
          const bOff = b.status === "offline" ? 1 : 0;
          if (aOff !== bOff) return aOff - bOff;
          return b.resNum - a.resNum || a.name.localeCompare(b.name);
        });
      } else {
        filtered.sort((a, b) => a.name.localeCompare(b.name));
      }
    }

    state.filtered = filtered;
    state.renderedCount = 0;

    updateHeaderAndActiveStates();
    els.channelContainer.innerHTML = "";
    renderMoreChannels();
  }

  function updateHeaderAndActiveStates() {
    // Sync dropdown values
    dropdowns.lang.setValue(state.language);
    dropdowns.country.setValue(state.country);
    dropdowns.region.setValue(state.region);
    dropdowns.category.setValue(state.category);
    dropdowns.sort.setValue(state.sort);

    // Title
    let title = "All Live Channels";
    if (state.libraryMode === "favorites") title = "❤️ Favorite Channels";
    else if (state.libraryMode === "recent") title = "🕒 Recently Watched";
    else if (state.collection) {
      const col = state.catalog.collections.find((c) => c.id === state.collection);
      if (col) title = `${col.icon} ${col.name}`;
    } else if (state.country) title = state.country;
    else if (state.language) title = `${state.language} TV`;
    else if (state.region) title = state.region;
    else if (state.category) title = state.category;

    els.activeViewTitle.textContent = title;
    const offlineCount = state.filtered.filter((c) => c.status === "offline").length;
    if (offlineCount > 0 && offlineCount < state.filtered.length) {
      const liveCount = state.filtered.length - offlineCount;
      els.resultCountLabel.textContent = `${liveCount.toLocaleString()} active · ${state.filtered.length.toLocaleString()} total`;
    } else {
      els.resultCountLabel.textContent = `${state.filtered.length.toLocaleString()} channels`;
    }

    // Active filter tags
    const tags = [];
    if (state.collection) {
      const col = state.catalog.collections.find((c) => c.id === state.collection);
      tags.push({ key: "collection", label: col ? col.name : state.collection });
    }
    if (state.language) tags.push({ key: "language", label: `Lang: ${state.language}` });
    if (state.country) tags.push({ key: "country", label: `Country: ${state.country}` });
    if (state.region) tags.push({ key: "region", label: `Region: ${state.region}` });
    if (state.category) tags.push({ key: "category", label: `Category: ${state.category}` });
    if (state.search) tags.push({ key: "search", label: `"${state.search}"` });

    els.activeFilterTags.innerHTML = tags
      .map((t) => `<span class="active-tag" data-clear-key="${t.key}">${escapeHtml(t.label)} ✕</span>`)
      .join("");

    const hasAnyFilter = tags.length > 0 || state.libraryMode !== "all" || state.hdOnly || state.activeOnly;
    els.resetFiltersBtn.classList.toggle("hidden", !hasAnyFilter);

    // Highlight sidebar & quick pills
    document.querySelectorAll(".sidebar .nav-item").forEach((btn) => {
      const ft = btn.dataset.filterType;
      const fv = btn.dataset.filterValue;
      let active = false;
      if (ft === "all") active = state.libraryMode === "all" && !state.collection && !state.language && !state.country && !state.region && !state.category;
      else if (ft === "favorites") active = state.libraryMode === "favorites";
      else if (ft === "recent") active = state.libraryMode === "recent";
      else if (ft === "collection") active = state.collection === fv && state.libraryMode === "all";
      else if (ft === "language") active = state.language === fv;
      else if (ft === "country") active = state.country === fv;
      else if (ft === "region") active = state.region === fv;
      else if (ft === "category") active = state.category === fv;
      btn.classList.toggle("active", active);
    });

    document.querySelectorAll(".quick-pill").forEach((pill) => {
      const col = pill.dataset.quickCol;
      const isAll = col === "" && !state.collection && state.libraryMode === "all";
      pill.classList.toggle("active", isAll || (col !== "" && state.collection === col));
    });
  }

  function renderMoreChannels() {
    const total = state.filtered.length;
    if (total === 0) {
      els.emptyState.classList.remove("hidden");
      els.loadMoreWrap.classList.add("hidden");
      return;
    }
    els.emptyState.classList.add("hidden");

    const nextSlice = state.filtered.slice(state.renderedCount, state.renderedCount + PAGE_SIZE);
    const frag = document.createDocumentFragment();

    for (const ch of nextSlice) {
      const card = document.createElement("article");
      const isFav = state.favorites.has(ch.id);
      const isPlaying = state.activeChannelId === ch.id;
      const isOffline = ch.status === "offline";
      card.className = `channel-card${isPlaying ? " playing" : ""}${isOffline ? " unavailable" : ""}`;
      card.dataset.channelId = String(ch.id);

      const resBadge = ch.resolution
        ? `<span class="badge ${ch.resNum >= 720 ? "badge-hd" : "badge-sd"}">${escapeHtml(ch.resolution)}</span>`
        : "";
      const geoBadge = ch.geoBlocked ? `<span class="badge badge-warn">Geo</span>` : "";
      const offlineBadge = isOffline
        ? `<span class="badge badge-offline" title="${escapeHtml(ch.statusReason || "Stream unavailable")}">${escapeHtml(ch.statusReason || "Offline")}</span>`
        : "";
      const langDisplay = ch.languages.slice(0, 2).join(", ");
      const catDisplay = ch.categoryNames.slice(0, 2).join(" · ");

      card.innerHTML = `
        <div class="card-top">
          <div class="card-logo-box">
            ${buildLogoHtml(ch)}
            <div class="play-hover-badge">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="#fff"><path d="M8 5v14l11-7z"/></svg>
            </div>
          </div>
          <div class="card-badges-right">
            <button class="fav-card-btn ${isFav ? "active" : ""}" data-fav-id="${ch.id}" title="Toggle Favorite">
              ${isFav ? "❤️" : "🤍"}
            </button>
            <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
              ${isPlaying ? '<span class="badge badge-live">LIVE</span>' : ""}
              ${offlineBadge}
              ${resBadge}
              ${geoBadge}
            </div>
          </div>
        </div>
        <div class="card-body">
          <div style="min-width:0;flex:1;">
            <h3 class="card-title" title="${escapeHtml(ch.name)}">${escapeHtml(ch.name)}</h3>
            <div class="card-meta">
              <span>${ch.flag || "🌐"}</span>
              <span>${escapeHtml(ch.countryName)}</span>
              <span>•</span>
              <span>${escapeHtml(langDisplay)}</span>
            </div>
          </div>
          <div class="card-tags">
            <span class="tag-pill">${escapeHtml(catDisplay)}</span>
          </div>
          <div class="list-actions">
            ${resBadge}
            <button class="fav-card-btn ${isFav ? "active" : ""}" data-fav-id="${ch.id}" title="Toggle Favorite">
              ${isFav ? "❤️" : "🤍"}
            </button>
          </div>
        </div>
      `;
      frag.appendChild(card);
    }

    els.channelContainer.appendChild(frag);
    state.renderedCount += nextSlice.length;
    els.loadMoreWrap.classList.toggle("hidden", state.renderedCount >= total);
  }

  // Playback engine
  function destroyPlayers() {
    if (state.hls) {
      state.hls.destroy();
      state.hls = null;
    }
    if (state.dash) {
      state.dash.reset();
      state.dash = null;
    }
    els.qualitySelect.innerHTML = "";
    els.qualitySelect.classList.add("hidden");
  }

  function showOverlay(message, isError = false) {
    els.playerOverlay.classList.remove("hidden");
    els.playerOverlay.classList.toggle("error", isError);
    els.playerStatusText.textContent = message;
    els.playerErrorActions.classList.toggle("hidden", !isError);
  }

  function hideOverlay() {
    els.playerOverlay.classList.add("hidden");
    els.playerOverlay.classList.remove("error");
    els.playerErrorActions.classList.add("hidden");
  }

  function playChannel(chId, forceProxy = false) {
    const ch = state.channelsById.get(chId);
    if (!ch) return;

    state.activeChannelId = chId;
    state.triedProxyFallback = forceProxy;
    addRecent(chId);

    // Update playing state on cards
    document.querySelectorAll(".channel-card.playing").forEach((el) => el.classList.remove("playing"));
    const activeCard = document.querySelector(`.channel-card[data-channel-id="${chId}"]`);
    if (activeCard) activeCard.classList.add("playing");

    // Populate Player UI
    els.playerSection.classList.remove("hidden");
    els.nowPlayingLogoWrap.innerHTML = buildLogoHtml(ch);
    els.nowPlayingTitle.textContent = ch.name;
    els.nowPlayingSub.textContent = `${ch.flag || "🌐"} ${ch.countryName} · ${ch.languages.join(", ")} · ${ch.categoryNames.join(", ")}`;

    if (ch.resolution) {
      els.nowPlayingRes.textContent = ch.resolution;
      els.nowPlayingRes.classList.remove("hidden");
    } else {
      els.nowPlayingRes.classList.add("hidden");
    }
    els.nowPlayingGeo.classList.toggle("hidden", !ch.geoBlocked);
    updatePlayerFavButton();
    renderRelatedChannels(ch);

    // Smooth scroll to player if offscreen
    if (window.scrollY > 260) {
      els.playerSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    const needsHeaderProxy = Boolean(ch.referrer || ch.userAgent);
    const useProxy =
      forceProxy ||
      state.proxyMode === "proxy" ||
      (state.proxyMode === "auto" && needsHeaderProxy);

    const streamUrl = useProxy ? buildProxyUrl(ch) : ch.url;
    startMediaSource(ch, streamUrl, useProxy);
  }

  function startMediaSource(ch, streamUrl, usingProxy) {
    destroyPlayers();
    const video = els.videoEl;
    video.pause();
    video.removeAttribute("src");
    video.load();

    showOverlay(usingProxy ? "Connecting via local stream proxy…" : "Connecting to live stream…", false);

    if (ch.streamType === "dash" && window.dashjs) {
      const player = dashjs.MediaPlayer().create();
      player.initialize(video, streamUrl, true);
      player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, hideOverlay);
      player.on(dashjs.MediaPlayer.events.ERROR, () => {
        if (!usingProxy && state.proxyMode === "auto" && !state.triedProxyFallback) {
          state.triedProxyFallback = true;
          startMediaSource(ch, buildProxyUrl(ch), true);
        } else {
          showOverlay("DASH stream unavailable or geo-restricted.", true);
        }
      });
      state.dash = player;
      return;
    }

    const isDirectBinary = /\.(ts|mp4|flv|aac|mp3)(\?|$)/i.test(ch.url);
    if (window.Hls && Hls.isSupported() && !isDirectBinary) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 30,
        manifestLoadingTimeOut: 12000,
        levelLoadingTimeOut: 12000,
      });

      hls.loadSource(streamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        hideOverlay();
        video.play().catch(() => {});
        if (data.levels && data.levels.length > 1) {
          els.qualitySelect.innerHTML =
            `<option value="-1">Quality: Auto</option>` +
            data.levels
              .map((lvl, idx) => {
                const label = lvl.height ? `${lvl.height}p` : `${Math.round((lvl.bitrate || 0) / 1000)}k`;
                return `<option value="${idx}">${label}</option>`;
              })
              .join("");
          els.qualitySelect.classList.remove("hidden");
        }
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        // If an extensionless "stream" wasn't an M3U8 manifest, fall back to native <video>
        if (ch.streamType === "stream" && data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR) {
          destroyPlayers();
          video.src = streamUrl;
          video.oncanplay = () => hideOverlay();
          video.onerror = () => showOverlay("Could not play stream in browser. Try VLC / .m3u download.", true);
          video.play().catch(() => {});
          return;
        }
        if (!usingProxy && state.proxyMode === "auto" && !state.triedProxyFallback) {
          state.triedProxyFallback = true;
          showToast("Direct stream blocked/CORS — switching to proxy…");
          startMediaSource(ch, buildProxyUrl(ch), true);
          return;
        }
        showOverlay("Stream offline, unreachable, or geo-blocked in your region.", true);
      });

      state.hls = hls;
      return;
    }

    // Native playback fallback (Safari HLS or direct .ts/.mp4 stream)
    video.src = streamUrl;
    video.oncanplay = () => hideOverlay();
    video.onerror = () => {
      if (!usingProxy && state.proxyMode === "auto" && !state.triedProxyFallback) {
        state.triedProxyFallback = true;
        startMediaSource(ch, buildProxyUrl(ch), true);
      } else {
        showOverlay("Could not play stream in browser. Try VLC / .m3u download.", true);
      }
    };
    video.play().catch(() => {});
  }

  function renderRelatedChannels(ch) {
    const primaryCol = ch.collections[0];
    const pool = state.catalog.channels.filter(
      (c) =>
        c.id !== ch.id &&
        !c.geoBlocked &&
        c.status !== "offline" &&
        (primaryCol ? c._colSet.has(primaryCol) : c.country === ch.country)
    );
    const sample = pool.slice(0, 18);
    els.relatedSubtitle.textContent = primaryCol
      ? (state.catalog.collections.find((x) => x.id === primaryCol)?.name || "Similar")
      : ch.countryName;

    els.relatedList.innerHTML = sample
      .map(
        (rel) => `
      <button class="related-item ${rel.id === ch.id ? "active" : ""}" data-rel-id="${rel.id}">
        <div class="rel-logo">${buildLogoHtml(rel)}</div>
        <div class="rel-info">
          <strong>${escapeHtml(rel.name)}</strong>
          <span>${rel.flag || "🌐"} ${escapeHtml(rel.languages[0] || rel.countryName)}${rel.resolution ? " · " + rel.resolution : ""}</span>
        </div>
      </button>`
      )
      .join("");
  }

  function updatePlayerFavButton() {
    if (!state.activeChannelId) return;
    const isFav = state.favorites.has(state.activeChannelId);
    els.playerFavBtn.classList.toggle("fav-active", isFav);
    els.playerFavBtn.textContent = isFav ? "❤️ Saved" : "🤍 Save";
  }

  function toggleFavorite(chId) {
    if (state.favorites.has(chId)) {
      state.favorites.delete(chId);
      showToast("Removed from Favorites");
    } else {
      state.favorites.add(chId);
      showToast("Added to Favorites");
    }
    persistFavorites();

    const isFav = state.favorites.has(chId);
    document.querySelectorAll(`[data-fav-id="${chId}"]`).forEach((btn) => {
      btn.classList.toggle("active", isFav);
      btn.textContent = isFav ? "❤️" : "🤍";
    });
    if (state.activeChannelId === chId) updatePlayerFavButton();
    if (state.libraryMode === "favorites") applyFilters();
  }

  function stepChannel(delta) {
    if (!state.filtered.length) return;
    const idx = state.filtered.findIndex((c) => c.id === state.activeChannelId);
    const nextIdx = idx === -1 ? 0 : (idx + delta + state.filtered.length) % state.filtered.length;
    playChannel(state.filtered[nextIdx].id);
  }

  function resetAllFilters() {
    state.libraryMode = "all";
    state.collection = "";
    state.language = "";
    state.country = "";
    state.region = "";
    state.category = "";
    state.search = "";
    state.activeOnly = false;
    state.hdOnly = false;
    els.searchInput.value = "";
    els.activeOnlyBtn.classList.remove("active");
    els.hdFilterBtn.classList.remove("active");
    applyFilters();
  }

  function bindEvents() {
    // Search with debounce
    let searchTimer = null;
    els.searchInput.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.search = els.searchInput.value;
        applyFilters();
      }, 140);
    });

    // Keyboard shortcuts (/ for search, Esc to close mobile sidebar)
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== els.searchInput && !["INPUT", "SELECT"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        els.searchInput.focus();
      } else if (e.key === "Escape") {
        closeAllDropdowns();
        els.sidebar.classList.remove("open");
        els.sidebarBackdrop.classList.remove("open");
      }
    });

    // Sidebar toggle (works on both desktop & mobile)
    const toggleSidebar = (forceClose = false) => {
      if (window.innerWidth <= 860) {
        const willOpen = forceClose ? false : !els.sidebar.classList.contains("open");
        els.sidebar.classList.toggle("open", willOpen);
        els.sidebarBackdrop.classList.toggle("open", willOpen);
        els.menuToggleBtn.setAttribute("aria-expanded", String(willOpen));
      } else {
        const willCollapse = forceClose ? true : !els.sidebar.classList.contains("collapsed");
        els.sidebar.classList.toggle("collapsed", willCollapse);
        localStorage.setItem(SIDEBAR_KEY, willCollapse ? "1" : "0");
        els.menuToggleBtn.setAttribute("aria-expanded", String(!willCollapse));
      }
    };

    els.menuToggleBtn.addEventListener("click", () => toggleSidebar(false));
    els.sidebarCloseBtn.addEventListener("click", () => toggleSidebar(true));
    els.sidebarBackdrop.addEventListener("click", () => toggleSidebar(true));

    els.brandHome.addEventListener("click", (e) => {
      e.preventDefault();
      resetAllFilters();
    });

    // Sidebar clicks (delegated)
    els.sidebar.addEventListener("click", (e) => {
      const btn = e.target.closest(".nav-item");
      if (!btn) return;
      const ft = btn.dataset.filterType;
      const fv = btn.dataset.filterValue;

      if (ft === "all") {
        resetAllFilters();
      } else if (ft === "favorites") {
        state.libraryMode = "favorites";
        state.collection = "";
        applyFilters();
      } else if (ft === "recent") {
        state.libraryMode = "recent";
        state.collection = "";
        applyFilters();
      } else if (ft === "collection") {
        state.libraryMode = "all";
        state.collection = state.collection === fv ? "" : fv;
        state.language = "";
        state.country = "";
        state.region = "";
        state.category = "";
        applyFilters();
      } else if (ft === "language") {
        state.libraryMode = "all";
        state.collection = "";
        state.language = state.language === fv ? "" : fv;
        applyFilters();
      } else if (ft === "country") {
        state.libraryMode = "all";
        state.collection = "";
        state.country = state.country === fv ? "" : fv;
        applyFilters();
      } else if (ft === "region") {
        state.libraryMode = "all";
        state.collection = "";
        state.region = state.region === fv ? "" : fv;
        applyFilters();
      } else if (ft === "category") {
        state.libraryMode = "all";
        state.collection = "";
        state.category = state.category === fv ? "" : fv;
        applyFilters();
      }

      els.sidebar.classList.remove("open");
      els.sidebarBackdrop.classList.remove("open");
    });

    // Sidebar facet mini-searches & expand toggles
    els.langSearchInput.addEventListener("input", () => {
      renderFacetLists(els.langSearchInput.value, els.countrySearchInput.value);
    });
    els.countrySearchInput.addEventListener("input", () => {
      renderFacetLists(els.langSearchInput.value, els.countrySearchInput.value);
    });
    document.querySelectorAll(".mini-toggle").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = $(btn.dataset.target);
        target.classList.toggle("expanded");
        btn.textContent = target.classList.contains("expanded") ? "Less" : "All";
      });
    });

    // Quick pills
    els.quickPills.addEventListener("click", (e) => {
      const pill = e.target.closest(".quick-pill");
      if (!pill) return;
      const col = pill.dataset.quickCol;
      state.libraryMode = "all";
      state.language = "";
      state.country = "";
      state.region = "";
      state.category = "";
      state.collection = col === state.collection ? "" : col;
      applyFilters();
    });

    // Topbar filter chips
    els.activeOnlyBtn.addEventListener("click", () => {
      state.activeOnly = !state.activeOnly;
      els.activeOnlyBtn.classList.toggle("active", state.activeOnly);
      applyFilters();
    });

    els.hdFilterBtn.addEventListener("click", () => {
      state.hdOnly = !state.hdOnly;
      els.hdFilterBtn.classList.toggle("active", state.hdOnly);
      applyFilters();
    });

    els.hideGeoBtn.addEventListener("click", () => {
      state.hideGeo = !state.hideGeo;
      els.hideGeoBtn.classList.toggle("active", state.hideGeo);
      applyFilters();
    });

    els.viewModeBtn.addEventListener("click", () => {
      state.viewMode = state.viewMode === "grid" ? "list" : "grid";
      els.channelContainer.classList.toggle("list-view", state.viewMode === "list");
    });

    els.themeToggleBtn.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "light";
      applyTheme(current === "light" ? "dark" : "light");
    });

    // Check Live availability button (rechecks all active & offline channels)
    els.checkStreamsBtn.addEventListener("click", async () => {
      if (els.checkStreamsBtn.classList.contains("spinning")) {
        showToast("Channel availability check is already running…");
        return;
      }
      els.checkStreamsBtn.classList.add("spinning");
      els.checkStreamsLabel.textContent = "Starting…";
      showToast("Rechecking all channels (active & grayed-out)…");
      try {
        const res = await fetch("/api/check", { method: "POST" });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || "Failed to start check");
        clearTimeout(checkPollTimer);
        checkPollTimer = setTimeout(pollHealthStatus, 1500);
      } catch (err) {
        els.checkStreamsBtn.classList.remove("spinning");
        els.checkStreamsLabel.textContent = "Check Live";
        showToast(`Check error: ${err.message}`);
      }
    });

    // Sync M3U button
    els.syncBtn.addEventListener("click", async () => {
      if (els.syncBtn.classList.contains("spinning")) return;
      els.syncBtn.classList.add("spinning");
      showToast("Syncing latest index.m3u from iptv-org…");
      try {
        const res = await fetch("/api/refresh", { method: "POST" });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || "Sync failed");
        const catRes = await fetch("/api/catalog");
        hydrateCatalog(await catRes.json());
        showToast(`Synced ${data.totalChannels.toLocaleString()} channels!`);
      } catch (err) {
        showToast(`Sync error: ${err.message}`);
      } finally {
        els.syncBtn.classList.remove("spinning");
      }
    });

    // Multi-facet custom dropdowns
    dropdowns.lang = createFilterDropdown(els.facetLangSelect, {
      placeholder: "All Languages",
      searchable: true,
      onChange: (val) => {
        state.libraryMode = "all";
        state.language = val;
        applyFilters();
      },
    });
    dropdowns.country = createFilterDropdown(els.facetCountrySelect, {
      placeholder: "All Countries",
      searchable: true,
      onChange: (val) => {
        state.libraryMode = "all";
        state.country = val;
        applyFilters();
      },
    });
    dropdowns.region = createFilterDropdown(els.facetRegionSelect, {
      placeholder: "All Regions",
      searchable: false,
      onChange: (val) => {
        state.libraryMode = "all";
        state.region = val;
        applyFilters();
      },
    });
    dropdowns.category = createFilterDropdown(els.facetCategorySelect, {
      placeholder: "All Categories",
      searchable: true,
      onChange: (val) => {
        state.libraryMode = "all";
        state.category = val;
        applyFilters();
      },
    });
    dropdowns.sort = createFilterDropdown(els.sortSelect, {
      placeholder: "Sort: Featured & India",
      searchable: false,
      onChange: (val) => {
        state.sort = val || "featured";
        applyFilters();
      },
    });

    document.addEventListener("click", closeAllDropdowns);
    window.addEventListener("resize", () => {
      if (activeDropdown) activeDropdown.reposition();
    });
    window.addEventListener("scroll", (e) => {
      if (activeDropdown && !e.target?.closest?.(".cselect-menu")) {
        activeDropdown.reposition();
      }
    }, true);

    els.resetFiltersBtn.addEventListener("click", resetAllFilters);
    els.emptyResetBtn.addEventListener("click", resetAllFilters);

    els.activeFilterTags.addEventListener("click", (e) => {
      const tag = e.target.closest(".active-tag");
      if (!tag) return;
      const k = tag.dataset.clearKey;
      if (k === "search") els.searchInput.value = "";
      state[k] = "";
      applyFilters();
    });

    // Channel grid click (play or favorite)
    els.channelContainer.addEventListener("click", (e) => {
      const favBtn = e.target.closest("[data-fav-id]");
      if (favBtn) {
        e.stopPropagation();
        toggleFavorite(Number(favBtn.dataset.favId));
        return;
      }
      const card = e.target.closest(".channel-card");
      if (card) {
        playChannel(Number(card.dataset.channelId));
      }
    });

    // Related rail click
    els.relatedList.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rel-id]");
      if (btn) playChannel(Number(btn.dataset.relId));
    });

    // Player controls
    els.prevChannelBtn.addEventListener("click", () => stepChannel(-1));
    els.nextChannelBtn.addEventListener("click", () => stepChannel(1));
    els.playerFavBtn.addEventListener("click", () => {
      if (state.activeChannelId) toggleFavorite(state.activeChannelId);
    });
    els.qualitySelect.addEventListener("change", () => {
      if (state.hls) state.hls.currentLevel = Number(els.qualitySelect.value);
    });
    els.proxyModeSelect.addEventListener("change", () => {
      state.proxyMode = els.proxyModeSelect.value;
      localStorage.setItem(PROXY_MODE_KEY, state.proxyMode);
      if (state.activeChannelId) playChannel(state.activeChannelId);
    });
    els.retryProxyBtn.addEventListener("click", () => {
      if (state.activeChannelId) playChannel(state.activeChannelId, true);
    });
    els.pipBtn.addEventListener("click", async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await els.videoEl.requestPictureInPicture();
      } catch {
        showToast("Picture-in-Picture unavailable for this stream.");
      }
    });

    const copyCurrentUrl = () => {
      const ch = state.channelsById.get(state.activeChannelId);
      if (!ch) return;
      navigator.clipboard.writeText(ch.url).then(
        () => showToast("Stream URL copied to clipboard!"),
        () => showToast(ch.url)
      );
    };
    els.copyUrlBtn.addEventListener("click", copyCurrentUrl);
    els.copyStreamFallbackBtn.addEventListener("click", copyCurrentUrl);

    els.downloadM3uBtn.addEventListener("click", () => {
      const ch = state.channelsById.get(state.activeChannelId);
      if (!ch) return;
      const m3u = `#EXTM3U\n#EXTINF:-1 tvg-id="${ch.tvgId}" tvg-logo="${ch.logo}",${ch.name}\n${ch.url}\n`;
      const blob = new Blob([m3u], { type: "audio/x-mpegurl" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${ch.name.replace(/[^a-z0-9]+/gi, "_")}.m3u`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    els.closePlayerBtn.addEventListener("click", () => {
      destroyPlayers();
      els.videoEl.pause();
      els.videoEl.removeAttribute("src");
      els.playerSection.classList.add("hidden");
      state.activeChannelId = null;
      document.querySelectorAll(".channel-card.playing").forEach((el) => el.classList.remove("playing"));
    });

    // Load More & Infinite Scroll
    els.loadMoreBtn.addEventListener("click", renderMoreChannels);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && state.renderedCount < state.filtered.length) {
          renderMoreChannels();
        }
      },
      { rootMargin: "320px" }
    );
    observer.observe(els.loadMoreWrap);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
