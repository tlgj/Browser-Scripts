// ==UserScript==
// @name         天猫评价默认筛选「图/视频」
// @namespace    https://github.com/tlgj/Browser-Scripts
// @version      1.0.0
// @description  打开天猫/淘宝商品详情页后，自动把用户评价的筛选切到「图/视频」；按评价面板分别处理，用户手动点过筛选项后不再干预
// @author       tlgj
// @updateURL    https://github.com/tlgj/Browser-Scripts/raw/refs/heads/main/tmall-review-image-filter.user.js
// @downloadURL  https://github.com/tlgj/Browser-Scripts/raw/refs/heads/main/tmall-review-image-filter.user.js
// @match        *://detail.tmall.com/*
// @match        *://detail.tmall.hk/*
// @match        *://chaoshi.detail.tmall.com/*
// @match        *://*.tmall.com/item.htm*
// @match        *://*.taobao.com/item.htm*
// @match        *://rate.tmall.com/*
// @match        *://rate.taobao.com/*
// @match        *://market.m.taobao.com/app/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_addStyle
// ==/UserScript==

(function () {
    'use strict';

    const SETTING_ENABLED = 'tmall_review_image_filter_enabled';
    const CLICK_LIMIT = 6;
    const CLICK_COOLDOWN = 1000;

    // 归一化后的目标标签：兼容「图/视频」「有图/视频」「图片/视频」等写法
    const TARGET_LABELS = new Set([
        '图/视频',
        '有图/视频',
        '图片/视频',
        '视频/图',
        '视频/图片',
        '有图视频',
        '图视频',
        '有图',
        '带图'
    ]);

    // 评价筛选组里常见的兄弟标签，用来确认点的是筛选栏而不是别处的同名文案
    const GROUP_HINTS = /全部|追评|好评|中差评|推荐|最新|综合/;

    let enabled = true;
    try {
        enabled = GM_getValue(SETTING_ENABLED, true) !== false;
    } catch (error) {
        enabled = true;
    }

    const state = {
        observer: null,
        scheduled: 0,
        handledGroups: new WeakSet(),
        knownGroups: new WeakSet(),
        groupAttempts: new WeakMap(),
        clicking: false,
        userTouched: false,
        clickCount: 0,
        lastClickAt: 0
    };

    const menuIds = [];

    boot();

    function boot() {
        injectStyle();

        if (isTopWindow()) {
            refreshMenus();
        }

        document.addEventListener('pointerdown', onPointerDown, true);

        if (enabled) {
            startWatching();
            scheduleScan(0);
        }
    }

    function isTopWindow() {
        try {
            return window.top === window.self;
        } catch (error) {
            return false;
        }
    }

    function injectStyle() {
        if (typeof GM_addStyle !== 'function') return;
        GM_addStyle(`
#tml-review-filter-toast {
    position: fixed;
    left: 50%;
    bottom: 90px;
    transform: translate(-50%, 8px);
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(0, 0, 0, .82);
    color: #fff;
    font: 13px/1.4 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    white-space: nowrap;
    z-index: 2147483647;
    opacity: 0;
    pointer-events: none;
    transition: opacity .18s ease, transform .18s ease;
}
#tml-review-filter-toast.is-show {
    opacity: 1;
    transform: translate(-50%, 0);
}
        `);
    }

    // --- 菜单 ---

    function refreshMenus() {
        if (typeof GM_unregisterMenuCommand === 'function') {
            for (const id of menuIds) {
                try {
                    GM_unregisterMenuCommand(id);
                } catch (error) {
                    /* 部分管理器不支持注销，忽略 */
                }
            }
        }
        menuIds.length = 0;

        menuIds.push(GM_registerMenuCommand(
            enabled ? '✅ 评价自动筛选：开启中（点击关闭）' : '⛔ 评价自动筛选：已关闭（点击开启）',
            toggleEnabled
        ));
        menuIds.push(GM_registerMenuCommand('🔄 重新筛选本页评价', () => {
            resetState();
            if (!enabled) {
                enabled = true;
                try {
                    GM_setValue(SETTING_ENABLED, true);
                } catch (error) {
                    /* ignore */
                }
                refreshMenus();
            }
            startWatching();
            scheduleScan(50);
            showToast('正在重新筛选本页评价');
        }));
    }

    function toggleEnabled() {
        enabled = !enabled;
        try {
            GM_setValue(SETTING_ENABLED, enabled);
        } catch (error) {
            /* ignore */
        }
        refreshMenus();

        if (enabled) {
            resetState();
            startWatching();
            scheduleScan(200);
            showToast('已开启评价自动筛选');
        } else {
            stopWatching();
            showToast('已关闭评价自动筛选');
        }
    }

    function resetState() {
        state.handledGroups = new WeakSet();
        state.knownGroups = new WeakSet();
        state.groupAttempts = new WeakMap();
        state.userTouched = false;
        state.clickCount = 0;
        state.lastClickAt = 0;
    }

    // --- 监听与调度 ---

    function startWatching() {
        if (!enabled || state.observer || !document.documentElement) return;

        state.observer = new MutationObserver(onMutations);
        state.observer.observe(document.documentElement, { childList: true, subtree: true });

        // 首屏附近做几次兜底扫描，之后主要由 DOM 变化触发
        for (const delay of [0, 400, 1000, 2000, 3500, 5500]) {
            setTimeout(() => scheduleScan(0), delay);
        }
    }

    function stopWatching() {
        if (state.observer) {
            state.observer.disconnect();
            state.observer = null;
        }
        if (state.scheduled) {
            clearTimeout(state.scheduled);
            state.scheduled = 0;
        }
    }

    function onMutations(records) {
        if (!enabled || state.userTouched) return;

        for (const record of records) {
            if (record.type !== 'childList') continue;
            for (const node of record.addedNodes) {
                if (node.nodeType !== 1) continue;
                const text = node.textContent || '';
                // 评价面板、筛选栏出现时才会带这些词；只作为触发信号，避免每次都全量扫描
                if (text.indexOf('视频') !== -1 || text.indexOf('追评') !== -1 || text.indexOf('评价') !== -1) {
                    scheduleScan(400);
                    return;
                }
            }
        }
    }

    function scheduleScan(delay) {
        if (!enabled || state.userTouched) return;
        if (state.scheduled) return;
        state.scheduled = setTimeout(() => {
            state.scheduled = 0;
            scan();
        }, Math.max(0, delay || 0));
    }

    // --- 查找与点击 ---

    function scan() {
        if (!enabled || state.userTouched) return;

        const candidates = collectCandidates();
        if (!candidates.length) return;

        candidates.sort((a, b) => elementArea(a.el) - elementArea(b.el));

        for (const candidate of candidates) {
            const { el, group } = candidate;
            state.knownGroups.add(group);

            if (state.handledGroups.has(group)) continue;

            if (isTabSelected(el, group)) {
                state.handledGroups.add(group);
                continue;
            }

            const attempts = state.groupAttempts.get(group) || 0;
            if (attempts >= 2) {
                state.handledGroups.add(group);
                continue;
            }

            if (Date.now() - state.lastClickAt < CLICK_COOLDOWN) {
                scheduleScan(CLICK_COOLDOWN);
                return;
            }

            state.groupAttempts.set(group, attempts + 1);
            state.lastClickAt = Date.now();
            state.clickCount += 1;

            state.clicking = true;
            try {
                clickTab(el);
            } catch (error) {
                console.debug('[评价筛选] 点击失败：', error);
            }
            state.clicking = false;

            setTimeout(() => {
                if (!enabled) return;
                if (isTabSelected(el, group)) {
                    state.handledGroups.add(group);
                    showToast('已为你筛选「图/视频」评价');
                    return;
                }
                if ((state.groupAttempts.get(group) || 0) < 2) {
                    scheduleScan(800);
                } else {
                    state.handledGroups.add(group);
                }
            }, 700);

            if (state.clickCount >= CLICK_LIMIT) {
                stopWatching();
            }
            return;
        }
    }

    function collectCandidates() {
        const body = document.body;
        if (!body) return [];

        const results = [];
        const seen = new Set();

        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                const value = node.nodeValue;
                if (!value || value.length > 30) return NodeFilter.FILTER_REJECT;
                if (value.indexOf('图') === -1 && value.indexOf('视频') === -1) {
                    return NodeFilter.FILTER_REJECT;
                }
                return NodeFilter.FILTER_ACCEPT;
            }
        }, false);

        let node;
        let inspected = 0;
        while ((node = walker.nextNode())) {
            if (++inspected > 5000) break;

            const parent = node.parentElement;
            if (!parent) continue;
            if (parent.closest('script, style, noscript, textarea, title, head')) continue;

            let el = parent;
            for (let depth = 0; depth < 4 && el && el !== body; depth++, el = el.parentElement) {
                if (!el || el.nodeType !== 1 || seen.has(el)) continue;

                const label = normalizeLabel(el.textContent || '');
                if (!label || label.length > 16 || !TARGET_LABELS.has(label)) continue;

                const group = findTabGroup(el);
                if (!group) continue;
                if (!isVisible(el) || !isSmall(el) || !isClickable(el)) continue;

                seen.add(el);
                results.push({ el, group });
            }
        }

        return results;
    }

    function findTabGroup(el) {
        let node = el.parentElement;
        for (let depth = 0; depth < 4 && node && node !== document.body; depth++, node = node.parentElement) {
            const text = normalizeLabel(node.textContent || '');
            if (text.length > 0 && text.length <= 100 && GROUP_HINTS.test(text)) {
                return node;
            }
        }
        return null;
    }

    function isClickable(el) {
        if (/^(A|BUTTON|LABEL)$/.test(el.tagName)) return true;

        const role = el.getAttribute('role');
        if (role && /tab|button|option|radio|link/i.test(role)) return true;

        let node = el;
        for (let depth = 0; depth < 3 && node && node !== document.body; depth++, node = node.parentElement) {
            if (node !== el) {
                if (/^(A|BUTTON|LABEL)$/.test(node.tagName)) return true;
                const parentRole = node.getAttribute && node.getAttribute('role');
                if (parentRole && /tab|button|option|radio|link/i.test(parentRole)) return true;
            }
            const className = typeof node.className === 'string' ? node.className : '';
            if (/tab|filter|btn|button|chip|tag|select|switch|option|nav/i.test(className)) return true;
        }

        const style = getComputedStyle(el);
        return style.cursor === 'pointer';
    }

    function isVisible(el) {
        if (!el.getClientRects().length) return false;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') return false;
        if (parseFloat(style.opacity) === 0) return false;
        return true;
    }

    function isSmall(el) {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.width <= 240 && rect.height <= 72;
    }

    function elementArea(el) {
        const rect = el.getBoundingClientRect();
        return rect.width * rect.height;
    }

    function isTabSelected(tab, group) {
        // 只在标签自身及紧邻包装层判断选中，避免整个筛选容器带 active 时误判
        let node = tab;
        for (let depth = 0; depth < 2 && node && node !== group.parentElement; depth++, node = node.parentElement) {
            const aria = node.getAttribute && (node.getAttribute('aria-selected') || node.getAttribute('aria-current'));
            if (aria === 'true') return true;

            const className = typeof node.className === 'string' ? node.className : '';
            if (/(^|[\s_-])(active|selected|current|checked|chosen)([\s_-]|$)/i.test(className)) return true;

            // CSS Modules 常见的 tabItemActive / isActive 写法
            if (/(tab|item|filter|btn)[\w-]*(active|selected)/i.test(className)) return true;
        }
        return false;
    }

    function clickTab(el) {
        const rect = el.getBoundingClientRect();
        const x = Math.round(rect.left + rect.width / 2);
        const y = Math.round(rect.top + rect.height / 2);

        const base = {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            detail: 1,
            screenX: x,
            screenY: y,
            clientX: x,
            clientY: y,
            button: 0
        };

        const pointer = (type, buttons) => {
            if (typeof PointerEvent !== 'function') return;
            el.dispatchEvent(new PointerEvent(type, Object.assign({}, base, {
                buttons,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
                width: 1,
                height: 1
            })));
        };

        pointer('pointerover', 0);
        pointer('pointerdown', 1);
        el.dispatchEvent(new MouseEvent('mousedown', Object.assign({}, base, { buttons: 1 })));
        pointer('pointerup', 0);
        el.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, base, { buttons: 0 })));
        el.dispatchEvent(new MouseEvent('click', Object.assign({}, base, { buttons: 0 })));
    }

    // --- 用户手动操作后停止干预 ---

    function onPointerDown(event) {
        if (state.clicking || state.userTouched) return;

        const target = event.target;
        if (!(target instanceof Element)) return;

        let node = target;
        for (let depth = 0; depth < 5 && node && node !== document.body; depth++, node = node.parentElement) {
            if (!state.knownGroups.has(node)) continue;

            // 用户自己点了评价筛选区（无论点了哪一项），本页不再自动切换
            state.userTouched = true;
            stopWatching();
            return;
        }
    }

    // --- 工具函数 ---

    function normalizeLabel(text) {
        return (text || '')
            .replace(/\u200b/g, '')
            .replace(/[\s\u3000]+/g, '')
            .replace(/^共/, '')
            .replace(/[（(]\s*\d+(?:\.\d+)?\s*(?:万|w|W)?\s*[+＋]?\s*[)）]/g, '')
            .replace(/\d+(?:\.\d+)?\s*(?:万|w|W)?\s*[+＋]?\s*(?:条)?$/g, '')
            .trim();
    }

    function showToast(message) {
        if (!isTopWindow() || !document.documentElement) return;

        let toast = document.getElementById('tml-review-filter-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'tml-review-filter-toast';
            document.documentElement.appendChild(toast);
        }

        toast.textContent = message;
        toast.classList.add('is-show');
        clearTimeout(showToast.timer);
        showToast.timer = setTimeout(() => toast.classList.remove('is-show'), 2400);
    }
})();
