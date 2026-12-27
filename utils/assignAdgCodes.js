const db = require("../db");
const { isValidAdgCode } = require("./adgCodes");

const DEFAULT_ADG_CODE = "3925"; // Շինարարական դետալներ պլաստմասսայից

/**
 * Normalize a product name for exact override lookup.
 * @param {string} name
 * @returns {string}
 */
function normalizeProductName(name) {
    return String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
}

// Exact 4-digit ԱՏԳԱԱ overrides for formerly-fallback products
const EXACT_ADG_OVERRIDES = {
    "120 nyuton": "8302",
    "3d panel": "3925",
    "arko3/4 ejan": "8481",
    "astichan 4*": "7616",
    "astichan 5*": "7616",
    "astichan 6*": "7616",
    "atrchanak": "8205",
    "atrchanaki mex": "3926",
    "bak 100l": "3923",
    "bak 750l": "3925",
    "bak 8l": "3923",
    "baki paplavok 1/2": "8481",
    "baki paplavok 3/4": "8481",
    "bitum": "2715",
    "celafon": "3920",
    "chakatajin shen 10l": "3209",
    "chakatajin shen 15l": "3209",
    "chakatajin shen 5l": "3209",
    "chrik": "3925",
    "dakich": "8203",
    "danak aboi": "8211",
    "danak aboi ejan": "8211",
    "danaki zapas": "8211",
    "decor": "3214",
    "dekor melen": "3214",
    "dekor river": "3214",
    "dekor star": "3214",
    "dekor tango": "3214",
    "dupel aristoni": "7318",
    "elektrod 2.5": "8311",
    "elektrod 3": "8311",
    "elektrod 4": "8311",
    "element aa": "8506",
    "element aaa": "8506",
    "element d": "8506",
    "espt dexin": "3926",
    "espt mec": "8205",
    "exterior white": "3209",
    "exterior beige": "3209",
    "exterior brown": "3209",
    "filteri mijuk 2": "8421",
    "flanec davo 100": "3917",
    "flanec davo 120": "3917",
    "flanec davo 120*100": "3917",
    "flanec davo 80-150 burg": "3917",
    "gardon": "4808",
    "gazi balon": "2711",
    "gazi farsonka": "8468",
    "gazi katsaji cxatar": "8403",
    "gazi licq": "3606",
    "gazi shtucer 1/2": "7412",
    "gazi shtucer 3/4": "7412",
    "geyzer cemsan 9kw c900": "8516",
    "gidroizalacia 1 kg": "3214",
    "gidroizalacia 5 kg": "3214",
    "gipsakarton 12.5mm jrak.": "6809",
    "gipsakarton 9.5mm": "6809",
    "gorciq mkrat": "8203",
    "gorciq payki ejan": "8515",
    "guash": "3213",
    "hartachap 40": "9031",
    "hartachap 50": "9031",
    "hartachap 60": "9031",
    "hartachap 80": "9031",
    "indikator": "9030",
    "instalatia": "3922",
    "interior white": "3209",
    "interior beige": "3209",
    "interior brown": "3209",
    "izogam": "6807",
    "kabina 90x90": "3922",
    "kacin": "8201",
    "karaed": "3824",
    "klips k1216": "3925",
    "klips k1620": "3925",
    "klips k2025": "3925",
    "klips k2632": "3925",
    "korob": "3925",
    "korob 16x16": "3925",
    "korob 20": "3925",
    "korob 25x25": "3925",
    "krot 250 g": "3402",
    "kusachki": "8203",
    "list 06": "7210",
    "list 07": "7210",
    "list b23161a beige": "3925",
    "lobziki sxoc": "8202",
    "lu 0281 panel 1 tex": "8538",
    "lu 0282 panel 2 tex kic": "8538",
    "lu 0282-2 panel 2 tex": "8538",
    "lu 0283 panel 3 tex kic": "8538",
    "lu 0290 zang": "8536",
    "lu 0292 tv": "8536",
    "lu 0293 heraxos": "8536",
    "lu 0319 reostat": "8536",
    "mala": "8205",
    "mala sanr": "8205",
    "markek": "9608",
    "mayak mec": "7216",
    "mayak plast.": "3925",
    "mayak pokr": "7216",
    "membran shen 15kg": "3214",
    "membran shen 5kg": "3214",
    "meshok": "6305",
    "mixer mec": "8207",
    "mixer pokr": "8207",
    "moyki choranoc": "7323",
    "murch mec": "8205",
    "murch pokr": "8205",
    "najovka": "8202",
    "najovki palatno": "8202",
    "nasatka dreli": "8207",
    "nasatka dreli magnis": "8207",
    "nasosi avtomatika": "9032",
    "nerki payl": "3209",
    "ocharam. xoxo 7985": "7324",
    "padon 80x80": "3922",
    "padon 90x90": "3922",
    "padon xor 90x90": "3922",
    "pakli gazi mec": "3920",
    "pakli gazi pokr": "3920",
    "pakli hexuk mec": "3506",
    "pakli hexuk pokr": "3506",
    "pakli tel": "5301",
    "patron ejan pokr": "8536",
    "patron ejan qarakusi": "8536",
    "patron ejan sharjakan": "8536",
    "patuhanagogi akanj dub": "3925",
    "patuhanagogi akanj spitak": "3925",
    "pautinka 10cm 25m": "7019",
    "pautinka 1mx25m": "7019",
    "pautinka 5cm 25m": "7019",
    "penai aceon": "3814",
    "penai pistalet": "8205",
    "penai pistalet tank": "8205",
    "penoplast": "3921",
    "penopleqs 2cm": "3921",
    "penopleqs 3cm": "3921",
    "penopleqs 5cm": "3921",
    "plaskagubci": "8203",
    "plast. amrak 100": "3925",
    "plast. amrak 50": "3925",
    "plast. ancum 100x50": "3917",
    "plast. chatal 100x100": "3917",
    "plast. chatal 100x50": "3917",
    "plast. chatal 50x50": "3917",
    "plast. gilza 100": "3917",
    "plast. muft 100": "3917",
    "plast. muft 50": "3917",
    "plast. stugich 100": "8481",
    "plast. xach 100x100 45*": "3917",
    "plast. xach 100x100 90*": "3917",
    "plast. xach 100x50 45*": "3917",
    "plast. xach 100x50 90*": "3917",
    "plast. xach 50x50 45*": "3917",
    "plast. xach 50x50 90*": "3917",
    "plast. zagl. 100": "3917",
    "plast. zagl. 50": "3917",
    "plast. zont": "3925",
    "plita a11": "8516",
    "plita hg200": "8516",
    "plita lx1810": "8516",
    "plita nsb200b1": "8516",
    "prakladka 1/2": "4016",
    "prakladka 3/4": "4016",
    "pravila 1.5metr": "7604",
    "pravila 2metr": "7604",
    "pravila 3metr": "7604",
    "prazhektr 50w": "9405",
    "q1216*1/2f": "7412",
    "q1216*1216": "7412",
    "q1620*1/2f": "7412",
    "q1620*1/2m": "7412",
    "q1620*1620": "7412",
    "q1620*3/4f": "7412",
    "q2025*2025": "7412",
    "q2025*3/4f": "7412",
    "q2632*2632": "7412",
    "qanon ankyun": "9017",
    "qecha": "3925",
    "ragiator unital": "7616",
    "rastvaritel": "3814",
    "rastvaritel 1l": "3814",
    "seif": "8303",
    "seper": "3925",
    "shajba": "7318",
    "shka z-330": "3214",
    "silicon": "3214",
    "silicon hajelu": "3214",
    "silicon kabinai": "3214",
    "silikoni pistalet": "8205",
    "silikoni pistalet tank": "8205",
    "stabilizator pokr": "9032",
    "steklovat": "7019",
    "svaxhi tiorka": "3926",
    "svaxhi tiorka mec": "3926",
    "sxoc": "8202",
    "sxoc ankyun": "8202",
    "tazik svaxi": "3926",
    "tel": "7217",
    "termoxarnich 3/4": "8481",
    "tros lvacqi": "7312",
    "vadaemulsia dupa 15l": "3209",
    "vadaemulsia national 25kg": "3209",
    "vadaemulsia national 7.5kg": "3209",
    "vakuum ejan": "3926",
    "vakuum tank": "7616",
    "vantus": "4016",
    "vantus jakomini": "8481",
    "vantus teq": "8481",
    "varagujr": "3924",
    "wd-40 mec": "3403",
    "wd-40 pokr": "3403",
    "xalodni svarka": "3506",
    "xamut gofrei 100": "7326",
    "xamut trubaji 1": "7326",
    "xamut trubaji 1/2": "7326",
    "xamut trubaji 3/4": "7326",
    "xcan gunter bw001 matt": "8481",
    "xcan kaldo c-004": "8481",
    "xcan mat erkar": "8481",
    "xcan mec": "8481",
    "xcan pokr": "8481",
    "xcan xoxo x231 ejan": "8481",
    "xoxo ankjunajin 3": "7324",
    "xoxovaki gubka 20": "3917",
    "xoxovaki gubka 25": "3917",
    "xoxovaki gubka 32": "3917",
    "zatirki hexuk": "3214",
    "zernoc dexin": "6805",
    "zernoc ejan": "6805",
    "zernoc tank": "6805",
    "zerqi fen": "8467",
    "zl1216*1/2f": "7412",
    "zl1620*1/2f": "7412",
};

// Ordered from most specific to more general; every code is verified against data/adg_codes.json
const ADG_RULES = [
    // Ceramics & sanitaryware
    { code: "6910", re: /\b(UNITAZ|UNITAZI|LVACARAN|BIDE|PISUAR|MOYKA\s+KERAM|SANTERI)/i },
    { code: "6907", re: /\b(KAFEL|KAFELI|METLAX|GRANIT|KERAMOGRANIT|SALIK)\b/i },
    { code: "6802", re: /\b(QAR|MRAMAR|TRAVERTIN|TUF|BAZALT)\b/i },
    { code: "6804", re: /\b(ALMAZ|CHASHKA|DISK|KRUG|QAR\s+ALMAZ)\b/i },
    { code: "6805", re: /\b(SHUSHATUXT|NAJDAK|SETKA\s+HGHK)\b/i },
    { code: "6809", re: /\b(GIPSAKARDON|GIPS|GAJ|GAJI)\b/i },

    // Mirrors & glass
    { code: "7009", re: /\b(HAJELI|HAYELI)\b/i },

    // Heating, boilers, radiators, pumps, fans, filters, faucets & valves
    { code: "8403", re: /\b(KATSA|BOILER|KATEL)\b/i },
    { code: "8419", re: /\b(KALONKA|GAZI\s+KALONKA|SUSHILKA|ARISTON|TAKACUCICH)\b/i },
    { code: "7322", re: /\b(RADIATOR|RADIATORI)\b/i },
    { code: "8413", re: /\b(NASOS|POMP)\b/i },
    { code: "8414", re: /\b(VENTILJATOR|VINTILJATOR|VITYAJKA|KONDICIONER)\b/i },
    { code: "8421", re: /\b(FILTER|FILTR)\b/i },
    { code: "8481", re: /\b(CORAK|CORAKI|VINTIL|KRAN|KLAPAN|SMESITEL|SHATAK|HIGENIK|DUSH|DUSHI|VZRIVNIK|REDUKTOR)\b/i },

    // Sinks, tubs, traps, siphons, pipes & fittings
    { code: "7324", re: /\b(MOYKA|VANNA|TRAP|DUSHEV)\b/i },
    { code: "3922", re: /\b(SIFON|UNITAZI\s+TANK|CHASHKA\s+LVAC)\b/i },
    { code: "4009", re: /\b(SHLANG|GOFRE)\b/i },
    { code: "7307", re: /\b(AMERIKANKA|UGOLNIK|TRAJNIK|PEREXOD|ZAGLUSHKA|KALEKTOR|KALEKTORI|MUFTA|OTVOD|ATVOD|PRES|S1216|S1620|S2025|S2632|T1216|T1620|T2025|T2632|L1216|L1620|L2025|L2632)\b/i },
    { code: "3917", re: /\b(KALDE|FIRAT|XOXOVAK|TRUBA|PLAST\.|PLASTMAS|KANALIZ|F50|F100|F110)\b/i },

    // Wood, laminate, doors, moldings, wallpaper
    { code: "4411", re: /\b(LAMINAT|LAMINATI|MDF|DSP|HDF|PLENDUZ|PLENDUS|EDGE)\b/i },
    { code: "4418", re: /\b(DUR|DRAN|NALICHNIK|DABOR|PAROG|PATUHANAGOG)\b/i },
    { code: "4814", re: /\b(TXTI|PASTARI|PASTAR|OBOY|SHPALER)\b/i },

    // Paints, primers, adhesives, sealants, putty, cement
    { code: "2523", re: /\b(CEMENT|CIMENT)\b/i },
    { code: "2520", re: /\b(GIPS|ROTBAND|SHPAKLOVKA|SHPAKLI|ZATIRKA|QROSHE)\b/i },
    { code: "3209", re: /\b(LATEKS|EMULSIA|NERK|NAXANERK|GRUNT|LAQ)\b/i },
    { code: "3208", re: /\b(ACETON|RASTVORITEL|EMAL)\b/i },
    { code: "3214", re: /\b(SILIKON|PENA|GERMETIK|SHPAKLI)\b/i },
    { code: "3506", re: /\b(SOSINZ|KLEY|TITAN|MONTAJ|SKOCH)\b/i },

    // Electrical & lighting
    { code: "8539", re: /\b(LAMP|LLED|LED|LAMPA)\b/i },
    { code: "9405", re: /\b(LUSTR|LUSTRA|BRA|SPOT|PROJEKTOR|LUSARDZAK|LUYS)\b/i },
    { code: "8544", re: /\b(KABEL|LAR|PROVOD|METR)\b/i },
    { code: "8504", re: /\b(STABLIZATOR|TRANSFORMATOR|BLOK)\b/i },
    { code: "8536", re: /\b(HANS|MAKEL|AVTOMAT|ANJATICH|SHTEPCEL|ROZETKA|VIKLYUCHATEL|SHKAF|RUBILNIK|VS)\b/i },

    // Furniture & bathroom accessories
    { code: "9403", re: /\b(POLKA|TUMBA|SHKAF\s+BAXNIQ)\b/i },
    { code: "8302", re: /\b(KAXICH|KAXOVI|BRNAK|BRNAKI|PETLYA|KRANSHTEIN|ANKJUNAK|ZOX|UGOLOK|UNIV)\b/i },
    { code: "8301", re: /\b(ZAMOK|KOXPEK|BANALI)\b/i },

    // Metal profiles, fasteners, tools, brushes, plastic accessories
    { code: "7604", re: /\b(PROFIL|PROFILI|AMSTRONGI|KARNIZ|KARNIZI)\b/i },
    { code: "7318", re: /\b(SHURUB|SAMOREZ|BOLT|GAYKA|DUBEL|DIBEL|ANKER|MEKH|GVOZD)\b/i },
    { code: "8207", re: /\b(SVERLO|BUR|BITA|NASADKA)\b/i },
    { code: "8205", re: /\b(ATVJORKA|OTVERTKA|KLYUCH|MOLOTOK|SHPATEL|UROVEN)\b/i },
    { code: "9603", re: /\b(CHOTQ|VALIK|VALIKI|KIST|AVEL)\b/i },
    { code: "3926", re: /\b(DUYL|OCHARAMAN|BAJAK|XACHUK|XACHUKI|NABOR|ARKO|MONO)\b/i },
];

/**
 * Classify a product name into a verified 4-digit official ԱՏԳԱԱ code.
 * @param {string} productName
 * @returns {{ code: string, matched: boolean }}
 */
function classifyProductAdg(productName) {
    const normalized = normalizeProductName(productName);
    const override = EXACT_ADG_OVERRIDES[normalized];
    if (override && isValidAdgCode(override)) {
        return { code: override, matched: true };
    }
    const name = String(productName || "").trim();
    for (const rule of ADG_RULES) {
        if (rule.re.test(name) && isValidAdgCode(rule.code)) {
            return { code: rule.code, matched: true };
        }
    }
    return { code: DEFAULT_ADG_CODE, matched: false };
}

/**
 * Populate product_fiscal_meta for all products that do not yet have an adg_code.
 * Strictly additive: never modifies existing `products` rows or overwrites existing `adg_code`s.
 */
async function assignAllProductAdgCodes() {
    for (const [key, code] of Object.entries(EXACT_ADG_OVERRIDES)) {
        if (!isValidAdgCode(code)) {
            throw new Error(`Invalid ADG code in EXACT_ADG_OVERRIDES for "${key}": ${code}`);
        }
    }
    for (const rule of ADG_RULES) {
        if (!isValidAdgCode(rule.code)) {
            throw new Error(`Invalid ADG code in ADG_RULES: ${rule.code}`);
        }
    }
    if (!isValidAdgCode(DEFAULT_ADG_CODE)) {
        throw new Error(`Invalid DEFAULT_ADG_CODE: ${DEFAULT_ADG_CODE}`);
    }

    const defaultUnit = process.env.HDM_DEFAULT_UNIT || "հատ";
    const defaultDep = Number(process.env.HDM_DEFAULT_DEP || 1);

    const [products] = await db.query("SELECT id, name FROM products");
    const countsByCode = new Map();
    let matchedCount = 0;

    for (const p of products) {
        const { code, matched } = classifyProductAdg(p.name);
        if (matched) matchedCount += 1;
        countsByCode.set(code, (countsByCode.get(code) || 0) + 1);

        await db.query(
            `INSERT INTO product_fiscal_meta (product_id, product_code, adg_code, unit, dep_id)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               product_code = COALESCE(product_code, VALUES(product_code)),
               adg_code = COALESCE(NULLIF(adg_code, ''), VALUES(adg_code))`,
            [p.id, p.id, code, defaultUnit, defaultDep]
        );
    }

    return {
        total: products.length,
        matchedCount,
        fallbackCount: products.length - matchedCount,
        distinctCodes: countsByCode.size,
        countsByCode: [...countsByCode.entries()].sort((a, b) => b[1] - a[1]),
    };
}

if (require.main === module) {
    assignAllProductAdgCodes()
        .then(async summary => {
            console.log(`✅ Assigned ԱՏԳԱԱ codes to ${summary.total} products (${summary.matchedCount} rule-matched, ${summary.fallbackCount} fallback '${DEFAULT_ADG_CODE}', ${summary.distinctCodes} distinct codes).`);
            console.log("Top 15 codes:", summary.countsByCode.slice(0, 15));
            await db.end();
            process.exit(0);
        })
        .catch(async err => {
            console.error("❌ Failed to assign ADG codes:", err);
            await db.end().catch(() => {});
            process.exit(1);
        });
}

module.exports = {
    DEFAULT_ADG_CODE,
    ADG_RULES,
    classifyProductAdg,
    assignAllProductAdgCodes,
};

