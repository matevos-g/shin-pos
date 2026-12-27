const fs = require("fs");
const path = require("path");

const ADG_FILE_PATH = path.join(__dirname, "..", "data", "adg_codes.json");

let cachedList = null;
let cachedMap = null;

/**
 * Load and cache normalized ԱՏԳԱԱ / ԱԴԳՏ classifier entries from data/adg_codes.json.
 * @returns {{ list: Array<{code: string, name: string, type: string}>, map: Map<string, {code: string, name: string, type: string}> }}
 */
function loadAdgCodes() {
    if (cachedList && cachedMap) {
        return { list: cachedList, map: cachedMap };
    }
    const raw = fs.readFileSync(ADG_FILE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    const map = new Map();
    for (const entry of parsed) {
        if (entry && entry.code) {
            map.set(String(entry.code).trim(), entry);
        }
    }
    cachedList = parsed;
    cachedMap = map;
    return { list: cachedList, map: cachedMap };
}

/**
 * Check whether an ԱՏԳԱԱ / ԱԴԳՏ code exists in the official classifier dataset.
 * @param {string} code
 * @returns {boolean}
 */
function isValidAdgCode(code) {
    if (!code) return false;
    const { map } = loadAdgCodes();
    return map.has(String(code).trim());
}

/**
 * Search ԱՏԳԱԱ / ԱԴԳՏ codes by code prefix or Armenian name substring.
 * @param {string} query
 * @param {number} [limit=25]
 * @returns {Array<{code: string, name: string, type: string}>}
 */
function searchAdgCodes(query, limit = 25) {
    const { list } = loadAdgCodes();
    const q = String(query || "").trim().toLowerCase();
    if (!q) return list.slice(0, limit);

    const results = [];
    for (const entry of list) {
        if (
            entry.code.toLowerCase().startsWith(q) ||
            entry.name.toLowerCase().includes(q)
        ) {
            results.push(entry);
            if (results.length >= limit) break;
        }
    }
    return results;
}

module.exports = {
    loadAdgCodes,
    isValidAdgCode,
    searchAdgCodes,
};

