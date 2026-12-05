(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const STORAGE = {
    memes: "memeArchive.userMemes.v1",
    comments: "memeArchive.comments.v1",
    corrections: "memeArchive.corrections.v1"
  };
  const PALETTES = [
    ["#172c38", "#0b1823", "#80f2df"], ["#3b2034", "#1c1020", "#ffb3c8"],
    ["#27331b", "#121b0e", "#dfff54"], ["#302844", "#171221", "#c7adff"],
    ["#4a2d1c", "#20150f", "#ffc075"], ["#15373a", "#091d20", "#6fffe2"],
    ["#35343a", "#17171c", "#f2d16b"], ["#1e3152", "#0c182b", "#83c9ff"],
    ["#45242a", "#211114", "#ff9a91"], ["#243d2b", "#102017", "#9ef58b"],
    ["#382b1e", "#1a140e", "#f3cf8b"], ["#202c46", "#101522", "#9db7ff"]
  ];
  const CLOUD_COLORS = [
    "#ff6b6b", "#ff8e72", "#ffb56b", "#ffd166", "#f4f269", "#dfff54",
    "#b9f773", "#91f29a", "#65edbd", "#5ff7d5", "#5ff7ff", "#62d9ff",
    "#69baff", "#7798ff", "#9385ff", "#b28aff", "#cf8ef5", "#ef8fe8",
    "#ff8dcc", "#ff86ae", "#ff9c9c", "#f4a261", "#e9c46a", "#c7d66d",
    "#8bd3c7", "#8ecae6", "#90a8ed", "#b8a1d9", "#d59abf", "#f1a7c5"
  ];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dataEnvelope = window.MEME_DATA || {};
  const rawItems = Array.isArray(dataEnvelope) ? dataEnvelope : (dataEnvelope.items || []);
  const snapshot = dataEnvelope.snapshot || "2026-12-04";
  let allMemes = [];
  let currentMeme = null;
  let searchMatches = [];
  let activeResult = 0;
  let toastTimer = 0;

  function readStorage(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value == null ? fallback : value;
    } catch (_) {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      showToast("浏览器未允许本机存储，本次内容仅在当前页面保留。", 4500);
      return false;
    }
  }

  function safeUrl(value) {
    if (!value || typeof value !== "string") return "";
    try {
      const url = new URL(value, window.location.href);
      if (url.protocol === "http:" || url.protocol === "https:") return url.href;
    } catch (_) { /* Ignore invalid external links. */ }
    return "";
  }

  function numberOrNull(value) {
    if (value === null || value === "" || typeof value === "undefined") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function normalizeMeme(item, index) {
    const year = numberOrNull(item.year);
    const rawMonth = numberOrNull(item.month);
    return {
      id: String(item.id || `archive-${index + 1}`),
      name: String(item.name || item.title || "未命名梗").trim(),
      year,
      month: rawMonth >= 1 && rawMonth <= 12 ? Math.round(rawMonth) : null,
      source: String(item.source || "来源待考。").trim(),
      usage: String(item.usage || "使用语境待考。").trim(),
      views: numberOrNull(item.views),
      rank: numberOrNull(item.rank),
      video: safeUrl(item.video || item.videoUrl),
      image: safeUrl(item.image || item.cover),
      sourceUrls: Array.isArray(item.sourceUrls) ? item.sourceUrls.map(safeUrl).filter(Boolean) : [],
      origin: item.origin || (item.bvid ? "up" : "docx"),
      bvid: item.bvid || "",
      title: item.title || "",
      timeVerified: item.timeVerified !== false,
      sourceVerified: item.sourceVerified !== false,
      note: item.note || "",
      userAdded: item.userAdded === true
    };
  }

  function formatViews(views, exact) {
    if (views === null) return "暂无数据";
    if (exact) return `${Math.round(views).toLocaleString("zh-CN")} 次播放`;
    if (views >= 100000000) return `${(views / 100000000).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")} 亿`;
    if (views >= 10000) return `${(views / 10000).toFixed(views >= 1000000 ? 0 : 1).replace(/\.0$/, "")} 万`;
    return String(Math.round(views));
  }

  function timeSentence(meme) {
    const year = meme.year || "20xx";
    const month = meme.month ? String(meme.month).padStart(2, "0") : "xx";
    return `${year}年${month}月该梗横空出世，口口相传，我们居然是它看着长大的（bushi）`;
  }

  function showToast(message, duration = 3000) {
    clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").hidden = false;
    toastTimer = window.setTimeout(() => { $("toast").hidden = true; }, duration);
  }

  class WordCloud {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.shell = $("cloudShell");
      this.tooltip = $("wordTooltip");
      this.items = [];
      this.projected = [];
      this.hovered = null;
      this.rotationX = -0.16;
      this.rotationY = 0.35;
      this.zoom = 1;
      this.targetZoom = 1;
      this.paused = reducedMotion;
      this.dragging = false;
      this.dragDistance = 0;
      this.lastPointer = { x: 0, y: 0 };
      this.lastInteraction = 0;
      this.lastFrame = 0;
      this.running = false;
      this.frame = 0;
      this.width = 0;
      this.height = 0;
      this.bindEvents();
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.shell);
      this.resize();
      this.updateRotationButton();
    }

    setData(items) {
      const count = items.length;
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const knownViews = items.filter((item) => item.views !== null).map((item) => item.views);
      const minLog = knownViews.length ? Math.log(Math.min(...knownViews)) : 0;
      const maxLog = knownViews.length ? Math.log(Math.max(...knownViews)) : 1;
      const hash = (value) => {
        let result = 2166136261;
        for (const character of value) {
          result ^= character.codePointAt(0);
          result = Math.imul(result, 16777619);
        }
        return result >>> 0;
      };
      const shuffled = items.map((item, index) => ({ item, index, order: hash(item.id) })).sort((a, b) => a.order - b.order);
      this.items = shuffled.map(({ item, index }, positionIndex) => {
        const y = count === 1 ? 0 : 1 - (positionIndex / (count - 1)) * 2;
        const ring = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * positionIndex;
        const heat = item.views === null || maxLog === minLog ? 0 : (Math.log(item.views) - minLog) / (maxLog - minLog);
        return {
          item,
          x: Math.cos(theta) * ring,
          y,
          z: Math.sin(theta) * ring,
          size: 9.5 + heat * 14,
          color: CLOUD_COLORS[(positionIndex + index) % CLOUD_COLORS.length]
        };
      });
      $("cloudEmpty").hidden = count !== 0;
      this.draw(performance.now());
    }

    resize() {
      const rect = this.shell.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      this.width = rect.width;
      this.height = rect.height;
      this.canvas.width = Math.round(rect.width * ratio);
      this.canvas.height = Math.round(rect.height * ratio);
      this.canvas.style.width = `${rect.width}px`;
      this.canvas.style.height = `${rect.height}px`;
      this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      this.draw(performance.now());
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.lastFrame = performance.now();
      this.frame = requestAnimationFrame((time) => this.animate(time));
    }

    stop() {
      this.running = false;
      cancelAnimationFrame(this.frame);
      this.hideTooltip();
    }

    animate(time) {
      if (!this.running) return;
      const delta = Math.min(40, time - this.lastFrame || 16);
      this.lastFrame = time;
      if (!this.paused && !this.dragging && time - this.lastInteraction > 1800) {
        this.rotationY += delta * 0.000075;
      }
      this.zoom += (this.targetZoom - this.zoom) * (reducedMotion ? 1 : 0.14);
      this.draw(time);
      this.frame = requestAnimationFrame((next) => this.animate(next));
    }

    draw() {
      const ctx = this.ctx;
      if (!ctx || !this.width || !this.height) return;
      ctx.clearRect(0, 0, this.width, this.height);
      const mobile = this.width < 680;
      const centerX = this.width * (mobile ? 0.5 : 0.64);
      const topPadding = mobile ? 170 : 80;
      const bottomPadding = mobile ? 122 : 105;
      const usableHeight = Math.max(150, this.height - topPadding - bottomPadding);
      const centerY = topPadding + usableHeight / 2;
      const horizontalRadius = Math.min(
        this.width * (mobile ? 0.44 : 0.265),
        centerX - (mobile ? 12 : this.width * 0.34),
        this.width - centerX - 24
      );
      const verticalRadius = usableHeight / 2.36 * 0.96;
      const radius = Math.max(70, Math.min(horizontalRadius, verticalRadius)) * this.zoom;
      const cosY = Math.cos(this.rotationY);
      const sinY = Math.sin(this.rotationY);
      const cosX = Math.cos(this.rotationX);
      const sinX = Math.sin(this.rotationX);
      const truncate = (name, limit) => {
        const characters = Array.from(name);
        return characters.length > limit ? `${characters.slice(0, limit - 1).join("")}…` : name;
      };

      const candidates = this.items.map((point) => {
        const x1 = point.x * cosY - point.z * sinY;
        const z1 = point.x * sinY + point.z * cosY;
        const y1 = point.y * cosX - z1 * sinX;
        const z2 = point.y * sinX + z1 * cosX;
        const perspective = 0.82 + (z2 + 1) * 0.18;
        const fontSize = Math.max(7, point.size * perspective * Math.sqrt(this.zoom));
        const labelLimit = mobile ? 9 : (point.size > 19 ? 11 : 14);
        return {
          ...point,
          z2,
          label: truncate(point.item.name, labelLimit),
          screenX: centerX + x1 * radius * perspective,
          screenY: centerY + y1 * radius * perspective,
          fontSize,
          alpha: Math.min(0.94, Math.max(0.06, 0.08 + (z2 + 1) * 0.27 + Math.max(0, this.zoom - 1) * 0.28))
        };
      });
      const hoveredId = this.hovered ? this.hovered.item.id : "";
      candidates.sort((a, b) => (a.item.id === hoveredId ? -1 : b.item.id === hoveredId ? 1 : b.z2 - a.z2));
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const placed = [];
      const visible = [];
      const safeBottom = this.height - (mobile ? 90 : 82);
      for (const point of candidates) {
        ctx.font = `${point.item.rank && point.item.rank <= 20 ? 650 : 450} ${point.fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        point.hitWidth = ctx.measureText(point.label).width + 10;
        point.hitHeight = point.fontSize + 8;
        const outside = point.screenX - point.hitWidth / 2 < 12 || point.screenX + point.hitWidth / 2 > this.width - 12 || point.screenY - point.hitHeight / 2 < 12 || point.screenY + point.hitHeight / 2 > safeBottom;
        if (outside) continue;
        const overlaps = placed.some((other) =>
          Math.abs(point.screenX - other.x) < (point.hitWidth + other.width) / 2 + 7 &&
          Math.abs(point.screenY - other.y) < (point.hitHeight + other.height) / 2 + 4
        );
        if (overlaps) continue;
        point.visible = true;
        visible.push(point);
        placed.push({ x: point.screenX, y: point.screenY, width: point.hitWidth, height: point.hitHeight });
      }

      this.projected = visible.sort((a, b) => a.z2 - b.z2);
      this.shell.dataset.visible = String(visible.length);
      this.shell.dataset.total = String(this.items.length);
      // Wikiverse 式星座线：把同一年代、空间上靠近的可见梗星连成微弱星团
      const maxLink = radius * 0.9;
      const links = [];
      const linked = new Set();
      const yearOf = (p) => p.item.year;
      for (let i = 0; i < this.projected.length; i += 1) {
        const a = this.projected[i];
        if (yearOf(a) === null) continue;
        let best = null;
        let bestDist = Infinity;
        for (let j = 0; j < this.projected.length; j += 1) {
          if (i === j || yearOf(this.projected[j]) !== yearOf(a)) continue;
          const b = this.projected[j];
          const dx = a.screenX - b.screenX;
          const dy = a.screenY - b.screenY;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < bestDist) { bestDist = d; best = b; }
        }
        if (best && bestDist < maxLink) {
          const key = [a.item.id, best.item.id].sort().join("|");
          if (!linked.has(key)) {
            linked.add(key);
            links.push({ a, b: best, dist: bestDist, z: (a.z2 + best.z2) / 2, color: a.color });
          }
        }
      }
      links.sort((x, y) => x.z - y.z);
      ctx.lineWidth = 1;
      for (const link of links) {
        const closeness = 1 - link.dist / maxLink;
        ctx.globalAlpha = Math.min(0.18, (0.05 + closeness * 0.13) * (0.5 + (link.z + 1) * 0.28));
        ctx.strokeStyle = link.color;
        ctx.beginPath();
        ctx.moveTo(link.a.screenX, link.a.screenY);
        ctx.lineTo(link.b.screenX, link.b.screenY);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      for (const point of this.projected) {
        const isHovered = this.hovered && this.hovered.item.id === point.item.id;
        ctx.globalAlpha = isHovered ? 1 : point.alpha;
        ctx.fillStyle = point.color;
        ctx.font = `${point.item.rank && point.item.rank <= 20 ? 650 : 450} ${point.fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        if (isHovered || (point.item.rank && point.item.rank <= 5 && point.z2 > 0.55)) {
          ctx.shadowColor = point.color;
          ctx.shadowBlur = isHovered ? 16 : 9;
        }
        ctx.fillText(point.label, point.screenX, point.screenY);
        ctx.shadowBlur = 0;
      }
      ctx.globalAlpha = 1;
    }

    hitTest(x, y) {
      for (let index = this.projected.length - 1; index >= 0; index -= 1) {
        const point = this.projected[index];
        if (point.alpha < 0.15) continue;
        if (Math.abs(x - point.screenX) <= point.hitWidth / 2 && Math.abs(y - point.screenY) <= point.hitHeight / 2) return point;
      }
      return null;
    }

    pointerPosition(event) {
      const rect = this.canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }

    showTooltip(point, position) {
      if (!point) {
        this.hideTooltip();
        return;
      }
      this.tooltip.replaceChildren();
      const name = document.createElement("span");
      name.textContent = point.item.name;
      const meta = document.createElement("small");
      meta.textContent = point.item.rank ? `热度 #${point.item.rank} · ${formatViews(point.item.views)}` : `${point.item.year || "年份待考"} · 暂无播放数据`;
      this.tooltip.append(name, meta);
      this.tooltip.hidden = false;
      const tooltipWidth = 210;
      this.tooltip.style.left = `${Math.max(8, Math.min(this.width - tooltipWidth, position.x + 15))}px`;
      this.tooltip.style.top = `${Math.max(8, position.y - 52)}px`;
    }

    hideTooltip() {
      this.tooltip.hidden = true;
    }

    setZoom(value) {
      this.targetZoom = Math.max(0.65, Math.min(2.25, value));
      this.lastInteraction = performance.now();
      $("zoomLabel").textContent = `${Math.round(this.targetZoom * 100)}%`;
      if (reducedMotion) {
        this.zoom = this.targetZoom;
        this.draw();
      }
    }

    reset() {
      this.rotationX = -0.16;
      this.rotationY = 0.35;
      this.setZoom(1);
      this.lastInteraction = 0;
      this.draw();
    }

    flyTo(point) {
      if (reducedMotion) return false;
      this.targetZoom = Math.max(this.targetZoom, 1.7);
      this.lastInteraction = performance.now();
      return true;
    }

    toggleRotation() {
      this.paused = !this.paused;
      this.lastInteraction = 0;
      this.updateRotationButton();
    }

    updateRotationButton() {
      $("toggleRotation").textContent = this.paused ? "继续自转" : "暂停自转";
      $("toggleRotation").setAttribute("aria-pressed", String(this.paused));
    }

    bindEvents() {
      this.canvas.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        this.dragging = true;
        this.dragDistance = 0;
        this.lastPointer = this.pointerPosition(event);
        this.lastInteraction = performance.now();
        this.canvas.setPointerCapture(event.pointerId);
        this.hideTooltip();
      });
      this.canvas.addEventListener("pointermove", (event) => {
        const position = this.pointerPosition(event);
        if (this.dragging) {
          const dx = position.x - this.lastPointer.x;
          const dy = position.y - this.lastPointer.y;
          this.dragDistance += Math.abs(dx) + Math.abs(dy);
          this.rotationY += dx * 0.006;
          this.rotationX += dy * 0.006;
          this.lastPointer = position;
          this.lastInteraction = performance.now();
          this.hovered = null;
          this.draw();
        } else {
          this.hovered = this.hitTest(position.x, position.y);
          this.canvas.style.cursor = this.hovered ? "pointer" : "grab";
          this.showTooltip(this.hovered, position);
          this.draw();
        }
      });
      this.canvas.addEventListener("pointerup", (event) => {
        if (!this.dragging) return;
        const position = this.pointerPosition(event);
        this.dragging = false;
        if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
        if (this.dragDistance < 7) {
          const point = this.hitTest(position.x, position.y);
          if (point) {
            const id = point.item.id;
            const flew = this.flyTo(point);
            if (flew) {
              window.setTimeout(() => { window.location.hash = `#meme=${encodeURIComponent(id)}`; }, 230);
            } else {
              window.location.hash = `#meme=${encodeURIComponent(id)}`;
            }
          }
        }
      });
      this.canvas.addEventListener("pointercancel", () => { this.dragging = false; });
      this.canvas.addEventListener("pointerleave", () => {
        if (!this.dragging) {
          this.hovered = null;
          this.hideTooltip();
          this.draw();
        }
      });
      this.canvas.addEventListener("wheel", (event) => {
        event.preventDefault();
        this.setZoom(this.targetZoom + (event.deltaY < 0 ? 0.12 : -0.12));
      }, { passive: false });
      this.canvas.addEventListener("keydown", (event) => {
        const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", " ", "Home"];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        if (event.key === "ArrowLeft") this.rotationY -= 0.12;
        if (event.key === "ArrowRight") this.rotationY += 0.12;
        if (event.key === "ArrowUp") this.rotationX -= 0.12;
        if (event.key === "ArrowDown") this.rotationX += 0.12;
        if (event.key === "+" || event.key === "=") this.setZoom(this.targetZoom + 0.15);
        if (event.key === "-") this.setZoom(this.targetZoom - 0.15);
        if (event.key === " ") this.toggleRotation();
        if (event.key === "Home") this.reset();
        this.lastInteraction = performance.now();
        this.draw();
      });
    }
  }

  const cloud = new WordCloud($("wordCloud"));

  function refreshData() {
    const stored = readStorage(STORAGE.memes, []);
    const userMemes = Array.isArray(stored) ? stored : [];
    const seen = new Set();
    allMemes = [...rawItems, ...userMemes].map(normalizeMeme).filter((meme) => {
      if (!meme.name || seen.has(meme.id)) return false;
      seen.add(meme.id);
      return true;
    });
    updateStats();
    populateYearFilter();
    cloud.setData(allMemes);
    if (!$("searchDialog").open) renderSearch();
  }

  function updateStats() {
    $("memeCount").textContent = String(allMemes.length).padStart(3, "0");
    $("rankedCount").textContent = String(allMemes.filter((meme) => meme.views !== null).length).padStart(3, "0");
  }

  function populateYearFilter() {
    const select = $("yearFilter");
    const selected = select.value;
    const years = [...new Set(allMemes.map((meme) => meme.year).filter(Boolean))].sort((a, b) => b - a);
    select.replaceChildren(new Option("全部年份", ""));
    years.forEach((year) => select.add(new Option(`${year} 年`, String(year))));
    if (years.includes(Number(selected))) select.value = selected;
  }

  function fuzzyScore(meme, rawQuery) {
    const query = rawQuery.toLowerCase().replace(/\s+/g, "");
    if (!query) return 1;
    const name = meme.name.toLowerCase().replace(/\s+/g, "");
    const haystack = `${name}${meme.source}${meme.usage}`.toLowerCase().replace(/\s+/g, "");
    if (name === query) return 100;
    if (name.includes(query)) return 80 - name.indexOf(query) / 100;
    if (haystack.includes(query)) return 50;
    let cursor = 0;
    for (const character of query) {
      cursor = haystack.indexOf(character, cursor);
      if (cursor === -1) return 0;
      cursor += 1;
    }
    return 10;
  }

  function renderSearch() {
    const query = $("searchInput").value.trim();
    const year = Number($("yearFilter").value) || null;
    const month = Number($("monthFilter").value) || null;
    const sort = $("sortMode").value;
    searchMatches = allMemes.map((meme) => ({ meme, score: fuzzyScore(meme, query) })).filter(({ meme, score }) => {
      return score > 0 && (!year || meme.year === year) && (!month || meme.month === month);
    });
    searchMatches.sort((a, b) => {
      if (sort === "name") return a.meme.name.localeCompare(b.meme.name, "zh-Hans-CN");
      if (sort === "year") return (b.meme.year || 0) - (a.meme.year || 0) || (b.meme.month || 0) - (a.meme.month || 0) || b.score - a.score;
      const aViews = a.meme.views === null ? -1 : a.meme.views;
      const bViews = b.meme.views === null ? -1 : b.meme.views;
      return bViews - aViews || b.score - a.score || (a.meme.rank || 9999) - (b.meme.rank || 9999);
    });
    searchMatches = searchMatches.map((entry) => entry.meme);
    activeResult = Math.max(0, Math.min(activeResult, searchMatches.length - 1));
    $("searchSummary").replaceChildren();
    const summary = document.createElement("span");
    summary.append("找到 ");
    const strong = document.createElement("strong");
    strong.textContent = String(searchMatches.length);
    summary.append(strong, " 个记忆碎片 · 热度排名不虚构缺失播放量");
    $("searchSummary").append(summary);

    const fragment = document.createDocumentFragment();
    searchMatches.forEach((meme, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `search-result${index === activeResult ? " active" : ""}`;
      button.dataset.id = meme.id;
      button.dataset.index = String(index);

      const rank = document.createElement("span");
      rank.className = `result-rank${meme.rank && meme.rank <= 20 ? " top" : ""}`;
      rank.textContent = meme.rank ? `#${String(meme.rank).padStart(3, "0")}` : "DOC";
      const center = document.createElement("span");
      const name = document.createElement("span");
      name.className = "result-name";
      name.textContent = meme.name;
      const meta = document.createElement("span");
      meta.className = "result-meta";
      meta.textContent = `${meme.year || "年份待考"}${meme.month ? `.${String(meme.month).padStart(2, "0")}` : ""} · ${meme.origin === "up" ? "梗百科视频档案" : meme.userAdded ? "本机新增" : meme.origin === "extra" ? "多渠道补充" : "DOCX 年度档案"}`;
      center.append(name, meta);
      const views = document.createElement("span");
      views.className = "result-views";
      views.textContent = formatViews(meme.views);
      const caption = document.createElement("small");
      caption.textContent = meme.views === null ? "不参与热度排名" : "播放热度";
      views.append(caption);
      button.append(rank, center, views);
      fragment.append(button);
    });
    if (!searchMatches.length) {
      const empty = document.createElement("div");
      empty.className = "search-no-result";
      empty.textContent = query || year || month ? "这片轨道暂时没有回应。换个关键词或时间试试。" : "还没有词条，点击“添加梗”点亮第一颗星。";
      fragment.append(empty);
    }
    $("searchResults").replaceChildren(fragment);
  }

  function updateActiveResult(nextIndex) {
    if (!searchMatches.length) return;
    activeResult = (nextIndex + searchMatches.length) % searchMatches.length;
    $("searchResults").querySelectorAll(".search-result").forEach((element, index) => element.classList.toggle("active", index === activeResult));
    const active = $("searchResults").querySelector(`[data-index="${activeResult}"]`);
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  function openSearch() {
    closeAllDialogs();
    activeResult = 0;
    renderSearch();
    $("searchDialog").showModal();
    window.setTimeout(() => $("searchInput").focus(), 30);
  }

  function openDialog(id) {
    closeAllDialogs();
    $(id).showModal();
  }

  function closeAllDialogs() {
    document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  }

  function makeChip(text, verified) {
    const chip = document.createElement("span");
    chip.className = `metric-chip${verified ? " verified" : ""}`;
    chip.textContent = text;
    return chip;
  }

  function renderEvidence(meme) {
    const content = $("evidenceContent");
    const fragment = document.createDocumentFragment();
    const data = document.createElement("p");
    data.textContent = meme.views === null
      ? "播放数据：暂无数据。此条不参与梗热度排名，未使用估算值补齐。"
      : `播放数据：${formatViews(meme.views, true)}；来自 UP 主“梗百科”公开视频合集，快照日期 ${snapshot}。`;
    const archive = document.createElement("p");
    archive.textContent = meme.origin === "up"
      ? `档案类型：UP 主播放量前 200 词云档案${meme.title ? `；原视频：${meme.title}` : "。"}`
      : meme.userAdded ? "档案类型：当前浏览器本机新增。" : "档案类型：DOCX 年度档案补录。";
    const verification = document.createElement("p");
    const unknown = [];
    if (!meme.month) unknown.push("月份");
    if (!meme.timeVerified) unknown.push("时间");
    if (!meme.sourceVerified) unknown.push("来源");
    verification.textContent = unknown.length ? `待考项：${[...new Set(unknown)].join("、")}。欢迎通过下方修正按钮补充可靠出处。` : "时间与来源已按现有资料整理；仍欢迎补充更可靠的一手出处。";
    fragment.append(data, archive, verification);
    if (meme.note) {
      const note = document.createElement("p");
      note.textContent = `编校注：${meme.note}`;
      fragment.append(note);
    }
    const evidenceUrls = meme.sourceUrls.filter((url) => url !== meme.video);
    if (evidenceUrls.length) {
      const links = document.createElement("p");
      links.append("考据链接：");
      evidenceUrls.forEach((url, index) => {
        if (index) links.append(" · ");
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.textContent = `出处 ${index + 1}`;
        links.append(anchor);
      });
      fragment.append(links);
    }
    content.replaceChildren(fragment);
  }

  function shuffle(array) {
    const copy = array.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function openRandomMeme() {
    if (!allMemes.length) return;
    const meme = allMemes[Math.floor(Math.random() * allMemes.length)];
    window.location.hash = `#meme=${encodeURIComponent(meme.id)}`;
  }

  function renderRelated(meme) {
    const section = $("relatedSection");
    const box = $("relatedChips");
    const sameYear = allMemes.filter((item) => item.id !== meme.id && item.year !== null && item.year === meme.year);
    let pool = sameYear.slice();
    if (pool.length < 6) {
      const rest = allMemes.filter((item) => item.id !== meme.id && !pool.includes(item));
      pool = pool.concat(shuffle(rest).slice(0, 8 - pool.length));
    }
    const picks = shuffle(pool).slice(0, 8);
    if (!picks.length) { section.hidden = true; return; }
    section.hidden = false;
    box.replaceChildren();
    picks.forEach((item) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "related-chip";
      chip.textContent = item.name;
      chip.title = item.rank ? `热度 #${item.rank}` : (item.year ? `${item.year} 年` : "暂无数据");
      chip.addEventListener("click", () => { window.location.hash = `#meme=${encodeURIComponent(item.id)}`; });
      box.append(chip);
    });
  }

  function showDetail(meme) {
    if (!meme) {
      window.location.hash = "#home";
      showToast("没有找到这颗梗星，它可能只存在于另一台设备。", 4000);
      return;
    }
    currentMeme = meme;
    cloud.stop();
    closeAllDialogs();
    $("homeView").hidden = true;
    $("detailView").hidden = false;
    const palette = PALETTES[Math.floor(Math.random() * PALETTES.length)];
    $("detailView").style.setProperty("--detail-bg", palette[0]);
    $("detailView").style.setProperty("--detail-bg2", palette[1]);
    $("detailView").style.setProperty("--detail-accent", palette[2]);
    document.title = `${meme.name} · 梗百科`;
    $("memeName").textContent = `此梗为“${meme.name}”`;
    $("memeTime").textContent = timeSentence(meme);
    $("detailIndex").textContent = meme.rank ? String(meme.rank).padStart(2, "0") : "∞";
    $("memeSource").textContent = `此梗诞生于${meme.source}`;
    $("memeUsage").textContent = `如果人类遇到以下情况可以抛出该梗，得到大家的注目——“你这家伙很懂嘛~”：${meme.usage}`;
    $("memeMetrics").replaceChildren(
      makeChip(meme.rank ? `热度排名 #${meme.rank}` : "暂无热度排名", Boolean(meme.rank)),
      makeChip(formatViews(meme.views, meme.views !== null), meme.views !== null),
      makeChip(meme.userAdded ? "本机新增" : meme.origin === "up" ? "UP 主视频档案" : meme.origin === "extra" ? "多渠道补充" : "DOCX 年度档案", false)
    );
    $("imageSection").hidden = !meme.image;
    if (meme.image) {
      $("memeImage").src = meme.image;
      $("memeImage").alt = `“${meme.name}”相关图片`;
      $("imageCaption").textContent = meme.origin === "up" ? "梗百科视频封面 · 点击视频链接可查看完整档案" : "此梗的图片记忆";
    }
    $("videoSection").hidden = !meme.video;
    if (meme.video) {
      $("memeVideo").href = meme.video;
      $("memeVideoUrl").textContent = meme.video;
      $("memeVideo").setAttribute("aria-label", `打开“${meme.name}”的视频档案`);
    } else {
      $("memeVideo").removeAttribute("href");
      $("memeVideoUrl").textContent = "";
    }
    renderEvidence(meme);
    renderRelated(meme);
    $("commentForm").reset();
    $("commentChars").textContent = "0";
    renderComments(meme.id);
    window.scrollTo(0, 0);
  }

  function showHome() {
    currentMeme = null;
    closeAllDialogs();
    $("detailView").hidden = true;
    $("homeView").hidden = false;
    document.title = "梗百科 · 宇宙！臣服于人类的梗之艺术下吧！";
    cloud.resize();
    cloud.start();
  }

  function route() {
    const hash = window.location.hash;
    if (hash.startsWith("#meme=")) {
      let id = "";
      try { id = decodeURIComponent(hash.slice(6)); } catch (_) { id = hash.slice(6); }
      const meme = allMemes.find((item) => item.id === id);
      showDetail(meme);
    } else {
      showHome();
    }
  }

  function getCommentStore() {
    const store = readStorage(STORAGE.comments, {});
    return store && typeof store === "object" && !Array.isArray(store) ? store : {};
  }

  function renderComments(id) {
    const store = getCommentStore();
    const comments = Array.isArray(store[id]) ? store[id] : [];
    $("commentCount").textContent = `${comments.length} 则回响`;
    const fragment = document.createDocumentFragment();
    if (!comments.length) {
      const empty = document.createElement("p");
      empty.className = "comment-empty";
      empty.textContent = "这里还很安静。第一份梗回忆，等你来写下。";
      fragment.append(empty);
    } else {
      comments.slice().reverse().forEach((comment) => {
        const card = document.createElement("article");
        card.className = "comment-card";
        const header = document.createElement("header");
        const author = document.createElement("strong");
        author.textContent = comment.author || "一位路过的梗同志";
        const time = document.createElement("time");
        const date = new Date(comment.createdAt);
        time.dateTime = comment.createdAt;
        time.textContent = Number.isNaN(date.getTime()) ? "时间未知" : date.toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
        header.append(author, time);
        const text = document.createElement("p");
        text.textContent = comment.text;
        card.append(header, text);
        fragment.append(card);
      });
    }
    $("commentList").replaceChildren(fragment);
  }

  function submitComment(event) {
    event.preventDefault();
    if (!currentMeme) return;
    const text = $("commentText").value.trim();
    if (!text) {
      $("commentText").focus();
      return;
    }
    const store = getCommentStore();
    const comments = Array.isArray(store[currentMeme.id]) ? store[currentMeme.id] : [];
    comments.push({ author: $("commentAuthor").value.trim().slice(0, 24), text: text.slice(0, 500), createdAt: new Date().toISOString() });
    store[currentMeme.id] = comments;
    writeStorage(STORAGE.comments, store);
    $("commentForm").reset();
    $("commentChars").textContent = "0";
    renderComments(currentMeme.id);
    showToast("回忆已保存在这颗梗星上。仅存储于当前浏览器。", 4000);
  }

  function submitMeme(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const fields = new FormData(form);
    const stored = readStorage(STORAGE.memes, []);
    const userMemes = Array.isArray(stored) ? stored : [];
    const meme = {
      id: `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name: String(fields.get("name")).trim(),
      year: Number(fields.get("year")),
      month: Number(fields.get("month")) || null,
      source: String(fields.get("source")).trim(),
      usage: String(fields.get("usage")).trim(),
      video: String(fields.get("video")).trim(),
      image: String(fields.get("image")).trim(),
      views: null,
      rank: null,
      origin: "user",
      userAdded: true,
      timeVerified: Boolean(fields.get("month")),
      sourceVerified: true,
      sourceUrls: []
    };
    userMemes.push(meme);
    writeStorage(STORAGE.memes, userMemes);
    form.reset();
    form.elements.year.value = "2026";
    $("addDialog").close();
    refreshData();
    showToast("新梗星已送入宇宙，播放量保留为“暂无数据”。", 3500);
    window.location.hash = `#meme=${encodeURIComponent(meme.id)}`;
  }

  function submitCorrection(event) {
    event.preventDefault();
    if (!currentMeme) return;
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const fields = new FormData(form);
    const stored = readStorage(STORAGE.corrections, []);
    const corrections = Array.isArray(stored) ? stored : [];
    corrections.push({
      id: `correction-${Date.now().toString(36)}`,
      memeId: currentMeme.id,
      memeName: currentMeme.name,
      type: fields.get("type"),
      message: String(fields.get("message")).trim(),
      reference: String(fields.get("reference")).trim(),
      createdAt: new Date().toISOString()
    });
    writeStorage(STORAGE.corrections, corrections);
    form.reset();
    $("correctionDialog").close();
    showToast("修正提案已保存在本机。感谢这位梗同志！", 4000);
  }

  function bindInterface() {
    for (let month = 1; month <= 12; month += 1) {
      $("monthFilter").add(new Option(`${String(month).padStart(2, "0")} 月`, String(month)));
      $("addForm").elements.month.add(new Option(`${String(month).padStart(2, "0")} 月`, String(month)));
    }
    $("openSearch").addEventListener("click", openSearch);
    $("openAdd").addEventListener("click", () => openDialog("addDialog"));
    $("emptyAdd").addEventListener("click", () => openDialog("addDialog"));
    $("backHome").addEventListener("click", () => { window.location.hash = "#home"; });
    $("zoomIn").addEventListener("click", () => cloud.setZoom(cloud.targetZoom + 0.2));
    $("zoomOut").addEventListener("click", () => cloud.setZoom(cloud.targetZoom - 0.2));
    $("resetCloud").addEventListener("click", () => cloud.reset());
    $("toggleRotation").addEventListener("click", () => cloud.toggleRotation());
    $("randomMeme").addEventListener("click", openRandomMeme);
    $("searchInput").addEventListener("input", () => { activeResult = 0; renderSearch(); });
    ["yearFilter", "monthFilter", "sortMode"].forEach((id) => $(id).addEventListener("change", () => { activeResult = 0; renderSearch(); }));
    $("searchResults").addEventListener("click", (event) => {
      const result = event.target.closest(".search-result");
      if (!result) return;
      $("searchDialog").close();
      window.location.hash = `#meme=${encodeURIComponent(result.dataset.id)}`;
    });
    $("searchDialog").addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") { event.preventDefault(); updateActiveResult(activeResult + 1); }
      if (event.key === "ArrowUp") { event.preventDefault(); updateActiveResult(activeResult - 1); }
      if (event.key === "Enter" && !event.isComposing && searchMatches.length) {
        event.preventDefault();
        const meme = searchMatches[activeResult];
        $("searchDialog").close();
        window.location.hash = `#meme=${encodeURIComponent(meme.id)}`;
      }
    });
    document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => $(button.dataset.close).close()));
    document.querySelectorAll("dialog").forEach((dialog) => dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    }));
    document.addEventListener("keydown", (event) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.activeElement.isContentEditable;
      if (!typing && !document.querySelector("dialog[open]")) {
        if (event.key === "/") { event.preventDefault(); openSearch(); }
        if (event.key === "r" || event.key === "R") { event.preventDefault(); openRandomMeme(); }
      }
    });
    $("commentText").addEventListener("input", (event) => { $("commentChars").textContent = String(event.target.value.length); });
    $("commentForm").addEventListener("submit", submitComment);
    $("addForm").addEventListener("submit", submitMeme);
    $("openCorrection").addEventListener("click", () => {
      if (!currentMeme) return;
      $("correctionForm").reset();
      $("correctionFor").textContent = `正在修订：${currentMeme.name}。提案会保存在当前浏览器，不会伪装成已经联网提交。`;
      openDialog("correctionDialog");
    });
    $("correctionForm").addEventListener("submit", submitCorrection);
    $("memeImage").addEventListener("error", () => {
      $("imageCaption").textContent = "图片暂时未能载入，可能是来源站点的访问限制；原始链接仍保留在档案数据中。";
      $("memeImage").style.opacity = "0.25";
    });
    $("memeImage").addEventListener("load", () => { $("memeImage").style.opacity = "1"; });
    window.addEventListener("hashchange", route);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) cloud.stop();
      else if ($("homeView").hidden === false) cloud.start();
    });
  }

  bindInterface();
  refreshData();
  $("cloudLoading").hidden = true;
  route();
})();
