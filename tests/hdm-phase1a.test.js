const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

const { loadAdgCodes, isValidAdgCode, searchAdgCodes } = require("../utils/adgCodes");
const { derivePasswordKey, encrypt3DesEcb, decrypt3DesEcb } = require("../services/hdm/crypto");
const {
    OP_CODES,
    RESPONSE_HEADER_LEN,
    encodeRequestFrame,
    parseResponseHeader,
} = require("../services/hdm/protocol");
const { startSimulator } = require("../dev/hdm-simulator/server");

function sendTcpCommand(port, opCode, bodyObj, key24) {
    return new Promise((resolve, reject) => {
        const socket = net.createConnection({ host: "127.0.0.1", port }, () => {
            const plain = Buffer.from(JSON.stringify(bodyObj), "utf8");
            const enc = encrypt3DesEcb(plain, key24);
            const frame = encodeRequestFrame(opCode, enc);
            socket.write(frame);
        });

        let buf = Buffer.alloc(0);
        socket.on("data", chunk => {
            buf = Buffer.concat([buf, chunk]);
            if (buf.length < RESPONSE_HEADER_LEN) return;
            const header = parseResponseHeader(buf.subarray(0, RESPONSE_HEADER_LEN));
            const total = RESPONSE_HEADER_LEN + header.payloadLength;
            if (buf.length < total) return;

            const encResp = buf.subarray(RESPONSE_HEADER_LEN, total);
            socket.end();
            let respBody = null;
            if (encResp.length > 0) {
                const dec = decrypt3DesEcb(encResp, key24).toString("utf8");
                respBody = JSON.parse(dec);
            }
            resolve({ header, body: respBody });
        });

        socket.on("error", reject);
    });
}

test("ADG / ԱՏԳԱԱ classifier dataset loads and validates", () => {
    const { list } = loadAdgCodes();
    assert.ok(list.length > 1500, `Expected > 1500 ADG codes, got ${list.length}`);
    assert.equal(isValidAdgCode("1001"), true);
    assert.equal(isValidAdgCode("999999"), false);
    const hits = searchAdgCodes("Ցորեն", 5);
    assert.ok(hits.length >= 1);
});

test("3DES-ECB crypto round-trips UTF-8 Armenian JSON", () => {
    const key = derivePasswordKey("DEV_HDM_PASS");
    assert.equal(key.length, 24);
    const payload = JSON.stringify({ name: "Ցեմենտ 50կգ", unit: "հատ", price: 3500 });
    const enc = encrypt3DesEcb(payload, key);
    const dec = decrypt3DesEcb(enc, key).toString("utf8");
    assert.equal(dec, payload);
});

test("Protocol framing rejects > 50KB payload", () => {
    assert.throws(() => encodeRequestFrame(OP_CODES.PRINT_RECEIPT, Buffer.alloc(51201)));
});

test("Standalone HDM simulator full TCP lifecycle (login -> print -> reprint -> partial return -> cash -> report -> sync -> logout)", async () => {
    const tmpState = path.join(os.tmpdir(), `hdm-sim-test-${Date.now()}.json`);
    const sim = await startSimulator({
        tcpPort: 0,
        httpPort: 0,
        statePath: tmpState,
        password: "TEST_PASSWORD",
    });

    try {
        const key1 = derivePasswordKey("TEST_PASSWORD");

        // 1. Get operators & departments
        const opsRes = await sendTcpCommand(sim.tcpPort, OP_CODES.GET_OPERATORS_AND_DEPS, {
            password: "TEST_PASSWORD",
        }, key1);
        assert.equal(opsRes.header.statusCode, 200);
        assert.ok(opsRes.body.c.length >= 1);
        assert.ok(opsRes.body.d.length >= 1);

        // 2. Login
        const loginRes = await sendTcpCommand(sim.tcpPort, OP_CODES.LOGIN, {
            password: "TEST_PASSWORD",
            cashier: 1,
            pin: "1234",
        }, key1);
        assert.equal(loginRes.header.statusCode, 200);
        const key2 = Buffer.from(loginRes.body.key, "base64");
        assert.equal(key2.length, 24);

        let seq = 1;

        // 3. Get device time & payment systems
        const timeRes = await sendTcpCommand(sim.tcpPort, OP_CODES.GET_TIME, { seq: seq++ }, key2);
        assert.equal(timeRes.header.statusCode, 200);
        assert.ok(timeRes.body.dt);

        const psRes = await sendTcpCommand(sim.tcpPort, OP_CODES.GET_PAYMENT_SYSTEMS, { seq: seq++ }, key2);
        assert.equal(psRes.header.statusCode, 200);
        assert.ok(Array.isArray(psRes.body.PaymentSystems));

        // 4. Print mode 2 receipt (real ADG code 1001, 2 items, 10% discount on item 0, cash + card)
        const printRes = await sendTcpCommand(sim.tcpPort, OP_CODES.PRINT_RECEIPT, {
            seq: seq++,
            mode: 2,
            paidAmount: 2000,
            paidAmountCard: 1000,
            partialAmount: 0,
            prePaymentAmount: 0,
            useExtPOS: true,
            partnerTin: null,
            items: [
                {
                    dep: 1,
                    qty: 2,
                    price: 1000,
                    discount: 10,
                    discountType: 1,
                    productCode: "SKU-001",
                    productName: "Ցեմենտ",
                    adgCode: "1001",
                    unit: "հատ",
                },
                {
                    dep: 1,
                    qty: 1,
                    price: 1000,
                    productCode: "SKU-002",
                    productName: "Ավազ",
                    adgCode: "1001",
                    unit: "պարկ",
                },
            ],
        }, key2);
        assert.equal(printRes.header.statusCode, 200);
        assert.equal(printRes.body.total, 2800);
        assert.equal(printRes.body.change, 200);
        assert.ok(printRes.body.fiscal);
        assert.ok(printRes.body.qr);
        const rseq = printRes.body.rseq;

        // 5. Reprint last
        const reprintRes = await sendTcpCommand(sim.tcpPort, OP_CODES.REPRINT_LAST, { seq: seq++ }, key2);
        assert.equal(reprintRes.header.statusCode, 200);

        // 6. Get returnable receipt
        const getRecRes = await sendTcpCommand(sim.tcpPort, OP_CODES.GET_RECEIPT, {
            seq: seq++,
            crn: printRes.body.crn,
            receiptId: String(rseq),
        }, key2);
        assert.equal(getRecRes.header.statusCode, 200);
        assert.equal(getRecRes.body.totals.length, 2);

        // 7. Partial return of item 0 (qty 1 of 2)
        const retRes = await sendTcpCommand(sim.tcpPort, OP_CODES.PRINT_RETURN, {
            seq: seq++,
            crn: printRes.body.crn,
            returnTicketId: String(rseq),
            cashAmountForReturn: 900,
            cardAmountForReturn: 0,
            prePaymentAmountForReturn: 0,
            returnItemList: [{ rpid: 0, quantity: 1 }],
        }, key2);
        assert.equal(retRes.header.statusCode, 200);
        assert.equal(retRes.body.total, 900);

        // 8. Over-return item 0 (qty 2 > remaining 1) -> error 181
        const overRetRes = await sendTcpCommand(sim.tcpPort, OP_CODES.PRINT_RETURN, {
            seq: seq++,
            crn: printRes.body.crn,
            returnTicketId: String(rseq),
            cashAmountForReturn: 1800,
            cardAmountForReturn: 0,
            prePaymentAmountForReturn: 0,
            returnItemList: [{ rpid: 0, quantity: 2 }],
        }, key2);
        assert.equal(overRetRes.header.statusCode, 181);

        // 9. Cash in & X-Report
        const cashInRes = await sendTcpCommand(sim.tcpPort, OP_CODES.CASH_IO, {
            seq: seq++,
            amount: 5000,
            isCashIn: true,
            description: "Opening float",
        }, key2);
        assert.equal(cashInRes.header.statusCode, 200);

        const repRes = await sendTcpCommand(sim.tcpPort, OP_CODES.PRINT_REPORT, {
            seq: seq++,
            reportType: 1,
        }, key2);
        assert.equal(repRes.header.statusCode, 200);

        // 10. Force 155 sync error -> Sync clears it -> Logout
        sim.simState.data.faults.forceErrorCode = 155;
        const failRes = await sendTcpCommand(sim.tcpPort, OP_CODES.GET_TIME, { seq: seq++ }, key2);
        assert.equal(failRes.header.statusCode, 155);

        // Re-login after 155 disconnect, then Sync
        const reloginRes = await sendTcpCommand(sim.tcpPort, OP_CODES.LOGIN, {
            password: "TEST_PASSWORD",
            cashier: 1,
            pin: "1234",
        }, key1);
        assert.equal(reloginRes.header.statusCode, 200);
        const key2b = Buffer.from(reloginRes.body.key, "base64");

        const syncRes = await sendTcpCommand(sim.tcpPort, OP_CODES.SYNC, { seq: 1 }, key2b);
        assert.equal(syncRes.header.statusCode, 200);

        const logoutRes = await sendTcpCommand(sim.tcpPort, OP_CODES.LOGOUT, { seq: 2 }, key2b);
        assert.equal(logoutRes.header.statusCode, 200);
    } finally {
        await sim.close();
        if (fs.existsSync(tmpState)) fs.unlinkSync(tmpState);
    }
});

