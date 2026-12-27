const { OP_CODES } = require("../../services/hdm/protocol");
const { generateSessionKey } = require("../../services/hdm/crypto");
const { isValidAdgCode } = require("../../utils/adgCodes");

function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function formatFiscalNumber(rseq) {
    return String(10000000 + rseq);
}

function formatVerificationNumber(rseq) {
    return String(128500 + rseq);
}

function hasAtMostTwoDecimals(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return false;
    return Math.abs(num * 100 - Math.round(num * 100)) < 1e-6;
}

function hasAtMostThreeDecimals(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return false;
    return Math.abs(num * 1000 - Math.round(num * 1000)) < 1e-6;
}

function validateEmarkFormat(code) {
    if (typeof code !== "string" || code.length < 29 || code.length > 110) return false;
    for (let i = 0; i < code.length; i++) {
        const c = code.charCodeAt(i);
        if (c !== 29 && (c < 33 || c > 126)) return false;
    }
    return true;
}

function computeItemLineTotal(item) {
    const qty = Number(item.qty);
    let price = Number(item.price);
    let lineTotal = round2(qty * price);

    if (item.discount != null) {
        const d = Number(item.discount);
        if (item.discountType === 1) {
            lineTotal = round2(lineTotal * (1 - d / 100));
        } else if (item.discountType === 2) {
            lineTotal = round2((price - d) * qty);
        } else if (item.discountType === 4) {
            lineTotal = round2(lineTotal - d);
        } else {
            return { error: 173 };
        }
    }

    if (item.additionalDiscount != null) {
        const ad = Number(item.additionalDiscount);
        if (item.additionalDiscountType === 8) {
            lineTotal = round2(lineTotal * (1 - ad / 100));
        } else if (item.additionalDiscountType === 16) {
            lineTotal = round2(lineTotal - ad);
        } else {
            return { error: 173 };
        }
    }

    return { lineTotal: Math.max(0, lineTotal) };
}

/**
 * Handle a decrypted HDM JSON request for the given opCode.
 * @param {import('./state').SimulatorState} simState
 * @param {number} opCode
 * @param {object} body
 * @returns {{ statusCode: number, body: object|null, resetSession?: boolean }}
 */
function handleRequest(simState, opCode, body) {
    const state = simState.data;

    // 1. Check forced fault injection (allow Login/Operators/Sync when 155 so client can re-auth and Sync)
    const bypass155 =
        state.faults.forceErrorCode === 155 &&
        (opCode === OP_CODES.SYNC ||
            opCode === OP_CODES.LOGIN ||
            opCode === OP_CODES.GET_OPERATORS_AND_DEPS);
    if (state.faults.forceErrorCode && !bypass155) {
        const forced = Number(state.faults.forceErrorCode);
        return {
            statusCode: forced,
            body: null,
            resetSession: forced === 155,
        };
    }

    // 2. Op 1: Get operators & departments (Key 1)
    if (opCode === OP_CODES.GET_OPERATORS_AND_DEPS) {
        if (!body || body.password !== state.device.password) {
            return { statusCode: 101, body: null };
        }
        return {
            statusCode: 200,
            body: {
                c: state.operators
                    .filter(o => o.active)
                    .map(o => ({ id: o.id, name: o.name, deps: o.deps })),
                d: state.departments,
            },
        };
    }

    // 3. Op 2: Operator Login (Key 1)
    if (opCode === OP_CODES.LOGIN) {
        if (!body || body.password !== state.device.password) {
            return { statusCode: 101, body: null };
        }
        const operator = state.operators.find(o => o.id === Number(body.cashier));
        if (!operator) return { statusCode: 112, body: null };
        if (!operator.active) return { statusCode: 113, body: null };
        if (String(operator.pin) !== String(body.pin)) return { statusCode: 111, body: null };

        const { base64 } = generateSessionKey();
        state.session = {
            active: true,
            cashierId: operator.id,
            keyBase64: base64,
            lastSeq: null,
        };
        simState.save();
        return { statusCode: 200, body: { key: base64 } };
    }

    // 4. All Op 3..16 require active session & strictly increasing seq
    if (!state.session.active) {
        return { statusCode: 102, body: null };
    }
    const seq = Number(body && body.seq);
    if (!Number.isInteger(seq)) {
        return { statusCode: 104, body: null, resetSession: true };
    }
    if (state.session.lastSeq !== null && seq <= state.session.lastSeq) {
        return { statusCode: 104, body: null, resetSession: true };
    }
    state.session.lastSeq = seq;

    const currentOperator = state.operators.find(o => o.id === state.session.cashierId);

    switch (opCode) {
        case OP_CODES.LOGOUT: {
            state.session = { active: false, cashierId: null, keyBase64: null, lastSeq: null };
            simState.save();
            return { statusCode: 200, body: null };
        }

        case OP_CODES.GET_TIME: {
            return { statusCode: 200, body: { dt: new Date().toISOString() } };
        }

        case OP_CODES.GET_PAYMENT_SYSTEMS: {
            return { statusCode: 200, body: { PaymentSystems: state.paymentSystems } };
        }

        case OP_CODES.SYNC: {
            if (state.faults.forceErrorCode === 155) {
                state.faults.forceErrorCode = null;
            }
            simState.save();
            return { statusCode: 200, body: null };
        }

        case OP_CODES.SET_HEADER_FOOTER: {
            if (Array.isArray(body.headers)) state.headers = body.headers;
            if (Array.isArray(body.footers)) state.footers = body.footers;
            simState.save();
            return { statusCode: 200, body: null };
        }

        case OP_CODES.SET_LOGO: {
            state.headerLogo = body.headerLogo || null;
            simState.save();
            return { statusCode: 200, body: null };
        }

        case OP_CODES.CASH_IO: {
            const amount = Number(body.amount);
            if (!Number.isFinite(amount) || amount <= 0) {
                return { statusCode: 191, body: null };
            }
            const isCashIn = Boolean(body.isCashIn);
            state.cashDrawerBalance = round2(
                isCashIn ? state.cashDrawerBalance + amount : state.cashDrawerBalance - amount
            );
            const opRecord = {
                seq,
                amount: round2(amount),
                isCashIn,
                cashierId: body.cashierId || state.session.cashierId,
                description: body.description || "",
                time: Date.now(),
            };
            state.cashOps.push(opRecord);
            simState.appendTape({
                kind: isCashIn ? "CASH_IN" : "CASH_OUT",
                ...opRecord,
            });
            return { statusCode: 200, body: null };
        }

        case OP_CODES.CHECK_EMARK: {
            if (!validateEmarkFormat(body.eMark)) {
                return { statusCode: 195, body: null };
            }
            return { statusCode: 200, body: null };
        }

        case OP_CODES.PRINT_RECEIPT: {
            const mode = Number(body.mode);
            if (![1, 2, 3].includes(mode)) return { statusCode: 172, body: null };

            if (body.partnerTin != null && !/^\d{8}$/.test(String(body.partnerTin))) {
                return { statusCode: 193, body: null };
            }

            if (mode === 3 && Array.isArray(body.eMarks) && body.eMarks.length > 0) {
                return { statusCode: 194, body: null };
            }

            if (Array.isArray(body.eMarks)) {
                for (const em of body.eMarks) {
                    if (!validateEmarkFormat(em)) return { statusCode: 195, body: null };
                }
            }

            const paidCash = round2(body.paidAmount || 0);
            const paidCard = round2(body.paidAmountCard || 0);
            const partialAmount = round2(body.partialAmount || 0);
            const prePaymentAmount = round2(body.prePaymentAmount || 0);

            if (
                !hasAtMostTwoDecimals(paidCash) ||
                !hasAtMostTwoDecimals(paidCard) ||
                !hasAtMostTwoDecimals(partialAmount) ||
                !hasAtMostTwoDecimals(prePaymentAmount)
            ) {
                return { statusCode: 189, body: null };
            }

            let receiptTotal = 0;
            const normalizedItems = [];

            if (mode === 2 && Array.isArray(body.items) && body.items.length > 0) {
                for (let idx = 0; idx < body.items.length; idx++) {
                    const item = body.items[idx];
                    const dep = Number(item.dep);
                    if (!currentOperator.deps.includes(dep)) return { statusCode: 151, body: null };
                    if (!item.productCode || String(item.productCode).length > 50) return { statusCode: 161, body: null };
                    if (!item.productName || String(item.productName).length > 50) return { statusCode: 162, body: null };
                    if (!item.unit || String(item.unit).length > 50) return { statusCode: 163, body: null };
                    if (!item.adgCode) return { statusCode: 192, body: null };
                    if (state.faults.strictAdgCheck && !isValidAdgCode(item.adgCode)) {
                        return { statusCode: 183, body: null };
                    }
                    const qty = Number(item.qty);
                    const price = Number(item.price);
                    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
                        return { statusCode: price === 0 ? 165 : 159, body: null };
                    }
                    if (!hasAtMostThreeDecimals(qty) || !hasAtMostTwoDecimals(price)) {
                        return { statusCode: 189, body: null };
                    }
                    if (item.discount != null && item.discountType === 1 && (item.discount < 0 || item.discount >= 100)) {
                        return { statusCode: 160, body: null };
                    }

                    const calc = computeItemLineTotal(item);
                    if (calc.error) return { statusCode: calc.error, body: null };

                    receiptTotal = round2(receiptTotal + calc.lineTotal);
                    normalizedItems.push({
                        rpid: idx,
                        returnedQty: 0,
                        dep,
                        qty,
                        price,
                        lineTotal: calc.lineTotal,
                        productCode: String(item.productCode),
                        productName: String(item.productName),
                        adgCode: String(item.adgCode),
                        unit: String(item.unit),
                        discount: item.discount ?? null,
                        discountType: item.discountType ?? null,
                        additionalDiscount: item.additionalDiscount ?? null,
                        additionalDiscountType: item.additionalDiscountType ?? null,
                    });
                }
            } else {
                const dep = Number(body.dep || 1);
                if (mode === 1 && !currentOperator.deps.includes(dep)) {
                    return { statusCode: 151, body: null };
                }
                receiptTotal = round2(paidCash + paidCard + partialAmount + prePaymentAmount);
            }

            if (receiptTotal <= 0) return { statusCode: 154, body: null };
            if (receiptTotal > state.device.maxReceiptTotal) return { statusCode: 153, body: null };

            if (paidCard > receiptTotal) return { statusCode: 167, body: null };
            if (paidCard >= receiptTotal && paidCash > 0) return { statusCode: 168, body: null };

            const totalTendered = round2(paidCash + paidCard + partialAmount + prePaymentAmount);
            if (totalTendered < receiptTotal) return { statusCode: 152, body: null };

            const change = round2(Math.max(0, totalTendered - receiptTotal));
            state.rseqCounter += 1;
            const rseq = state.rseqCounter;
            const now = Date.now();
            const fiscal = formatFiscalNumber(rseq);
            const verificationNumber = formatVerificationNumber(rseq);
            const qr = `TIN:${state.device.tin}, CRN:${state.device.crn}, SERIAL:${state.device.sn}, Receipt_ID: ${rseq}, Receipt_Time:${new Date(now).toISOString()}, FISCAL:${fiscal},TOTAL_CASH:${paidCash.toFixed(2)},TOTAL_NONCASH:${paidCard.toFixed(2)},PREP_USAGE:${prePaymentAmount.toFixed(2)},PARTIAL:${partialAmount.toFixed(2)},TOTAL:${receiptTotal.toFixed(2)}`;

            const terminalCardInitiated = paidCard > 0 && body.useExtPOS === false;
            const paymentSystem = body.PaymentSystem != null ? Number(body.PaymentSystem) : 1;

            const receiptRecord = {
                rseq,
                crn: state.device.crn,
                sn: state.device.sn,
                tin: state.device.tin,
                taxpayer: state.device.taxpayer,
                address: state.device.address,
                cashierId: state.session.cashierId,
                mode,
                dep: body.dep || null,
                partnerTin: body.partnerTin || null,
                paidCash,
                paidCard,
                partialAmount,
                prePaymentAmount,
                terminalCardInitiated,
                paymentSystem: terminalCardInitiated ? paymentSystem : null,
                total: receiptTotal,
                change,
                fiscal,
                lottery: "00000000",
                prize: 0,
                emarksCount: String(Array.isArray(body.eMarks) ? body.eMarks.length : 0),
                eMarks: body.eMarks || [],
                verificationNumber,
                time: now,
                qr,
                items: normalizedItems,
                returned: false,
                saleType: mode === 3 ? 3 : 0,
            };

            if (terminalCardInitiated) {
                const psObj = state.paymentSystems.find(p => p.code === paymentSystem);
                state.lastCardTerminalEvent = {
                    status: "APPROVED",
                    amount: paidCard,
                    paymentSystem,
                    paymentSystemName: psObj ? psObj.name : "Քարտային Վճարում",
                    rseq,
                    fiscal,
                    time: now,
                };
            }

            state.receipts.push(receiptRecord);
            state.cashDrawerBalance = round2(state.cashDrawerBalance + paidCash - change);
            simState.appendTape({
                kind: "SALE",
                rseq,
                crn: state.device.crn,
                sn: state.device.sn,
                tin: state.device.tin,
                taxpayer: state.device.taxpayer,
                address: state.device.address,
                fiscal,
                verificationNumber,
                qr,
                time: now,
                mode,
                total: receiptTotal,
                paidCash,
                paidCard,
                terminalCardInitiated,
                paymentSystem: receiptRecord.paymentSystem,
                change,
                items: normalizedItems,
                hasLogo: Boolean(state.headerLogo),
            });

            return {
                statusCode: 200,
                body: {
                    rseq,
                    crn: state.device.crn,
                    sn: state.device.sn,
                    tin: state.device.tin,
                    taxpayer: state.device.taxpayer,
                    address: state.device.address,
                    time: now,
                    fiscal,
                    lottery: "00000000",
                    prize: 0,
                    total: receiptTotal,
                    change,
                    qr,
                    emarksCount: receiptRecord.emarksCount,
                    verificationNumber,
                },
            };
        }

        case OP_CODES.REPRINT_LAST: {
            if (state.receipts.length === 0) return { statusCode: 141, body: null };
            const last = state.receipts[state.receipts.length - 1];
            if (last.cashierId !== state.session.cashierId) return { statusCode: 142, body: null };
            simState.appendTape({
                kind: "REPRINT",
                rseq: last.rseq,
                fiscal: last.fiscal,
                total: last.total,
            });
            return { statusCode: 200, body: null };
        }

        case OP_CODES.GET_RECEIPT: {
            if (body.crn && String(body.crn) !== state.device.crn) {
                return { statusCode: 175, body: null };
            }
            const targetId = Number(body.receiptId ?? body.receiptID);
            const found = state.receipts.find(r => r.rseq === targetId);
            if (!found) return { statusCode: 174, body: null };

            return {
                statusCode: 200,
                body: {
                    rseq: found.rseq,
                    cid: String(found.cashierId),
                    time: String(found.time),
                    ta: found.total.toFixed(2),
                    cash: found.paidCash.toFixed(2),
                    card: found.paidCard.toFixed(2),
                    ppa: found.partialAmount.toFixed(2),
                    ppu: found.prePaymentAmount.toFixed(2),
                    saleType: String(found.saleType),
                    subType: found.items.length > 0 ? 2 : 1,
                    did: found.dep || 1,
                    pTin: found.partnerTin,
                    ref: null,
                    refcrn: null,
                    eMarks: found.eMarks,
                    totals:
                        found.items.length > 0
                            ? found.items.map(it => ({
                                  did: String(it.dep),
                                  dt: "16.67",
                                  dtm: "1",
                                  t: round2(it.lineTotal / 1.2).toFixed(2),
                                  tt: it.lineTotal.toFixed(2),
                                  gc: it.productCode,
                                  gn: it.productName,
                                  qty: String(it.qty - it.returnedQty),
                                  p: it.price.toFixed(2),
                                  adg: it.adgCode,
                                  mu: it.unit,
                                  dsc: it.discount != null ? String(it.discount) : null,
                                  adsc: it.additionalDiscount != null ? String(it.additionalDiscount) : null,
                                  dsct: it.discountType != null ? String(it.discountType) : null,
                                  rpid: String(it.rpid),
                              }))
                            : null,
                },
            };
        }

        case OP_CODES.PRINT_RETURN: {
            if (body.crn && String(body.crn) !== state.device.crn) {
                return { statusCode: 175, body: null };
            }
            const targetId = Number(body.returnTicketId);
            const orig = state.receipts.find(r => r.rseq === targetId);
            if (!orig) return { statusCode: 174, body: null };
            if (orig.returned) return { statusCode: 158, body: null };
            if (orig.mode === 3) return { statusCode: 184, body: null };

            const isPartialReturn = Array.isArray(body.returnItemList) && body.returnItemList.length > 0;
            if (orig.partialAmount > 0 && isPartialReturn) {
                return { statusCode: 179, body: null };
            }

            let cashRet = round2(body.cashAmountForReturn ?? orig.paidCash);
            let cardRet = round2(body.cardAmountForReturn ?? orig.paidCard);
            let prepRet = round2(body.prePaymentAmountForReturn ?? orig.prePaymentAmount);
            let returnTotal = 0;

            if (isPartialReturn) {
                for (const retItem of body.returnItemList) {
                    const line = orig.items.find(it => it.rpid === Number(retItem.rpid));
                    const retQty = Number(retItem.quantity);
                    if (!line || !Number.isFinite(retQty) || retQty <= 0 || retQty > line.qty - line.returnedQty) {
                        return { statusCode: 181, body: null };
                    }
                    const unitEffective = line.lineTotal / line.qty;
                    returnTotal = round2(returnTotal + unitEffective * retQty);
                }
                for (const retItem of body.returnItemList) {
                    const line = orig.items.find(it => it.rpid === Number(retItem.rpid));
                    line.returnedQty = round2(line.returnedQty + Number(retItem.quantity));
                }
                const allReturned = orig.items.every(it => it.qty - it.returnedQty <= 1e-6);
                if (allReturned) orig.returned = true;
            } else {
                returnTotal = orig.total;
                if (round2(cashRet + cardRet + prepRet) > orig.total) {
                    return { statusCode: 180, body: null };
                }
                orig.returned = true;
            }

            state.rseqCounter += 1;
            const rseq = state.rseqCounter;
            const rtime = Date.now();
            const fiscal = formatFiscalNumber(rseq);
            const verificationNumber = formatVerificationNumber(rseq);

            const returnRecord = {
                rseq,
                originalRseq: orig.rseq,
                crn: state.device.crn,
                fiscal,
                verificationNumber,
                total: returnTotal,
                cashReturned: cashRet,
                cardReturned: cardRet,
                prepaymentReturned: prepRet,
                time: orig.time,
                rtime,
            };
            state.returns.push(returnRecord);
            state.cashDrawerBalance = round2(state.cashDrawerBalance - cashRet);
            simState.appendTape({
                kind: "RETURN",
                taxpayer: state.device.taxpayer,
                address: state.device.address,
                tin: state.device.tin,
                sn: state.device.sn,
                ...returnRecord,
            });

            return {
                statusCode: 200,
                body: {
                    rseq,
                    crn: state.device.crn,
                    sn: state.device.sn,
                    tin: state.device.tin,
                    taxpayer: state.device.taxpayer,
                    address: state.device.address,
                    time: orig.time,
                    rtime,
                    fiscal,
                    lottery: "00000000",
                    prize: 0,
                    total: returnTotal,
                    change: 0,
                    emarksCount: "0",
                    verificationNumber,
                },
            };
        }

        case OP_CODES.PRINT_REPORT: {
            const filterCount = [body.deptId, body.cashierId, body.transactionTypeId].filter(
                v => v !== undefined && v !== null
            ).length;
            if (filterCount > 1) return { statusCode: 169, body: null };

            if (body.startDate && body.endDate) {
                const diffSec = Number(body.endDate) - Number(body.startDate);
                const twoMonthsSec = 62 * 24 * 60 * 60;
                if (diffSec < 0 || diffSec > twoMonthsSec) {
                    return { statusCode: 170, body: null };
                }
            }
            const reportType = Number(body.reportType) === 2 ? "Z_REPORT" : "X_REPORT";
            const totalSales = round2(state.receipts.reduce((s, r) => s + r.total, 0));
            const totalReturns = round2(state.returns.reduce((s, r) => s + r.total, 0));
            simState.appendTape({
                kind: reportType,
                receiptCount: state.receipts.length,
                totalSales,
                totalReturns,
                cashDrawerBalance: state.cashDrawerBalance,
            });
            return { statusCode: 200, body: null };
        }

        case OP_CODES.PRINT_TEMPLATE: {
            simState.appendTape({ kind: "TEMPLATE" });
            return { statusCode: 200, body: null };
        }

        default:
            return { statusCode: 404, body: null, resetSession: true };
    }
}

module.exports = { handleRequest, round2 };
