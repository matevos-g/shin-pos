const express = require("express");
const router = express.Router();
const db = require("../db");
const pdf = require("html-pdf");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { pathToFileURL } = require("url");
const { v4: uuidv4 } = require("uuid");
const QRCode = require("qrcode");

const REPORT_LOGO_PATH = path.join(__dirname, "..", "static", "image", "logo.png");
let cachedReportLogoDataUrl = null;
function getReportLogoDataUrl() {
    if (!cachedReportLogoDataUrl && fs.existsSync(REPORT_LOGO_PATH)) {
        cachedReportLogoDataUrl = `data:image/png;base64,${fs.readFileSync(REPORT_LOGO_PATH).toString("base64")}`;
    }
    return cachedReportLogoDataUrl;
}

function findBrowserExecutable() {
    let candidates = [];
    if (process.platform === "darwin") {
        candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        ];
    } else if (process.platform === "win32") {
        candidates = [
            "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
            "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
            "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
            "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        ];
    } else if (process.platform === "linux") {
        candidates = [
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
        ];
    }

    return candidates.find(p => fs.existsSync(p)) || null;
}

async function sendPdf(res, bodyHtml, filename) {
    const fullHtml = `<!doctype html>
<html lang="hy">
<head>
  <meta charset="utf-8">
  <style>
    @page { size: A4; margin: 12mm; }
    body { font-family: Arial, sans-serif; }
  </style>
</head>
<body>
${bodyHtml}
</body>
</html>`;

    const browserPath = findBrowserExecutable();
    if (browserPath) {
        const tmpHtml = path.join(os.tmpdir(), `pos-report-${uuidv4()}.html`);
        const tmpPdf = path.join(os.tmpdir(), `pos-report-${uuidv4()}.pdf`);
        try {
            await fs.promises.writeFile(tmpHtml, fullHtml, "utf8");
            await new Promise((resolve, reject) => {
                execFile(
                    browserPath,
                    [
                        "--headless=new",
                        "--disable-gpu",
                        "--no-pdf-header-footer",
                        "--print-to-pdf-no-header",
                        `--print-to-pdf=${tmpPdf}`,
                        pathToFileURL(tmpHtml).href,
                    ],
                    { windowsHide: true, timeout: 300000, maxBuffer: 20 * 1024 * 1024 },
                    (err) => {
                        if (err) return reject(err);
                        resolve();
                    }
                );
            });
            await fs.promises.unlink(tmpHtml).catch(() => {});

            res.setHeader("Content-Type", "application/pdf");
            res.setHeader("Content-Disposition", `inline; filename=${filename}`);
            await new Promise((resolve, reject) => {
                res.sendFile(tmpPdf, (err) => {
                    fs.promises.unlink(tmpPdf).catch(() => {});
                    if (err) return reject(err);
                    resolve();
                });
            });
            return;
        } catch (err) {
            await fs.promises.unlink(tmpHtml).catch(() => {});
            await fs.promises.unlink(tmpPdf).catch(() => {});
            throw err;
        }
    }

    const buffer = await new Promise((resolve, reject) => {
        pdf.create(fullHtml, {
            format: "A4",
            timeout: 300000,
            childProcessOptions: {
                windowsHide: true
            }
        }).toBuffer((err, buf) => {
            if (err) return reject(err);
            resolve(buf);
        });
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename=${filename}`);
    res.send(buffer);
}

router.get("/", async (req, res) => {
    try {
        req.setTimeout(300000);
        res.setTimeout(300000);

        const { type, start, end, order_id } = req.query;
        if (!type) return res.status(400).json({ error: "type is required" });


        // --- Logo (centered) ---
        const reportLogoSrc = getReportLogoDataUrl() || "/static/image/logo.png";
        const logoHTML = `
  <div style="text-align:center; margin-bottom:8px;">
    <img src="${reportLogoSrc}" alt="ՇինRoom" style="max-height:85px; width:auto;" />
  </div>
`;


        // --- Armenian report titles ---
        let reportTitle = "";
        if (type === "sales") reportTitle = "Վաճառքի Հաշվետվություն";
        else if (type === "profit") reportTitle = "Օգուտի Հաշվետվություն";
        else if (type === "products") reportTitle = "Ապրանքների Հաշվետվություն";
        else if (type === "dept") reportTitle = "Պարտքերի Հաշվետվություն";
        else reportTitle = "Հաշվետվություն";

        let html = `
  ${logoHTML}
  <h1 style="text-align:center; margin:0; font-family:Arial;">${reportTitle}</h1>
  <hr style="margin:10px 0 20px; border:0; border-top:2px solid #333;">
`;


        // ------------------- SALES REPORT -------------------
        if (type === "sales") {
            let query = `
        SELECT o.id AS order_id, o.created_at, o.total, o.discount, o.profit,
               oi.quantity, oi.price, oi.subtotal,
               p.name AS product_name,
               f.fiscal_status, f.hdm_taxpayer, f.hdm_address, f.hdm_tin,
               f.hdm_crn, f.hdm_sn, f.hdm_rseq, f.hdm_fiscal,
               f.hdm_verification_number, f.hdm_qr, f.hdm_time, f.hdm_change
        FROM orders o
        LEFT JOIN order_fiscal_receipts f ON o.id = f.order_id
        LEFT JOIN order_items oi ON o.id = oi.order_id
        LEFT JOIN instances i ON oi.instance_id = i.id
        LEFT JOIN products p ON i.product_id = p.id
        WHERE 1=1
      `;
            const params = [];

            if (start) {
                query += " AND o.created_at >= ?";
                params.push(start + " 00:00:00");
            }
            if (end) {
                query += " AND o.created_at <= ?";
                params.push(end + " 23:59:59");
            }
            if (order_id) {
                query += " AND o.id = ?";
                params.push(order_id);
            }
          query += " ORDER BY o.created_at ASC";


            const [rows] = await db.query(query, params);
            const ordersMap = {};

            rows.forEach(r => {
                const d = new Date(r.created_at);
                const createdAt = d
                    ? `${String(d.getDate()).padStart(2, "0")}/${String(
                        d.getMonth() + 1
                    ).padStart(2, "0")}/${d.getFullYear()} ${String(
                        d.getHours()
                    ).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
                    : "";

                if (!ordersMap[r.order_id]) {
                    ordersMap[r.order_id] = {
                        order_id: r.order_id,
                        created_at: createdAt,
                        total: r.total,
                        discount: r.discount,
                        profit: r.profit,
                        hdm_fiscal: r.hdm_fiscal,
                        hdm_rseq: r.hdm_rseq,
                        hdm_crn: r.hdm_crn,
                        hdm_sn: r.hdm_sn,
                        hdm_tin: r.hdm_tin,
                        hdm_taxpayer: r.hdm_taxpayer,
                        hdm_address: r.hdm_address,
                        hdm_verification_number: r.hdm_verification_number,
                        hdm_qr: r.hdm_qr,
                        hdm_time: r.hdm_time,
                        hdm_change: r.hdm_change,
                        items: [],
                    };
                }
                ordersMap[r.order_id].items.push({
                    product_name: r.product_name,
                    quantity: r.quantity,
                    price: r.price,
                    subtotal: r.subtotal,
                });
            });

            let totalRevenue = 0,
                totalDiscount = 0,
                totalProfit = 0;

            for (const order of Object.values(ordersMap)) {
                totalRevenue += Number(order.total) || 0;
                totalDiscount += Number(order.discount) || 0;
                totalProfit += Number(order.profit) || 0;

                html += `
          <h3>Պատվեր N${order.order_id}</h3>
          <table border="1" cellspacing="0" cellpadding="5" width="100%" style="margin-bottom:15px;">
            <thead>
              <tr>
                <th>Ամսաթիվ</th>
                <th>Ընդհանուր</th>
                ${!order_id ? "<th>Զեղչ</th><th>Օգուտ</th>" : ""}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>${order.created_at}</td>
                <td>${order.total}</td>
                ${!order_id ? `<td>${order.discount}</td><td>${order.profit}</td>` : ""}
              </tr>
            </tbody>
          </table>

          <table border="1" cellspacing="0" cellpadding="4" width="100%" style="margin-bottom:15px;">
            <thead>
              <tr>
                <th>Ապրանք</th>
                <th>Քանակ</th>
                <th>Գին</th>
                <th>Ընդհանուր</th>
              </tr>
            </thead>
            <tbody>
        `;

                order.items.forEach(item => {
                    html += `
            <tr>
              <td>${item.product_name || "❌ Ջնջված Ապրանք"}</td>
              <td>${item.quantity}</td>
              <td>${item.price}</td>
              <td>${item.subtotal}</td>
            </tr>
          `;
                });

                html += `</tbody></table>`;

                if (order_id && order.hdm_fiscal) {
                    const qrImg = order.hdm_qr ? await QRCode.toDataURL(order.hdm_qr, { width: 150, margin: 1 }) : null;
                    const hdmDate = order.hdm_time ? new Date(Number(order.hdm_time)).toLocaleString("hy-AM") : order.created_at;
                    html += `
          <div style="border:1px dashed #333; padding:12px; margin-bottom:25px; font-size:13px;">
            <div style="font-weight:bold; margin-bottom:6px;">ՀԴՄ Ֆիսկալ Տվյալներ</div>
            <div>Կազմակերպություն՝ ${order.hdm_taxpayer || ""} (${order.hdm_address || ""})</div>
            <div>ՀՎՀՀ՝ ${order.hdm_tin || ""} | ԳՀ՝ ${order.hdm_crn || ""} | Գործ. N՝ ${order.hdm_sn || ""}</div>
            <div>Կտրոնի ՀՀ (ԿՀ)՝ ${order.hdm_rseq ?? ""} | Ֆիսկալ համար՝ <b>${order.hdm_fiscal}</b></div>
            <div>Ստուգիչ համար՝ ${order.hdm_verification_number || ""} | Ամսաթիվ՝ ${hdmDate}</div>
            <div>Ընդհանուր՝ <b>${order.total} ֏</b> | Մանրադրամ՝ ${Number(order.hdm_change || 0).toFixed(2)} ֏</div>
            ${qrImg ? `<div style="margin-top:8px;"><img src="${qrImg}" alt="HDM QR" width="130" height="130"/></div>` : ""}
          </div>
          `;
                }
            }

            if (!order_id) {
                html += `
          <h2 style="text-align:right; margin-top:30px;">
            Ընդհանուր Վաճառք՝ ${totalRevenue.toFixed(2)} ֏<br/>
            Ընդհանուր Զեղչ՝ ${totalDiscount.toFixed(2)} ֏<br/>
            Ընդհանուր Օգուտ՝ ${totalProfit.toFixed(2)} ֏
          </h2>
        `;
            }
        }

        // ------------------- PROFIT SUMMARY REPORT -------------------
        else if (type === "profit") {
            let query = `
        SELECT COUNT(*) AS order_count,
               COALESCE(SUM(total), 0) AS total_revenue,
               COALESCE(SUM(discount), 0) AS total_discount,
               COALESCE(SUM(profit), 0) AS total_profit
        FROM orders
        WHERE 1=1
      `;
            const params = [];
            if (start) {
                query += " AND created_at >= ?";
                params.push(start + " 00:00:00");
            }
            if (end) {
                query += " AND created_at <= ?";
                params.push(end + " 23:59:59");
            }

            const [rows] = await db.query(query, params);
            const summary = rows[0] || {};
            const orderCount = Number(summary.order_count) || 0;
            const totalRevenue = Number(summary.total_revenue) || 0;
            const totalDiscount = Number(summary.total_discount) || 0;
            const totalProfit = Number(summary.total_profit) || 0;

            html += `
          ${(start || end) ? `<p style="text-align:center; font-size:15px;">Ժամանակահատված՝ ${start || "…"} — ${end || "…"}</p>` : ""}
          <p style="text-align:center; font-size:15px;">Պատվերների քանակ՝ <b>${orderCount}</b></p>
          <h2 style="text-align:right; margin-top:30px;">
            Ընդհանուր Վաճառք՝ ${totalRevenue.toFixed(2)} ֏<br/>
            Ընդհանուր Զեղչ՝ ${totalDiscount.toFixed(2)} ֏<br/>
            Ընդհանուր Օգուտ՝ ${totalProfit.toFixed(2)} ֏
          </h2>
        `;
        }

        // ------------------- PRODUCTS REPORT -------------------
        else if (type === "products") {
          const [rows] = await db.query(`
  SELECT 
    i.id, 
    i.quantity, 
    i.wholesale, 
    i.retail, 
    p.name AS product_name
  FROM instances i
  JOIN products p ON i.product_id = p.id
  WHERE i.quantity > 0
`);

            let totalQty = 0,
                totalValue = 0;

            html += `
        <table border="1" cellspacing="0" cellpadding="5" width="100%">
          <thead>
            <tr>
              <th>Ապրանք</th>
              <th>Քանակ</th>
              <th>Ինքնարժեք</th>
              <th>Վաճառքի գին</th>
            </tr>
          </thead>
          <tbody>
      `;

            rows.forEach(r => {
                totalQty += Number(r.quantity) || 0;
                totalValue += (Number(r.quantity) || 0) * (Number(r.wholesale) || 0);
                html += `
          <tr>
            <td>${r.product_name}</td>
            <td>${r.quantity}</td>
            <td>${r.wholesale}</td>
            <td>${r.retail ?? ""}</td>
          </tr>
        `;
            });

            html += `
          </tbody>
        </table>
        <h2 style="text-align:right; margin-top:20px;">
          Ընդհանուր Քանակ՝ ${totalQty.toFixed(2)}<br/>
          Ընդհանուր Արժեք՝ ${totalValue.toFixed(2)} ֏
        </h2>
      `;
        }

        // ------------------- DEBT REPORT -------------------
        else if (type === "dept") {
            let query = `
        SELECT d.id, d.total, d.quantity, d.wholesale, d.paid, d.created_at, p.name AS product_name
        FROM dept d
        JOIN products p ON d.product_id = p.id
        WHERE 1=1
      `;
            const params = [];

            if (req.query.vendor) {
                query += " AND d.vendor_id = ?";
                params.push(req.query.vendor);
            }
            if (req.query.start) {
                query += " AND DATE(d.created_at) >= ?";
                params.push(req.query.start);
            }
            if (req.query.end) {
                query += " AND DATE(d.created_at) <= ?";
                params.push(req.query.end);
            }
          query += " ORDER BY d.created_at ASC";

            const [rows] = await db.query(query, params);
            const paymentsByDept = {};
            if (rows.length > 0) {
                const deptIds = rows.map(r => r.id);
                const [allPayments] = await db.query(
                    "SELECT * FROM dept_payments WHERE dept_id IN (?) ORDER BY created_at ASC",
                    [deptIds]
                );
                allPayments.forEach(pmt => {
                    if (!paymentsByDept[pmt.dept_id]) paymentsByDept[pmt.dept_id] = [];
                    paymentsByDept[pmt.dept_id].push(pmt);
                });
            }
            let totalDebt = 0;

            html += `
        <table border="1" cellspacing="0" cellpadding="5" width="100%">
          <thead>
            <tr>
              <th>Ապրանք</th>
              <th>Քանակ</th>
              <th>Ինքնարժեք</th>
              <th>Պարտք</th>
              <th>Ավելացվել է</th>
            </tr>
          </thead>
          <tbody>
      `;

            for (const r of rows) {
                totalDebt += Number(r.total) || 0;
                html += `
          <tr>
            <td>${r.product_name}</td>
            <td>${r.quantity}</td>
            <td>${r.wholesale}</td>
            <td>${r.total}</td>
            <td>${new Date(r.created_at).toLocaleDateString("hy-AM")}</td>
          </tr>
        `;

                const payments = paymentsByDept[r.id] || [];
                if (payments.length) {
                    html += `
            <tr>
              <td colspan="5">
                <b>Վճարումներ:</b><br/>
                ${payments
                        .map(
                            pmt =>
                                `${new Date(pmt.created_at).toLocaleString(
                                    "hy-AM"
                                )} - ${pmt.amount}`
                        )
                        .join("<br/>")}
              </td>
            </tr>
          `;
                }
            }

            html += `
          </tbody>
        </table>
        <h2 style="text-align:right; margin-top:20px;">
          Ընդհանուր Պարտք՝ ${totalDebt.toFixed(2)} ֏
        </h2>
      `;
        } else return res.status(400).json({ error: "Unknown report type" });

        // --- Generate PDF ---
        await sendPdf(res, html, `${type}-report.pdf`);
    } catch (err) {
        console.error("❌ REPORT ERROR", err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
