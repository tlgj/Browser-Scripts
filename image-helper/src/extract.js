  // =========================================================
  // 2) 提取候选图片
  // =========================================================
  function normalizeToAbs(url) {
    if (!url) return null;
    const s = String(url).trim();
    if (!s) return null;
    if (/^(data:|blob:|javascript:)/i.test(s)) return null;
    try {
      return new URL(s, location.href).toString();
    } catch {
      return null;
    }
  }

  // 按 HTML 规范思路解析 srcset：URL 以空白为界（URL 内部允许逗号，如 Cloudinary/Scene7 变换段），
  // 候选之间以“URL 尾随逗号”或“descriptor 之后的逗号”分隔，不能简单按逗号切分
  function pickBestFromSrcset(srcset) {
    if (!srcset) return null;
    const s = String(srcset);
    const len = s.length;
    let pos = 0;
    let best = null;

    while (pos < len) {
      // 跳过候选间的空白与逗号
      while (pos < len && /[\s,]/.test(s[pos])) pos++;
      if (pos >= len) break;

      // URL 段：遇到空白结束
      let end = pos;
      while (end < len && !/\s/.test(s[end])) end++;
      let url = s.slice(pos, end);
      pos = end;

      let score = 0;
      let wHint = 0;
      let density = 0;

      if (url.endsWith(",")) {
        // 无 descriptor 的候选以尾随逗号结尾
        url = url.slice(0, -1);
      } else {
        while (pos < len && /\s/.test(s[pos])) pos++;
        const dStart = pos;
        while (pos < len && !/[\s,]/.test(s[pos])) pos++;
        const desc = s.slice(dStart, pos);
        if (pos < len && s[pos] === ",") pos++;

        const mw = desc.match(/^(\d+)w$/i);
        if (mw) {
          wHint = parseInt(mw[1], 10);
          score = wHint;
        }
        const mx = desc.match(/^(\d+(?:\.\d+)?)x$/i);
        if (mx) {
          density = parseFloat(mx[1]);
          score = density * 10000;
        }
      }

      if (!url) continue;
      if (!best || score > best.score) best = { url, score, wHint, density };
    }
    return best;
  }

  function getExt(urlStr) {
    try {
      const u = new URL(urlStr);
      const fn = u.pathname.split("/").pop() || "";
      const m = fn.match(/\.([a-z0-9]+)$/i);
      return m ? m[1].toLowerCase() : "";
    } catch {
      return "";
    }
  }

  function guessExtFromUrl(urlStr, extFromPath) {
    if (extFromPath) return extFromPath;
    const match = urlStr.match(/\$(zoom2000(png|jpg))\$/i);
    return match ? match[2] : "";
  }

  function safeFilenameFromUrl(urlStr, fallbackExt = "jpg") {
    try {
      const u = new URL(urlStr);
      const pathname = u.pathname;
      let name = pathname.split("/").pop() || "image";
      // 清理文件名中的特殊字符
      name = sanitizeFilename(name, 200);
      if (/\.[a-z0-9]+$/i.test(name)) return name;
      return `${name}.${fallbackExt}`;
    } catch {
      return `image.${fallbackExt}`;
    }
  }

  function getFileName(urlStr, fallbackExt) {
    try {
      const u = new URL(urlStr);
      let name = u.pathname.split("/").pop() || "";
      // 安全解码并清理特殊字符
      try {
        name = decodeURIComponent(name);
      } catch {
        // 如果解码失败，使用原始名称
      }
      // 清理文件名中的特殊字符（仅用于显示，保留较长限制）
      name = sanitizeFilename(name, 200);
      if (!/\.[a-z0-9]+$/i.test(name) && fallbackExt)
        name = `${name}.${fallbackExt}`;
      return name || "(无文件名)";
    } catch {
      return "(无文件名)";
    }
  }

  function getMinSideHintFromImg(img) {
    // 优先使用 naturalWidth/Height（实际尺寸）
    let w = img.naturalWidth || 0;
    let h = img.naturalHeight || 0;

    // 如果无法获取实际尺寸，尝试使用 clientWidth/clientHeight（显示尺寸）
    if (!w || !h) {
      w = img.clientWidth || 0;
      h = img.clientHeight || 0;
    }

    // 如果仍然无法获取，返回 0
    if (!w || !h) return 0;

    return Math.min(w, h);
  }

  function extractCandidates() {
    const seen = new Set();
    const list = [];

    // minSideHint：0 表示"尺寸未知"（不参与分辨率过滤），>0 表示已知最短边
    const add = (rawUrl, minSideHint = 0) => {
      const abs = normalizeToAbs(rawUrl);
      if (!abs) return;
      if (seen.has(abs)) return;
      seen.add(abs);
      list.push({ rawUrl: abs, minSideHint: minSideHint || 0 });
    };

    // srcset / image-set 的最短边推断：
    // - w 描述符（800w）直接给出宽度
    // - x 密度描述符（2x/3x）需要基准宽度换算，拿不到基准宽度时返回 0（未知）
    const resolveSrcsetMinSide = (best, baseWidth = 0) => {
      if (!best) return 0;
      if (best.wHint) return best.wHint;
      if (best.density && baseWidth) return Math.round(baseWidth * best.density);
      return 0;
    };

    const addUrlsFromCssText = (cssText) => {
      if (!cssText || cssText === "none") return;

      const urlMatches = cssText.matchAll(/url\(["']?(.*?)["']?\)/gi);
      for (const m of urlMatches) add(m[1], 0);

      // 兼容 -webkit-image-set 与 url() 包裹；先归一化成 srcset 形态再复用 pickBestFromSrcset
      const imageSetMatches = cssText.matchAll(
        /(?:-webkit-)?image-set\(((?:\([^)]*\)|[^)])*)\)/gi
      );
      for (const match of imageSetMatches) {
        const body = (match[1] || "")
          .replace(/type\([^)]*\)/gi, " ")
          .replace(/url\(/gi, " ")
          .replace(/["']/g, "")
          .replace(/\)/g, " ");
        const best = pickBestFromSrcset(body);
        if (best?.url) add(best.url, resolveSrcsetMinSide(best));
      }
    };

    const addBestSrcset = (srcset, baseWidth = 0) => {
      if (!srcset) return;
      const best = pickBestFromSrcset(srcset);
      if (best?.url) add(best.url, resolveSrcsetMinSide(best, baseWidth));
    };

    const addJsonImageValues = (value, depth = 0) => {
      if (depth > 4 || value == null) return;
      if (typeof value === "string") {
        const trimmed = value.trim();
        if (!trimmed) return;
        if (
          /\.(?:jpe?g|png|gif|webp|avif|bmp|svg)(?:[?#]|$)/i.test(trimmed) ||
          /[?&](?:image|img|format)=/i.test(trimmed)
        ) {
          add(trimmed, 0);
          return;
        }
        if (/^https?:\/\//i.test(trimmed) || /^(?:\/\/|\/)/.test(trimmed)) {
          if (
            /\/(?:images?|media|product|gallery|content|uploads?)\//i.test(
              trimmed
            )
          ) {
            add(trimmed, 0);
          }
        }
        return;
      }
      if (Array.isArray(value)) {
        for (const item of value) addJsonImageValues(item, depth + 1);
        return;
      }
      if (typeof value !== "object") return;

      for (const [key, val] of Object.entries(value)) {
        const lowerKey = String(key || "").toLowerCase();
        if (
          /(^|[_-])(image|img|thumb|thumbnail|picture|zoom|src|srcset|avatar)([_-]|$)/.test(
            lowerKey
          ) ||
          /(^|[_-])(gallery|images|media)([_-]|$)/.test(lowerKey)
        ) {
          addJsonImageValues(val, depth + 1);
        }
      }
    };

    const addJsonStringIfLikelyImagePayload = (raw, sourceHint = "") => {
      if (!raw) return;
      const trimmed = raw.trim();
      if (!trimmed) return;

      const lowerSource = String(sourceHint || "").toLowerCase();
      const lowerRaw = trimmed.slice(0, 400).toLowerCase();
      const looksLikeImagePayload =
        /(?:image|img|thumb|thumbnail|gallery|media|picture|zoom|src|srcset)/.test(
          lowerSource
        ) ||
        /(?:image|img|thumb|thumbnail|gallery|media|picture|zoom|src|srcset)/.test(
          lowerRaw
        );
      if (!looksLikeImagePayload) return;

      try {
        addJsonImageValues(JSON.parse(trimmed));
      } catch {
        if (
          /\.(?:jpe?g|png|gif|webp|avif|bmp|svg)(?:[?#]|$)/i.test(trimmed) ||
          /[?&](?:image|img|format)=/i.test(trimmed)
        ) {
          add(trimmed, 0);
        }
      }
    };

    const parseScriptJsonForImages = (script) => {
      const raw = script.textContent || "";
      if (!raw) return;

      const lowerId = String(script.id || "").toLowerCase();
      const lowerClass = String(script.className || "").toLowerCase();
      const lowerType = String(script.type || "").toLowerCase();
      const hintText = `${lowerId} ${lowerClass} ${lowerType}`;
      const isNextData = lowerId === "__next_data__";
      const isLdJson = lowerType === "application/ld+json";
      const shouldParseJson =
        isNextData ||
        isLdJson ||
        /(?:image|img|gallery|media|product)/.test(hintText) ||
        /(?:image|img|gallery|media|product)/.test(
          raw.slice(0, 400).toLowerCase()
        );

      if (!shouldParseJson) return;

      try {
        addJsonImageValues(JSON.parse(raw));
      } catch {
        const matches = raw.matchAll(
          /https?:\/\/[^\s"'<>]+(?:jpe?g|png|gif|webp|avif|bmp|svg)(?:[^\s"'<>]*)/gi
        );
        for (const m of matches) add(m[0], 0);
      }
    };

    const LAZY_URL_ATTRS = [
      "data-src",
      "data-original",
      "data-lazy",
      "data-lazy-src",
      "data-url",
      "data-image",
      "data-img",
      "data-zoom",
      "data-zoom-image",
      "data-large_image",
      "data-highres",
      "data-hires",
      "data-full",
      "data-full-url",
      "data-image-src",
      "data-original-src",
      "data-fullsize",
      "data-src-large",
      "data-media",
      "data-thumb",
      "data-fancybox",
    ];
    const LAZY_SRCSET_ATTRS = ["data-srcset", "data-lazy-srcset"];

    document.querySelectorAll("img, source").forEach((el) => {
      const tagName = el.tagName.toLowerCase();

      // 密度描述符（2x/3x）换算宽度需要基准宽度：
      // <img> 用自身 naturalWidth，<source> 回退到同一 <picture> 内的 <img>
      const baseWidth =
        tagName === "img"
          ? el.naturalWidth || el.clientWidth || 0
          : el.parentElement?.querySelector?.("img")?.naturalWidth || 0;

      addBestSrcset(el.getAttribute("srcset"), baseWidth);

      if (tagName === "img") {
        const src = el.currentSrc || el.src;
        if (src) add(src, getMinSideHintFromImg(el));
      }

      for (const a of LAZY_URL_ATTRS) {
        const v = el.getAttribute(a);
        if (v) add(v, 0);
      }
      for (const a of LAZY_SRCSET_ATTRS) {
        addBestSrcset(el.getAttribute(a), baseWidth);
      }
    });

    document
      .querySelectorAll(
        'meta[property="og:image"][content], meta[name="og:image"][content]'
      )
      .forEach((m) => add(m.getAttribute("content"), 0));
    document
      .querySelectorAll('link[rel="preload"][as="image"][href]')
      .forEach((l) => add(l.getAttribute("href"), 0));
    document
      .querySelectorAll('script[type="application/ld+json"]')
      .forEach((script) => {
        parseScriptJsonForImages(script);
      });

    const IMG_EXT_RE = /\.(?:jpe?g|png|gif|webp|avif|bmp|svg)(?:[?#]|$)/i;
    document.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href");
      if (href && IMG_EXT_RE.test(href)) add(href, 0);
    });

    document
      .querySelectorAll('[style*="url("], [style*="image-set("]')
      .forEach((el) => {
        addUrlsFromCssText(el.getAttribute("style") || "");
      });

    if (SETTINGS.enhancedImageDiscovery) {
      document
        .querySelectorAll("[data-gallery], [data-images], [data-media]")
        .forEach((el) => {
          for (const attrName of [
            "data-gallery",
            "data-images",
            "data-media",
          ]) {
            addJsonStringIfLikelyImagePayload(
              el.getAttribute(attrName),
              attrName
            );
          }
        });

      document
        .querySelectorAll(
          'script[type="application/json"], script#__NEXT_DATA__'
        )
        .forEach((script) => {
          parseScriptJsonForImages(script);
        });
    }

    if (SETTINGS.scanBackgroundImages) {
      const all = document.getElementsByTagName("*");
      if (all.length <= SETTINGS.maxElementsForBgScan) {
        for (let i = 0; i < all.length; i++) {
          addUrlsFromCssText(getComputedStyle(all[i]).backgroundImage);
        }
      }
    }

    return list;
  }

  // =========================================================
  // 3) Content-Length 过滤
  // =========================================================
  function parseLengthFromHeaders(headers) {
    const h = headers || "";

    let m = h.match(/content-range:\s*bytes\s+\d+-\d+\/(\d+)/i);
    if (m) return parseInt(m[1], 10);

    m = h.match(/content-length:\s*(\d+)/i);
    if (m) return parseInt(m[1], 10);

    return null;
  }

  // Content-Length 探测缓存：避免同一 URL 在一次扫描/多次重扫中重复 HEAD/Range
  // value = Promise<number|null>（保证并发请求去重）
  // 设容量上限，避免长时间浏览大量图片时无限增长；超出后淘汰最早插入的条目
  const CONTENT_LENGTH_CACHE_MAX = 500;
  const contentLengthProbeCache = new Map();

  function setProbeCacheEntry(url, promise) {
    contentLengthProbeCache.set(url, promise);
    while (contentLengthProbeCache.size > CONTENT_LENGTH_CACHE_MAX) {
      const oldestKey = contentLengthProbeCache.keys().next().value;
      if (oldestKey === undefined) break;
      contentLengthProbeCache.delete(oldestKey);
    }
  }

  function probeContentLength(url) {
    if (!url) return Promise.resolve(null);

    const cached = contentLengthProbeCache.get(url);
    if (cached) return cached;

    const p = (async () => {
      const timeoutMs = 8000;

      const doHEAD = () =>
        new Promise((resolve) => {
          GM_xmlhttpRequest({
            method: "HEAD",
            url,
            timeout: timeoutMs,
            onload: (res) =>
              resolve(parseLengthFromHeaders(res.responseHeaders)),
            onerror: () => resolve(null),
            ontimeout: () => resolve(null),
          });
        });

      const doRangedGET = () =>
        new Promise((resolve) => {
          let finished = false;
          let req = null;

          const done = (v) => {
            if (finished) return;
            finished = true;
            resolve(v);
          };

          req = GM_xmlhttpRequest({
            method: "GET",
            url,
            headers: { Range: "bytes=0-0" },
            timeout: timeoutMs,
            responseType: "arraybuffer",
            onprogress: (evt) => {
              if (evt && evt.loaded > 65536) {
                try {
                  req && req.abort && req.abort();
                } catch {
                  /* ignore */
                }
                done(null);
              }
            },
            onload: (res) => done(parseLengthFromHeaders(res.responseHeaders)),
            onerror: () => done(null),
            ontimeout: () => done(null),
          });
        });

      const len1 = await doHEAD();
      if (len1 != null) return len1;
      return await doRangedGET();
    })();

    setProbeCacheEntry(url, p);
    return p;
  }

  async function applySizeFilter(items, setStatus, shouldAbort) {
    const minKB = Number(SETTINGS.filter.minSizeKB || 0);
    if (!minKB) return items;

    const minBytes = Math.max(0, Math.floor(minKB * 1024));
    if (!minBytes) return items;

    const concurrency = 6;
    let idx = 0;
    let done = 0;
    const out = [];
    const keepUnknown = true;

    async function worker() {
      while (idx < items.length) {
        // 幻灯片已被关闭时立即停止后续探测，避免无意义的后台请求
        if (shouldAbort?.()) break;
        const i = idx++;
        const it = items[i];

        setStatus?.(`检测文件大小 ${done}/${items.length}…`);
        const len = await probeContentLength(it.cleanUrl);
        done++;
        it.contentLength = len;

        if (len == null) {
          if (keepUnknown) out.push(it);
        } else {
          if (len >= minBytes) out.push(it);
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, items.length) }, () =>
        worker()
      )
    );
    setStatus?.(`检测完成：保留 ${out.length}/${items.length}`);
    return out;
  }

  // =========================================================
  // 4) 简化过滤
  // =========================================================
  function extAllowed(ext) {
    const exts = String(SETTINGS.filter.exts || "").trim();
    if (!exts) return true;
    const allow = new Set(
      exts
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    );
    if (ext === "jpeg" && allow.has("jpg")) return true;
    if (ext === "jpg" && allow.has("jpeg")) return true;
    return allow.has(ext);
  }

  function passSimpleFilters(minSideHint, ext) {
    const minSide = Number(SETTINGS.filter.minSidePx || 0);
    // 只过滤"已知尺寸且小于阈值"的图片。
    // minSideHint 为 0 表示尺寸未知（og:image / lazy data-* / CSS 背景 / JSON /
    // 拿不到基准宽度的 srcset 密度描述符等），这类来源一律放行；
    // 否则在默认 minSide=100 下，除已渲染 <img> 之外的提取渠道会被整体误杀。
    if (minSide && minSideHint && minSideHint < minSide) return false;
    if (ext && !extAllowed(ext)) return false;
    return true;
  }

  // =========================================================
  // 工具函数
  // =========================================================
  function createUniqueNameGenerator() {
    const used = new Map();
    return (name) => {
      const c = (used.get(name) || 0) + 1;
      used.set(name, c);
      if (c === 1) return name;
      const dot = name.lastIndexOf(".");
      return dot > 0
        ? `${name.slice(0, dot)}__${c}${name.slice(dot)}`
        : `${name}__${c}`;
    };
  }

  function gmDownloadUnified({
    url,
    name,
    saveAs,
    setStatus,
    onOkText,
    onFailText,
    onTimeoutText,
  }) {
    return new Promise((resolve) => {
      let retriedFlat = false;
      let retriedClean = false;

      const start = (finalName) => {
        GM_download({
          url,
          name: finalName,
          saveAs: !!saveAs,
          onload: () => {
            if (setStatus && onOkText !== undefined) setStatus(onOkText || "");
            resolve(true);
          },
          ontimeout: () => {
            if (onTimeoutText) setStatus?.(onTimeoutText);
            else if (setStatus) setStatus("保存超时");
            resolve(false);
          },
          onerror: () => {
            // 第一次重试：如果包含文件夹路径，尝试平铺文件名
            if (
              !saveAs &&
              !retriedFlat &&
              typeof finalName === "string" &&
              finalName.includes("/")
            ) {
              retriedFlat = true;
              const flat = finalName.replace(/\//g, "_");
              if (setStatus)
                setStatus(
                  "当前环境可能不支持自动建文件夹，已降级为平铺文件名继续下载…"
                );
              start(flat);
              return;
            }
            // 第二次重试：清理文件名中的特殊字符
            if (!saveAs && !retriedClean && typeof finalName === "string") {
              const filenamePart = finalName.split("/").pop();
              const pathPart = finalName.includes("/")
                ? finalName.substring(0, finalName.lastIndexOf("/") + 1)
                : "";
              const cleaned = sanitizeFilename(filenamePart, 200);
              const cleanedName = pathPart + cleaned;
              if (cleaned !== filenamePart) {
                retriedClean = true;
                if (setStatus) setStatus("文件名包含特殊字符，已自动清理重试…");
                start(cleanedName);
                return;
              }
            }
            if (setStatus && onFailText !== undefined)
              setStatus(onFailText || "保存失败（可能被防盗链/跨域限制）");
            resolve(false);
          },
        });
      };

      start(name);
    });
  }

  async function runBulkDownload({
    plan,
    state,
    download,
    onProgress,
    concurrency = 2,
    delayMs = 80,
  }) {
    let cursor = 0;
    let attempted = 0;
    let ok = 0;
    const fails = [];

    async function worker() {
      while (true) {
        if (state.cancel) break;
        const i = cursor++;
        if (i >= plan.length) break;

        const p = plan[i];
        const r = await download(p);
        attempted++;
        if (r) ok++;
        else fails.push(p);

        onProgress?.(attempted, ok, fails.length);
        if (delayMs) await new Promise((res) => setTimeout(res, delayMs));
      }
    }

    onProgress?.(0, 0, 0);
    await Promise.all(
      Array.from({ length: Math.min(concurrency, plan.length) }, () => worker())
    );
    return { attempted, ok, fails };
  }

  async function bulkSaveAll({
    items,
    folder,
    state,
    setHintFn,
    updateStopBtnFn,
    singleSaveFn,
  }) {
    if (!items.length) {
      if (singleSaveFn) {
        singleSaveFn();
      } else {
        setHintFn("没有图片可保存");
      }
      return;
    }
    if (state.running) {
      setHintFn('正在全部保存中…如需重新开始请先点"停止"');
      return;
    }

    const total = items.length;
    const saveFolder = folder || buildSaveFolderForPage();
    state.running = true;
    state.cancel = false;
    updateStopBtnFn();

    const uniqName = createUniqueNameGenerator();
    const plan = items.map((it, idx) => {
      const extPath = getExt(it.cleanUrl);
      const ext = it.ext || guessExtFromUrl(it.cleanUrl, extPath) || "jpg";
      const base = safeFilenameFromUrl(it.cleanUrl, ext);
      const numbered = `${String(idx + 1).padStart(3, "0")}_${base}`;
      return { url: it.cleanUrl, name: uniqName(`${saveFolder}/${numbered}`) };
    });

    const download = (p) => gmDownloadUnified({ url: p.url, name: p.name });

    const res1 = await runBulkDownload({
      plan,
      state,
      download,
      onProgress: (attempted, ok, fail) =>
        setHintFn(
          `全部保存中：${attempted}/${total}（成功 ${ok}，失败 ${fail}）`
        ),
    });

    if (state.cancel) {
      state.running = false;
      updateStopBtnFn();
      setHintFn(`已停止：成功 ${res1.ok}/${total}，失败 ${res1.fails.length}`);
      return;
    }

    if (res1.fails.length > 0) {
      const retry = window.confirm(
        `全部保存完成：成功 ${res1.ok}/${total}，失败 ${res1.fails.length}\n是否重试失败项？`
      );
      if (retry) {
        const res2 = await runBulkDownload({
          plan: res1.fails,
          state,
          download,
          onProgress: (attempted, ok2) => {
            const okTotal = res1.ok + ok2;
            setHintFn(
              `重试中：${attempted}/${res1.fails.length}（重试成功 ${ok2}）总成功 ${okTotal}/${total}`
            );
          },
        });

        state.running = false;
        updateStopBtnFn();

        if (state.cancel) {
          setHintFn(`已停止：总成功 ${res1.ok + res2.ok}/${total}`);
          return;
        }

        const okTotal = res1.ok + res2.ok;
        setHintFn(
          `全部保存完成：成功 ${okTotal}/${total}，失败 ${total - okTotal}`
        );
        return;
      }
    }

    state.running = false;
    updateStopBtnFn();
    setHintFn(
      `全部保存完成：成功 ${res1.ok}/${total}，失败 ${res1.fails.length}`
    );
  }

  function saveFast({ item, index, folder, setHintFn, onOkText }) {
    const extPath = getExt(item.cleanUrl);
    const ext = item.ext || guessExtFromUrl(item.cleanUrl, extPath) || "jpg";
    const base = safeFilenameFromUrl(item.cleanUrl, ext);
    const numbered = `${String(index + 1).padStart(3, "0")}_${base}`;

    if (!folder) folder = buildSaveFolderForPage();
    setHintFn(`快速保存：${folder}/…`);

    gmDownloadUnified({
      url: item.cleanUrl,
      name: `${folder}/${numbered}`,
      saveAs: false,
      setStatus: setHintFn,
      onOkText: onOkText || `已开始下载到：${folder}/`,
    });
  }

  function stopAll({ state, setHintFn, updateStopBtnFn }) {
    if (!state.running) return;
    state.cancel = true;
    setHintFn("已请求停止下载…将停止后续任务（无法取消正在进行的单个下载）");
    updateStopBtnFn();
  }

  function updateStopBtn(overlay, selector, state) {
    const btn = overlay?.querySelector(selector);
    if (!btn) return;
    btn.disabled = !state.running;
  }
