const express = require("express");
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer");
const multer = require("multer");

const app = express();

// ======================
// Middleware + Routes
// ======================
app.use(express.json());

// ✅ Serve UI (public folder)
app.use(express.static(path.join(__dirname, "public")));

// ✅ Open form directly on http://localhost:3000
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ✅ Static folders for uploads & invoices
app.use("/uploads", express.static(path.join(__dirname, "uploads")));
app.use("/invoices", express.static(path.join(__dirname, "invoices")));

// ======================
// Ensure folders exist
// ======================
if (!fs.existsSync("uploads")) fs.mkdirSync("uploads");
if (!fs.existsSync("invoices")) fs.mkdirSync("invoices");

// ======================
// Multer config (images)
// ======================
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, "uploads/"),
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/\s+/g, "_");
    cb(null, Date.now() + "-" + safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB
});

// ======================
// Helper: escape HTML
// ======================
function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// ======================
// Generate PDF Route
// ======================
app.post("/generate", upload.array("images"), async (req, res) => {
  try {
    // ✅ Load template.html from root
    let html = fs.readFileSync("template.html", "utf8");

    // ✅ Data JSON comes inside FormData key: "data"
    const data = JSON.parse(req.body.data);

    let rows = "";
    let subtotal = 0;
    let totalDiscount = 0;

    // ✅ Build Items Table
    data.items.forEach((item, i) => {
      const qty = Number(item.qty || 0);
      const price = Number(item.price || 0);
      const discount = Number(item.discount || 0);

      totalDiscount += discount;

      // Amount = Qty*Price - Discount
      const amount = qty * price - discount;
      subtotal += amount;

      // ✅ Image support
      let imgTag = "";
      if (req.files[i] && req.files[i].size > 0) {
        imgTag = `<img class="img" src="uploads/${req.files[i].filename}" />`;
      }

      // ✅ Row (PayPal style)
      rows += `
        <tr>
          <td class="colNo">${i + 1}</td>
          <td>
            ${imgTag}
            <b>${escapeHtml(item.name || "")}</b>
            <div class="muted">${escapeHtml(item.desc || "")}</div>
          </td>
          <td class="colQty">${qty} x</td>
          <td class="colPrice">₹${price.toFixed(2)}</td>
          <td class="colDisc">₹${discount.toFixed(2)}</td>
          <td class="colAmt">₹${amount.toFixed(2)}</td>
        </tr>
      `;
    });

    // ✅ Tax calculation
    const taxPercent = Number(data.tax || 0);
    const taxAmount = (subtotal * taxPercent) / 100;
    const total = subtotal + taxAmount;

    const taxLabel = `Tax (${taxPercent}%)`;

    // ======================
    // ✅ PLACEHOLDER REPLACE FIX (IMPORTANT)
    // replaceAll ensures ALL occurrences get replaced
    // ======================
    html = html
      .replaceAll("{{status}}", escapeHtml(data.status || "UNPAID"))
      .replaceAll("{{billTo}}", escapeHtml(data.billTo || ""))
      .replaceAll("{{invoiceNo}}", escapeHtml(data.invoiceNo || "0001"))
      .replaceAll("{{invoiceDate}}", escapeHtml(data.invoiceDate || ""))
      .replaceAll("{{reference}}", escapeHtml(data.reference || ""))
      .replaceAll("{{subject}}", escapeHtml(data.subject || ""))
      .replaceAll("{{dueDate}}", escapeHtml(data.dueDate || ""))
      .replaceAll("{{rows}}", rows)
      .replaceAll("{{subtotal}}", subtotal.toFixed(2))
      .replaceAll("{{discount}}", totalDiscount.toFixed(2))
      .replaceAll("{{taxLabel}}", escapeHtml(taxLabel))
      .replaceAll("{{tax}}", taxAmount.toFixed(2))
      .replaceAll("{{total}}", total.toFixed(2))
      .replaceAll("{{notes}}", escapeHtml(data.notes || ""))
      .replaceAll("{{terms}}", escapeHtml(data.terms || ""));

    // ======================
    // Puppeteer Launch (Windows safe)
    // ======================
    const browser = await puppeteer.launch({
      headless: "new",
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--font-render-hinting=none"
      ]
    });

    const page = await browser.newPage();

    await page.setContent(html, {
      waitUntil: "networkidle0"
    });

    // ✅ Save PDF
    const fileName = `Invoice-${data.invoiceNo || Date.now()}.pdf`;
    const filePath = path.join("invoices", fileName);

    await page.pdf({
      path: filePath,
      format: "A4",
      printBackground: true,
      margin: {
        top: "20mm",
        right: "15mm",
        bottom: "20mm",
        left: "15mm"
      }
    });

    await browser.close();

    // ✅ Response
    res.json({
      success: true,
      file: filePath,
      open: `/invoices/${fileName}`
    });

  } catch (err) {
    console.error("PDF GENERATION ERROR:", err);
    res.status(500).json({
      success: false,
      error: err.message
    });
  }
});

// ======================
// Start Server
// ======================
app.listen(3000, () => {
  console.log("✅ Server running at http://localhost:3000");
});
