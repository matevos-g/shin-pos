const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");

const DEFAULT_STATE_PATH = path.join(__dirname, "state.json");

function createInitialState() {
    return {
        device: {
            crn: "31008940",
            sn: "SIM-HDM-0001",
            tin: "00000019",
            taxpayer: "ՇԻՆ ՊՈՍ (STAGING)",
            address: "ԵՐԵՎԱՆ",
            printMode: "P",
            password: process.env.HDM_PASSWORD || "DEV_HDM_PASS",
            maxReceiptTotal: 10000000,
        },
        operators: [
            { id: 1, name: "Գանձապահ 1", pin: "1234", active: true, deps: [1, 2] },
            { id: 2, name: "Գանձապահ 2", pin: "5678", active: true, deps: [1] },
        ],
        departments: [
            { id: 1, name: "Շինանյութ (ԱԱՀ)", type: 1 },
            { id: 2, name: "ԱԱՀ-ով չհարկվող", type: 2 },
        ],
        paymentSystems: [
            { code: 1, name: "Քարտային Վճարում" },
            { code: 10, name: "ԹԵԼ-ՍԵԼ" },
            { code: 11, name: "ԻԶԻ ՓԵՅ" },
            { code: 13, name: "ԻԴՐԱՄ" },
            { code: 18, name: "ԻՆԵԿՈ ՓԵՅ" },
        ],
        headers: [{ align: 2, bold: true, fsize: 2, text: "ՇԻՆ ՊՈՍ" }],
        footers: [{ align: 2, bold: false, fsize: 1, text: "Շնորհակալություն գնումների համար" }],
        headerLogo: null,
        session: {
            active: false,
            cashierId: null,
            keyBase64: null,
            lastSeq: null,
        },
        rseqCounter: 0,
        cashDrawerBalance: 0,
        lastCardTerminalEvent: null,
        receipts: [],
        returns: [],
        cashOps: [],
        tape: [],
        protocolLogs: [],
        faults: {
            forceErrorCode: null,
            forceDisconnect: false,
            strictAdgCheck: true,
            latencyMs: 0,
            allowedIp: null,
        },
    };
}

class SimulatorState extends EventEmitter {
    constructor(statePath = DEFAULT_STATE_PATH) {
        super();
        this.statePath = statePath;
        this.data = this.load();
    }

    load() {
        try {
            if (fs.existsSync(this.statePath)) {
                const raw = fs.readFileSync(this.statePath, "utf8");
                const parsed = JSON.parse(raw);
                const base = createInitialState();
                return {
                    ...base,
                    ...parsed,
                    device: { ...base.device, ...(parsed.device || {}) },
                    session: { ...base.session, ...(parsed.session || {}) },
                    faults: { ...base.faults, ...(parsed.faults || {}) },
                };
            }
        } catch (err) {
            console.warn("[HDM-SIM] Failed to load state, using fresh state:", err.message);
        }
        return createInitialState();
    }

    save() {
        fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
        fs.writeFileSync(this.statePath, JSON.stringify(this.data, null, 2), "utf8");
        this.emit("change", this.data);
    }

    reset() {
        this.data = createInitialState();
        this.save();
        return this.data;
    }

    appendLog(entry) {
        this.data.protocolLogs.unshift({
            timestamp: new Date().toISOString(),
            ...entry,
        });
        if (this.data.protocolLogs.length > 200) {
            this.data.protocolLogs.length = 200;
        }
        this.save();
    }

    appendTape(entry) {
        this.data.tape.unshift({
            timestamp: new Date().toISOString(),
            ...entry,
        });
        if (this.data.tape.length > 100) {
            this.data.tape.length = 100;
        }
        this.save();
    }
}

module.exports = { SimulatorState, createInitialState };

