  // =========================================================
  // 一键/全部保存：自动子文件夹
  // 说明：GM_download 的 name 支持 "folder/file.ext" 时才会创建文件夹；
  // 若环境不支持，本脚本会自动降级为"平铺文件名"继续下载。
  // =========================================================

  // 专门用于清理文件名的函数
  // 处理更多可能导致保存失败的特殊字符
  function sanitizeFilename(input, maxLen = 255) {
    const s = String(input || "")
      .trim()
      // 替换文件名中不允许的字符（Windows/Mac/Linux通用）
      .replace(/[\\/:*?"<>|]+/g, "_")
      // 替换其他可能导致问题的特殊字符
      .replace(/[%#@&!;()\[\]{}<>]+/g, "_")
      // 替换控制字符
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, "_")
      // 替换连续空格和特殊符号
      .replace(/\s+/g, "_")
      .replace(/[._]{2,}/g, "_")
      // 移除开头/结尾的特殊字符
      .replace(/^[_\.\s-]+|[_\.\s-]+$/g, "")
      // 替换换行符
      .replace(/[\r\n\t]+/g, "_");
    return (s || "untitled").slice(0, maxLen);
  }

  function buildSaveFolderForPage() {
    const root = sanitizeFilename(SETTINGS.saveRootFolder || "TM_Images", 30);
    const title = sanitizeFilename(document.title || "page", 60);
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const mo = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    const timeStr = `${yyyy}-${mo}-${dd}_${hh}${mm}${ss}`;
    return `${root}/${title}_${timeStr}`;
  }

  // HTML 转义：设置面板用 innerHTML 拼接，所有来自存储/用户输入的值必须先转义
  function escapeHtmlAttr(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // 清洗自定义保存路径：按路径段 sanitize，保留合法层级分隔
  function sanitizeSaveFolderPath(input, maxSegments = 8) {
    const parts = String(input || "")
      .replace(/\\/g, "/")
      .split("/")
      .map((seg) => sanitizeFilename(seg, 60))
      .filter((seg) => seg && seg !== "untitled");
    if (!parts.length) return "";
    return parts.slice(0, maxSegments).join("/");
  }

  // =========================================================
  // 0) 存储与简化配置
  // =========================================================
  const STORE_KEYS = {
    ENABLE_BUTTON: "sih_enable_button",
    BTN_POS: "sih_btn_pos_v2",
    BTN_POS_LOCKED: "sih_btn_pos_locked",
    FILTER: "sih_filter",
    BLACKLIST: "sih_blacklist",
    SAVE_ROOT_FOLDER: "sih_save_root_folder",
    SLIDE_LOAD_MODE: "sih_slide_load_mode",
    SLIDE_RAW_PREVIEW_DELAY_MS: "sih_slide_raw_preview_delay_ms",
    ENHANCED_IMAGE_DISCOVERY: "sih_enhanced_image_discovery",
    PROBE_FILESIZE: "sih_probe_filesize",
  };

  const DEFAULT_BTN_OFFSET = 18;
  const DEFAULT_BTN_PANEL_GAP = 12;

  const DEFAULTS = {
    enableButton: true,
    btnPos: null,
    btnPosLocked: false,
    filter: {
      minSidePx: 100,
      minSizeKB: 0,
      exts: "jpeg,jpg,png,webp,avif",
    },
    scanBackgroundImages: false,
    maxElementsForBgScan: 8000,
    enhancedImageDiscovery: false,
    probeFilesize: true,
    preloadRadius: 2,
    blacklist: [],
    saveRootFolder: "TM_Images",
    // 幻灯片主图加载模式：
    // - clean：直接加载清洗后的高清链接（默认）
    // - raw：直接加载原始链接（更省流/更快，但可能不清晰）
    // - raw-then-clean：先原始预览，再切换到清洗后的高清（体验最好）
    slideLoadMode: "raw-then-clean",
    // raw-then-clean 模式下：raw 预览停留多久再切 clean（毫秒）
    slideRawPreviewDelayMs: 120,
  };

  const SETTINGS = {
    enableButton: GM_getValue(STORE_KEYS.ENABLE_BUTTON, DEFAULTS.enableButton),
    btnPos: GM_getValue(STORE_KEYS.BTN_POS, DEFAULTS.btnPos),
    btnPosLocked: GM_getValue(STORE_KEYS.BTN_POS_LOCKED, DEFAULTS.btnPosLocked),
    slideLoadMode: GM_getValue(
      STORE_KEYS.SLIDE_LOAD_MODE,
      DEFAULTS.slideLoadMode
    ),
    slideRawPreviewDelayMs: GM_getValue(
      STORE_KEYS.SLIDE_RAW_PREVIEW_DELAY_MS,
      DEFAULTS.slideRawPreviewDelayMs
    ),
    filter: (() => {
      const savedFilter = GM_getValue(STORE_KEYS.FILTER, {});
      return {
        minSidePx:
          savedFilter.minSidePx !== undefined && savedFilter.minSidePx !== ""
            ? savedFilter.minSidePx
            : DEFAULTS.filter.minSidePx,
        minSizeKB:
          savedFilter.minSizeKB !== undefined && savedFilter.minSizeKB !== ""
            ? savedFilter.minSizeKB
            : DEFAULTS.filter.minSizeKB,
        // 空字符串是"不限后缀"的合法取值，必须与"从未设置过"区分开，
        // 因此这里只判断 undefined，不能把 "" 回落成默认值
        exts:
          savedFilter.exts !== undefined
            ? savedFilter.exts
            : DEFAULTS.filter.exts,
      };
    })(),
    scanBackgroundImages: DEFAULTS.scanBackgroundImages,
    maxElementsForBgScan: DEFAULTS.maxElementsForBgScan,
    enhancedImageDiscovery: GM_getValue(
      STORE_KEYS.ENHANCED_IMAGE_DISCOVERY,
      DEFAULTS.enhancedImageDiscovery
    ),
    probeFilesize: GM_getValue(
      STORE_KEYS.PROBE_FILESIZE,
      DEFAULTS.probeFilesize
    ),
    preloadRadius: DEFAULTS.preloadRadius,
    blacklist: GM_getValue(STORE_KEYS.BLACKLIST, DEFAULTS.blacklist) || [],
    saveRootFolder: GM_getValue(
      STORE_KEYS.SAVE_ROOT_FOLDER,
      DEFAULTS.saveRootFolder
    ),
  };

  function saveFilter() {
    const filterToSave = {
      minSidePx:
        SETTINGS.filter.minSidePx !== "" && SETTINGS.filter.minSidePx !== null
          ? SETTINGS.filter.minSidePx
          : DEFAULTS.filter.minSidePx,
      minSizeKB:
        SETTINGS.filter.minSizeKB !== "" && SETTINGS.filter.minSizeKB !== null
          ? SETTINGS.filter.minSizeKB
          : DEFAULTS.filter.minSizeKB,
      // 允许保存空字符串（= 不限后缀）；仅当值为 null/undefined 时才回落默认值
      exts:
        SETTINGS.filter.exts !== null && SETTINGS.filter.exts !== undefined
          ? String(SETTINGS.filter.exts)
          : DEFAULTS.filter.exts,
    };
    GM_setValue(STORE_KEYS.FILTER, filterToSave);
  }
  function saveBlacklist() {
    GM_setValue(STORE_KEYS.BLACKLIST, SETTINGS.blacklist);
  }

  function normalizeBlacklistEntry(input) {
    const value = String(input || "")
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^\*\./, "")
      .replace(/^\.+/, "")
      .replace(/\/+.*$/, "")
      .replace(/:\d+$/, "");
    if (!value) return "";
    if (value === "*") return "";
    return value;
  }

  function getCurrentHostVariants() {
    const hostname = String(location.hostname || "")
      .trim()
      .toLowerCase();
    if (!hostname) return [];
    const variants = new Set([hostname]);
    if (hostname.startsWith("www.")) {
      variants.add(hostname.slice(4));
    } else {
      variants.add(`www.${hostname}`);
    }
    return Array.from(variants).filter(Boolean);
  }

  // 黑名单比较时忽略 www. 前缀：www.example.com 与 example.com 视为同一站点，
  // 与设置面板「当前支持自动识别 www / 非 www」的文案保持一致
  function stripWwwPrefix(host) {
    return String(host || "")
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
  }

  function isHostExactMatchedInList(hostname, list) {
    if (!list || !list.length) return false;
    const host = stripWwwPrefix(hostname);
    if (!host) return false;
    return list.some(
      (site) => stripWwwPrefix(normalizeBlacklistEntry(site)) === host
    );
  }

  function isBlacklisted(hostname = location.hostname) {
    return isHostExactMatchedInList(hostname, SETTINGS.blacklist);
  }

  function refreshButtonVisibilityByBlacklist() {
    const existedBtn = document.getElementById(BTN_ID);
    const settingsPanel = document.getElementById(PANEL_ID);
    const blacklistPanel = document.getElementById(BLACKLIST_PANEL_ID);
    if (isBlacklisted()) {
      if (overlay) closeSlideshow();
      if (settingsPanel) settingsPanel.remove();
      if (blacklistPanel) blacklistPanel.remove();
      if (existedBtn) existedBtn.remove();
      return false;
    }
    injectButton();
    return true;
  }

  function canRunSlideshowScan(options = {}) {
    const { silent = false } = options;
    if (!isBlacklisted()) return true;
    refreshButtonVisibilityByBlacklist();
    if (!silent) {
      alert("当前站点已在脚本黑名单中，已禁止打开幻灯片和扫描页面图片。");
    }
    return false;
  }
