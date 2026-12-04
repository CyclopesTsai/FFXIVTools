(function () {
    const DATA = window.WEATHER_DATA;

    // 天氣圖示（依 weather-data.js 的天氣代號）
    const ICONS = {
        'clear-skies': '☀️',
        'fair-skies': '🌤️',
        'clouds': '☁️',
        'fog': '🌫️',
        'wind': '🍃',
        'gales': '🌬️',
        'rain': '🌦️',
        'showers': '🌧️',
        'thunder': '⚡',
        'thunderstorms': '⛈️',
        'dust-storms': '🏜️',
        'heat-waves': '🌡️',
        'snow': '❄️',
        'blizzards': '🌨️',
        'gloom': '🌑',
        'umbral-wind': '🌀',
        'umbral-static': '💫',
        'moon-dust': '🌙',
        'astromagnetic-storms': '🧲',
        'atmospheric-phantasms': '👻',
        'illusory-disturbances': '🌈',
    };

    // 以金色標示的稀有天氣（區域代號 → 天氣代號）
    const SPECIAL = {
        'eureka-anemos': ['showers'],
        'eureka-pagos': ['heat-waves', 'thunder', 'blizzards'],
        'eureka-pyros': ['heat-waves', 'thunder', 'snow'],
        'eureka-hydatos': ['gloom'],
    };

    const BELL_MS = 175 * 1000; // 1 艾歐澤亞小時 = 175 現實秒
    const BELLS_PER_PERIOD = 8; // 天氣每 8 個 ET 小時變化一次
    const PERIOD_MS = BELL_MS * BELLS_PER_PERIOD;
    const PAGE_SIZE = 20;
    const SEARCH_DAYS = 60;
    const SEARCH_PERIODS = Math.ceil(SEARCH_DAYS * 86400 * 1000 / PERIOD_MS);
    const STORAGE_KEY = 'weather-zone';
    const LEGACY_STORAGE_KEY = 'eureka-zone'; // 舊優雷卡頁面存的值：anemos / pagos / pyros / hydatos

    const weathers = DATA.weathers.map(([key, en, name]) => ({ key, en, name, icon: ICONS[key] || '❔' }));
    const weatherIndex = new Map(weathers.map((w, i) => [w.key, i]));

    const zones = DATA.zones.map(([key, en, name, rates]) => {
        // 展開成 0~99 演算值 → 天氣索引的對照表
        const table = new Array(100);
        let j = 0;
        for (let v = 0; v < 100; v++) {
            while (j + 1 < rates.length && v >= rates[j + 1]) j += 2;
            table[v] = rates[j];
        }
        const list = [];
        for (let i = 0; i < rates.length; i += 2) {
            if (!list.includes(rates[i])) list.push(rates[i]);
        }
        const special = new Set((SPECIAL[key] || []).map(k => weatherIndex.get(k)));
        return { key, en, name, table, weathers: list, special };
    });
    const zoneIndex = new Map(zones.map((z, i) => [z.key, i]));
    const groups = DATA.groups.map(([label, zoneIds]) => ({ label, zoneIds }));
    const groupOfZone = new Map();
    groups.forEach((g, gi) => g.zoneIds.forEach(zi => groupOfZone.set(zi, gi)));

    const state = {
        zone: 0,
        targets: new Set(), // 目標天氣（空 = 不限）
        prevs: new Set(),   // 前一個天氣（空 = 不限）
        etFrom: 0,          // ET 時段 [etFrom, etTo)，跨午夜時 etTo <= etFrom
        etTo: 24,
        limit: PAGE_SIZE,
    };

    const el = {};
    let lastRenderKey = null;

    // FF14 標準天氣數值演算公式（參照 SaintCoinach）
    function calculateFFXIVWeatherValue(timestampMillis) {
        const unixSeconds = Math.floor(timestampMillis / 1000);
        // 00:00 的天氣由 08:00 的 bell 決定 (inc 8)、08:00 由 16:00 (inc 16)、16:00 由 00:00 (inc 0)
        const bell = Math.floor(unixSeconds / 175);
        const increment = (bell + 8 - (bell % 8)) % 24;
        const totalDays = Math.floor(unixSeconds / 4200) >>> 0;
        const calcBase = (totalDays * 100) + increment;
        // 遊戲內建的偽隨機位元運算，刻意保留 32 位元整數溢位行為以對齊原始演算法
        const step1 = ((calcBase << 11) ^ calcBase) >>> 0;
        const step2 = ((step1 >>> 8) ^ step1) >>> 0;
        return step2 % 100;
    }

    // 第 period 個天氣時段（自 Unix epoch 起算）的天氣索引
    function weatherOf(zone, period) {
        return zones[zone].table[calculateFFXIVWeatherValue(period * PERIOD_MS)];
    }

    function filterActive() {
        return state.targets.size > 0 || state.prevs.size > 0 || !(state.etFrom === 0 && state.etTo === 24);
    }

    function inEtRange(hour) {
        const span = ((state.etTo - state.etFrom + 24) % 24) || 24;
        return ((hour - state.etFrom + 24) % 24) < span;
    }

    // 找出未來 SEARCH_DAYS 天內符合條件的時段，以 ET 小時為單位合併相連的部分
    function findWindows(now) {
        const first = Math.floor(now / PERIOD_MS) - 1; // 往前多算一段，進行中的時段才有正確的起點
        const windows = [];
        let cur = null;
        for (let p = first; p < first + 1 + SEARCH_PERIODS; p++) {
            const w = weatherOf(state.zone, p);
            const ok = (state.targets.size === 0 || state.targets.has(w)) &&
                (state.prevs.size === 0 || state.prevs.has(weatherOf(state.zone, p - 1)));
            if (!ok) { cur = null; continue; }
            for (let b = 0; b < BELLS_PER_PERIOD; b++) {
                const bell = p * BELLS_PER_PERIOD + b;
                if (!inEtRange(bell % 24)) { cur = null; continue; }
                if (cur && cur.endBell === bell) {
                    cur.endBell = bell + 1;
                    if (cur.periods[cur.periods.length - 1] !== p) cur.periods.push(p);
                } else {
                    cur = { startBell: bell, endBell: bell + 1, periods: [p] };
                    windows.push(cur);
                }
            }
        }
        return windows.filter(win => win.endBell * BELL_MS > now);
    }

    // ---- 文字格式 ----

    const pad2 = n => n.toString().padStart(2, '0');

    function formatLocal(ms, now) {
        const d = new Date(ms);
        const today = new Date(now);
        const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
        const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() &&
            d.getDate() === today.getDate();
        return sameDay ? time : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
    }

    function formatRelative(ms, now) {
        const sec = Math.max(0, Math.floor((ms - now) / 1000));
        const d = Math.floor(sec / 86400);
        const h = Math.floor((sec % 86400) / 3600);
        const m = Math.floor((sec % 3600) / 60);
        if (d > 0) return `(${d}天${h}時後)`;
        return `(${h > 0 ? h + '時' : ''}${m}分後)`;
    }

    function formatCountdown(ms, now) {
        const sec = Math.max(0, Math.floor((ms - now) / 1000));
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
    }

    function formatDuration(ms) {
        const min = Math.round(ms / 60000);
        const h = Math.floor(min / 60);
        const m = min % 60;
        return h > 0 ? `${h}時${m > 0 ? m + '分' : ''}` : `${m}分`;
    }

    const etLabel = bell => `${pad2(((bell % 24) + 24) % 24)}:00`;

    function escapeHtml(s) {
        return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }

    function weatherHtml(wi) {
        const w = weathers[wi];
        const cls = zones[state.zone].special.has(wi) ? ' class="special-weather"' : '';
        return `<span${cls}>${w.icon} ${escapeHtml(w.name)}</span>`;
    }

    // ---- 列表渲染 ----

    function timeBoxHtml(startMs, isActive, now, etText) {
        const label = isActive
            ? `現在 (${formatLocal(startMs, now)})`
            : `${formatLocal(startMs, now)} <small class="relative-time" data-target="${startMs}">${formatRelative(startMs, now)}</small>`;
        return `
            <div class="time-box">
                <span>${label}</span>
                <span class="et-time">${etText}</span>
            </div>`;
    }

    const countdownHtml = endMs => `<div class="countdown" data-end="${endMs}"></div>`;

    function renderForecastRows(now) {
        const first = Math.floor(now / PERIOD_MS);
        const rows = [];
        for (let i = 0; i < state.limit; i++) {
            const p = first + i;
            const startMs = p * PERIOD_MS;
            const active = i === 0;
            const startBell = p * BELLS_PER_PERIOD;
            rows.push(`
                <div class="weather-row${active ? ' active' : ''}">
                    ${timeBoxHtml(startMs, active, now, `ET ${etLabel(startBell)}`)}
                    <div class="weather-name">
                        ${weatherHtml(weatherOf(state.zone, p))}
                        ${active ? countdownHtml(startMs + PERIOD_MS) : ''}
                    </div>
                    <div class="weather-meta"></div>
                </div>`);
        }
        el.summary.hidden = true;
        el.forecast.innerHTML = rows.join('');
        el.showMore.hidden = false;
    }

    function renderMatchRows(now) {
        const windows = findWindows(now);
        const shown = windows.slice(0, state.limit);
        el.summary.hidden = false;
        el.summary.textContent = windows.length
            ? `未來 ${SEARCH_DAYS} 天內共有 ${windows.length} 個符合的時段`
            : `未來 ${SEARCH_DAYS} 天內沒有符合的時段`;
        el.forecast.innerHTML = shown.map(win => {
            const startMs = win.startBell * BELL_MS;
            const endMs = win.endBell * BELL_MS;
            const active = startMs <= now;
            const seq = [];
            for (const p of win.periods) {
                const w = weatherOf(state.zone, p);
                if (seq[seq.length - 1] !== w) seq.push(w);
            }
            const prev = weatherOf(state.zone, win.periods[0] - 1);
            return `
                <div class="weather-row${active ? ' active' : ''}">
                    ${timeBoxHtml(startMs, active, now, `ET ${etLabel(win.startBell)} – ${etLabel(win.endBell)}`)}
                    <div class="weather-name">
                        <div class="prev-weather">${weathers[prev].icon} ${escapeHtml(weathers[prev].name)} →</div>
                        ${seq.map(weatherHtml).join(' → ')}
                        ${active ? countdownHtml(endMs) : ''}
                    </div>
                    <div class="weather-meta">持續 ${formatDuration(endMs - startMs)}</div>
                </div>`;
        }).join('');
        el.showMore.hidden = windows.length <= state.limit;
    }

    // 每秒更新倒數與「幾分後」，不重建 DOM
    function updateLiveText(now) {
        el.forecast.querySelectorAll('.countdown').forEach(node => {
            node.textContent = `剩餘 ${formatCountdown(Number(node.dataset.end), now)}`;
        });
        el.forecast.querySelectorAll('.relative-time').forEach(node => {
            node.textContent = formatRelative(Number(node.dataset.target), now);
        });
    }

    // force=false 時，若狀態與所在時段都沒變，只更新倒數文字
    function render(force = false) {
        const now = Date.now();
        const filtering = filterActive();
        // 篩選模式下結果以 ET 小時為單位，每過一個 ET 小時重算一次；一般列表每個天氣時段重算一次
        const tick = filtering ? Math.floor(now / BELL_MS) : Math.floor(now / PERIOD_MS);
        const key = [hashOf(), state.limit, tick].join('|');
        if (force || key !== lastRenderKey) {
            lastRenderKey = key;
            if (filtering) renderMatchRows(now);
            else renderForecastRows(now);
        }
        updateLiveText(now);
    }

    // ---- 控制項 ----

    function fillZoneSelect() {
        const gi = groupOfZone.get(state.zone);
        el.group.value = String(gi);
        el.zone.innerHTML = groups[gi].zoneIds
            .map(zi => `<option value="${zi}">${escapeHtml(zones[zi].name)}</option>`).join('');
        el.zone.value = String(state.zone);
    }

    function chipsHtml(selected) {
        const zone = zones[state.zone];
        return zone.weathers.map(wi => {
            const w = weathers[wi];
            const on = selected.has(wi);
            const special = zone.special.has(wi) ? ' special' : '';
            return `<button type="button" class="chip${special}" data-w="${wi}" aria-pressed="${on}">${w.icon} ${escapeHtml(w.name)}</button>`;
        }).join('');
    }

    function syncControls() {
        fillZoneSelect();
        el.targetChips.innerHTML = chipsHtml(state.targets);
        el.prevChips.innerHTML = chipsHtml(state.prevs);
        el.etFrom.value = String(state.etFrom);
        el.etTo.value = String(state.etTo);
        const count = (state.targets.size > 0) + (state.prevs.size > 0) + !(state.etFrom === 0 && state.etTo === 24);
        el.filterBadge.textContent = count ? `（${count}）` : '';
        el.clearFilters.disabled = count === 0;
    }

    // 狀態改變：同步控制項、網址與儲存，然後重繪
    function commit({ resetLimit = true } = {}) {
        if (resetLimit) state.limit = PAGE_SIZE;
        syncControls();
        const hash = '#' + hashOf();
        if (location.hash !== hash) history.replaceState(null, '', hash);
        try { localStorage.setItem(STORAGE_KEY, zones[state.zone].key); } catch (e) { /* 無法儲存時忽略 */ }
        render(true);
    }

    function setZone(zi) {
        if (zi === state.zone) return;
        state.zone = zi;
        // 各區域的天氣不同，換區域時清掉天氣條件，保留 ET 時段
        state.targets.clear();
        state.prevs.clear();
        commit();
    }

    // ---- 網址 hash：#<區域>&w=<天氣,...>&p=<天氣,...>&t=<起>-<迄> ----

    function hashOf() {
        const keysOf = set => [...set].sort((a, b) => a - b).map(wi => weathers[wi].key).join(',');
        const parts = [zones[state.zone].key];
        if (state.targets.size) parts.push('w=' + keysOf(state.targets));
        if (state.prevs.size) parts.push('p=' + keysOf(state.prevs));
        if (!(state.etFrom === 0 && state.etTo === 24)) parts.push(`t=${state.etFrom}-${state.etTo}`);
        return parts.join('&');
    }

    // 解析成功時套用並回傳 true
    function applyHash(hash) {
        const parts = decodeURIComponent(hash.replace(/^#/, '')).split('&');
        const zi = zoneIndex.get(parts[0]);
        if (zi === undefined) return false;
        state.zone = zi;
        state.targets.clear();
        state.prevs.clear();
        state.etFrom = 0;
        state.etTo = 24;
        const zoneWeathers = new Set(zones[zi].weathers);
        const parseWeathers = (value, set) => value.split(',').forEach(k => {
            const wi = weatherIndex.get(k);
            if (wi !== undefined && zoneWeathers.has(wi)) set.add(wi);
        });
        for (const part of parts.slice(1)) {
            const [name, value = ''] = part.split('=');
            if (name === 'w') parseWeathers(value, state.targets);
            else if (name === 'p') parseWeathers(value, state.prevs);
            else if (name === 't') {
                const m = value.match(/^(\d{1,2})-(\d{1,2})$/);
                if (m && +m[1] >= 0 && +m[1] <= 23 && +m[2] >= 1 && +m[2] <= 24) {
                    state.etFrom = +m[1];
                    state.etTo = +m[2];
                }
            }
        }
        return true;
    }

    function savedZone() {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (saved && zoneIndex.has(saved)) return zoneIndex.get(saved);
            const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
            if (legacy && zoneIndex.has('eureka-' + legacy)) return zoneIndex.get('eureka-' + legacy);
        } catch (e) { /* 無法讀取時用預設值 */ }
        return 0;
    }

    function toggleChip(set, event) {
        const chip = event.target.closest('.chip');
        if (!chip) return;
        const wi = Number(chip.dataset.w);
        if (set.has(wi)) set.delete(wi); else set.add(wi);
        commit();
    }

    function init() {
        ['group', 'zone', 'filterPanel', 'filterBadge', 'targetChips', 'prevChips', 'etFrom', 'etTo',
            'clearFilters', 'copyLink', 'summary', 'forecast', 'showMore']
            .forEach(id => { el[id] = document.getElementById(id); });

        el.group.innerHTML = groups.map((g, gi) => `<option value="${gi}">${escapeHtml(g.label)}</option>`).join('');
        el.etFrom.innerHTML = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${pad2(h)}:00</option>`).join('');
        el.etTo.innerHTML = Array.from({ length: 24 }, (_, i) => `<option value="${i + 1}">${pad2(i + 1)}:00</option>`).join('');

        el.group.addEventListener('change', () => setZone(groups[Number(el.group.value)].zoneIds[0]));
        el.zone.addEventListener('change', () => setZone(Number(el.zone.value)));
        el.targetChips.addEventListener('click', e => toggleChip(state.targets, e));
        el.prevChips.addEventListener('click', e => toggleChip(state.prevs, e));
        el.etFrom.addEventListener('change', () => { state.etFrom = Number(el.etFrom.value); commit(); });
        el.etTo.addEventListener('change', () => { state.etTo = Number(el.etTo.value); commit(); });
        el.clearFilters.addEventListener('click', () => {
            state.targets.clear();
            state.prevs.clear();
            state.etFrom = 0;
            state.etTo = 24;
            commit();
        });
        el.copyLink.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(location.href);
                el.copyLink.textContent = '已複製';
            } catch (e) {
                el.copyLink.textContent = '複製失敗';
            }
            setTimeout(() => { el.copyLink.textContent = '複製連結'; }, 1500);
        });
        el.showMore.addEventListener('click', () => {
            state.limit += PAGE_SIZE;
            commit({ resetLimit: false });
        });
        window.addEventListener('hashchange', () => {
            if (location.hash.replace(/^#/, '') === hashOf()) return;
            if (applyHash(location.hash)) {
                if (filterActive()) el.filterPanel.open = true;
                commit();
            }
        });

        if (!applyHash(location.hash)) state.zone = savedZone();
        if (filterActive()) el.filterPanel.open = true;
        commit();

        setInterval(render, 1000);
    }

    init();
})();
