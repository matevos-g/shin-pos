const http = require("http");
const fs = require("fs");
const path = require("path");
const QRCode = require("qrcode");

const LOGO_SVG_PATH = path.join(__dirname, "..", "..", "static", "image", "logo.svg");

function renderHtml() {
    return `<!doctype html>
<html lang="hy">
<head>
  <meta charset="utf-8">
  <title>ՀԴՄ Սիմուլյատոր (Live Terminal)</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 16px; background: #0f172a; color: #f1f5f9; }
    .topbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
    .topbar h1 { margin: 0; font-size: 19px; display: flex; align-items: center; gap: 10px; }
    .live-dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; display: inline-block; box-shadow: 0 0 8px #22c55e; }
    .grid { display: grid; grid-template-columns: 340px 380px 1fr; gap: 16px; align-items: start; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 14px; }
    .card h2 { margin: 0 0 10px; font-size: 14px; color: #93c5fd; text-transform: uppercase; letter-spacing: 0.4px; }
    .btn { background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 12px; margin: 3px 3px 3px 0; }
    .btn.danger { background: #dc2626; }
    .btn.secondary { background: #475569; }
    .meta { font-size: 12px; color: #cbd5e1; line-height: 1.7; }
    .terminal-screen { background: #020617; border: 2px solid #38bdf8; border-radius: 8px; padding: 12px; margin: 10px 0; font-family: monospace; }
    .terminal-title { color: #38bdf8; font-size: 11px; margin-bottom: 6px; }
    .terminal-amount { font-size: 20px; font-weight: bold; color: #4ade80; }
    .thermal-paper {
      background: #ffffff; color: #111827; font-family: "Courier New", Courier, monospace;
      font-size: 12px; padding: 14px 12px; border-radius: 4px; margin-bottom: 14px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4); border-top: 4px dashed #94a3b8; border-bottom: 4px dashed #94a3b8;
    }
    .thermal-logo { text-align: center; margin-bottom: 8px; }
    .thermal-logo img { max-width: 130px; height: auto; }
    .thermal-center { text-align: center; }
    .thermal-hr { border: 0; border-top: 1px dashed #64748b; margin: 7px 0; }
    .thermal-row { display: flex; justify-content: space-between; gap: 8px; }
    .thermal-qr { text-align: center; margin-top: 8px; }
    .log-item { font-family: monospace; font-size: 11px; border-bottom: 1px solid #334155; padding: 6px 0; }
    .ok { color: #34d399; }
    .err { color: #f87171; }
    label { display: block; font-size: 12px; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="topbar">
    <h1><span class="live-dot" id="liveDot"></span> ՀԴՄ Սիմուլյատոր (Live Visual Terminal — :3001)</h1>
    <div style="font-size:12px; color:#94a3b8;" id="sseStatus">Միանում է...</div>
  </div>

  <div class="grid">
    <!-- Left: Device & Card Terminal -->
    <div class="card">
      <h2>Սարքի Վիճակ & Տերմինալ</h2>
      <div id="deviceMeta" class="meta">Բեռնվում է...</div>

      <div class="terminal-screen" id="cardTerminalBox">
        <div class="terminal-title">POS ՔԱՐՏԱՅԻՆ ՏԵՐՄԻՆԱԼ</div>
        <div class="meta" style="color:#94a3b8;">Սպասում է քարտային գործարքի...</div>
      </div>

      <hr style="border-color:#334155; margin:12px 0;">
      <h2>Սխալների Փորձարկում (Faults)</h2>
      <div>
        <button class="btn" onclick="setFault({ forceErrorCode: 145 })">Paper Out (145)</button>
        <button class="btn" onclick="setFault({ forceErrorCode: 155 })">Sync Req (155)</button>
        <button class="btn" onclick="setFault({ forceErrorCode: 164 })">Card Fail (164)</button>
        <button class="btn" onclick="setFault({ forceErrorCode: 183 })">Bad ADG (183)</button>
        <button class="btn" onclick="setFault({ latencyMs: 400 })">Slow Sim (400ms)</button>
        <button class="btn secondary" onclick="setFault({ forceErrorCode: null, forceDisconnect: false, latencyMs: 0 })">Clear Faults</button>
        <button class="btn danger" onclick="resetState()">Reset Device</button>
      </div>
      <label>
        <input type="checkbox" id="strictAdg" onchange="setFault({ strictAdgCheck: this.checked })">
        Ստուգել ԱՏԳԱԱ կոդերը (strictAdgCheck)
      </label>
    </div>

    <!-- Middle: Live Visual Thermal Receipt Paper -->
    <div class="card">
      <h2>Վիրտուալ ՀԴՄ Կտրոն (Thermal Tape)</h2>
      <div id="tapeList" style="max-height: 78vh; overflow-y: auto; padding-right: 4px;"></div>
    </div>

    <!-- Right: Protocol Log -->
    <div class="card">
      <h2>Պրոտոկոլի Լոգ (Live TCP)</h2>
      <div id="logList" style="max-height: 78vh; overflow-y: auto;"></div>
    </div>
  </div>

  <script>
    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }

    function renderTapeItem(t) {
      if (t.kind === 'SALE') {
        const itemsHtml = (t.items || []).map(it =>
          '<div>' +
            '<div><b>' + esc(it.productName) + '</b> <span style="color:#475569;">(ԱՏԳ: ' + esc(it.adgCode) + ')</span></div>' +
            '<div class="thermal-row">' +
              '<span>' + it.qty + ' ' + esc(it.unit) + ' x ' + Number(it.price).toFixed(2) + '</span>' +
              '<span>' + Number(it.lineTotal).toFixed(2) + ' ֏</span>' +
            '</div>' +
          '</div>'
        ).join('');

        return '<div class="thermal-paper">' +
          '<div class="thermal-logo"><img src="/logo.svg" alt="Logo"></div>' +
          '<div class="thermal-center"><b>' + esc(t.taxpayer) + '</b></div>' +
          '<div class="thermal-center">' + esc(t.address) + '</div>' +
          '<div class="thermal-center">ՀՎՀՀ՝ ' + esc(t.tin) + ' | ԳՀ՝ ' + esc(t.crn) + '</div>' +
          '<div class="thermal-center">Գործ. N՝ ' + esc(t.sn) + '</div>' +
          '<hr class="thermal-hr">' +
          itemsHtml +
          '<hr class="thermal-hr">' +
          '<div class="thermal-row"><b>ԸՆԴԱՄԵՆԸ</b><b>' + Number(t.total).toFixed(2) + ' ֏</b></div>' +
          (t.paidCash > 0 ? '<div class="thermal-row"><span>Կանխիկ</span><span>' + Number(t.paidCash).toFixed(2) + ' ֏</span></div>' : '') +
          (t.paidCard > 0 ? '<div class="thermal-row"><span>Անկանխիկ' + (t.terminalCardInitiated ? ' (Տերմինալ)' : '') + '</span><span>' + Number(t.paidCard).toFixed(2) + ' ֏</span></div>' : '') +
          '<div class="thermal-row"><span>Մանրադրամ</span><span>' + Number(t.change || 0).toFixed(2) + ' ֏</span></div>' +
          '<hr class="thermal-hr">' +
          '<div class="thermal-row"><span>ԿՀ (rseq)՝ <b>' + t.rseq + '</b></span><span>Ֆիսկալ՝ <b>' + esc(t.fiscal) + '</b></span></div>' +
          '<div class="thermal-center" style="font-size:11px; margin-top:4px;">Ստուգիչ՝ ' + esc(t.verificationNumber) + '</div>' +
          '<div class="thermal-center" style="font-size:10px; color:#475569;">' + new Date(t.time || t.timestamp).toLocaleString('hy-AM') + '</div>' +
          (t.qr ? '<div class="thermal-qr"><img src="/api/qr?text=' + encodeURIComponent(t.qr) + '" width="110" height="110" alt="QR"></div>' : '') +
        '</div>';
      }

      if (t.kind === 'RETURN') {
        return '<div class="thermal-paper" style="border-top-color:#ef4444; border-bottom-color:#ef4444;">' +
          '<div class="thermal-logo"><img src="/logo.svg" alt="Logo"></div>' +
          '<div class="thermal-center"><b>ՎԵՐԱԴԱՐՁԻ ԿՏՐՈՆ</b></div>' +
          '<div class="thermal-center">' + esc(t.taxpayer || '') + ' | ԳՀ՝ ' + esc(t.crn) + '</div>' +
          '<hr class="thermal-hr">' +
          '<div class="thermal-row"><span>Սկզբնական ԿՀ՝</span><span>' + t.originalRseq + '</span></div>' +
          '<div class="thermal-row"><b>Վերադարձ՝</b><b>' + Number(t.total).toFixed(2) + ' ֏</b></div>' +
          '<div class="thermal-row"><span>ԿՀ՝ ' + t.rseq + '</span><span>Ֆիսկալ՝ ' + esc(t.fiscal) + '</span></div>' +
        '</div>';
      }

      return '<div class="thermal-paper">' +
        '<div class="thermal-center"><b>' + esc(t.kind) + '</b></div>' +
        '<pre style="margin:6px 0 0; font-size:11px; white-space:pre-wrap;">' + esc(JSON.stringify(t, null, 2)) + '</pre>' +
      '</div>';
    }

    function renderState(data) {
      document.getElementById('strictAdg').checked = Boolean(data.faults.strictAdgCheck);
      document.getElementById('deviceMeta').innerHTML =
        'CRN: <b>' + esc(data.device.crn) + '</b> | SN: <b>' + esc(data.device.sn) + '</b><br>' +
        'Սեսիա: <b>' + (data.session.active ? 'ԱԿՏԻՎ (Cashier ' + data.session.cashierId + ', seq=' + data.session.lastSeq + ')' : 'ՓԱԿ') + '</b><br>' +
        'Կտրոններ: <b>' + data.receipts.length + '</b> | Վերադարձներ: <b>' + data.returns.length + '</b><br>' +
        'Դրամարկղ: <b>' + Number(data.cashDrawerBalance || 0).toFixed(2) + ' ֏</b><br>' +
        'Forced Error: <b class="' + (data.faults.forceErrorCode ? 'err' : 'ok') + '">' + (data.faults.forceErrorCode || 'None') + '</b>';

      const termBox = document.getElementById('cardTerminalBox');
      if (data.lastCardTerminalEvent) {
        const ev = data.lastCardTerminalEvent;
        termBox.innerHTML =
          '<div class="terminal-title">POS ՔԱՐՏԱՅԻՆ ՏԵՐՄԻՆԱԼ — ' + esc(ev.status) + '</div>' +
          '<div class="terminal-amount">' + Number(ev.amount).toFixed(2) + ' ֏</div>' +
          '<div class="meta">' + esc(ev.paymentSystemName) + ' (Code ' + ev.paymentSystem + ')<br>' +
          'ԿՀ՝ ' + ev.rseq + ' | ' + new Date(ev.time).toLocaleTimeString('hy-AM') + '</div>';
      } else {
        termBox.innerHTML = '<div class="terminal-title">POS ՔԱՐՏԱՅԻՆ ՏԵՐՄԻՆԱԼ</div><div class="meta" style="color:#94a3b8;">Սպասում է քարտային գործարքի...</div>';
      }

      document.getElementById('tapeList').innerHTML =
        (data.tape || []).map(renderTapeItem).join('') || '<div class="meta">Դատարկ է</div>';

      document.getElementById('logList').innerHTML = (data.protocolLogs || []).slice(0, 50).map(l =>
        '<div class="log-item"><span class="' + (l.statusCode === 200 ? 'ok' : 'err') + '">[' + l.statusCode + ']</span> ' +
        'op=' + l.opCode + ' seq=' + (l.seq ?? '-') + ' ' +
        (l.requestSummary ? esc(JSON.stringify(l.requestSummary)) : '') + '</div>'
      ).join('') || '<div class="meta">Դատարկ է</div>';
    }

    async function refresh() {
      const res = await fetch('/api/state');
      renderState(await res.json());
    }

    async function setFault(patch) {
      await fetch('/api/faults', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
    }

    async function resetState() {
      await fetch('/api/reset', { method: 'POST' });
    }

    // Live SSE connection
    const es = new EventSource('/api/events');
    es.onopen = () => {
      document.getElementById('sseStatus').textContent = 'LIVE (SSE միացված է)';
    };
    es.onmessage = (evt) => {
      try { renderState(JSON.parse(evt.data)); } catch {}
    };
    es.onerror = () => {
      document.getElementById('sseStatus').textContent = 'Վերամիանում է...';
    };
    refresh();
  </script>
</body>
</html>`;
}

function createInspectorServer(simState) {
    const sseClients = new Set();

    const broadcast = data => {
        const payload = `data: ${JSON.stringify(data)}\n\n`;
        for (const res of sseClients) {
            try {
                res.write(payload);
            } catch {
                sseClients.delete(res);
            }
        }
    };

    simState.on("change", broadcast);

    const server = http.createServer((req, res) => {
        const urlObj = new URL(req.url, "http://127.0.0.1");

        if (req.method === "GET" && urlObj.pathname === "/") {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end(renderHtml());
            return;
        }

        if (req.method === "GET" && urlObj.pathname === "/logo.svg") {
            if (fs.existsSync(LOGO_SVG_PATH)) {
                res.writeHead(200, { "Content-Type": "image/svg+xml" });
                fs.createReadStream(LOGO_SVG_PATH).pipe(res);
            } else {
                res.writeHead(404);
                res.end();
            }
            return;
        }

        if (req.method === "GET" && urlObj.pathname === "/api/qr") {
            const text = urlObj.searchParams.get("text") || "";
            if (!text) {
                res.writeHead(400);
                return res.end("Missing text");
            }
            QRCode.toBuffer(text, { width: 140, margin: 1 }, (err, buf) => {
                if (err) {
                    res.writeHead(500);
                    return res.end(err.message);
                }
                res.writeHead(200, { "Content-Type": "image/png" });
                res.end(buf);
            });
            return;
        }

        if (req.method === "GET" && urlObj.pathname === "/api/events") {
            res.writeHead(200, {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                Connection: "keep-alive",
            });
            res.write(`data: ${JSON.stringify(simState.data)}\n\n`);
            sseClients.add(res);
            req.on("close", () => sseClients.delete(res));
            return;
        }

        if (req.method === "GET" && urlObj.pathname === "/api/state") {
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify(simState.data));
            return;
        }

        if (req.method === "POST" && urlObj.pathname === "/api/faults") {
            let body = "";
            req.on("data", chunk => (body += chunk));
            req.on("end", () => {
                try {
                    const patch = JSON.parse(body || "{}");
                    simState.data.faults = { ...simState.data.faults, ...patch };
                    simState.save();
                    res.writeHead(200, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({ ok: true, faults: simState.data.faults }));
                } catch (err) {
                    res.writeHead(400, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({ error: err.message }));
                }
            });
            return;
        }

        if (req.method === "POST" && urlObj.pathname === "/api/reset") {
            simState.reset();
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        res.writeHead(404);
        res.end("Not Found");
    });

    server.on("close", () => {
        simState.off("change", broadcast);
        for (const res of sseClients) {
            try { res.end(); } catch {}
        }
        sseClients.clear();
    });

    return server;
}

module.exports = { createInspectorServer };
