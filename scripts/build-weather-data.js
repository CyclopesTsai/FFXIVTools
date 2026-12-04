// 產生天氣預報用的區域天氣機率表 (js/weather-data.js)
// 資料來源：Asvel/ffxiv-weather（MIT）的 src/Weather.ts（各區域天氣累計機率）與 data/out/langs.txt（由遊戲客戶端解出的多語系名稱）
// 遊戲改版後重新執行：
//   node scripts/build-weather-data.js                # 從 GitHub 下載最新檔案
//   node scripts/build-weather-data.js --dir <資料夾>  # 改用本機的 Weather.ts 與 langs.txt
// 新區域若沒有在下面的 GROUPS 裡，會列出並以非 0 結束，不會寫檔：把它加進適當的分組再重跑。
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = 'Asvel/ffxiv-weather';
const BRANCH = 'master';
const FILES = { weather: 'src/Weather.ts', langs: 'data/out/langs.txt' };
const OUTPUT_FILE = path.join(__dirname, '..', 'js', 'weather-data.js');

// 下拉選單第一層的分組（依英文區域名稱）。順序即顯示順序。
// 三大主城地區依地名分組，其餘依資料片版本；優雷卡、博茲雅等特殊場景以玩法名稱各自一組。
const GROUPS = [
    ['拉諾西亞', ['Limsa Lominsa', 'Middle La Noscea', 'Lower La Noscea', 'Eastern La Noscea',
        'Western La Noscea', 'Upper La Noscea', 'Outer La Noscea', 'Mist']],
    ['黑衣森林', ['Gridania', 'Central Shroud', 'East Shroud', 'South Shroud', 'North Shroud',
        'The Lavender Beds']],
    ['薩納蘭', ['Ul\'dah', 'Western Thanalan', 'Central Thanalan', 'Eastern Thanalan',
        'Southern Thanalan', 'Northern Thanalan', 'The Goblet']],
    ['2.0 新生艾奧傑亞', ['Coerthas Central Highlands', 'Mor Dhona']],
    ['3.0 蒼天的伊修加爾德', ['Ishgard', 'Empyreum', 'Coerthas Western Highlands', 'The Sea of Clouds',
        'Azys Lla', 'Idyllshire', 'The Dravanian Forelands', 'The Dravanian Hinterlands',
        'The Churning Mists']],
    ['4.0 紅蓮的解放者', ['Rhalgr\'s Reach', 'The Fringes', 'The Peaks', 'The Lochs', 'Kugane',
        'Shirogane', 'The Ruby Sea', 'Yanxia', 'The Azim Steppe']],
    ['5.0 漆黑的反叛者', ['The Crystarium', 'Eulmore', 'Lakeland', 'Kholusia', 'Amh Araeng', 'Il Mheg',
        'The Rak\'tika Greatwood', 'The Tempest']],
    ['6.0 曉月的終焉', ['Old Sharlayan', 'Radz-at-Han', 'Labyrinthos', 'Thavnair', 'Garlemald',
        'Mare Lamentorum', 'Ultima Thule', 'Elpis']],
    ['7.0 黃金的遺產', ['Tuliyollal', 'Solution Nine', 'Urqopacha', 'Kozama\'uka', 'Yak T\'el',
        'Shaaloani', 'Heritage Found', 'Living Memory']],
    ['禁地優雷卡', ['Eureka Anemos', 'Eureka Pagos', 'Eureka Pyros', 'Eureka Hydatos']],
    ['天佑女王', ['Bozjan Southern Front', 'Zadnor']],
    ['新月島', ['South Horn']],
    ['無人島開拓', ['Unnamed Island']],
    ['宇宙探索', ['Sinus Ardorum', 'Phaenna', 'Oizys', 'Auxesia']],
];

// 第二層選單顯示用的簡短名稱（分組名稱已表明所在地時省略重複的前綴）
const DISPLAY_NAMES = {
    'Eureka Anemos': '常風之地',
    'Eureka Pagos': '恆冰之地',
    'Eureka Pyros': '湧火之地',
    'Eureka Hydatos': '豐水之地',
};

// 不收錄的區域（來源也沒有列在選單裡）
const EXCLUDED = new Set(['The Diadem']);

// langs.txt 沒有收錄，或繁中客戶端尚未實裝（繁中名稱為空）的項目，暫以簡中名稱轉繁體代替
const ZT_FALLBACK = {
    'Solution Nine': '九號解決方案',
    'South Horn': '新月島南部',
    'Phaenna': '法恩娜行星',
    'Oizys': '俄匊斯行星',
    'Auxesia': '奧克塞西亞行星',
    'Atmospheric Phantasms': '幻怪',
    'Illusory Disturbances': '幻妖',
};

async function loadFile(key, dir) {
    if (dir) return fs.readFileSync(path.join(dir, path.basename(FILES[key])), 'utf8');
    const url = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${FILES[key]}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`下載失敗 ${url}: ${res.status}`);
    return res.text();
}

async function sourceCommit() {
    try {
        const res = await fetch(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`, {
            headers: { 'User-Agent': 'ffxivtools-build-script' },
        });
        if (!res.ok) return null;
        const json = await res.json();
        return json.sha ? json.sha.slice(0, 10) : null;
    } catch {
        return null;
    }
}

// 解析單引號字串（支援 \' 跳脫）與整數組成的 token 列
function tokens(text) {
    const out = [];
    const re = /'((?:\\.|[^'\\])*)'|(\d+)/g;
    let m;
    while ((m = re.exec(text))) {
        out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : Number(m[2]));
    }
    return out;
}

// Weather.ts 的 `const data = { 'Zone': ['Weather', 累計機率, ..., 'Weather'], ... };`
function parseWeatherTs(text) {
    const start = text.indexOf('const data = {');
    const end = text.indexOf('\n};', start);
    if (start < 0 || end < 0) throw new Error('Weather.ts 找不到 const data 區塊');
    const zones = new Map();
    for (const line of text.slice(start, end).split('\n')) {
        const m = line.match(/^\s*('(?:\\.|[^'\\])*')\s*:\s*\[(.*)\],?\s*$/);
        if (!m) continue;
        const [name] = tokens(m[1]);
        const rates = tokens(m[2]);
        for (let i = 0; i < rates.length; i++) {
            const expectNumber = i % 2 === 1;
            if (expectNumber !== (typeof rates[i] === 'number')) {
                throw new Error(`${name} 的天氣表格式不符：${m[2]}`);
            }
        }
        if (rates.length % 2 !== 1) throw new Error(`${name} 的天氣表格式不符：${m[2]}`);
        zones.set(name, rates);
    }
    if (zones.size === 0) throw new Error('Weather.ts 解析不到任何區域');
    return zones;
}

// langs.txt：`'English': { en: '...', ..., zT: '...', },`，以 `//` 分隔地名與天氣名
function parseLangs(text) {
    const [placePart, weatherPart] = text.split(/^\/\/$/m);
    const parse = part => {
        const map = new Map();
        let key = null;
        for (const line of part.split('\n')) {
            const head = line.match(/^  ('(?:\\.|[^'\\])*'): \{$/);
            if (head) { key = tokens(head[1])[0]; map.set(key, {}); continue; }
            const field = line.match(/^    (\w+): ('(?:\\.|[^'\\])*'),$/);
            if (field && key) map.get(key)[field[1]] = tokens(field[2])[0];
        }
        return map;
    };
    if (weatherPart === undefined) throw new Error('langs.txt 找不到地名與天氣名的分隔線');
    return { places: parse(placePart), weathers: parse(weatherPart) };
}

const slugify = s => s.toLowerCase().replace(/'/g, '').replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '').replace(/^the-/, '');

function zTName(table, en, warnings) {
    const zT = table.get(en)?.zT;
    if (zT) return zT;
    if (ZT_FALLBACK[en]) return ZT_FALLBACK[en];
    warnings.push(`缺少繁中名稱：${en}（暫用英文，可加進 ZT_FALLBACK）`);
    return en;
}

async function main() {
    const dirArg = process.argv.indexOf('--dir');
    const dir = dirArg >= 0 ? process.argv[dirArg + 1] : null;

    const [weatherTs, langsTxt] = await Promise.all([loadFile('weather', dir), loadFile('langs', dir)]);
    const zoneRates = parseWeatherTs(weatherTs);
    const langs = parseLangs(langsTxt);
    const warnings = [];
    const errors = [];

    // 每個區域歸屬的分組；檢查分組裡的區域都存在、資料裡的區域都有分組
    const grouped = new Set();
    for (const [label, names] of GROUPS) {
        for (const name of names) {
            if (!zoneRates.has(name)) errors.push(`分組「${label}」裡的 ${name} 不在來源資料中`);
            if (grouped.has(name)) errors.push(`${name} 重複出現在多個分組`);
            grouped.add(name);
        }
    }
    for (const name of zoneRates.keys()) {
        if (!grouped.has(name) && !EXCLUDED.has(name)) errors.push(`新區域 ${name} 沒有分組，請加進 GROUPS 或 EXCLUDED`);
    }
    if (errors.length) {
        errors.forEach(e => console.error(e));
        process.exit(1);
    }

    // 天氣以首次出現的順序編號
    const weatherIndex = new Map();
    const weathers = [];
    const zones = [];
    const zoneIndex = new Map();
    for (const [, names] of GROUPS) {
        for (const name of names) {
            const rates = zoneRates.get(name).map((v, i) => {
                if (i % 2 === 1) return v;
                if (!weatherIndex.has(v)) {
                    weatherIndex.set(v, weathers.length);
                    weathers.push([slugify(v), v, zTName(langs.weathers, v, warnings)]);
                }
                return weatherIndex.get(v);
            });
            zoneIndex.set(name, zones.length);
            zones.push([slugify(name), name, DISPLAY_NAMES[name] || zTName(langs.places, name, warnings), rates]);
        }
    }
    const slugs = new Set();
    for (const [slug, name] of zones) {
        if (slugs.has(slug)) errors.push(`區域代號重複：${slug}（${name}）`);
        slugs.add(slug);
    }
    if (errors.length) {
        errors.forEach(e => console.error(e));
        process.exit(1);
    }
    warnings.forEach(w => console.warn(w));

    const commit = dir ? null : await sourceCommit();
    const source = `${REPO}${commit ? '@' + commit : ''}`;
    const generatedAt = new Date().toISOString().slice(0, 10);
    const groups = GROUPS.map(([label, names]) => [label, names.map(n => zoneIndex.get(n))]);

    const lines = [
        '// 產生檔，請勿手改。重新產生：node scripts/build-weather-data.js',
        `// 資料來源：${source}（${generatedAt}，MIT）；遊戲資料 © SQUARE ENIX`,
        '// weathers: [代號, 英文, 繁中]',
        '// zones: [代號, 英文, 繁中, [天氣, 累計機率, 天氣, 累計機率, ..., 天氣]]（天氣為 weathers 的索引，機率 0~100）',
        '// groups: [分組名稱, [zones 的索引]]',
        'window.WEATHER_DATA = {',
        `  source: ${JSON.stringify(source)},`,
        `  generatedAt: ${JSON.stringify(generatedAt)},`,
        '  weathers: [',
        ...weathers.map(w => `    ${JSON.stringify(w)},`),
        '  ],',
        '  zones: [',
        ...zones.map(z => `    ${JSON.stringify(z)},`),
        '  ],',
        '  groups: [',
        ...groups.map(g => `    ${JSON.stringify(g)},`),
        '  ],',
        '};',
        '',
    ];
    fs.writeFileSync(OUTPUT_FILE, lines.join('\n'));
    console.log(`已寫入 ${path.relative(process.cwd(), OUTPUT_FILE)}：${zones.length} 個區域、${weathers.length} 種天氣`);
}

main().catch(e => {
    console.error(e);
    process.exit(1);
});
