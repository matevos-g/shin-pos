console.log(">>> server.js started");
const express = require("express");
const app = express();
const PORT = 3000;
app.set("view engine", "ejs");
app.use(express.json());
app.use("/static", express.static("static"));



// FRONTEND ENDPOINTS
app.get("/", (req, res) => {
    res.render("index");
});
app.get("/sale", (req, res) => {
    res.render("sale", { pageTitle: "Վաճառք" });
});
app.get("/instances", (req, res) => {
    res.render("instances", { pageTitle: "Խմբաքանակ" });
});
app.get("/products", (req, res) => {
    res.render("products", { pageTitle: "Ապրանքներ" });
});
app.get("/vendors", (req, res) => {
    res.render("vendors", { pageTitle: "Ներմուծողներ" });
});
app.get("/dept", (req, res) => {
    res.render("dept", { pageTitle: "Հաշիվներ" });
});
app.get("/report", (req, res) => {
    res.render("report", { pageTitle: "Զեկուցագրեր" });
});
app.get("/hdm", (req, res) => {
    res.render("hdm", { pageTitle: "ՀԴՄ Սարք" });
});
app.get("/history", (req, res) => {
    res.render("history", { pageTitle: "Գնումների Պատմություն" });
});



// API ENDPOINTS
app.use("/v1/products", require("./routes/products"));
app.use("/v1/vendors", require("./routes/vendors"));
app.use("/v1/instances", require("./routes/instances"));
app.use("/v1/order", require("./routes/order"));
app.use("/v1/dept", require("./routes/dept"));
app.use("/v1/report", require("./routes/report"));
app.use("/v1/hdm", require("./routes/hdm"));



// START SERVER
app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
