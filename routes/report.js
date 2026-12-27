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


        // --- Inline SVG Logo (centered) ---
        // --- Inline SVG Logo (centered, smaller) ---
        const logoHTML = `
  <div style="text-align:center; margin-bottom:5px;">
    <svg width="180" height="94" viewBox="0 0 307 161" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M108.942 0L38 95H70.6948C70.6948 95 91.0519 59.2208 108.942 59.2208C124.364 59.2208 120.662 64.7727 120.662 64.7727L145.338 48.7338L108.942 0Z" fill="#D6B78F"/>
      <path d="M150.89 0L79.9481 95H112.643C112.643 95 133 59.2208 150.89 59.2208C166.312 59.2208 186.669 95 186.669 95H223.682L150.89 0Z" fill="#DC5D16"/>
      <path d="M197.773 0L126.831 95H159.526C159.526 95 179.883 59.2208 197.773 59.2208C213.195 59.2208 233.552 95 233.552 95H270.565L197.773 0Z" fill="#A9182F"/>
      <rect y="103" width="307" height="58" rx="13" fill="black"/>
      <path d="M271.346 121C274.706 121 278.13 122.472 279.634 125L276.466 127.72C274.866 125.896 273.266 125.384 271.346 125.384C269.042 125.384 267.698 126.088 267.698 127.368C267.698 131.4 281.01 128.904 281.01 137.32C281.01 141.224 276.562 144.36 271.026 144.36C266.866 144.36 263.314 143.144 261.298 140.232L264.338 136.904C266.034 139.112 268.594 139.848 270.898 139.848C273.778 139.848 275.506 138.92 275.506 137.32C275.506 132.744 262.514 136.104 262.514 127.368C262.514 124.168 265.618 121 271.346 121Z" fill="white"/>
      <path d="M249.836 121C254.892 121 260.204 123.496 260.204 131.4V132.424H254.86V131.496C254.86 127.464 253.26 125.448 249.836 125.448C246.38 125.448 244.812 127.368 244.812 130.824V143.976H239.308V130.632C239.308 123.304 244.62 121 249.836 121Z" fill="white"/>
      <path d="M224.176 121C229.392 121 234.704 123.304 234.704 130.632V143.976H229.2V130.824C229.2 127.368 227.632 125.448 224.176 125.448C220.752 125.448 219.152 127.464 219.152 131.496V143.976H213.808V131.4C213.808 123.496 219.12 121 224.176 121Z" fill="white"/>
      <path d="M201.436 121.896V129.928C206.556 130.216 211.068 131.656 211.068 136.904C211.068 142.6 205.468 144.36 198.876 144.36C192.956 144.36 188.668 142.664 186.108 140.072L188.956 136.456C190.812 138.312 193.34 139.368 196.092 139.816V133.896C190.908 133.512 187.58 131.752 187.58 127.08C187.58 122.408 191.964 121 195.932 121C198.332 121 200.476 121.544 201.436 121.896ZM205.692 137.064C205.692 135.048 204.028 134.312 201.436 134.088V139.976C203.772 139.752 205.692 139.112 205.692 137.064ZM192.668 127.08C192.668 128.808 193.916 129.512 196.092 129.736V124.776H195.644C193.98 124.776 192.668 125.416 192.668 127.08Z" fill="white"/>
      <path d="M186.451 125.608H181.235V133.992C181.235 141.896 175.923 144.392 170.867 144.392C165.651 144.392 160.339 142.088 160.339 134.76V121.352H165.843V134.568C165.843 138.024 167.411 139.944 170.867 139.944C174.291 139.944 175.891 137.928 175.891 133.896V121.352H186.451V125.608Z" fill="white"/>
      <path d="M145.394 121C150.61 121 155.922 123.304 155.922 130.632V143.976H150.418V130.824C150.418 127.368 148.85 125.448 145.394 125.448C141.97 125.448 140.37 127.464 140.37 131.496V143.976H135.026V131.4C135.026 123.496 140.338 121 145.394 121Z" fill="white"/>
      <path d="M119.692 138.856C114.38 138.856 110.252 136.968 110.252 130.856V121.352H115.468V129.8C115.468 133.352 117.484 134.536 120.46 134.536C122.316 134.536 124.236 134.024 125.452 133.064V126.536H130.956V143.976H125.452V137.192C123.756 138.28 121.708 138.856 119.692 138.856Z" fill="white"/>
      <path d="M90.7465 144.392C85.5305 144.392 80.2185 142.088 80.2185 134.76V125.608H75.6745V121.352H85.7225V134.568C85.7225 138.024 87.2905 139.944 90.7465 139.944C93.7225 139.944 95.7065 138.44 95.7065 135.336V133.8H100.922V136.392C100.922 142.504 95.2585 144.392 90.7465 144.392Z" fill="white"/>
      <path d="M60.5378 121.352V128.616C62.5538 127.016 64.9538 126.12 67.3218 126.12C72.8258 126.12 75.9938 128.68 75.9938 135.496V139.656H70.4898V135.688C70.4898 132.232 68.9218 130.568 65.4658 130.568C64.0258 130.568 62.0738 130.952 60.5378 132.328V143.976H55.0338V121.352H60.5378Z" fill="white"/>
      <path d="M50.64 128.968L42.704 127.464C39.28 127.784 35.408 129.768 35.408 134.536C35.408 138.12 37.776 139.88 40.464 139.88C43.888 139.88 45.776 137.832 46.288 134.728L51.216 135.848C50.544 142.216 45.52 144.328 40.464 144.328C36.048 144.328 30 142.632 30 134.536C30 130.12 32.72 127.624 36.496 126.28L31.376 125.288L32.08 121L51.216 124.904L50.64 128.968Z" fill="white"/>
    </svg>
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
