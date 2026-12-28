"use strict";

const element = id => document.getElementById(id);
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const formatMoney = paise => money.format(paise / 100);
const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const dateLabel = date => dateFormat.format(new Date(date + "T00:00:00"));
const editor = element("editor");
const preview = element("preview");
const form = element("invoice-form");
const items = element("items");
const saveButton = element("save");
let invoices = [];
let draftId;
let loaded = false;
let refreshing = false;

function shopDate() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return [values.year, values.month, values.day].join("-");
}

function node(tag, value, className) {
  const result = document.createElement(tag);
  if (value !== undefined) result.textContent = value;
  if (className) result.className = className;
  return result;
}

async function request(path, data) {
  const options = { cache: "no-store", signal: AbortSignal.timeout(8000) };
  if (data !== undefined) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json", "X-Shop-Request": "1" };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request could not be completed.");
  return result;
}

function syncLabel(invoice) {
  if (!invoice.pending) return "Synced";
  return element("connection").textContent === "Local only" ? "Local" : "Queued";
}

function renderRegister() {
  if (!loaded) return;
  const query = element("search").value.trim().toLowerCase();
  const rows = invoices.filter(invoice => [
    invoice.number, invoice.customer, ...invoice.items.map(line => line.serial)
  ].some(value => value.toLowerCase().includes(query)));
  const register = element("register");
  register.replaceChildren();
  for (const invoice of rows) {
    const row = node("tr");
    const title = node("td");
    const button = node("button", invoice.number, "invoice-link");
    button.type = "button";
    button.addEventListener("click", () => showInvoice(invoice));
    title.append(button);
    const payment = node("td");
    payment.append(node("span", invoice.payment, invoice.payment === "Paid" ? "status" : "status waiting"));
    const sync = node("td");
    sync.append(node("span", syncLabel(invoice), invoice.pending ? "status waiting" : "status"));
    row.append(title, node("td", invoice.customer), node("td", dateLabel(invoice.date)), payment,
      sync, node("td", formatMoney(invoice.total), "numeric"));
    register.append(row);
  }
  const empty = element("empty");
  empty.hidden = rows.length > 0;
  empty.textContent = query ? "No invoices match your search." : "Your saved invoices will appear here.";
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const data = await request("/api/invoices");
    const date = shopDate();
    element("today").textContent = dateLabel(date);
    invoices = data.invoices;
    loaded = true;
    element("connection").textContent = data.status;
    const today = invoices.filter(invoice => invoice.date === date);
    const total = records => records.reduce((sum, invoice) => sum + invoice.total, 0);
    element("sales").textContent = formatMoney(total(today));
    element("bill-count").textContent = today.length + (today.length === 1 ? " invoice" : " invoices");
    element("outstanding").textContent = formatMoney(total(invoices.filter(invoice => invoice.payment === "Unpaid")));
    element("pending").textContent = invoices.filter(invoice => invoice.pending).length;
    element("last-sync").textContent = data.lastSynced
      ? "Last sync " + new Date(data.lastSynced).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : data.status === "Local only" ? "Cloud sync is unconfigured" : data.status;
    if (!element("register").contains(document.activeElement)) renderRegister();
  } catch {
    element("connection").textContent = "Workspace unavailable";
  } finally {
    refreshing = false;
  }
}

function lineFields() {
  return Array.from(items.querySelectorAll("fieldset"), line => ({
    description: line.querySelector('[name="description"]').value,
    serial: line.querySelector('[name="serial"]').value,
    quantity: Number(line.querySelector('[name="quantity"]').value),
    price: Math.round(Number(line.querySelector('[name="price"]').value) * 100),
    tax: Math.round(Number(line.querySelector('[name="tax"]').value) * 100)
  }));
}

function updateTotal() {
  const total = lineFields().reduce((sum, line) => {
    const amount = line.quantity * line.price;
    return sum + amount + Math.floor((amount * line.tax + 5000) / 10000);
  }, 0);
  element("total").textContent = formatMoney(total);
}

function updateLineButtons() {
  items.querySelectorAll(".remove").forEach(button => { button.disabled = items.children.length < 2; });
  element("add-item").disabled = items.children.length >= 50;
}

function addLine(focus = false) {
  const line = element("line-template").content.firstElementChild.cloneNode(true);
  line.querySelector(".remove").addEventListener("click", () => {
    line.remove();
    updateTotal();
    updateLineButtons();
  });
  items.append(line);
  updateLineButtons();
  if (focus) line.querySelector("input").focus();
}

function showInvoice(invoice) {
  const article = node("article", undefined, "invoice-document");
  article.append(node("h2", "Gnapika Computer Shopee"), node("p", "Invoice " + invoice.number),
    node("p", dateLabel(invoice.date)), node("p", "Customer: " + invoice.customer),
    node("p", "Payment: " + invoice.payment));
  const wrapper = node("div", undefined, "table-scroll");
  const table = node("table");
  const head = table.createTHead().insertRow();
  ["Item", "Qty", "Unit price", "Tax"].forEach(title => head.append(node("th", title)));
  const body = table.createTBody();
  for (const line of invoice.items) {
    const row = body.insertRow();
    row.append(node("td", line.serial ? line.description + " · SN " + line.serial : line.description),
      node("td", line.quantity), node("td", formatMoney(line.price)), node("td", line.tax / 100 + "%"));
  }
  wrapper.append(table);
  article.append(wrapper);
  const totals = node("div", undefined, "totals");
  totals.append(node("p", "Subtotal " + formatMoney(invoice.subtotal)),
    node("p", "Tax " + formatMoney(invoice.tax)), node("strong", "Total " + formatMoney(invoice.total)));
  article.append(totals);
  element("preview-content").replaceChildren(article);
  element("print-sheet").replaceChildren(article.cloneNode(true));
  preview.showModal();
}

element("new-invoice").addEventListener("click", () => {
  if (!draftId) draftId = crypto.randomUUID();
  if (!items.children.length) {
    form.elements.date.value = shopDate();
    addLine();
    updateTotal();
  }
  editor.showModal();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (saveButton.disabled) return;
  saveButton.disabled = true;
  element("close-editor").disabled = true;
  element("form-error").hidden = true;
  const invoice = {
    id: draftId, date: form.elements.date.value, customer: form.elements.customer.value,
    payment: form.elements.payment.value, items: lineFields()
  };
  try {
    const saved = await request("/api/invoices", invoice);
    draftId = undefined;
    form.reset();
    items.replaceChildren();
    editor.close();
    showInvoice(saved);
    void refresh();
  } catch (error) {
    element("form-error").textContent = error.message;
    element("form-error").hidden = false;
  } finally {
    saveButton.disabled = false;
    element("close-editor").disabled = false;
  }
});

element("close-editor").addEventListener("click", () => editor.close());
editor.addEventListener("cancel", event => { if (saveButton.disabled) event.preventDefault(); });
element("close-preview").addEventListener("click", () => preview.close());
element("add-item").addEventListener("click", () => addLine(true));
element("search").addEventListener("input", renderRegister);
element("register").addEventListener("focusout", event => {
  if (!element("register").contains(event.relatedTarget)) renderRegister();
});
items.addEventListener("input", updateTotal);
element("print").addEventListener("click", () => window.print());
window.addEventListener("online", () => {
  if (["localhost", "127.0.0.1"].includes(location.hostname)) {
    void request("/api/sync/wake", {}).catch(() => {});
  }
  void refresh();
});

void refresh();
setInterval(refresh, 5000);
