const fs = require("fs");
const path = require("path");

const CUSTOM_BMP_PATH = path.join(__dirname, "..", "..", "static", "image", "logo.bmp");

/**
 * Generate a valid 1-bit monochrome Windows BMP (satisfying HDM Manual Section 4.6.4:
 * Bitmap format, <= 4-bit color depth) representing the Shin POS 3-peak emblem + bar.
 * Width: 128px, Height: 48px.
 * @returns {Buffer}
 */
function buildMonochromeShinBmp() {
    const width = 128;
    const height = 48;
    const rowBytes = Math.ceil(width / 8); // 16 bytes (already 4-byte aligned)
    const pixelDataSize = rowBytes * height;
    const headerSize = 14 + 40 + 8; // BITMAPFILEHEADER + BITMAPINFOHEADER + 2-color palette
    const fileSize = headerSize + pixelDataSize;

    const buf = Buffer.alloc(fileSize, 0xff); // 1 = white background

    // BITMAPFILEHEADER (14 bytes)
    buf.write("BM", 0, 2, "ascii");
    buf.writeUInt32LE(fileSize, 2);
    buf.writeUInt32LE(0, 6);
    buf.writeUInt32LE(headerSize, 10);

    // BITMAPINFOHEADER (40 bytes)
    buf.writeUInt32LE(40, 14);
    buf.writeInt32LE(width, 18);
    buf.writeInt32LE(height, 22);
    buf.writeUInt16LE(1, 26); // planes
    buf.writeUInt16LE(1, 28); // 1-bit per pixel (<= 4-bit required by HDM)
    buf.writeUInt32LE(0, 30); // BI_RGB
    buf.writeUInt32LE(pixelDataSize, 34);
    buf.writeInt32LE(2835, 38);
    buf.writeInt32LE(2835, 42);
    buf.writeUInt32LE(2, 46); // colors used
    buf.writeUInt32LE(2, 50); // important colors

    // Palette: index 0 = black (0x00000000), index 1 = white (0x00FFFFFF)
    buf.writeUInt32LE(0x00000000, 54);
    buf.writeUInt32LE(0x00ffffff, 58);

    const setBlack = (x, y) => {
        if (x < 0 || x >= width || y < 0 || y >= height) return;
        const bmpRow = height - 1 - y; // BMP rows are bottom-up
        const byteIdx = headerSize + bmpRow * rowBytes + Math.floor(x / 8);
        const bitMask = 0x80 >> (x % 8);
        buf[byteIdx] &= ~bitMask;
    };

    // Draw 3 stylized mountain/roof peaks (y: 4..26)
    const peaks = [38, 64, 90];
    for (const cx of peaks) {
        for (let dy = 0; dy <= 20; dy++) {
            const y = 4 + dy;
            const halfW = Math.round(dy * 0.9);
            for (let dx = -halfW; dx <= halfW; dx++) {
                if (Math.abs(dx) >= halfW - 3 || dy < 4) {
                    setBlack(cx + dx, y);
                }
            }
        }
    }

    // Draw solid black base bar (y: 28..42, x: 16..111)
    for (let y = 28; y <= 42; y++) {
        for (let x = 16; x < 112; x++) {
            setBlack(x, y);
        }
    }

    return buf;
}

/**
 * Return Base64-encoded BMP logo for HDM Op 8 (SET_LOGO).
 * Uses static/image/logo.bmp if present, otherwise generates a 1-bit BMP.
 * @returns {string}
 */
function getHdmLogoBase64() {
    if (fs.existsSync(CUSTOM_BMP_PATH)) {
        return fs.readFileSync(CUSTOM_BMP_PATH).toString("base64");
    }
    return buildMonochromeShinBmp().toString("base64");
}

module.exports = {
    buildMonochromeShinBmp,
    getHdmLogoBase64,
};
