/**
 * Pure HDM v0.7.3 payload builders and validators.
 */

function round2(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 100) / 100;
}

function round3(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 1000) / 1000;
}

/**
 * Keep only Armenian (\u0530-\u058F), Cyrillic (\u0400-\u04FF), and printable ASCII (\u0020-\u007E),
 * collapse repeated whitespace, and truncate to maxLen characters.
 * @param {string} str
 * @param {number} [maxLen=50]
 * @returns {string}
 */
function sanitizeHdmText(str, maxLen = 50) {
    if (str == null) return "";
    const filtered = String(str)
        .replace(/[^\u0530-\u058F\u0400-\u04FF\u0020-\u007E]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    return filtered.slice(0, maxLen);
}

function deriveDefaultProductCode(productId) {
    if (!productId) return "ITEM";
    const code = String(productId).trim().slice(0, 50);
    return code || "ITEM";
}

function validatePartnerTin(tin) {
    if (tin === undefined || tin === null || String(tin).trim() === "") {
        return null;
    }
    const clean = String(tin).trim();
    if (!/^\d{8}$/.test(clean)) {
        throw new Error("Գնորդի ՀՎՀՀ-ն պետք է լինի 8 նիշանոց թիվ");
    }
    return clean;
}

function validateEmarks(eMarks) {
    if (eMarks === undefined || eMarks === null) return undefined;
    if (!Array.isArray(eMarks)) {
        throw new Error("eMarks must be an array");
    }
    if (eMarks.length === 0) return undefined;

    for (const code of eMarks) {
        if (typeof code !== "string" || code.length < 29 || code.length > 110) {
            throw new Error("eMark կոդի երկարությունը պետք է լինի 29-ից 110 նիշ");
        }
        for (let i = 0; i < code.length; i++) {
            const c = code.charCodeAt(i);
            if (c !== 29 && (c < 33 || c > 126)) {
                throw new Error("eMark կոդը պարունակում է անթույլատրելի սիմվոլներ");
            }
        }
    }
    return eMarks;
}

function computeLineEffectiveTotal(item) {
    const qty = round3(item.qty);
    const price = round2(item.price);
    let lineTotal = round2(qty * price);

    if (item.discount != null) {
        const d = round2(item.discount);
        if (item.discountType === 1) {
            lineTotal = round2(lineTotal * (1 - d / 100));
        } else if (item.discountType === 2) {
            lineTotal = round2((price - d) * qty);
        } else if (item.discountType === 4) {
            lineTotal = round2(lineTotal - d);
        }
    }

    if (item.additionalDiscount != null) {
        const ad = round2(item.additionalDiscount);
        if (item.additionalDiscountType === 8) {
            lineTotal = round2(lineTotal * (1 - ad / 100));
        } else if (item.additionalDiscountType === 16) {
            lineTotal = round2(lineTotal - ad);
        }
    }

    return Math.max(0, lineTotal);
}

/**
 * Build Op 4 (PRINT_RECEIPT) JSON payload (without `seq`, which is injected by HdmClient).
 * @param {object} params
 * @returns {object}
 */
function buildSalePayload(params = {}) {
    const mode = Number(params.mode || 2);
    if (![1, 2, 3].includes(mode)) {
        throw new Error("Invalid HDM receipt mode (expected 1, 2, or 3)");
    }

    const paidAmount = round2(params.paidAmount ?? params.paidCash ?? 0);
    const paidAmountCard = round2(params.paidAmountCard ?? params.paidCard ?? 0);
    const partialAmount = round2(params.partialAmount ?? 0);
    const prePaymentAmount = round2(params.prePaymentAmount ?? 0);
    const useExtPOS =
        params.useExtPOS !== undefined
            ? Boolean(params.useExtPOS)
            : paidAmountCard > 0
                ? false
                : true;
    const partnerTin = validatePartnerTin(params.partnerTin);

    const payload = {
        mode,
        paidAmount,
        paidAmountCard,
        partialAmount,
        prePaymentAmount,
        useExtPOS,
        partnerTin,
    };

    if (!useExtPOS && paidAmountCard > 0) {
        payload.PaymentSystem = Number(params.PaymentSystem || 1);
    } else if (!useExtPOS && params.PaymentSystem != null && params.PaymentSystem !== "") {
        payload.PaymentSystem = Number(params.PaymentSystem);
    }
    if (params.rrn) {
        payload.rrn = String(params.rrn).trim();
    }
    if (params.terminalId) {
        payload.terminalId = String(params.terminalId).trim();
    }

    const validatedEmarks = mode === 3 ? undefined : validateEmarks(params.eMarks);
    if (validatedEmarks) {
        payload.eMarks = validatedEmarks;
    }

    if (mode === 1) {
        payload.items = null;
        payload.dep = Number(params.dep || 1);
        const totalTendered = round2(paidAmount + paidAmountCard + partialAmount + prePaymentAmount);
        if (totalTendered <= 0) {
            throw new Error("Կտրոնի գումարը պետք է լինի դրական");
        }
        return payload;
    }

    if (mode === 3) {
        payload.items = null;
        const totalTendered = round2(paidAmount + paidAmountCard);
        if (totalTendered <= 0) {
            throw new Error("Կանխավճարի գումարը պետք է լինի դրական");
        }
        return payload;
    }

    // mode === 2 (Products)
    if (!Array.isArray(params.items) || params.items.length === 0) {
        throw new Error("Ապրանքներ ռեժիմում անհրաժեշտ է առնվազն մեկ ապրանք");
    }

    let expectedTotal = 0;
    payload.items = params.items.map(raw => {
        const qty = round3(raw.qty ?? raw.quantity);
        const price = round2(raw.price);
        if (qty <= 0) throw new Error("Ապրանքի քանակը պետք է լինի դրական");
        if (price <= 0) throw new Error("Ապրանքի գինը պետք է լինի դրական");

        const productCode = sanitizeHdmText(
            raw.productCode || raw.product_code || deriveDefaultProductCode(raw.product_id || raw.productId),
            50
        );
        const productName = sanitizeHdmText(raw.productName || raw.product_name || raw.name, 50);
        const unit = sanitizeHdmText(raw.unit || "հատ", 50);
        const adgCode = String(raw.adgCode || raw.adg_code || "").trim();
        const dep = Number(raw.dep || raw.dep_id || 1);

        if (!productCode) throw new Error("Ապրանքի կոդը չի կարող լինել դատարկ");
        if (!productName) throw new Error("Ապրանքի անվանումը չի կարող լինել դատարկ");
        if (!unit) throw new Error("Չափման միավորը չի կարող լինել դատարկ");
        if (!adgCode) throw new Error("ԱՏԳ կոդը պարտադիր է");

        const itemObj = {
            dep,
            qty,
            price,
            productCode,
            productName,
            adgCode,
            unit,
        };

        const discountVal = raw.discount != null ? round2(raw.discount) : 0;
        if (discountVal > 0) {
            itemObj.discount = discountVal;
            itemObj.discountType = Number(raw.discountType || 1);
            if (itemObj.discountType === 1 && discountVal >= 100) {
                throw new Error("Զեղչի տոկոսը պետք է լինի 100-ից փոքր");
            }
        }

        const addDiscountVal = raw.additionalDiscount != null ? round2(raw.additionalDiscount) : 0;
        if (addDiscountVal > 0) {
            itemObj.additionalDiscount = addDiscountVal;
            itemObj.additionalDiscountType = Number(raw.additionalDiscountType || 16);
        }

        expectedTotal = round2(expectedTotal + computeLineEffectiveTotal(itemObj));
        return itemObj;
    });

    if (paidAmountCard > expectedTotal) {
        throw new Error("Անկանխիկ գումարը չի կարող գերազանցել ընդհանուր գումարը");
    }
    if (paidAmountCard >= expectedTotal && paidAmount > 0) {
        throw new Error("Անկանխիկ գումարը արդեն ծածկում է ընդհանուր գումարը");
    }
    const totalTendered = round2(paidAmount + paidAmountCard + partialAmount + prePaymentAmount);
    if (totalTendered < expectedTotal) {
        throw new Error("Վճարված գումարը պակաս է կտրոնի ընդհանուր գումարից");
    }

    return payload;
}

/**
 * Build Op 6 (PRINT_RETURN) JSON payload (without `seq`).
 * @param {object} params
 * @returns {object}
 */
function buildReturnPayload(params = {}) {
    if (!params.crn) throw new Error("crn is required");
    if (params.returnTicketId == null || params.returnTicketId === "") {
        throw new Error("returnTicketId is required");
    }

    const payload = {
        crn: String(params.crn).trim(),
        returnTicketId: String(params.returnTicketId).trim(),
    };

    if (params.cashAmountForReturn != null) {
        payload.cashAmountForReturn = round2(params.cashAmountForReturn);
    }
    if (params.cardAmountForReturn != null) {
        payload.cardAmountForReturn = round2(params.cardAmountForReturn);
    }
    if (params.prePaymentAmountForReturn != null) {
        payload.prePaymentAmountForReturn = round2(params.prePaymentAmountForReturn);
    }
    if (params.rrn) payload.rrn = String(params.rrn).trim();
    if (params.terminalId) payload.terminalId = String(params.terminalId).trim();

    const validatedEmarks = validateEmarks(params.eMarks);
    if (validatedEmarks) payload.eMarks = validatedEmarks;

    if (Array.isArray(params.returnItemList) && params.returnItemList.length > 0) {
        payload.returnItemList = params.returnItemList.map(item => {
            const quantity = round3(item.quantity ?? item.qty);
            if (quantity <= 0) throw new Error("Վերադարձվող քանակը պետք է լինի դրական");
            return {
                rpid: Number(item.rpid),
                quantity,
            };
        });
    }

    return payload;
}

/**
 * Build Op 9 (PRINT_REPORT) JSON payload (without `seq`).
 * @param {object} params
 * @returns {object}
 */
function buildReportPayload(params = {}) {
    const reportType = Number(params.reportType || 1);
    if (![1, 2].includes(reportType)) {
        throw new Error("reportType must be 1 (X) or 2 (Z)");
    }

    const filters = [
        params.deptId != null ? "deptId" : null,
        params.cashierId != null ? "cashierId" : null,
        params.transactionTypeId != null ? "transactionTypeId" : null,
    ].filter(Boolean);

    if (filters.length > 1) {
        throw new Error("Ֆիսկալ հաշվետվության մեջ կարելի է օգտագործել միայն մեկ ֆիլտր");
    }

    const payload = { reportType };
    if (params.deptId != null) payload.deptId = Number(params.deptId);
    if (params.cashierId != null) payload.cashierId = Number(params.cashierId);
    if (params.transactionTypeId != null) payload.transactionTypeId = Number(params.transactionTypeId);

    if (params.startDate != null && params.endDate != null) {
        const start = Number(params.startDate);
        const end = Number(params.endDate);
        const twoMonthsSec = 62 * 24 * 60 * 60;
        if (end < start || end - start > twoMonthsSec) {
            throw new Error("Հաշվետվության ժամանակահատվածը չպետք է գերազանցի 2 ամիսը");
        }
        payload.startDate = start;
        payload.endDate = end;
    }

    return payload;
}

module.exports = {
    round2,
    round3,
    sanitizeHdmText,
    deriveDefaultProductCode,
    validatePartnerTin,
    validateEmarks,
    buildSalePayload,
    buildReturnPayload,
    buildReportPayload,
};

