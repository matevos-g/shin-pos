const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

const {
    round2,
    round3,
    sanitizeHdmText,
    validatePartnerTin,
    validateEmarks,
    buildSalePayload,
    buildReturnPayload,
    buildReportPayload,
} = require("../services/hdm/receiptBuilder");
const { HdmClient, HdmError } = require("../services/hdm/client");
const { getHdmLogoBase64 } = require("../services/hdm/logo");
const { startSimulator } = require("../dev/hdm-simulator/server");

test("receiptBuilder rounding and sanitization helpers", () => {
    assert.equal(round2(0.005), 0.01);
    assert.equal(round2(0.004), 0);
    assert.equal(round3(0.1014), 0.101);
    assert.equal(round3(0.1016), 0.102);

    const longName = "Ցեմենտ 50կգ ".repeat(10);
    assert.ok(sanitizeHdmText(longName, 50).length <= 50);
    assert.equal(sanitizeHdmText("Test 🔥 Item", 50), "Test Item");

    assert.equal(validatePartnerTin(null), null);
    assert.equal(validatePartnerTin("12345678"), "12345678");
    assert.throws(() => validatePartnerTin("1234"));

    assert.throws(() => validateEmarks(["short"]));
    const validEmark = "A".repeat(29);
    assert.deepEqual(validateEmarks([validEmark]), [validEmark]);
});

test("buildSalePayload omits zero discounts and validates card/cash totals", () => {
    const payload = buildSalePayload({
        mode: 2,
        paidAmount: 2000,
        paidAmountCard: 0,
        items: [
            {
                product_id: "000075e4-6bc8-46f0-a1d3-5cc1aefe13a3",
                productName: "Խողովակ 2մ",
                adgCode: "1001",
                unit: "հատ",
                dep: 1,
                qty: 2,
                price: 1000,
                discount: 0,
            },
        ],
    });

    assert.equal(payload.items[0].productCode, "000075e4-6bc8-46f0-a1d3-5cc1aefe13a3");
    assert.equal("discount" in payload.items[0], false);
    assert.equal("discountType" in payload.items[0], false);

    const cardPayload = buildSalePayload({
        mode: 2,
        paidAmount: 0,
        paidAmountCard: 2000,
        items: [{ productName: "Ապրանք", adgCode: "1001", unit: "հատ", qty: 1, price: 2000 }],
    });
    assert.equal(cardPayload.useExtPOS, false);
    assert.equal(cardPayload.PaymentSystem, 1);

    const bmpBuf = Buffer.from(getHdmLogoBase64(), "base64");
    assert.equal(bmpBuf.subarray(0, 2).toString("ascii"), "BM");
    assert.equal(bmpBuf.readUInt16LE(28), 1);

    assert.throws(() =>
        buildSalePayload({
            mode: 2,
            paidAmount: 100,
            paidAmountCard: 2000,
            items: [{ productName: "A", adgCode: "1001", unit: "հատ", qty: 1, price: 2000 }],
        })
    );

    assert.throws(() =>
        buildReportPayload({ reportType: 1, deptId: 1, cashierId: 1 })
    );
    assert.throws(() =>
        buildReportPayload({ reportType: 1, startDate: 1000, endDate: 1000 + 70 * 86400 })
    );
});

test("HdmClient end-to-end against standalone simulator (auto-login, concurrency, 145, 155 auto-sync)", async () => {
    const tmpState = path.join(os.tmpdir(), `hdm-client-test-${Date.now()}.json`);
    const sim = await startSimulator({
        tcpPort: 0,
        httpPort: 0,
        statePath: tmpState,
        password: "CLIENT_TEST_PASS",
    });

    const logs = [];
    const client = new HdmClient({
        enabled: true,
        host: "127.0.0.1",
        port: sim.tcpPort,
        password: "CLIENT_TEST_PASS",
        cashierId: 1,
        cashierPin: "1234",
        onLog: entry => logs.push(entry),
    });

    try {
        // 1. Operators & Deps
        const meta = await client.getOperatorsAndDeps();
        assert.ok(meta.c.length >= 1);
        assert.ok(meta.d.length >= 1);

        // 2. Concurrent calls trigger single auto-login and strictly increasing seq
        const [timeRes, psRes] = await Promise.all([
            client.getTime(),
            client.getPaymentSystems(),
        ]);
        assert.ok(timeRes.dt);
        assert.ok(Array.isArray(psRes.PaymentSystems));
        assert.equal(client.getStatus().seq, 2);

        // 3. Print mode 2 receipt with discount + change
        const salePayload = buildSalePayload({
            mode: 2,
            paidAmount: 1000,
            paidAmountCard: 1000,
            items: [
                {
                    productCode: "SKU-1",
                    productName: "Ցեմենտ 50կգ",
                    adgCode: "1001",
                    unit: "հատ",
                    dep: 1,
                    qty: 2,
                    price: 1000,
                    discount: 10,
                    discountType: 1,
                },
            ],
        });
        const printed = await client.printReceipt(salePayload, "order-uuid-1");
        assert.equal(printed.total, 1800);
        assert.equal(printed.change, 200);
        assert.ok(printed.fiscal);
        assert.equal(sim.simState.data.lastCardTerminalEvent.amount, 1000);
        assert.equal(sim.simState.data.lastCardTerminalEvent.status, "APPROVED");

        // 4. Reprint, Get Receipt, Partial Return, Cash IO, Report, Header/Footer
        await client.reprintLast();
        const fetched = await client.getReceipt(printed.crn, printed.rseq);
        assert.equal(fetched.totals.length, 1);

        const retPayload = buildReturnPayload({
            crn: printed.crn,
            returnTicketId: printed.rseq,
            cashAmountForReturn: 900,
            cardAmountForReturn: 0,
            prePaymentAmountForReturn: 0,
            returnItemList: [{ rpid: 0, quantity: 1 }],
        });
        const retRes = await client.printReturn(retPayload, "order-uuid-1");
        assert.equal(retRes.total, 900);

        await client.cashIo({ amount: 2500, isCashIn: true, description: "Float" });
        await client.printReport(buildReportPayload({ reportType: 1 }));
        await client.setHeaderFooter([{ align: 2, bold: true, fsize: 2, text: "Test" }], []);

        // 5. Fault 145 (paper out) throws HdmError with Armenian message
        sim.simState.data.faults.forceErrorCode = 145;
        await assert.rejects(
            () => client.reprintLast(),
            err => err instanceof HdmError && err.code === 145 && err.message.includes("թուղթը")
        );
        sim.simState.data.faults.forceErrorCode = null;

        // 6. Fault 155 (sync required) triggers automatic re-login + Op 14 sync + retry
        sim.simState.data.faults.forceErrorCode = 155;
        const recoveredTime = await client.getTime();
        assert.ok(recoveredTime.dt);
        assert.equal(sim.simState.data.faults.forceErrorCode, null);

        // 7. Logout & verify logs redacted sensitive fields
        await client.logout();
        assert.equal(client.getStatus().sessionActive, false);
        const loginLog = logs.find(l => l.opCode === 2);
        assert.ok(loginLog);
        assert.equal(loginLog.requestSummary.password, "[REDACTED]");
        assert.equal(loginLog.requestSummary.pin, "[REDACTED]");
        assert.equal(loginLog.responseSummary.key, "[REDACTED]");
    } finally {
        await sim.close();
        if (fs.existsSync(tmpState)) fs.unlinkSync(tmpState);
    }
});

