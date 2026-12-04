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
        const special = new Set((SPECIAL[key] || []).map(k => weatherIndex.get(k)));
        return { key, en, name, table, special };
    });
    const zoneIndex = new Map(zones.map((z, i) => [z.key, i]));
    const groups = DATA.groups.map(([label, zoneIds]) => ({ label, zoneIds }));
    const groupOfZone = new Map();
    groups.forEach((g, gi) => g.zoneIds.forEach(zi => groupOfZone.set(zi, gi)));

    const state = { zone: 0, limit: PAGE_SIZE };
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
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        return `(${h > 0 ? h + '時' : ''}${m}分後)`;
    }

    function formatCountdown(ms, now) {
        const sec = Math.max(0, Math.floor((ms - now) / 1000));
        return `${Math.floor(sec / 60)}:${pad2(sec % 60)}`;
    }

    function escapeHtml(s) {
        return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }

    // ---- 列表渲染 ----

    function renderRows(now) {
        const first = Math.floor(now / PERIOD_MS);
        const zone = zones[state.zone];
        const rows = [];
        for (let i = 0; i < state.limit; i++) {
            const p = first + i;
            const startMs = p * PERIOD_MS;
            const active = i === 0;
            const w = weathers[weatherOf(state.zone, p)];
            const special = zone.special.has(weatherOf(state.zone, p)) ? ' class="special-weather"' : '';
            const timeLabel = active
                ? `現在 (${formatLocal(startMs, now)})`
                : `${formatLocal(startMs, now)} <small class="relative-time" data-target="${startMs}">${formatRelative(startMs, now)}</small>`;
            rows.push(`
                <div class="weather-row${active ? ' active' : ''}">
                    <div class="time-box">
                        <span>${timeLabel}</span>
                        <span class="et-time">ET ${pad2((p * BELLS_PER_PERIOD) % 24)}:00</span>
                    </div>
                    <div class="weather-name">
                        <span${special}>${w.icon} ${escapeHtml(w.name)}</span>
                        ${active ? `<div class="countdown" data-end="${startMs + PERIOD_MS}"></div>` : ''}
                    </div>
                    <div class="weather-meta"></div>
                </div>`);
        }
        el.forecast.innerHTML = rows.join('');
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

    // force=false 時，若區域與所在天氣時段都沒變，只更新倒數文字
    function render(force = false) {
        const now = Date.now();
        const key = [state.zone, state.limit, Math.floor(now / PERIOD_MS)].join('|');
        if (force || key !== lastRenderKey) {
            lastRenderKey = key;
            renderRows(now);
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

    // 區域改變：同步選單、網址（#區域代號）與儲存，然後重繪
    function setZone(zi) {
        state.zone = zi;
        state.limit = PAGE_SIZE;
        fillZoneSelect();
        const hash = '#' + zones[zi].key;
        if (location.hash !== hash) history.replaceState(null, '', hash);
        try { localStorage.setItem(STORAGE_KEY, zones[zi].key); } catch (e) { /* 無法儲存時忽略 */ }
        render(true);
    }

    // 只取 & 之前的區域代號（舊版分享連結後面可能帶有篩選條件）
    function zoneFromHash() {
        return zoneIndex.get(decodeURIComponent(location.hash.replace(/^#/, '').split('&')[0]));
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

    function init() {
        ['group', 'zone', 'forecast', 'showMore'].forEach(id => { el[id] = document.getElementById(id); });

        el.group.innerHTML = groups.map((g, gi) => `<option value="${gi}">${escapeHtml(g.label)}</option>`).join('');
        el.group.addEventListener('change', () => setZone(groups[Number(el.group.value)].zoneIds[0]));
        el.zone.addEventListener('change', () => setZone(Number(el.zone.value)));
        el.showMore.addEventListener('click', () => {
            state.limit += PAGE_SIZE;
            render(true);
        });
        window.addEventListener('hashchange', () => {
            const zi = zoneFromHash();
            if (zi !== undefined && zi !== state.zone) setZone(zi);
        });

        const fromHash = zoneFromHash();
        setZone(fromHash !== undefined ? fromHash : savedZone());

        setInterval(render, 1000);
    }

    init();
})();
