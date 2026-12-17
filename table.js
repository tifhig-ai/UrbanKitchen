const params = new URLSearchParams(location.search);
const tableNumber = (params.get("t") || sessionStorage.getItem("uk-table") || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 8);
const referral = (params.get("ref") || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24);
if (tableNumber) sessionStorage.setItem("uk-table", tableNumber);
if (referral) sessionStorage.setItem("uk-ref", referral);

const GOOGLE_REVIEW = "https://www.google.com/search?q=Urban+Kitchen+Brunch+House+Pleasant+Grove+Google+review";

function readGuest() {
  try { return JSON.parse(sessionStorage.getItem("uk-guest") || "null"); }
  catch { return null; }
}

function saveGuest(guest) {
  sessionStorage.setItem("uk-guest", JSON.stringify(guest));
}

function readList() {
  try { return JSON.parse(localStorage.getItem("uk-dish-list") || "[]"); }
  catch { return []; }
}

function saveList(items) {
  localStorage.setItem("uk-dish-list", JSON.stringify(items));
}

async function loadOffers() {
  try {
    const response = await fetch("/api/table/config");
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

function applyOffers(offers) {
  if (!offers) return;
  document.querySelectorAll("[data-offer]").forEach((node) => {
    const value = offers[node.dataset.offer];
    if (value != null && value !== "") node.textContent = value;
  });
  document.querySelectorAll("[data-google-review]").forEach((node) => {
    if (offers.googleReviewUrl) node.href = offers.googleReviewUrl;
  });
}

function pageQuery() {
  const guest = readGuest();
  const search = new URLSearchParams();
  if (tableNumber) search.set("t", tableNumber);
  if (guest?.rewardCode) search.set("code", guest.rewardCode);
  const text = search.toString();
  return text ? `?${text}` : "";
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "That did not save.");
  return data;
}

function landing() {
  const block = document.querySelector("[data-signup]");
  const form = block?.querySelector("form");
  const success = document.querySelector("[data-success]");
  const error = document.querySelector("[data-error]");
  const tableLine = document.querySelector("[data-table-line]");
  const tableLabel = document.querySelector("[data-offer-table]");
  if (tableNumber && tableLine) {
    tableLine.hidden = false;
    if (tableLabel) tableLabel.textContent = tableNumber;
  }
  const existing = readGuest();
  if (existing?.rewardCode && success && block) showCode(existing);

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      const result = await postJson("/api/table/signup", {
        ...data,
        smsConsent: form.smsConsent.checked,
        table: tableNumber,
        referral: sessionStorage.getItem("uk-ref") || "",
      });
      saveGuest(result.guest);
      showCode({ ...result.guest, sms: result.sms });
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message;
    }
  });

  function showCode(guest) {
    block.hidden = true;
    success.hidden = false;
    success.querySelector("[data-code]").textContent = guest.rewardCode;
    const when = new Date(guest.expiresAt);
    success.querySelector("[data-expiry]").textContent = Number.isNaN(when.getTime())
      ? "Good for 14 days."
      : `Good through ${when.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/Denver" })}.`;
    const sms = success.querySelector("[data-sms]");
    if (guest.sms === "opted-out") sms.textContent = "This number is opted out of texts. Your code is on this page. Text START to opt back in.";
    else if (guest.sms === "sent") sms.textContent = "We texted the code to you as well.";
    else if (guest.sms === "dry-run") sms.textContent = "Texts are not switched on yet, so keep this code on your phone.";
    else sms.textContent = "We did not text you. Keep this code. You can opt in later from the same form.";
    success.querySelector("[data-chat]").href = `/table/chat${pageQuery()}`;
    success.querySelector("[data-feedback]").href = `/table/feedback${pageQuery()}`;
  }
}

function chat() {
  const log = document.querySelector("[data-log]");
  const form = document.querySelector("[data-chat-form]");
  const suggestions = document.querySelector("[data-suggestions]");
  const list = document.querySelector("[data-list]");
  const history = [];

  function bubble(text, mine) {
    const node = document.createElement("p");
    node.className = mine ? "bubble mine" : "bubble";
    node.textContent = text;
    log.append(node);
    log.scrollTop = log.scrollHeight;
  }

  function renderList() {
    list.replaceChildren();
    const items = readList();
    if (!items.length) {
      const empty = document.createElement("li");
      empty.textContent = "Nothing saved yet.";
      list.append(empty);
      return;
    }
    items.forEach((item, index) => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = item.price ? `${item.name} · $${item.price}` : item.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "text-link";
      remove.textContent = "Remove";
      remove.addEventListener("click", () => {
        const next = readList();
        next.splice(index, 1);
        saveList(next);
        renderList();
      });
      row.append(name, remove);
      list.append(row);
    });
  }

  function renderSuggestions(items) {
    suggestions.replaceChildren();
    (items || []).forEach((item) => {
      const row = document.createElement("li");
      row.className = "suggestion";
      const name = document.createElement("span");
      const extra = item.note ? ` · ${item.note}` : "";
      name.textContent = `${item.name}${item.price != null ? ` · $${item.price}` : ""}${extra}`;
      const add = document.createElement("button");
      add.type = "button";
      add.textContent = "Add to my list";
      add.addEventListener("click", () => {
        const next = readList();
        if (!next.some((saved) => saved.name === item.name)) next.push({ name: item.name, price: item.price });
        saveList(next);
        renderList();
      });
      row.append(name, add);
      suggestions.append(row);
    });
  }

  bubble("Ask me about today's menu. I can point you to dishes, and you can add them to a list to show your server. I don't take orders.", false);
  renderList();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = form.message;
    const message = input.value.trim();
    if (!message) return;
    input.value = "";
    bubble(message, true);
    history.push({ role: "user", content: message });
    try {
      const data = await postJson("/api/table/chat", { message, history });
      bubble(data.reply, false);
      history.push({ role: "assistant", content: data.reply });
      renderSuggestions(data.suggestions);
    } catch (err) {
      bubble(err.message, false);
    }
  });
}

function feedback() {
  const stars = [...document.querySelectorAll("[data-star]")];
  const noteWrap = document.querySelector("[data-note-wrap]");
  const form = document.querySelector("[data-feedback]");
  const thanks = document.querySelector("[data-thanks]");
  let rating = 0;
  stars.forEach((button) => {
    button.addEventListener("click", () => {
      rating = Number(button.dataset.star);
      stars.forEach((item) => item.setAttribute("aria-pressed", String(Number(item.dataset.star) === rating)));
      noteWrap.hidden = rating > 3 || rating === 0;
    });
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = document.querySelector("[data-error]");
    error.hidden = true;
    if (!rating) {
      error.hidden = false;
      error.textContent = "Choose a rating first.";
      return;
    }
    const guest = readGuest();
    try {
      await postJson("/api/table/feedback", {
        rating,
        note: form.note.value,
        code: guest?.rewardCode || params.get("code") || "",
        table: tableNumber,
      });
      thanks.hidden = false;
      form.hidden = true;
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message;
    }
  });
}

function card() {
  const input = document.querySelector("[data-table]");
  const image = document.querySelector("[data-qr]");
  const url = document.querySelector("[data-url]");
  if (tableNumber) input.value = tableNumber;
  const draw = () => {
    const value = input.value.replace(/[^A-Za-z0-9-]/g, "").slice(0, 8);
    input.value = value;
    const query = value ? `?t=${encodeURIComponent(value)}` : "";
    image.src = `/api/table/qr.svg${query}`;
    url.textContent = `${location.origin}/table${query}`;
  };
  input.addEventListener("input", draw);
  draw();
  document.querySelector("[data-print]")?.addEventListener("click", () => window.print());
}

const page = document.body.dataset.page;
loadOffers().then(applyOffers);
if (page === "landing") landing();
if (page === "chat") chat();
if (page === "feedback") feedback();
if (page === "card") card();

document.querySelectorAll("[data-google-review]").forEach((node) => {
  if (!node.getAttribute("href")) node.href = GOOGLE_REVIEW;
});
