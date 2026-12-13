// 連擊的三重奏：拘束器接球站位圖
(function () {
    const root = document.getElementById('vortex');
    const svg = root.querySelector('svg');
    const layer = root.querySelector('.vortex-layer');
    const info = root.querySelector('.vortex-info');
    const marksEl = root.querySelector('.vortex-marks');

    const HEALER = '#3B6D11', TANK = '#185FA5', DPS = '#8f3a2a';
    const CENTER = [340, 260];
    // 三個漩渦：左上、右上、下方
    const VORTEX = { TL: [150, 100], TR: [530, 100], B: [340, 480] };
    // 各職能的起始站位 [x, y, 顏色]
    const ROLES = {
        H1: [195, 185, HEALER], MT: [230, 255, TANK], ST: [265, 325, TANK], H2: [300, 395, HEALER],
        D1: [485, 185, DPS], D2: [450, 255, DPS], D3: [415, 325, DPS], H3: [380, 395, HEALER]
    };
    // 左右兩組，由上到下的優先順序
    const LEFT = ['H1', 'MT', 'ST', 'H2'];
    const RIGHT = ['D1', 'D2', 'D3', 'H3'];
    const NODE_R = 24, RING_R = 29;

    let marks = [];
    let wave = 1;

    // 第一波接完球後，往漩渦外側退開的位置
    const retreatPos = key => CENTER.map((c, i) => c + (VORTEX[key][i] - c) * 1.35);

    // 第一波：被標記者去哪個漩渦
    function assignFirst() {
        const out = {};
        [[LEFT, 'TL', 'TR'], [RIGHT, 'TR', 'TL']].forEach(([side, own, opposite]) => {
            const marked = side.filter(n => marks.includes(n));
            const targets = { 1: [own], 2: [own, 'B'], 3: [own, opposite, 'B'] }[marked.length] || [];
            targets.forEach((key, i) => { out[marked[i]] = key; });
        });
        return out;
    }

    // 第二波：沒被標記的人補哪個漩渦
    function assignSecond() {
        const out = {};
        [[LEFT, 'TL'], [RIGHT, 'TR']].forEach(([side, own]) => {
            const free = side.filter(n => !marks.includes(n));
            out[free[0]] = own;
            if (side.length - free.length <= 1) out[free[free.length - 1]] = 'B';
        });
        return out;
    }

    const circle = (p, r, attrs) => `<circle cx="${p[0]}" cy="${p[1]}" r="${r}" ${attrs}/>`;
    const text = (p, s, cls) => `<text x="${p[0]}" y="${p[1]}" class="${cls || ''}" text-anchor="middle" dominant-baseline="central">${s}</text>`;

    function movePath(from, to, control, startGap) {
        const trim = (p, gap) => {
            const dx = control[0] - p[0], dy = control[1] - p[1], len = Math.hypot(dx, dy) || 1;
            return [p[0] + dx / len * gap, p[1] + dy / len * gap];
        };
        return `<path d="M${trim(from, startGap)} Q${control} ${trim(to, RING_R + 1)}" fill="none" stroke="#5d4037" stroke-width="2" stroke-dasharray="6 4" marker-end="url(#vortex-arrow)"/>`;
    }

    function draw() {
        const ready = marks.length === 3;
        const first = ready ? assignFirst() : {};
        const second = ready && wave === 2 ? assignSecond() : {};
        let base = '', nodes = '';

        Object.values(first).forEach(key => {
            const end = wave === 1 ? VORTEX[key] : retreatPos(key);
            base += `<line x1="${CENTER[0]}" y1="${CENTER[1]}" x2="${end[0]}" y2="${end[1]}" stroke="#D85A30" stroke-width="4" opacity=".6"/>`;
        });
        Object.values(VORTEX).forEach(p => {
            base += circle(p, 34, 'fill="#378ADD" fill-opacity=".22" stroke="#378ADD" stroke-width="2"');
        });
        base += circle(CENTER, 24, 'fill="#e6d5b8" stroke="#d4c4a8"') + text(CENTER, '中央', 'label');
        base += text([70, 105], '左上', 'label') + text([610, 105], '右上', 'label') + text([410, 485], '下方', 'label');

        Object.entries(ROLES).forEach(([name, [x, y, color]]) => {
            const home = [x, y];
            let pos = home, from = null;
            if (first[name]) {
                from = wave === 1 ? home : VORTEX[first[name]];
                pos = wave === 1 ? VORTEX[first[name]] : retreatPos(first[name]);
            } else if (second[name]) {
                from = home;
                pos = VORTEX[second[name]];
            }
            if (from) {
                // 從下排補到上圈的人繞外側走，箭頭才不會穿過其他人
                const detour = second[name] && second[name] !== 'B' && y > 300;
                const control = detour
                    ? [LEFT.includes(name) ? 70 : 610, 310]
                    : [(from[0] + pos[0]) / 2, (from[1] + pos[1]) / 2];
                base += movePath(from, pos, control, from === home ? 4 : NODE_R + 2);
                base += circle(home, 5, 'fill="#a08d7b"');
            }
            const marked = marks.includes(name);
            nodes += `<g data-role="${name}" tabindex="0" role="button" aria-pressed="${marked}" aria-label="${name}">`
                + (marked ? circle(pos, RING_R - 2, 'fill="none" stroke="#EF9F27" stroke-width="5"') : '')
                + circle(pos, NODE_R, `fill="${color}"`) + text(pos, name) + '</g>';
        });
        layer.innerHTML = base + nodes;

        // 依站位優先順序列出，跟點選的先後無關
        const chips = Object.keys(ROLES).filter(n => marks.includes(n))
            .map(n => `<span class="mark-chip" style="background:${ROLES[n][2]}">${n}</span>`);
        while (chips.length < 3) chips.push('<span class="mark-chip empty"></span>');
        marksEl.innerHTML = '<span>被標記：</span>' + chips.join('');

        const current = wave === 1 ? first : second;
        const who = key => Object.keys(current).find(n => current[n] === key);
        info.textContent = ready
            ? `第${wave === 1 ? '一' : '二'}波：左上 ${who('TL')}　右上 ${who('TR')}　下方 ${who('B')}`
            : `再點選 ${3 - marks.length} 人`;
        root.querySelectorAll('[data-wave]').forEach(btn => {
            btn.setAttribute('aria-pressed', Number(btn.dataset.wave) === wave);
        });
    }

    // 已滿 3 人時再點新的人，會換掉最早點的那一個
    function toggle(name) {
        marks = marks.includes(name) ? marks.filter(n => n !== name) : [...marks, name].slice(-3);
        draw();
    }

    svg.addEventListener('click', e => {
        const node = e.target.closest('[data-role]');
        if (node) toggle(node.dataset.role);
    });
    svg.addEventListener('keydown', e => {
        const node = e.target.closest('[data-role]');
        if (!node || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        const name = node.dataset.role;
        toggle(name);
        svg.querySelector(`[data-role="${name}"]`).focus();
    });
    root.querySelectorAll('[data-wave]').forEach(btn => {
        btn.addEventListener('click', () => { wave = Number(btn.dataset.wave); draw(); });
    });
    root.querySelector('[data-clear]').addEventListener('click', () => { marks = []; draw(); });

    // 用上一頁／下一頁回來時，瀏覽器可能還原離開前的畫面，所以要重設
    window.addEventListener('pageshow', e => {
        if (!e.persisted) return;
        marks = [];
        wave = 1;
        draw();
    });

    draw();
})();
