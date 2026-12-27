const crypto = require("crypto");

/**
 * Derive Key 1 (24 bytes) from the HDM password: first 24 bytes of SHA-256(password).
 * @param {string} password
 * @returns {Buffer}
 */
function derivePasswordKey(password) {
    if (typeof password !== "string" || password.length === 0) {
        throw new Error("HDM password must be a non-empty string");
    }
    return crypto.createHash("sha256").update(password, "utf8").digest().subarray(0, 24);
}

/**
 * Encrypt a Buffer (or UTF-8 string) with 3DES-ECB and PKCS7 padding.
 * @param {Buffer|string} plaintext
 * @param {Buffer} key24
 * @returns {Buffer}
 */
function encrypt3DesEcb(plaintext, key24) {
    if (!Buffer.isBuffer(key24) || key24.length !== 24) {
        throw new Error("3DES key must be a 24-byte Buffer");
    }
    const input = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext, "utf8");
    const cipher = crypto.createCipheriv("des-ede3", key24, null);
    cipher.setAutoPadding(true);
    return Buffer.concat([cipher.update(input), cipher.final()]);
}

/**
 * Decrypt a 3DES-ECB PKCS7-padded Buffer.
 * @param {Buffer} ciphertext
 * @param {Buffer} key24
 * @returns {Buffer}
 */
function decrypt3DesEcb(ciphertext, key24) {
    if (!Buffer.isBuffer(key24) || key24.length !== 24) {
        throw new Error("3DES key must be a 24-byte Buffer");
    }
    const decipher = crypto.createDecipheriv("des-ede3", key24, null);
    decipher.setAutoPadding(true);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Generate a 24-byte random session key (Key 2) and its Base64 representation.
 * @returns {{ buffer: Buffer, base64: string }}
 */
function generateSessionKey() {
    const buffer = crypto.randomBytes(24);
    return { buffer, base64: buffer.toString("base64") };
}

module.exports = {
    derivePasswordKey,
    encrypt3DesEcb,
    decrypt3DesEcb,
    generateSessionKey,
};

