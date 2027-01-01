(() => {
  "use strict";

  const view = document.getElementById("view");
  const base = new URL("./", location.href);
  const ownRawRoot = "https://raw.githubusercontent.com/exxxhaust/rompa-news/main/";
  const imagePattern = /^images\/[A-Za-z0-9_-]+\.png$/;
  const manifestLimit = 256 * 1024;
  let entries = null;
  let loading = false;
  let failed = false;

  function string(value, limit, isDetails = false) {
    if (typeof value !== "string") return "";
    value = value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
    if (isDetails) value = value.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/\n{3,}/g, "\n\n");
    return Array.from(value.trim()).slice(0, limit).join("");
  }

  function safeImage(value) {
    // Match the native feed parser and publisher byte-for-byte. No remote
    // branch, traversal, redirects via a URL parameter, or outside repository.
    if (typeof value !== "string" || value.length > 500 || /[\s\x00-\x1f\x7f\\]/.test(value) || !value.startsWith(ownRawRoot)) return "";
    return imagePattern.test(value.slice(ownRawRoot.length)) ? value : "";
  }

  function safeLink(value) {
    if (typeof value !== "string" || !value || new TextEncoder().encode(value).length > 500 || /[\s\x00-\x1f\x7f\\]/.test(value)) return "";
    const match = /^https:\/\/([^/?#]+)/.exec(value);
    if (!match) return "";
    const authority = /^([A-Za-z0-9.-]+)(?::([0-9]+))?$/.exec(match[1]);
    if (!authority) return "";
    const host = authority[1].toLowerCase();
    if (authority[2] && (Number(authority[2]) < 1 || Number(authority[2]) > 65535)) return "";
    const labels = host.split(".");
    const tld = labels[labels.length - 1];
    if (labels.length < 2 || labels.some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) return "";
    if (/^\d+$/.test(tld) || ["local","localhost","internal","lan","corp","home","localdomain"].includes(tld)) return "";
    let url;
    try { url = new URL(value); } catch { return ""; }
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  }

  async function readManifest(response) {
    const length = Number(response.headers.get("content-length"));
    if (length > manifestLimit) throw new Error("Manifest too large");
    if (!response.body) {
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > manifestLimit) throw new Error("Manifest too large");
      return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", {fatal: true});
    let size = 0, text = "";
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > manifestLimit) throw new Error("Manifest too large");
        text += decoder.decode(value, {stream: true});
      }
      text += decoder.decode();
      return JSON.parse(text);
    } finally {
      // Cancel any unfinished network stream even if decoding or size checks fail.
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  function normalize(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid news");
    if (!payload.home || payload.home.news == null) return [];
    if (!Array.isArray(payload.home.news)) throw new Error("Invalid news");
    // Preserve absolute slot positions, including deliberately empty cards.
    return payload.home.news.slice(0, 3).map((value, i) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const title = string(value.title, 60);
      const text = string(value.text, 400);
      const details = string(value.details, 4000, true);
      const image = safeImage(value.image);
      if (!title && !text && !details && !image) return null;
      return {
        id: i + 1,
        title: title || "Обновление",
        text,
        details,
        image,
        tag: string(value.tag, 24) || "Обновление",
        url: safeLink(value.url)
      };
    }).filter(Boolean);
  }

  function node(tag, className = "", text = "") {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  // Icons are constructed from static paths, never from content.json.
  function icon(kind) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", kind === "paper"
      ? "M7 3h7l4 4v14H7z M14 3v5h5 M10 12h5 M10 16h5"
      : "M5 12h14 M13 6l6 6-6 6");
    svg.append(path);
    return svg;
  }

  function arrow() {
    const a = node("span", "arrow");
    a.setAttribute("aria-hidden", "true");
    a.append(icon("arrow"));
    return a;
  }

  function intro() {
    const header = node("section", "intro");
    const eyebrow = node("p", "eyebrow");
    const dot = node("span", "section-dot");
    dot.setAttribute("aria-hidden", "true");
    eyebrow.append(dot, document.createTextNode("Журнал обновлений"));
    const heading = node("h1", "", "Что нового в ROMPA?");
    heading.tabIndex = -1;
    header.append(eyebrow, heading, node("p", "lead", "Новости проекта, изменения и новые возможности."));
    return header;
  }

  function artUnavailable(container, message) {
    container.replaceChildren();
    const placeholder = node("div", "no-art");
    const inner = node("div", "no-art-inner");
    const glyph = node("div", "no-art-icon");
    glyph.setAttribute("aria-hidden", "true");
    glyph.append(icon("paper"));
    inner.append(glyph, node("small", "", message));
    placeholder.append(inner);
    container.append(placeholder);
  }

  function cover(item, detail = false) {
    const container = node(detail ? "figure" : "div", detail ? "detail-art" : "card-art");
    if (!item.image) {
      artUnavailable(container, "Без обложки");
      return container;
    }
    const img = document.createElement("img");
    img.alt = detail ? "Иллюстрация к обновлению «" + item.title + "»" : "";
    img.decoding = "async";
    if (!detail) img.loading = "lazy";
    img.addEventListener("error", () => artUnavailable(container, "Обложка недоступна"), {once: true});
    img.src = item.image;
    container.append(img);
    return container;
  }

  function newsCard(item) {
    const link = node("a", "news-card");
    link.href = "#" + item.id;
    link.setAttribute("aria-label", "Открыть обновление: " + item.title);
    const body = node("div", "card-body");
    body.append(node("span", "tag", item.tag), node("h3", "", item.title));
    if (item.text) body.append(node("p", "card-summary", item.text));
    const tail = node("div", "card-tail");
    tail.append(node("span", "card-more", "Подробнее"), arrow());
    body.append(tail);
    link.append(cover(item), body);
    return link;
  }

  function listSection(items, heading = "Последние обновления") {
    const section = node("section");
    const header = node("div", "list-head");
    const h = node("h2", "", heading);
    header.append(h);
    const grid = node("div", "news-grid");
    items.forEach(item => grid.append(newsCard(item)));
    const n = items.length;
    const label = n === 1 ? "обновление" : "обновления";
    header.append(node("span", "list-count", n + " " + label));
    section.append(header, grid);
    return section;
  }

  function state(title, body, retry) {
    const section = node("section", "state-card");
    section.append(node("h2", "", title), node("p", "", body));
    if (retry) {
      const button = node("button", "cta", "Повторить");
      button.type = "button";
      button.addEventListener("click", load);
      section.append(button);
    }
    return section;
  }

  function list(invalidRoute = false) {
    view.append(intro());
    if (invalidRoute) view.append(state("Обновление не найдено", "Возможно, оно было заменено. Ниже — актуальные новости проекта.", false));
    if (entries.length) view.append(listSection(entries));
    else view.append(state("Пока нет обновлений", "Новые публикации появятся здесь, когда команда проекта их добавит.", false));
  }

  function paragraphs(value) {
    const container = node("div", "detail-copy");
    // Plain text only. Preserve line breaks, paragraphs, and punctuation.
    value.split(/\n\s*\n/).forEach(part => { if (part.trim()) container.append(node("p", "", part.trim())); });
    return container;
  }

  function ownDetail(url, item) {
    // When the card already links to this public article, do not duplicate
    // a button which merely opens the article's own URL in another tab.
    if (!url) return false;
    const u = new URL(url);
    const here = new URL("news.html", base);
    const samePage = u.origin === here.origin && u.pathname === here.pathname;
    const canonicalPage = u.origin === "https://exxxhaust.github.io" && u.pathname === "/rompa-news/news.html";
    return (samePage || canonicalPage) && u.hash === "#" + item.id;
  }

  function detail(item) {
    const article = node("article", "detail");
    const back = node("a", "back-link");
    back.href = "news.html";
    back.append(arrow(), document.createTextNode("Все обновления"));
    const header = node("header", "detail-head");
    const heading = node("h1", "", item.title);
    heading.tabIndex = -1;
    header.append(node("span", "tag", item.tag), heading);
    if (item.text) header.append(node("p", "detail-lead", item.text));
    article.append(back, header);
    if (item.image) article.append(cover(item, true));
    if (item.details && item.details !== item.text) article.append(paragraphs(item.details));
    if (item.url && !ownDetail(item.url, item)) {
      const link = node("a", "cta");
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.append(document.createTextNode("Открыть ссылку"), arrow());
      const actions = node("div", "detail-actions");
      actions.append(link, node("span", "link-host", new URL(item.url).hostname));
      article.append(actions);
    }
    const others = entries.filter(entry => entry.id !== item.id);
    if (others.length) {
      const related = node("div", "related");
      related.append(listSection(others, "Другие обновления"));
      article.append(related);
    }
    view.append(article);
    document.title = item.title + " · PROJECT ROMPA";
  }

  function render(focus = false) {
    view.replaceChildren();
    view.setAttribute("aria-busy", String(loading));
    document.title = "Обновления · PROJECT ROMPA";
    if (loading) {
      view.append(intro());
      const status = node("p", "loading", "Загружаем обновления…");
      status.setAttribute("role", "status");
      view.append(status);
    } else if (failed || entries === null) {
      view.append(intro(), state("Не удалось загрузить новости", "Проверьте подключение к интернету и попробуйте ещё раз.", true));
    } else {
      const match = /^#([1-3])$/.exec(location.hash);
      const item = match && entries.find(entry => entry.id === Number(match[1]));
      if (item) detail(item);
      else list(Boolean(location.hash && location.hash !== "#main"));
    }
    if (focus) {
      window.scrollTo(0, 0);
      const heading = view.querySelector("h1");
      if (heading) heading.focus({preventScroll: true});
    }
  }

  async function load() {
    if (loading) return;
    loading = true;
    failed = false;
    render();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(new URL("content.json", base), {
        cache: "no-cache", credentials: "same-origin", signal: controller.signal
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      entries = normalize(await readManifest(response));
    } catch {
      entries = null;
      failed = true;
    } finally {
      clearTimeout(timeout);
      loading = false;
      render();
    }
  }

  document.querySelector(".skip").addEventListener("click", event => {
    event.preventDefault();
    const main = document.getElementById("main");
    main.tabIndex = -1;
    main.focus({preventScroll: true});
    main.scrollIntoView({block: "start"});
  });
  window.addEventListener("hashchange", () => {
    // Skip-to-content is an accessibility action, not the article router.
    if (location.hash !== "#main") render(true);
  });
  load();
})();
