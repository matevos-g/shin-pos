// HDM v0.7.3 (Wire Protocol 05) framing, operation codes, and error catalog

const MAGIC_BYTES = Buffer.from([0xd5, 0x80, 0xd4, 0xb4, 0xd5, 0x84]); // "ՀԴՄ" in UTF-8
const PROTOCOL_VERSION = 5;
const REQUEST_HEADER_LEN = 12;
const RESPONSE_HEADER_LEN = 11;
const MAX_REQUEST_BYTES = 50 * 1024; // 50 KB max request body

const OP_CODES = {
    GET_OPERATORS_AND_DEPS: 1,
    LOGIN: 2,
    LOGOUT: 3,
    PRINT_RECEIPT: 4,
    REPRINT_LAST: 5,
    PRINT_RETURN: 6,
    SET_HEADER_FOOTER: 7,
    SET_LOGO: 8,
    PRINT_REPORT: 9,
    GET_RECEIPT: 10,
    CASH_IO: 11,
    GET_TIME: 12,
    PRINT_TEMPLATE: 13,
    SYNC: 14,
    GET_PAYMENT_SYSTEMS: 15,
    CHECK_EMARK: 16,
};

const ERROR_CATALOG = {
    200: { code: 200, messageHy: "Գործողության բարեհաջող ավարտ", disconnectRequired: false },
    500: { code: 500, messageHy: "ՀԴՄ ներքին սխալ", disconnectRequired: true },
    400: { code: 400, messageHy: "Հարցման սխալ", disconnectRequired: true },
    402: { code: 402, messageHy: "Սխալ արձանագրության տարբերակ", disconnectRequired: true },
    403: { code: 403, messageHy: "Չարտոնագրված միացում (IP հասցեն չի համընկնում)", disconnectRequired: true },
    404: { code: 404, messageHy: "Սխալ գործողության կոդ", disconnectRequired: true },
    101: { code: 101, messageHy: "Գաղտնաբառով կոդավորման սխալ", disconnectRequired: true },
    102: { code: 102, messageHy: "Սեսիայի բանալիով կոդավորման սխալ", disconnectRequired: false },
    103: { code: 103, messageHy: "Գլխագրի ֆորմատի սխալ", disconnectRequired: true },
    104: { code: 104, messageHy: "Հարցման հերթական համարի (seq) սխալ", disconnectRequired: true },
    105: { code: 105, messageHy: "JSON ֆորմատավորման սխալ", disconnectRequired: true },
    141: { code: 141, messageHy: "Վերջին կտրոնի գրառումը բացակայում է", disconnectRequired: false },
    142: { code: 142, messageHy: "Վերջին կտրոնը պատկանում է այլ օգտատիրոջ", disconnectRequired: false },
    143: { code: 143, messageHy: "Տպիչի ընդհանուր սխալ", disconnectRequired: false },
    144: { code: 144, messageHy: "Տպիչի ինիցիալիզացիայի սխալ", disconnectRequired: false },
    145: { code: 145, messageHy: "Տպիչում վերջացել է թուղթը", disconnectRequired: false },
    111: { code: 111, messageHy: "Օպերատորի գաղտնաբառի սխալ", disconnectRequired: true },
    112: { code: 112, messageHy: "Այդպիսի օպերատոր գոյություն չունի", disconnectRequired: true },
    113: { code: 113, messageHy: "Օպերատորը ակտիվ չէ", disconnectRequired: true },
    121: { code: 121, messageHy: "Սխալ օգտվող", disconnectRequired: true },
    151: { code: 151, messageHy: "Այդպիսի բաժին գոյություն չունի կամ կցված չէ օպերատորին", disconnectRequired: false },
    152: { code: 152, messageHy: "Մուծված գումարը ընդհանուր գումարից պակաս է", disconnectRequired: false },
    153: { code: 153, messageHy: "Կտրոնի գումարը գերազանցում է սահմանված շեմը", disconnectRequired: false },
    154: { code: 154, messageHy: "Կտրոնի գումարը պետք է լինի դրական թիվ", disconnectRequired: false },
    155: { code: 155, messageHy: "Անհրաժեշտ է համաժամանակեցնել ՀԴՄ-ն", disconnectRequired: true },
    156: { code: 156, messageHy: "Համաժամանակեցումը չհաջողվեց", disconnectRequired: false },
    157: { code: 157, messageHy: "Սխալ վերադարձի կտրոնի համար", disconnectRequired: false },
    158: { code: 158, messageHy: "Կտրոնը արդեն վերադարձված է", disconnectRequired: false },
    159: { code: 159, messageHy: "Ապրանքի գինը և քանակը չեն կարող լինել ոչ դրական", disconnectRequired: false },
    160: { code: 160, messageHy: "Զեղչի տոկոսը պետք է լինի ոչ բացասական և 100-ից փոքր", disconnectRequired: false },
    161: { code: 161, messageHy: "Ապրանքի կոդը սխալ է", disconnectRequired: false },
    162: { code: 162, messageHy: "Ապրանքի անվանումը սխալ է", disconnectRequired: false },
    163: { code: 163, messageHy: "Ապրանքի չափման միավորը չի կարող լինել դատարկ", disconnectRequired: false },
    164: { code: 164, messageHy: "Անկանխիկ վճարման խափանում", disconnectRequired: false },
    165: { code: 165, messageHy: "Ապրանքի գինը չի կարող լինել 0", disconnectRequired: false },
    166: { code: 166, messageHy: "Վերջնական գնի հաշվարկի սխալ", disconnectRequired: false },
    167: { code: 167, messageHy: "Անկանխիկ գումարը ավելի մեծ է, քան կտրոնի ընդհանուր գումարը", disconnectRequired: false },
    168: { code: 168, messageHy: "Անկանխիկ գումարը ծածկում է ընդհանուր գումարը (կանխիկ գումարը ավելորդ է)", disconnectRequired: false },
    169: { code: 169, messageHy: "Ֆիսկալ հաշվետվության ֆիլտրների սխալ ընտրություն", disconnectRequired: false },
    170: { code: 170, messageHy: "Ֆիսկալ հաշվետվության ժամանակահատվածը չպետք է գերազանցի 2 ամիսը", disconnectRequired: false },
    171: { code: 171, messageHy: "Ապրանքի գնի անթույլատրելի արժեք", disconnectRequired: false },
    172: { code: 172, messageHy: "Կտրոնը ապրանքներով, պարզ կամ կանխավճարի կտրոն չէ", disconnectRequired: false },
    173: { code: 173, messageHy: "Սխալ զեղչի տեսակ", disconnectRequired: false },
    174: { code: 174, messageHy: "Վերադարձվող կտրոնը գոյություն չունի", disconnectRequired: false },
    175: { code: 175, messageHy: "Վերադարձվող կտրոնի սխալ գրանցման համար", disconnectRequired: false },
    176: { code: 176, messageHy: "Վերջին կտրոնը գոյություն չունի", disconnectRequired: false },
    177: { code: 177, messageHy: "Նշված տիպի կտրոնների համար վերադարձ հնարավոր չէ կատարել", disconnectRequired: false },
    178: { code: 178, messageHy: "Հարցված գումարը հնարավոր չէ վերադարձնել", disconnectRequired: false },
    179: { code: 179, messageHy: "Մասնակի վճարում կտրոնը պետք է վերադարձվի ամբողջությամբ", disconnectRequired: false },
    180: { code: 180, messageHy: "Ամբողջական վերադարձի ավելի գումար", disconnectRequired: false },
    181: { code: 181, messageHy: "Վերադարձվող ապրանքի սխալ քանակ", disconnectRequired: false },
    182: { code: 182, messageHy: "Վերադարձվող կտրոնը իրենից վերադարձ տիպի կտրոն է ներկայացնում", disconnectRequired: false },
    183: { code: 183, messageHy: "Սխալ ԱՏԳ (ԱԴԳ) կոդ", disconnectRequired: false },
    184: { code: 184, messageHy: "Կանխավճարի վերադարձի անթույլատրելի հարցում", disconnectRequired: false },
    185: { code: 185, messageHy: "Հնարավոր չէ կատարել տվյալ կտրոնի վերադարձը․ անհրաժեշտ է համաժամանակեցում", disconnectRequired: false },
    186: { code: 186, messageHy: "Կանխավճարի դեպքում սխալ գումար", disconnectRequired: false },
    187: { code: 187, messageHy: "Կանխավճարի դեպքում սխալ ցուցակ", disconnectRequired: false },
    188: { code: 188, messageHy: "Սխալ գումարներ", disconnectRequired: false },
    189: { code: 189, messageHy: "Սխալ կլորացում", disconnectRequired: false },
    190: { code: 190, messageHy: "Վճարումը հասանելի չէ", disconnectRequired: false },
    191: { code: 191, messageHy: "Կանխիկի մուտք/ելքի ժամանակ գումարը պետք է լինի մեծ 0-ից", disconnectRequired: false },
    192: { code: 192, messageHy: "ԱՏԳ կոդը պարտադիր է", disconnectRequired: false },
    193: { code: 193, messageHy: "Գնորդի ՀՎՀՀ-ի ֆորմատը սխալ է", disconnectRequired: false },
    194: { code: 194, messageHy: "Կանխավճարի դեպքում չպետք է ուղարկվեն eMark կոդեր", disconnectRequired: false },
    195: { code: 195, messageHy: "eMark կոդի ֆորմատի սխալ", disconnectRequired: false },
    196: { code: 196, messageHy: "Այլ երկրի ծածկագիր", disconnectRequired: false },
};

function getErrorInfo(code) {
    return ERROR_CATALOG[code] || {
        code,
        messageHy: `Անհայտ ՀԴՄ սխալ (${code})`,
        disconnectRequired: false,
    };
}

/**
 * Encode a 12-byte request header + encrypted payload.
 * @param {number} opCode
 * @param {Buffer} encryptedPayload
 * @returns {Buffer}
 */
function encodeRequestFrame(opCode, encryptedPayload = Buffer.alloc(0)) {
    const payload = Buffer.isBuffer(encryptedPayload)
        ? encryptedPayload
        : Buffer.from(encryptedPayload);

    if (payload.length > MAX_REQUEST_BYTES) {
        throw new Error(`HDM request payload (${payload.length} bytes) exceeds 50 KB limit`);
    }

    const header = Buffer.alloc(REQUEST_HEADER_LEN);
    MAGIC_BYTES.copy(header, 0);
    header.writeUInt16BE(PROTOCOL_VERSION, 6);
    header.writeUInt8(opCode, 8);
    header.writeUInt8(0x00, 9);
    header.writeUInt16BE(payload.length, 10);

    return Buffer.concat([header, payload]);
}

/**
 * Parse a 12-byte request header (used by simulator / tests).
 * @param {Buffer} buf
 */
function parseRequestHeader(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < REQUEST_HEADER_LEN) {
        throw new Error("Request header shorter than 12 bytes");
    }
    const magicOk = buf.subarray(0, 6).equals(MAGIC_BYTES);
    const protocolVersion = buf.readUInt16BE(6);
    const opCode = buf.readUInt8(8);
    const reserved = buf.readUInt8(9);
    const payloadLength = buf.readUInt16BE(10);

    return { magicOk, protocolVersion, opCode, reserved, payloadLength };
}

/**
 * Encode an 11-byte response header + encrypted payload (used by simulator / tests).
 * Layout: [0..1] protoVer (00 05), [2..4] appVer (3B), [5..6] statusCode (u16BE), [7..8] payloadLen (u16BE), [9..10] reserved (00 00)
 * @param {number} statusCode
 * @param {Buffer} encryptedPayload
 * @param {number[]} [appVersion=[2, 2, 10]]
 * @returns {Buffer}
 */
function encodeResponseFrame(statusCode, encryptedPayload = Buffer.alloc(0), appVersion = [2, 2, 10]) {
    const payload = Buffer.isBuffer(encryptedPayload)
        ? encryptedPayload
        : Buffer.from(encryptedPayload);

    const header = Buffer.alloc(RESPONSE_HEADER_LEN);
    header.writeUInt16BE(PROTOCOL_VERSION, 0);
    header.writeUInt8(appVersion[0] ?? 2, 2);
    header.writeUInt8(appVersion[1] ?? 2, 3);
    header.writeUInt8(appVersion[2] ?? 10, 4);
    header.writeUInt16BE(statusCode, 5);
    header.writeUInt16BE(payload.length, 7);
    header.writeUInt16BE(0, 9);

    return Buffer.concat([header, payload]);
}

/**
 * Parse an 11-byte response header.
 * @param {Buffer} buf
 */
function parseResponseHeader(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < RESPONSE_HEADER_LEN) {
        throw new Error("Response header shorter than 11 bytes");
    }
    const protocolVersion = buf.readUInt16BE(0);
    const appVersion = `${buf.readUInt8(2)}.${buf.readUInt8(3)}.${buf.readUInt8(4)}`;
    const statusCode = buf.readUInt16BE(5);
    const payloadLength = buf.readUInt16BE(7);
    const reserved = buf.readUInt16BE(9);

    return { protocolVersion, appVersion, statusCode, payloadLength, reserved };
}

module.exports = {
    MAGIC_BYTES,
    PROTOCOL_VERSION,
    REQUEST_HEADER_LEN,
    RESPONSE_HEADER_LEN,
    MAX_REQUEST_BYTES,
    OP_CODES,
    ERROR_CATALOG,
    getErrorInfo,
    encodeRequestFrame,
    parseRequestHeader,
    encodeResponseFrame,
    parseResponseHeader,
};

