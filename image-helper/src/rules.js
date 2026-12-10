  // =========================================================
  // Rules（清洗规则 / host 映射）
  // 说明：按“工具函数 → 可复用规则 → 品牌/站点规则 → host 映射”的结构集中放置，
  //       仅做组织与注释分区，不改变任何规则/执行顺序/行为。
  // =========================================================

  // ===== Rules: helpers =====
  const safeUrlParse = (urlStr) => {
    try {
      return new URL(urlStr);
    } catch {
      return null;
    }
  };

  const createRegexRule = (regex, replacement) => ({
    apply: (url) => url.replace(regex, replacement),
  });

  const createQueryReplaceRule = (newQuery) => ({
    apply: (url) => url.split("?")[0] + newQuery,
  });

  function extractEncodedOriginFromPath(pathname) {
    const path = String(pathname || "").replace(/^\/+/, "");
    if (!path) return null;

    const decodedPath = (() => {
      try {
        return decodeURIComponent(path);
      } catch {
        return path;
      }
    })();

    const originMatch = decodedPath.match(/^https?:\/\/[^?#]+/i);
    return originMatch ? originMatch[0] : null;
  }

  function extractPlainOriginFromWrappedPath(pathname) {
    const path = String(pathname || "");
    if (!path) return null;

    const plainMatch = path.match(/https?:\/\/[^?#]+/i);
    return plainMatch ? plainMatch[0] : null;
  }

  const CLOUINARY_TRANSFORM_SEGMENT_RE =
    /^[a-z]{1,3}_[^/]+(?:,[a-z]{1,3}_[^/]+)*$/i;

  function isCloudinaryTransformSegment(segment) {
    return CLOUINARY_TRANSFORM_SEGMENT_RE.test(String(segment || ""));
  }

  function stripCloudinaryUploadTransforms(urlStr, uploadPrefix, options = {}) {
    const { assetPathStartsWith = null } = options;
    const u = safeUrlParse(urlStr);
    if (!u) return urlStr;
    if (!u.pathname.startsWith(uploadPrefix)) return urlStr;

    const segments = u.pathname
      .slice(uploadPrefix.length)
      .split("/")
      .filter(Boolean);
    if (!segments.length) return urlStr;

    let firstAssetIndex = 0;
    while (
      firstAssetIndex < segments.length &&
      isCloudinaryTransformSegment(segments[firstAssetIndex])
    ) {
      firstAssetIndex += 1;
    }

    if (firstAssetIndex <= 0 || firstAssetIndex >= segments.length)
      return urlStr;

    const assetPath = segments.slice(firstAssetIndex).join("/");
    if (
      assetPathStartsWith &&
      !String(assetPath || "").startsWith(assetPathStartsWith)
    ) {
      return urlStr;
    }

    return `${u.origin}${uploadPrefix}${assetPath}`;
  }

  const createCloudinaryUploadStripRule = (uploadPrefix, options = {}) => ({
    apply: (urlStr) =>
      stripCloudinaryUploadTransforms(urlStr, uploadPrefix, options),
  });

  // ===== Rules: reusable rules =====
  const REUSABLE_RULES = {
    REMOVE_ALL_QUERY: createRegexRule(/\?.*$/, ""),
    TO_PNG: createRegexRule(/\.(?:webp|jpe?g)(?=\?|$)/i, ".png"),
    REMOVE_VERSION_QUERY: createRegexRule(/\?v=\d+$/, ""),
    // 注意：规则作用在完整 URL 字符串上，若用 `\.\w+$` 锚定扩展名结尾，
    // 带 ?query / #hash 的链接（如识货的 `xxx_800x800.jpg?imageMogr2/...`）会匹配失败，
    // 导致尺寸后缀残留；这里把结尾放宽为 `[?#]` 或字符串结束。
    REMOVE_SIZE_SUFFIX: createRegexRule(/_\d+x\d+(?=\.\w+(?:[?#]|$))/, ""),
    SHEIN_LTWEBSTATIC_REMOVE_THUMBNAIL_SUFFIX: createRegexRule(
      /_thumbnail_(?:\d+x\d+|x\d+)(?=\.(?:jpg|jpeg|png|webp|gif|avif)(?:$|[?#]))/i,
      ""
    ),
  };

  // ===== Rules: brand/site rules =====
  const BRAND_RULES = {
    JD_360BUYIMG_REMOVE_AVIF: {
      apply: (url) =>
        url.replace(/(\.(?:jpe?g|png|webp|gif))\.avif(?=$|[?#])/i, "$1"),
    },

    NEWBALANCE_CN_CLEAN: {
      apply: (url) =>
        url.replace(/([?&])image_process=[^&]*(&?)/, (_match, p1, p2) => {
          if (p1 === "?") return p2 === "&" ? "?" : "";
          return p2;
        }),
    },
    NIKE_CLEAN_PATH: {
      apply: (urlStr) => {
        if (!urlStr.includes("/a/images/")) return urlStr;
        const baseUrl = urlStr.substring(0, urlStr.indexOf("/a/images/"));

        const transformMatch = urlStr.match(
          /\/a\/images\/t_[^/]+\/(?:[^/]+\/)*([a-z0-9]+\/[^?]+\.(?:png|jpg|jpeg|webp|gif))/i
        );
        if (transformMatch) return `${baseUrl}/a/images/${transformMatch[1]}`;

        const uuidMatch = urlStr.match(
          /\/a\/images\/[^/]+\/(.+?\/)([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/.+?)$/i
        );
        if (uuidMatch) return `${baseUrl}/a/images/${uuidMatch[2]}`;

        const shortIdMatch = urlStr.match(
          /\/a\/images\/[^/]+\/([a-z0-9_-]+\/[^?]+)$/i
        );
        if (shortIdMatch) return `${baseUrl}/a/images/${shortIdMatch[1]}`;

        return urlStr;
      },
    },
    NIKE_AE_LIKE: {
      apply: (urlStr) => {
        if (!urlStr.includes("/dw/image/")) return urlStr;
        const u = safeUrlParse(urlStr);
        if (!u) return urlStr;

        if (u.searchParams.get("tm_fmt") === "png") {
          const newPath = u.pathname.replace(/\.jpe?g$/i, ".png");
          const newUrl = new URL(u.protocol + "//" + u.host + newPath);
          newUrl.searchParams.set("sw", "3000");
          newUrl.searchParams.set("sh", "3000");
          newUrl.searchParams.set("fmt", "png-alpha");
          newUrl.searchParams.set("tm_fmt", "png");
          return newUrl.toString();
        }

        if (/\.png$/i.test(u.pathname)) {
          return u.protocol + "//" + u.host + u.pathname;
        }

        return u.protocol + "//" + u.host + u.pathname;
      },
    },
    GOAT_CLEAN: {
      apply: (urlStr) => {
        let cleanedUrl = urlStr;
        if (
          cleanedUrl.includes("/transform/") &&
          cleanedUrl.includes("/attachments/")
        ) {
          cleanedUrl = cleanedUrl.replace(
            /\/transform\/.*\/attachments\//,
            "/attachments/"
          );
        }
        const u = safeUrlParse(cleanedUrl);
        if (!u) return cleanedUrl.replace(/\?.*$/, "");
        ["action", "width", "height", "fit", "crop", "quality"].forEach((key) =>
          u.searchParams.delete(key)
        );
        return u.search ? u.toString() : u.origin + u.pathname;
      },
    },
    STOCKX_HIGH_RES: createQueryReplaceRule("?fm=jpg&dpr=3"),
    ADIDAS_ASSETS_PATH: createRegexRule(/(\/images\/)[^/]+,[^/]+\//, "$1"),
    ADIDAS_JPG_TO_PNG: createRegexRule(/\.jpg(?=\?|$)/i, ".png"),
    ASICS_HIGH_RES: createQueryReplaceRule(
      "?wid=3000&hei=3000&fmt=png-alpha&qlt=100"
    ),

    // Shopline 图片规则：CDN 清理 / 源站转 CloudFront / CloudFront 原图提取
    SHOPLINE_IMAGE_CDN_QUERY: {
      apply: (url) => {
        const u = safeUrlParse(url);
        if (!u) return url;
        if (
          u.searchParams.has("w") ||
          u.searchParams.has("h") ||
          u.searchParams.has("q")
        )
          return url.split("?")[0];
        return url;
      },
    },
    ANTA_GROUP_CN_QUERY: {
      apply: (url) => {
        const u = safeUrlParse(url);
        if (!u) return url;
        if (u.searchParams.has("x-image-process")) {
          return url.split("?")[0];
        }
        return url;
      },
    },
    SNIPES_ASSET_ORIGINAL: {
      apply: (urlStr) => {
        const u = safeUrlParse(urlStr);
        if (!u || u.hostname !== "asset.snipes.com") return urlStr;
        return stripCloudinaryUploadTransforms(urlStr, "/images/");
      },
    },
    SHOPLINE_IMAGE_ORIGIN_TO_CLOUDFRONT: {
      apply: (url) =>
        url.replace(
          /^https:\/\/shoplineimg\.com\/[a-f0-9]+\/([a-f0-9]+)\/[^?]+\.(jpg|jpeg|png|webp|gif).*/i,
          "https://d31xv78q8gnfco.cloudfront.net/media/image_clips/$1/original.$2"
        ),
    },
    SHOPLINE_IMAGE_CLOUDFRONT: {
      apply: (url) => {
        const m = url.match(
          /(https:\/\/d31xv78q8gnfco\.cloudfront\.net\/media\/image_clips\/[a-f0-9]+\/original\.(?:jpg|jpeg|png|webp|gif))/i
        );
        return m ? m[0] : url;
      },
    },
    MLB_KOREA_PARAMS: createRegexRule(
      /\/cdn-cgi\/image\/[^/]+(\/images\/.*)/,
      "/cdn-cgi/image/q=100,format=auto$1"
    ),
    MLB_KOREA_SHOP_FILES: createRegexRule(
      /\?(?:v=\d+&width=\d+|width=\d+&v=\d+|v=\d+|width=\d+)/,
      ""
    ),
    PUMA_INTL_UPLOAD_PARAMS: createCloudinaryUploadStripRule("/upload/", {
      assetPathStartsWith: "global/",
    }),
    PUMA_CN_IMAGE_PROCESSING: createRegexRule(/([?&]imageMogr2\/[^&]*)/, ""),
    SKECHERS_USA_PATH: createRegexRule(/(\/image);[^/]+/, "$1"),
    SKECHERS_SG_SUFFIX: createRegexRule(
      /(\_\d+x\d+)(?=\.(?:jpg|jpeg|png|webp|gif))/i,
      ""
    ),
    THENORTHFACE_INTL_CLEAN: createRegexRule(
      /\/t_img\/[^/]+\/v(\d+\/)/,
      "/v$1"
    ),
    THENORTHFACE_CN_REMOVE_QUERY: createRegexRule(/\?\d+$/, ""),
    UNDERARMOUR_SCENE7: {
      apply: (urlStr) => {
        const u = safeUrlParse(urlStr);
        if (!u) return urlStr;
        u.search = "";
        u.searchParams.set("scl", "1");
        u.searchParams.set("fmt", "png-alpha");
        u.searchParams.set("qlt", "100");
        return u.toString();
      },
    },
    VANS_INTL_CLEAN_PARAMS: createRegexRule(
      /(\/images\/).*?(v\d+\/.*)/,
      "$1$2"
    ),
    SAUCONY_SCENE7_REMOVE_DOLLAR_PARAMS: createRegexRule(/\$[^$]+\$/, ""),
    HOKA_CN_REMOVE_QUERY: createRegexRule(/\?\d+(?:#\w+)?$/, ""),
    ON_CN_REMOVE_OSS_QUERY: createRegexRule(/\?x-oss-process=image\/.*/, ""),
    POIZON_FORCE_PNG: createQueryReplaceRule("?x-oss-process=image/format,png"),
    SHOPIFY_REMOVE_SIZE: createRegexRule(
      /(\_\d+x\d*|\_pico|\_icon|\_thumb|\_small|\_compact|\_medium|\_large|\_grande|\_original|\_master)(?=\.\w+)/,
      ""
    ),
    SANITY_CLEAN: createRegexRule(
      /^(https:\/\/cdn\.sanity\.io\/images\/[^/]+\/[^/]+\/[^/?#]+).*/,
      "$1"
    ),
    ALICDN_REMOVE_SUFFIX: {
      apply: (url) => url.replace(/(\.(jpg|jpeg|png|webp|gif))_[^/]*$/i, "$1"),
    },
    FARFETCH_CONTENTS_REMOVE_SIZE_SUFFIX: createRegexRule(
      /_\d+(?=\.(?:jpg|jpeg|png|webp|gif|avif)(?:$|[?#]))/i,
      ""
    ),
    AMAZON_MEDIA_CLEAN: createRegexRule(
      /^(https:\/\/m\.media-amazon\.com\/images\/I\/[^._]+)\._[^.]*_\.(\w+)$/,
      "$1.$2"
    ),
    EBAY_TO_PNG_2000: createRegexRule(
      /\/s-l\d+\.(?:jpg|jpeg|png|webp)$/i,
      "/s-l2000.png"
    ),
    END_CLOTHING_CLEAN: createRegexRule(
      /\/media\/[^/]+\/(?:prodmedia\/)?media\/catalog\/product\//,
      "/media/catalog/product/"
    ),
    RUNNMORE_TO_ORIGINAL: {
      apply: (url) =>
        url
          .replace(/\/files\/thumbs\/files\//, "/files/")
          .replace(/\/images\/thumbs_\d+\//, "/")
          .replace(/(\_\d+\_\d+px)(\.\w+)$/, "$2"),
    },
    SPORTVISION_MK_TO_ORIGINAL: {
      apply: (url) =>
        url
          .replace(/\/files\/thumbs\/files\//, "/files/")
          .replace(/\/images\/thumbs_\d+\//, "/")
          .replace(/\/images\/([^/]+)_\d+_\d+px(?=\.\w+$)/, "/$1")
          .replace(/(\_\d+\_\d+px)(\.\w+)$/, "$2"),
    },
    MAGENTO_TO_ORIGINAL: createRegexRule(
      /\/media\/catalog\/product\/cache\/image\/\d+x\d+\/[^/]+\/(.+)/,
      "/media/catalog/product/$1"
    ),
    OPENCART_TO_ORIGINAL: createRegexRule(
      /^https?:\/\/([^/]+)(\/image)\/cache(\/catalog\/.+?)(-\d+x\d+)(\.\w+)$/i,
      "https://$1$2$3$5"
    ),
    T4S_TO_ORIGINAL: {
      apply: (urlStr) => {
        const u = safeUrlParse(urlStr);
        if (!u) return urlStr;

        // 去掉路径末尾的尺寸号（-800 / -1024），保留真实扩展名；
        // 用 lookahead 只删除尺寸号本身，因此「无扩展名」的路径也能正确剥离
        const stripped = u.pathname.replace(/-\d+(?=\.\w+$|$)/, "");
        // 仅在路径确实没有扩展名时才按 T4S 惯例补 .jpg；
        // 旧版会把 png/webp/gif 一律改写成 .jpg，清洗出 404 链接
        const pathname = /\.[a-z0-9]+$/i.test(stripped)
          ? stripped
          : `${stripped}.jpg`;

        return u.origin + pathname + (u.search || "");
      },
    },
    FOOTLOCKER_SCENE7_FORCE_ZOOM2000PNG: {
      apply: (url) => {
        if (!url.includes("/is/image/")) return url;
        const base = url.split("?")[0];
        return `${base}?$zoom2000png$`;
      },
    },
    COMPLEX_CLOUDINARY_CLEAN: createCloudinaryUploadStripRule(
      "/complex/image/upload/",
      {
        assetPathStartsWith: "sanity-new/",
      }
    ),
    HYPEBEAST_CDN_ORIGINAL: {
      apply: (urlStr) => {
        const u = safeUrlParse(urlStr);
        if (!u || u.hostname !== "image-cdn.hypb.st") return urlStr;

        const extracted = extractEncodedOriginFromPath(u.pathname);
        return extracted || urlStr;
      },
    },
    SNEAKER_FREAKER_BCDN_ORIGINAL: {
      apply: (urlStr) => {
        const u = safeUrlParse(urlStr);
        if (!u || u.hostname !== "sneaker-freaker.b-cdn.net") return urlStr;

        const extracted = extractEncodedOriginFromPath(u.pathname);
        return extracted || urlStr;
      },
    },
    ZALORA_DYNAMIC_ORIGINAL: {
      apply: (urlStr) => {
        const u = safeUrlParse(urlStr);
        if (!u || u.hostname !== "dynamic.zacdn.com") return urlStr;

        const extracted = extractPlainOriginFromWrappedPath(u.pathname);
        return extracted || urlStr;
      },
    },
    BOMBAS_ASSETS_ORIGINAL: {
      apply: (urlStr) => {
        const u = safeUrlParse(urlStr);
        if (!u || u.hostname !== "assets.bombas.com") return urlStr;
        if (!u.pathname.startsWith("/image/fetch/")) return urlStr;

        const extracted =
          extractPlainOriginFromWrappedPath(u.pathname) ||
          extractEncodedOriginFromPath(u.pathname);
        return extracted || urlStr;
      },
    },
  };

  const RULE_CHAINS = {
    SHOPIFY_ORIGINAL_CLEAN: [
      BRAND_RULES.SHOPIFY_REMOVE_SIZE,
      REUSABLE_RULES.REMOVE_ALL_QUERY,
    ],
  };

  // ===== Rules: host maps =====
  const EXACT_HOST_MAP = new Map([
    ["image.goat.com", "goat"],
    ["cdn.flightclub.com", "flightclub"],
    ["images.stockx.com", "stockx"],
    ["static.nike.com.cn", "nike-cn"],
    ["static.nike.com", "nike-global"],
    ["c.static-nike.com", "nike-global"],
    ["www.nike.ae", "nike-ae-like"],
    ["www.nike.com.kw", "nike-ae-like"],
    ["www.nike.qa", "nike-ae-like"],
    ["www.nike.sa", "nike-ae-like"],
    ["assets.adidas.com", "adidas-intl"],
    ["images.asics.com", "asics-intl"],
    ["img.cdn.91app.hk", "cdn-91app"],
    ["img.91app.com", "cdn-91app"],
    ["www.brooksrunning.com", "brooks-intl"],
    ["res-converse.baozun.com", "converse-cn"],
    ["dam-converse.baozun.com", "converse-cn"],
    ["www.decathlon.com", "decathlon-intl"],
    ["pixl.decathlon.com.cn", "decathlon-cn"],
    ["contents.mediadecathlon.com", "decathlon-hk"],

    // Shopline 图片域名
    ["img.myshopline.com", "shopline-image-cdn"],
    ["img.fishfay.com", "anta-group-cn"],
    ["shoplineimg.com", "shopline-image-origin"],
    ["d31xv78q8gnfco.cloudfront.net", "shopline-image-cloudfront"],
    ["dms.deckers.com", "hoka-intl"],
    ["b2c.hoka.wishetin.com", "hoka-cn"],
    ["lining-goods-online-1302115263.file.myqcloud.com", "lining-cn"],
    ["i1.adis.ws", "mizuno-usa"],
    ["static-resource.mlb-korea.com", "mlb-korea"],
    ["en.mlb-korea.com", "mlb-korea-shop"],
    ["nb.scene7.com", "newbalance-intl"],
    ["itg-tezign-files.tezign.com", "newbalance-cn"],
    ["old-order.com", "old-order-shopify"],
    ["images.ctfassets.net", "on-intl"],
    ["oss.on-running.cn", "on-cn"],
    ["images.puma.com", "puma-intl"],
    ["itg-tezign-files-tx.tezign.com", "puma-cn"],
    ["cdn.dam.salomon.com", "salomon-intl"],
    ["s7d4.scene7.com", "saucony-intl"],
    ["images.skechers.com", "skechers-usa"],
    ["www.skechers.com.hk", "skechers-hk"],
    ["www.skechers.com.sg", "skechers-sg"],
    ["assets.thenorthface.com", "thenorthface-intl"],
    ["img2.thenorthface.com.cn", "thenorthface-cn"],
    ["underarmour.scene7.com", "underarmour-scene7"],
    ["assets.vans.com", "vans-intl"],
    ["sneakernews.com", "sneakernews-wp"],
    ["cdn.sanity.io", "sanity-cdn"],
    ["cdn.poizon.com", "poizon-cdn"],
    ["static.shihuocdn.cn", "shihuo-cdn"],
    ["eimage.shihuocdn.cn", "shihuo-cdn"],
    ["images.novelship.com", "novelship-img"],
    ["www.snipesusa.com", "snipes-us"],
    ["asset.snipes.com", "snipes-global"],
    ["static.shiekh.com", "magento-shiekh"],
    ["m.media-amazon.com", "amazon-media"],
    ["i.ebayimg.com", "ebay-img-force-png"],
    ["media.endclothing.com", "end-clothing"],
    ["media.finishline.com", "finishline-media"],
    ["www.runnmore.com", "runnmore"],
    ["www.sportvision.mk", "sportvision-mk"],
    ["www.sportvision.hr", "sportvision-mk"],
    ["gnk-store.ru", "opencart-generic"],
    ["gw.alicdn.com", "alicdn"],
    ["img.alicdn.com", "alicdn"],
    ["assets.footlocker.com", "footlocker-scene7"],
    ["cdn-images.farfetch-contents.com", "farfetch-contents"],
    ["img.ltwebstatic.com", "shein-ltwebstatic"],
    ["img.shein.com", "shein-ltwebstatic"],
    ["images.complex.com", "complex-cloudinary"],
    ["image-cdn.hypb.st", "hypebeast-cdn"],
    ["sneaker-freaker.b-cdn.net", "sneaker-freaker-bcdn"],
    ["catalog.hkstore.com", "hkstore-catalog"],
    ["dynamic.zacdn.com", "zalora-dynamic-cdn"],
    ["assets.bombas.com", "bombas-assets"],
    ["www.stadiumgoods.com", "stadiumgoods-shopify"],
    ["f.nooncdn.com", "noon-cdn"],
  ]);

  const PARTIAL_MATCH_RULES = [
    {
      str: "cdn.shopify.com/s/files/1/1330/6287/files",
      type: "decathlon-intl",
    },
    {
      str: "cdn.shopify.com/s/files/1/0862/7834/0912/files",
      type: "reebok-intl",
    },
    {
      str: "cdn.shopify.com/s/files/1/0603/3031/1875/files",
      type: "kickscrew-shopify",
    },
    { str: "t4s.cz", type: "t4s-cdn" },
  ];

  // ===== Rules: hostType → rule chain =====
  const HOST_RULE_MAP = {
    goat: [BRAND_RULES.GOAT_CLEAN],
    flightclub: [REUSABLE_RULES.REMOVE_ALL_QUERY],
    stockx: [BRAND_RULES.STOCKX_HIGH_RES],
    "nike-cn": [BRAND_RULES.NIKE_CLEAN_PATH, REUSABLE_RULES.TO_PNG],
    "nike-global": [BRAND_RULES.NIKE_CLEAN_PATH, REUSABLE_RULES.TO_PNG],
    "nike-ae-like": [BRAND_RULES.NIKE_AE_LIKE],
    "adidas-intl": [
      BRAND_RULES.ADIDAS_ASSETS_PATH,
      BRAND_RULES.ADIDAS_JPG_TO_PNG,
    ],
    "asics-intl": [BRAND_RULES.ASICS_HIGH_RES],
    "cdn-91app": [REUSABLE_RULES.REMOVE_VERSION_QUERY],
    "brooks-intl": [REUSABLE_RULES.REMOVE_ALL_QUERY, REUSABLE_RULES.TO_PNG],
    "converse-cn": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "decathlon-intl": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "decathlon-cn": [REUSABLE_RULES.REMOVE_ALL_QUERY, REUSABLE_RULES.TO_PNG],
    "decathlon-hk": [REUSABLE_RULES.REMOVE_ALL_QUERY, REUSABLE_RULES.TO_PNG],

    // Shopline 图片规则链
    "shopline-image-cdn": [BRAND_RULES.SHOPLINE_IMAGE_CDN_QUERY],
    "anta-group-cn": [BRAND_RULES.ANTA_GROUP_CN_QUERY],
    "shopline-image-origin": [BRAND_RULES.SHOPLINE_IMAGE_ORIGIN_TO_CLOUDFRONT],
    "shopline-image-cloudfront": [BRAND_RULES.SHOPLINE_IMAGE_CLOUDFRONT],
    "hoka-intl": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "hoka-cn": [BRAND_RULES.HOKA_CN_REMOVE_QUERY],
    "lining-cn": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "mizuno-usa": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "mlb-korea": [BRAND_RULES.MLB_KOREA_PARAMS],
    "mlb-korea-shop": [BRAND_RULES.MLB_KOREA_SHOP_FILES],
    "newbalance-intl": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "newbalance-cn": [BRAND_RULES.NEWBALANCE_CN_CLEAN],
    "old-order-shopify": RULE_CHAINS.SHOPIFY_ORIGINAL_CLEAN,
    "on-intl": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "on-cn": [BRAND_RULES.ON_CN_REMOVE_OSS_QUERY],
    "puma-intl": [BRAND_RULES.PUMA_INTL_UPLOAD_PARAMS],
    "puma-cn": [BRAND_RULES.PUMA_CN_IMAGE_PROCESSING],
    "reebok-intl": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "salomon-intl": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "saucony-intl": [
      BRAND_RULES.SAUCONY_SCENE7_REMOVE_DOLLAR_PARAMS,
      REUSABLE_RULES.REMOVE_ALL_QUERY,
    ],
    "skechers-usa": [BRAND_RULES.SKECHERS_USA_PATH],
    "skechers-hk": [REUSABLE_RULES.REMOVE_VERSION_QUERY],
    "skechers-sg": [
      BRAND_RULES.SKECHERS_SG_SUFFIX,
      REUSABLE_RULES.REMOVE_VERSION_QUERY,
    ],
    "thenorthface-intl": [BRAND_RULES.THENORTHFACE_INTL_CLEAN],
    "thenorthface-cn": [BRAND_RULES.THENORTHFACE_CN_REMOVE_QUERY],
    "underarmour-scene7": [BRAND_RULES.UNDERARMOUR_SCENE7],
    "vans-intl": [BRAND_RULES.VANS_INTL_CLEAN_PARAMS],
    "sneakernews-wp": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "sanity-cdn": [BRAND_RULES.SANITY_CLEAN],
    "poizon-cdn": [BRAND_RULES.POIZON_FORCE_PNG],
    "shihuo-cdn": [
      REUSABLE_RULES.REMOVE_SIZE_SUFFIX,
      REUSABLE_RULES.REMOVE_ALL_QUERY,
    ],
    "kickscrew-shopify": RULE_CHAINS.SHOPIFY_ORIGINAL_CLEAN,
    "novelship-img": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "snipes-us": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "snipes-global": [
      BRAND_RULES.SNIPES_ASSET_ORIGINAL,
      REUSABLE_RULES.REMOVE_ALL_QUERY,
    ],
    "magento-shiekh": [BRAND_RULES.MAGENTO_TO_ORIGINAL],
    "amazon-media": [BRAND_RULES.AMAZON_MEDIA_CLEAN],
    "ebay-img-force-png": [BRAND_RULES.EBAY_TO_PNG_2000],
    "end-clothing": [BRAND_RULES.END_CLOTHING_CLEAN],
    "finishline-media": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    runnmore: [BRAND_RULES.RUNNMORE_TO_ORIGINAL],
    "sportvision-mk": [BRAND_RULES.SPORTVISION_MK_TO_ORIGINAL],
    "opencart-generic": [BRAND_RULES.OPENCART_TO_ORIGINAL],
    "t4s-cdn": [BRAND_RULES.T4S_TO_ORIGINAL],
    alicdn: [BRAND_RULES.ALICDN_REMOVE_SUFFIX],
    "footlocker-scene7": [BRAND_RULES.FOOTLOCKER_SCENE7_FORCE_ZOOM2000PNG],
    "farfetch-contents": [
      BRAND_RULES.FARFETCH_CONTENTS_REMOVE_SIZE_SUFFIX,
      REUSABLE_RULES.REMOVE_ALL_QUERY,
    ],
    "shein-ltwebstatic": [
      REUSABLE_RULES.SHEIN_LTWEBSTATIC_REMOVE_THUMBNAIL_SUFFIX,
      REUSABLE_RULES.REMOVE_ALL_QUERY,
    ],
    "complex-cloudinary": [BRAND_RULES.COMPLEX_CLOUDINARY_CLEAN],
    "hypebeast-cdn": [BRAND_RULES.HYPEBEAST_CDN_ORIGINAL],
    "sneaker-freaker-bcdn": [BRAND_RULES.SNEAKER_FREAKER_BCDN_ORIGINAL],
    "hkstore-catalog": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "zalora-dynamic-cdn": [BRAND_RULES.ZALORA_DYNAMIC_ORIGINAL],
    "bombas-assets": [BRAND_RULES.BOMBAS_ASSETS_ORIGINAL],
    "stadiumgoods-shopify": RULE_CHAINS.SHOPIFY_ORIGINAL_CLEAN,
    "noon-cdn": [REUSABLE_RULES.REMOVE_ALL_QUERY],
    "jd-360buyimg": [BRAND_RULES.JD_360BUYIMG_REMOVE_AVIF],
  };

  // ===== Rules: 一致性自检 =====
  // 目标：把「映射到了 hostType，但 HOST_RULE_MAP 没挂规则链」这类接线错误
  // 在打开页面时就暴露出来（表现为幻灯片显示 [xxx] 却不清洗），而不是等到线上发现。
  // 正常情况完全静默，不产生控制台噪音，也不影响任何功能。
  // 说明：不做反向校验（有规则链但无人映射到该 hostType），因为
  // jd-360buyimg / shopline-image-cdn / old-order-shopify 由 detectHostTypeByUrlObj
  // 动态产出，反向校验会稳定误报。
  function validateRuleTables() {
    const problems = new Set();
    const isValidChain = (chain) =>
      Array.isArray(chain) &&
      chain.length > 0 &&
      chain.every((rule) => rule && typeof rule.apply === "function");

    for (const [host, hostType] of EXACT_HOST_MAP) {
      if (!HOST_RULE_MAP[hostType]) {
        problems.add(
          `EXACT_HOST_MAP 的 "${host}" → hostType "${hostType}"，HOST_RULE_MAP 中没有对应规则链`
        );
      }
    }

    for (const rule of PARTIAL_MATCH_RULES) {
      if (!HOST_RULE_MAP[rule.type]) {
        problems.add(
          `PARTIAL_MATCH_RULES 的 "${rule.str}" → hostType "${rule.type}"，HOST_RULE_MAP 中没有对应规则链`
        );
      }
    }

    for (const [hostType, chain] of Object.entries(HOST_RULE_MAP)) {
      if (!isValidChain(chain)) {
        problems.add(
          `HOST_RULE_MAP["${hostType}"] 的规则链为空，或包含缺少 apply() 的规则`
        );
      }
    }

    for (const [chainName, chain] of Object.entries(RULE_CHAINS)) {
      if (!isValidChain(chain)) {
        problems.add(
          `RULE_CHAINS["${chainName}"] 的规则链为空，或包含缺少 apply() 的规则`
        );
      }
    }

    const result = Array.from(problems);
    if (result.length) {
      console.warn(
        `[Image Helper] 规则表自检发现 ${result.length} 处未接线：\n` +
          result.map((line) => ` · ${line}`).join("\n")
      );
    }
    return result;
  }

  function detectHostTypeByUrlObj(u, fullUrlStr) {
    if (
      u.hostname === "360buyimg.com" ||
      u.hostname.endsWith(".360buyimg.com")
    ) {
      return "jd-360buyimg";
    }

    if (
      u.hostname === "img.myshopline.com" ||
      /^img-[a-z0-9-]+\.myshopline\.com$/i.test(u.hostname)
    ) {
      return "shopline-image-cdn";
    }

    let hostType = EXACT_HOST_MAP.get(u.hostname);
    if (!hostType) {
      if (u.pathname.startsWith("/cdn/shop/files/")) {
        hostType = "old-order-shopify";
      } else {
        for (const rule of PARTIAL_MATCH_RULES) {
          if (fullUrlStr.includes(rule.str)) {
            hostType = rule.type;
            break;
          }
        }
      }
    }
    return hostType || null;
  }

  function cleanUrl(urlStr) {
    const u = safeUrlParse(urlStr);
    if (!u) return { raw: urlStr, clean: urlStr, hostType: null };

    const hostType = detectHostTypeByUrlObj(u, urlStr);
    if (!hostType) return { raw: urlStr, clean: urlStr, hostType: null };

    const rules = HOST_RULE_MAP[hostType];
    if (!rules) return { raw: urlStr, clean: urlStr, hostType };

    let newUrl = urlStr;
    for (const r of rules) newUrl = r.apply(newUrl);
    return { raw: urlStr, clean: newUrl, hostType };
  }
