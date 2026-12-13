import { firebaseConfig } from "./config.js";
import { t, setLang, lang, locale, LANGS, CURRENCIES, DEFAULT_CURRENCY, catName, applyStatic, money, symbol, decimals, curLabel } from "./i18n.js";

const FB = globalThis.MT_FIREBASE_BASE || "https://www.gstatic.com/firebasejs/13.1.0/";
const DEMO = !!globalThis.MT_FIREBASE_BASE;
const CATS = {
  spending: ["Food","Transport","Household","Apparel","Insurance","Sports","Investment","Hospital","Extra"],
  income: ["Salary","Interest","Extra"],
  transfer: []
};
const CAT_COLORS = { Food:"#ff9966", Transport:"#5ab8ff", Household:"#b88cff", Apparel:"#ff7eb6", Insurance:"#9fb0c8", Sports:"#ffd166", Investment:"#4fd1c5", Hospital:"#ff6b6b", Extra:"#8d8d99", Salary:"#5fd4a0", Interest:"#5fd4a0", Transfer:"#a9b8ff" };
const catColor = c => CAT_COLORS[c] || "#8d8d99";
const normCat = c => c === "Boxing" ? "Sports" : c;   // old entries used "Boxing"
const PAGE = 5, TREND_MONTHS = 12;
const mName = m => new Date(2000, m, 1).toLocaleString(locale(), { month: "short" });
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const curCode = () => (cur() && cur().currency) || "KRW";   // each calendar has one currency; older calendars are in won
const won = n => money(n, curCode());
const trim = x => (x >= 100 ? x.toFixed(0) : x.toFixed(1)).replace(/\.0$/, "");
const short = n => n >= 1e6 ? trim(n/1e6) + "M" : n >= 1e3 ? trim(n/1e3) + "k" : String(Math.round(n));
const pad = n => String(n).padStart(2, "0");
const nowLocal = () => { const d = new Date(); return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes()); };
const todayKey = () => nowLocal().slice(0, 10);
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(10)), v => CODE_CHARS[v % CODE_CHARS.length]).join("");
const normCode = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const showCode = c => c.slice(0, 5) + "-" + c.slice(5);

/* ---------- state ---------- */
let type = "spending", acct = "own", filter = "all", selDay = null, page = 1, editingId = null, delArm = false, delTimer = null;
let ym = (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })();
let entries = [], jointAll = [], ready = false, allLedgers = [];
let uid = null, myName = null, profile = {}, ledgers = [], ledgersLoaded = false, current = null;
let fs = null, au = null, db = null, auth = null;
let unsubEntries = null, unsubJoint = null, unsubLedgers = null, sheetKind = null;
let pendingJoin = (() => { try { const p = new URLSearchParams(location.search); const c = normCode(p.get("join")); if (c) { p.delete("join"); history.replaceState(null, "", location.pathname + (p.toString() ? "?" + p : "") + location.hash); } return c || null; } catch { return null; } })();

const cur = () => ledgers.find(l => l.id === current) || null;
// A calendar has a joint account once someone turns it on (or it already has joint entries).
const jointOn = () => { const L = cur(); return !!L && (L.joint === true || jointAll.length > 0); };
const memberName = (L, id) => (L && L.memberNames && L.memberNames[id]) || t("common.someone");
const entryName = e => { const L = cur(); return (L && L.memberNames && L.memberNames[e.by]) || e.byName || t("common.someone"); };

function setMsg(text, info) { const m = $("msg"); if (!text) { m.hidden = true; return; } m.hidden = false; m.textContent = text; m.className = "msg" + (info ? " info" : ""); }
function errText(err, fallback) {
  const c = err && err.code;
  if (c === "permission-denied") return t("err.access");
  if (c === "unavailable") return t("err.offline");
  return fallback;
}

/* ---------- light / dark mode ---------- */
const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z"/></svg>';
const sysLight = matchMedia("(prefers-color-scheme: light)");
const themePref = () => document.documentElement.dataset.pref || "dark";
function applyTheme(pref) {
  try { localStorage.setItem("mt.theme", pref); } catch {}
  const th = pref === "system" ? (sysLight.matches ? "light" : "dark") : pref;
  document.documentElement.dataset.pref = pref; document.documentElement.dataset.theme = th;
  document.querySelector('meta[name="theme-color"]').content = th === "light" ? "#f2f2f6" : "#0a0a0c";
  $("themeBtn").innerHTML = th === "light" ? MOON : SUN;
  $("themeBtn").setAttribute("aria-label", th === "light" ? t("top.themeDark") : t("top.themeLight"));
  for (const b of document.querySelectorAll(".themes button")) b.classList.toggle("on", b.dataset.t === pref);
  drawTrend();
}
$("themeBtn").addEventListener("click", () => applyTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light"));
sysLight.addEventListener("change", () => { if (themePref() === "system") applyTheme("system"); });

/* ---------- entry form ---------- */
const addLabel = () => editingId ? t("f.saveChanges") : type === "transfer" ? t("f.moveJoint") : t("f.add");
function setType(ty) {
  type = ty; const tr = ty === "transfer";
  for (const [id, v] of [["tSp","spending"],["tIn","income"],["tTr","transfer"]]) { $(id).classList.toggle("on", ty === v); $(id).setAttribute("aria-pressed", ty === v); }
  const was = $("cat").value;
  $("cat").innerHTML = CATS[ty].map(c => `<option value="${c}">${esc(catName(c))}</option>`).join("");
  if (CATS[ty].includes(was)) $("cat").value = was;
  $("catBox").hidden = tr; $("acctRow").hidden = tr || !jointOn(); $("catBox").classList.toggle("wide", !jointOn());
  if (!jointOn() && acct === "joint") setAcct("own");
  $("tTr").textContent = jointOn() ? t("type.toJoint") : t("type.addJoint"); $("tTr").classList.toggle("add", !jointOn());
  $("acctLbl").textContent = ty === "income" ? t("f.receivedIn") : t("f.paidFrom");
  $("txtLbl").textContent = ty === "spending" ? t("f.content") : t("f.contentOpt");
  $("txt").placeholder = tr ? t("f.phContribution") : t("f.phWhat");
  $("amtLbl").textContent = t("f.amount", { sym: symbol(curCode()) }); $("amt").inputMode = decimals(curCode()) ? "decimal" : "numeric";
  $("add").classList.toggle("in", ty === "income"); $("add").classList.toggle("tr", tr);
  $("add").textContent = addLabel();
  $("err").textContent = "";
}
function setAcct(a) { acct = a; $("acctSel").value = a; $("acctSel").classList.toggle("joint", a === "joint"); }
$("tSp").addEventListener("click", () => setType("spending"));
$("tIn").addEventListener("click", () => setType("income"));
$("tTr").addEventListener("click", () => jointOn() ? setType("transfer") : openJointIntro());
$("acctSel").addEventListener("change", e => setAcct(e.target.value));
setType("spending");
$("dt").value = nowLocal();
// Amount box: thousands separators, plus decimals for currencies that have them (e.g. $12.50).
function fmtAmt(raw, c = curCode()) {
  const d = decimals(c), str = String(raw).replace(/[^\d.]/g, ""), dot = str.indexOf(".");
  const i = (dot < 0 ? str : str.slice(0, dot)).replace(/^0+(?=\d)/, "").slice(0, 13), f = dot < 0 ? null : str.slice(dot + 1).replace(/\./g, "").slice(0, d);
  const iF = i ? Number(i).toLocaleString("en-US") : (f !== null && d ? "0" : "");
  return d && f !== null ? iF + "." + f : iF;
}
const amtValue = () => Number($("amt").value.replace(/,/g, ""));
$("amt").addEventListener("input", e => { e.target.value = fmtAmt(e.target.value); });
$("amt").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("txt").focus(); } });

function resetDel() { delArm = false; clearTimeout(delTimer); $("delEdit").classList.remove("arm"); $("delEdit").textContent = t("f.delete"); }
function startEdit(e) {
  editingId = e.id;
  setType(e.type); setAcct(e.acct);
  $("dt").value = e.at;
  $("amt").value = fmtAmt(String(e.amount));
  if (e.type !== "transfer") {
    if (![...$("cat").options].some(o => o.value === e.category)) $("cat").insertAdjacentHTML("beforeend", `<option value="${esc(e.category)}">${esc(catName(e.category))}</option>`);
    $("cat").value = e.category;
  }
  $("txt").value = e.content;
  $("add").textContent = addLabel();
  $("editNote").hidden = false; $("cancelEdit").hidden = false; $("delEdit").hidden = false; resetDel();
  $("form").scrollIntoView({ behavior: "smooth", block: "start" });
  render();
}
function stopEdit() {
  if (!editingId) return;
  editingId = null;
  $("editNote").hidden = true; $("cancelEdit").hidden = true; $("delEdit").hidden = true; resetDel();
  $("amt").value = ""; $("txt").value = ""; $("dt").value = nowLocal(); $("err").textContent = "";
  setType(type);
  render();
}
$("cancelEdit").addEventListener("click", stopEdit);
$("delEdit").addEventListener("click", async () => {
  const b = $("delEdit");
  if (!delArm) { delArm = true; b.classList.add("arm"); b.textContent = t("f.tapAgain"); delTimer = setTimeout(resetDel, 4000); return; }
  const id = editingId; b.disabled = true;
  try { await fs.deleteDoc(fs.doc(db, "ledgers", current, "entries", id)); stopEdit(); }
  catch (err) { $("err").textContent = errText(err, t("err.delete")); }
  finally { b.disabled = false; resetDel(); }
});

$("form").addEventListener("submit", async e => {
  e.preventDefault();
  const amount = amtValue();
  const at = $("dt").value, content = $("txt").value.trim();
  const miss = [];
  if (!at) miss.push(t("f.missDate"));
  if (!(amount > 0)) miss.push(t("f.missAmount"));
  if (type === "spending" && !content) miss.push(t("f.missContent"));
  if (miss.length) { $("err").textContent = t("f.pleaseAdd", { list: miss.length > 1 ? miss.slice(0, -1).join(", ") + t("f.and") + miss[miss.length - 1] : miss[0] }); return; }
  if (!db || !uid) { $("err").textContent = t("f.signInFirst"); return; }
  if (!current) { $("err").textContent = t("f.calFirst"); return; }
  const tr = type === "transfer";
  const data = { type, amount, category: tr ? "Transfer" : $("cat").value, content, at: at.slice(0, 16), acct: tr ? "joint" : acct };
  const wasEditing = editingId;
  $("add").disabled = true; $("err").textContent = "";
  try {
    if (wasEditing) await fs.updateDoc(fs.doc(db, "ledgers", current, "entries", wasEditing), { ...data, editedAt: Date.now(), editedBy: uid });
    else await fs.addDoc(fs.collection(db, "ledgers", current, "entries"), { ...data, by: uid, byName: myName, createdAt: Date.now() });
    if (wasEditing) stopEdit(); else { $("amt").value = ""; $("txt").value = ""; $("dt").value = nowLocal(); }
    if (document.activeElement) document.activeElement.blur();
    const [y, m] = at.split("-").map(Number);
    if (y !== ym.y || m - 1 !== ym.m) setMonth(y, m - 1); else if (!wasEditing) { selDay = null; page = 1; render(); }
    $("add").textContent = wasEditing ? t("f.savedOk") : t("f.added");
    setTimeout(() => { $("add").textContent = addLabel(); }, 1500);
  } catch (err) { $("err").textContent = errText(err, t("err.save")); }
  finally { $("add").disabled = false; }
});

/* ---------- Log / Summary views ---------- */
let view = (() => { try { return localStorage.getItem("mt.view") === "summary" ? "summary" : "entries"; } catch { return "entries"; } })();
function setView(v) {
  view = v;
  for (const b of $("views").children) { const on = b.dataset.v === v; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); }
  $("vEntries").hidden = v !== "entries"; $("vSummary").hidden = v !== "summary";
  (v === "entries" ? $("segSlotA") : $("segSlotB")).appendChild($("seg"));   // the person picker sits in both views
  try { localStorage.setItem("mt.view", v); } catch {}
  if (v === "summary") { trendScrolledTo = null; renderSummary(); }
}
$("views").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b && b.dataset.v !== view) setView(b.dataset.v); });

/* ---------- dates ---------- */
const dkey = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parseD = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseD(k); d.setDate(d.getDate() + n); return dkey(d); };
const dim = (y, m) => new Date(y, m + 1, 0).getDate();
const fmtD = (k, withYear) => parseD(k).toLocaleDateString(locale(), withYear ? { month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" });

/* ---------- Log: month view ---------- */
function setMonth(y, m) { ym = { y, m }; selDay = null; page = 1; ensureData(); render(); }
$("prev").addEventListener("click", () => setMonth(ym.m ? ym.y : ym.y - 1, ym.m ? ym.m - 1 : 11));
$("next").addEventListener("click", () => setMonth(ym.m < 11 ? ym.y : ym.y + 1, ym.m < 11 ? ym.m + 1 : 0));
$("seg").addEventListener("click", e => { const b = e.target.closest("button[data-f]"); if (!b) return; filter = b.dataset.f; page = 1; renderChips(); render(); });
$("cal").addEventListener("click", e => {
  const b = e.target.closest(".day[data-d]"); if (!b) return;
  selDay = selDay === b.dataset.d ? null : b.dataset.d; page = 1; render();
  if (selDay) $("lTitle").scrollIntoView({ behavior: "smooth", block: "nearest" });
});
$("whole").addEventListener("click", () => { selDay = null; page = 1; render(); });
$("pager").addEventListener("click", e => { const b = e.target.closest("button[data-p]"); if (!b || b.disabled) return; page = Number(b.dataset.p); render(); $("lTitle").scrollIntoView({ behavior: "smooth", block: "nearest" }); });
$("list").addEventListener("click", e => { const b = e.target.closest(".ent[data-id]"); if (!b) return; const en = entries.find(x => x.id === b.dataset.id); if (en) startEdit(en); });

/* ---------- Summary: which period ---------- */
// Month (1st to last day), Pay cycle (e.g. the 20th to the 19th; start day shared per calendar), or Custom (any two dates).
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
let sumMode = ["month", "cycle", "custom"].includes(lsGet("mt.sumMode", "")) ? lsGet("mt.sumMode") : "cycle";
let cycStart = null;   // start date of the pay cycle being viewed; null = the current one
let custom = { from: lsGet("mt.from", ""), to: lsGet("mt.to", "") };
const cycleDay = () => { const L = cur(), d = Number(L && L.cycleDay); return d >= 1 && d <= 28 ? d : 1; };
const cycleAt = (y, m) => dkey(new Date(y, m, Math.min(cycleDay(), dim(y, m))));
function cycleStartOf(k) {
  const d = parseD(k), s = cycleAt(d.getFullYear(), d.getMonth());
  return k >= s ? s : cycleAt(d.getFullYear(), d.getMonth() - 1);
}
const nextCycle = s => { const d = parseD(s); return cycleAt(d.getFullYear(), d.getMonth() + 1); };
const prevCycle = s => { const d = parseD(s); return cycleAt(d.getFullYear(), d.getMonth() - 1); };
function sumRange() {
  if (sumMode === "cycle") { const s = cycStart || cycleStartOf(todayKey()); return { from: s, to: addDays(nextCycle(s), -1) }; }
  if (sumMode === "custom") {
    let f = custom.from, to = custom.to;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) f = cycleStartOf(todayKey());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) to = todayKey();
    return f <= to ? { from: f, to } : { from: to, to: f };
  }
  const f = ym.y + "-" + pad(ym.m + 1) + "-01";
  return { from: f, to: ym.y + "-" + pad(ym.m + 1) + "-" + pad(dim(ym.y, ym.m)) };
}
// The bars in the trend chart: 12 months or 12 pay cycles up to now (or up to the one being viewed, if later).
function periods() {
  if (sumMode === "custom") return [];
  const sel = sumRange().from, out = [];
  if (sumMode === "cycle") {
    const nowS = cycleStartOf(todayKey());
    let s = sel > nowS ? sel : nowS;
    while (out.length < TREND_MONTHS || out[0].from > prevCycle(sel)) {
      const to = addDays(nextCycle(s), -1), d = parseD(s);
      out.unshift({ from: s, to, sel: s === sel, lab: d.toLocaleDateString(locale(), { month: "numeric", day: "numeric" }), tip: fmtD(s) + " – " + fmtD(to, true) });
      s = prevCycle(s);
    }
  } else {
    const now = new Date(), nowI = now.getFullYear() * 12 + now.getMonth(), selI = ym.y * 12 + ym.m;
    const end = Math.max(nowI, selI), start = Math.min(end - (TREND_MONTHS - 1), selI - 1);
    for (let i = start; i <= end; i++) {
      const y = Math.floor(i / 12), m = i % 12;
      out.push({ from: y + "-" + pad(m + 1) + "-01", to: y + "-" + pad(m + 1) + "-" + pad(dim(y, m)), sel: i === selI, y, m,
        lab: esc(mName(m)) + (m === 0 || i === start ? " ’" + String(y).slice(2) : ""), tip: new Date(y, m, 1).toLocaleString(locale(), { month: "long", year: "numeric" }) });
    }
  }
  return out;
}
function setSumMode(m) {
  sumMode = m; lsSet("mt.sumMode", m); cycStart = null; trendScrolledTo = null;
  if (m === "custom" && !custom.from) { const r = sumRange(); custom = { from: r.from, to: r.to }; }
  ensureData(); renderSummary();
}
$("pmodes").addEventListener("click", e => { const b = e.target.closest("button[data-p]"); if (b && b.dataset.p !== sumMode) setSumMode(b.dataset.p); });
function stepPeriod(dir) {
  if (sumMode === "cycle") { const s = sumRange().from; cycStart = dir < 0 ? prevCycle(s) : nextCycle(s); ensureData(); renderSummary(); }
  else if (sumMode === "month") setMonth(dir < 0 ? (ym.m ? ym.y : ym.y - 1) : (ym.m < 11 ? ym.y : ym.y + 1), dir < 0 ? (ym.m ? ym.m - 1 : 11) : (ym.m < 11 ? ym.m + 1 : 0));
}
$("pprev").addEventListener("click", () => stepPeriod(-1));
$("pnext").addEventListener("click", () => stepPeriod(1));
for (const id of ["pFrom", "pTo"]) $(id).addEventListener("change", () => {
  custom = { from: $("pFrom").value, to: $("pTo").value }; lsSet("mt.from", custom.from); lsSet("mt.to", custom.to);
  ensureData(); renderSummary();
});
$("pDay").innerHTML = Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
$("pDay").addEventListener("change", async e => {
  const L = cur(); if (!L) return;
  const d = Number(e.target.value), was = L.cycleDay;
  L.cycleDay = d; cycStart = null; trendScrolledTo = null; ensureData(); renderSummary();
  try { await fs.updateDoc(fs.doc(db, "ledgers", L.id), { cycleDay: d }); }
  catch (err) { L.cycleDay = was; renderSummary(); setMsg(errText(err, t("per.dayFail"))); }
});

function renderChips() {
  const L = cur(), ids = L ? L.members : [];
  if (filter !== "all" && filter !== "joint" && !ids.includes(filter)) filter = "all";
  if (filter === "joint" && !jointOn()) filter = "all";
  const chips = [["all", t("chip.everyone")], ...ids.map(id => [id, memberName(L, id) + (id === uid ? " " + t("common.you") : "")]), ...(jointOn() ? [["joint", t("chip.joint")]] : [])];
  $("seg").innerHTML = chips.map(([f, l]) => `<button data-f="${esc(f)}" class="${filter === f ? "on" : ""}">${esc(l)}</button>`).join("");
}

// How an entry counts in the current view. dir: in / out / none (not counted). tr: a move into the joint account. null: not in this view.
function role(e) {
  const tr = e.type === "transfer", d = e.type === "income" ? "in" : "out";
  if (filter === "all") return { dir: tr ? "none" : d, tr };
  if (filter === "joint") return tr ? { dir: "in", tr } : e.acct === "joint" ? { dir: d, tr } : null;
  if (e.by !== filter) return null;
  return tr ? { dir: "out", tr } : e.acct === "own" ? { dir: d, tr } : null;
}

function pageList(n, p) {
  if (n <= 7) return Array.from({ length: n }, (_, i) => i + 1);
  const s = new Set([1, n, p - 1, p, p + 1].filter(x => x >= 1 && x <= n));
  const out = []; let last = 0;
  for (const x of [...s].sort((a, b) => a - b)) { if (x - last > 1) out.push(0); out.push(x); last = x; }
  return out;
}

function render() {
  if (isEv()) { renderEv(); return; }
  const mk = ym.y + "-" + pad(ym.m + 1), joint = filter === "joint";
  $("amtLbl").textContent = t("f.amount", { sym: symbol(curCode()) });
  $("mlabel").textContent = new Date(ym.y, ym.m, 1).toLocaleString(locale(), { month: "long", year: "numeric" });
  const month = entries.filter(e => e.at.startsWith(mk) && role(e));
  const byDay = {};
  for (const e of month) {
    const r = role(e), d = e.at.slice(0, 10); byDay[d] = byDay[d] || { i: 0, s: 0 };
    if (r.dir === "in") byDay[d].i += e.amount; else if (r.dir === "out") byDay[d].s += e.amount;
  }
  const first = new Date(ym.y, ym.m, 1).getDay(), days = dim(ym.y, ym.m), tk = todayKey();
  let h = [0, 1, 2, 3, 4, 5, 6].map(d => `<div class="dow">${new Date(2023, 0, 1 + d).toLocaleString(locale(), { weekday: "narrow" })}</div>`).join("") + "<div></div>".repeat(first);
  for (let d = 1; d <= days; d++) {
    const k = mk + "-" + pad(d), bd = byDay[k];
    h += `<button class="day${k === tk ? " today" : ""}${k === selDay ? " sel" : ""}" data-d="${k}" aria-label="${k}"><span class="n">${d}</span>${bd && bd.i ? `<span class="p">+${short(bd.i)}</span>` : ""}${bd && bd.s ? `<span class="m">−${short(bd.s)}</span>` : ""}</button>`;
  }
  $("cal").innerHTML = h;

  const shown = (selDay ? month.filter(e => e.at.startsWith(selDay)) : month).slice().sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : (b.createdAt || 0) - (a.createdAt || 0));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  if (page > pages) page = pages;
  $("lTitle").textContent = (selDay ? new Date(selDay + "T00:00").toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" }) : t("list.title")) + (shown.length ? ` · ${shown.length}` : "");
  $("whole").hidden = !selDay;
  $("list").innerHTML = shown.length ? shown.slice((page - 1) * PAGE, page * PAGE).map(e => {
    const r = role(e), tr = r.tr, dt = new Date(e.at);
    const when = isNaN(dt) ? e.at : dt.toLocaleDateString(locale(), { month: "short", day: "numeric" }) + " · " + e.at.slice(11, 16);
    const sign = r.dir === "in" ? "+" : r.dir === "out" ? "−" : "↔ ", cls = tr ? "t" : r.dir === "in" ? "g" : "r";
    const what = tr ? t("list.toJoint") : catName(e.category) + (e.acct === "joint" && !joint ? " · " + t("list.jointTag") : "");
    return `<button class="ent${editingId === e.id ? " cur" : ""}" data-id="${esc(e.id)}"><span class="c"><b style="background:${catColor(e.category)}"></b>${esc(e.content || (tr ? t("list.movedJoint") : catName(e.category)))}</span><span class="a ${cls}">${sign}${won(e.amount)}</span><span class="d">${esc(when)} · ${esc(what)} · ${esc(entryName(e))}${e.editedAt ? " · " + t("list.edited") : ""}</span></button>`;
  }).join("") : `<p class="empty">${!current && ready ? t("list.noCal") : ready ? (selDay ? t("list.noDay") : t("list.noMonth")) : t("list.loading")}</p>`;
  $("pager").innerHTML = pages > 1
    ? `<button data-p="${page - 1}" aria-label="${t("pg.prev")}"${page === 1 ? " disabled" : ""}>‹</button>` +
      pageList(pages, page).map(n => n ? `<button data-p="${n}" class="${n === page ? "on" : ""}" aria-label="${t("pg.page", { n })}"${n === page ? ' aria-current="page"' : ""}>${n}</button>` : "<span>…</span>").join("") +
      `<button data-p="${page + 1}" aria-label="${t("pg.next")}"${page === pages ? " disabled" : ""}>›</button>`
    : "";
  renderSummary();
}

/* ---------- Summary ---------- */
function renderSummary() {
  if (isEv()) return;
  ensureData();
  const joint = filter === "joint", r = sumRange(), tk = todayKey();
  for (const b of $("pmodes").children) b.classList.toggle("on", b.dataset.p === sumMode);
  $("pnav").hidden = sumMode === "custom"; $("pcustom").hidden = sumMode !== "custom"; $("pcycle").hidden = sumMode !== "cycle";
  $("plabel").textContent = sumMode === "month" ? new Date(ym.y, ym.m, 1).toLocaleString(locale(), { month: "long", year: "numeric" }) : fmtD(r.from) + " – " + fmtD(r.to, true);
  if (sumMode === "custom") { $("pFrom").value = r.from; $("pTo").value = r.to; }
  $("pDay").value = String(cycleDay());
  let inc = 0, sp = 0, moved = 0, skipped = 0; const byCat = {};
  for (const e of entries) {
    const d = e.at.slice(0, 10); if (d < r.from || d > r.to) continue;
    const ro = role(e); if (!ro) continue;
    if (ro.dir === "in") inc += e.amount;
    else if (ro.dir === "out") { if (ro.tr) moved += e.amount; else { sp += e.amount; byCat[e.category] = (byCat[e.category] || 0) + e.amount; } }
    else skipped += e.amount;
  }
  const inL = joint ? t("sum.in") : t("sum.income"), spL = joint ? t("sum.out") : t("sum.spending");
  $("lIn").textContent = inL; $("lSp").textContent = spL;
  $("lNet").textContent = joint ? (r.to >= tk ? t("sum.balNow") : t("sum.balEnd")) : t("sum.net");
  $("sIn").textContent = won(inc); $("sSp").textContent = won(sp);
  let net = inc - sp - moved;
  if (joint) { net = 0; for (const e of jointAll) { if (e.at.slice(0, 10) > r.to) continue; const ro = role(e); if (ro) net += ro.dir === "in" ? e.amount : -e.amount; } }
  $("sNet").textContent = won(net); $("sNet").style.color = net < 0 ? "var(--r)" : net > 0 ? "var(--g)" : "";
  // Carried over: everything before this period, so last period's balance shows up here too.
  let carry = 0;
  if (!joint) for (const e of entries) { if (e.at.slice(0, 10) >= r.from) continue; const ro = role(e); if (!ro) continue; if (ro.dir === "in") carry += e.amount; else if (ro.dir === "out") carry -= e.amount; }
  const showCarry = !joint && carry !== 0;
  $("carryRow").hidden = $("totRow").hidden = !showCarry;
  if (!joint) $("lNet").textContent = t(sumMode === "month" ? "sum.netM" : "sum.netP");
  if (showCarry) {
    const tot = carry + net, col = v => v < 0 ? "var(--r)" : v > 0 ? "var(--g)" : "";
    $("lCarry").textContent = t("sum.carry", { date: fmtD(r.from) });
    $("sCarry").textContent = (carry > 0 ? "+" : "") + won(carry); $("sCarry").style.color = col(carry);
    $("lTot").textContent = r.to >= tk ? t("sum.balNow") : t("sum.balEnd");
    $("sTot").textContent = won(tot); $("sTot").style.color = col(tot);
  }
  const nt = $("note");
  nt.textContent = moved ? t("note.moved", { amt: won(moved) }) : skipped ? t("note.skipped", { amt: won(skipped) }) : joint ? t("note.joint", { zero: won(0) }) : "";
  nt.hidden = !nt.textContent;
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]), max = cats.length ? cats[0][1] : 1;
  $("bars").innerHTML = cats.length ? cats.map(([c, v]) => `<div class="bar"><span class="nm"><b style="background:${catColor(c)}"></b>${esc(catName(c))}</span><span class="t"><i style="width:${Math.max(2, v / max * 100)}%;background:${catColor(c)}"></i></span><em>${won(v)}</em></div>`).join("") : `<p class="empty">${t("cat.noneP")}</p>`;
  $("trendBox").hidden = sumMode === "custom"; $("customNote").hidden = sumMode !== "custom";
  $("leg").innerHTML = `<span style="--c:var(--g)">${inL}</span><span style="--c:var(--r)">${spL}</span>`;
  drawTrend();
}

/* ---------- trend chart (months or pay cycles) ---------- */
let trendScrolledTo = null;
function drawTrend() {
  const ps = periods(); if (!ps.length) return;
  const sc = $("tscroll"), svg = $("trendSvg"), H = sc.clientHeight, VW = sc.clientWidth;
  for (const p of ps) { p.i = 0; p.s = 0; }
  for (const e of entries) {
    const d = e.at.slice(0, 10), p = ps.find(x => d >= x.from && d <= x.to); if (!p) continue;
    const ro = role(e); if (!ro) continue;
    if (ro.dir === "in") p.i += e.amount; else if (ro.dir === "out" && !ro.tr) p.s += e.amount;
  }
  // one-line takeaway about the period being viewed
  const cyc = sumMode === "cycle", spL = filter === "joint" ? t("trend.wOut") : t("trend.wSpending"), withData = ps.filter(p => p.i || p.s);
  const si = Math.max(0, ps.findIndex(p => p.sel)), c = ps[si], p = si > 0 ? ps[si - 1] : null;
  let ins = withData.length ? t(cyc ? "trend.avgC" : "trend.avg", { what: spL, amt: esc(won(withData.reduce((a, x) => a + x.s, 0) / withData.length)), n: withData.length }) : t("trend.none");
  if (p && p.s > 0 && c.s > 0) {
    const ch = Math.round((c.s - p.s) / p.s * 100);
    if (cyc) ins += " " + t(ch === 0 ? "trend.sameC" : ch > 0 ? "trend.higherC" : "trend.lowerC", { p: Math.abs(ch) });
    else { const m1 = mName(c.m), m2 = mName(p.m); ins += " " + (ch === 0 ? t("trend.same", { m1, m2 }) : t(ch > 0 ? "trend.higher" : "trend.lower", { m1, m2, p: Math.abs(ch) })); }
  }
  $("insight").innerHTML = ins;
  if (!VW || !H) return;
  const top = Math.max(1, ...ps.map(x => Math.max(x.i, x.s)));
  const step = 10 ** Math.floor(Math.log10(top)), nice = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(k => k * step).find(v => v >= top);
  const T = 16, B = 26, ph = H - T - B, gw = Math.max(58, VW / Math.min(ps.length, 6)), W = gw * ps.length;
  const bw = Math.max(6, Math.min(18, gw * 0.24)), y = v => T + ph - v / nice * ph;
  $("yax").innerHTML = [0, 0.5, 1].map(f => `<span style="top:${y(nice * f)}px">${f ? short(nice * f) : "0"}</span>`).join("");
  let h = "";
  for (const f of [0, 0.5, 1]) h += `<line x1="0" x2="${W}" y1="${y(nice * f)}" y2="${y(nice * f)}" class="${f ? "gl" : "gl0"}"${f ? ' stroke-dasharray="2 4"' : ""}/>`;
  ps.forEach((pp, i) => {
    const cx = gw * i + gw / 2, sel = i === si, op = sel ? 1 : .5;
    const bar = (v, x, cls) => v ? `<rect class="${cls}" x="${x}" y="${y(v)}" width="${bw}" height="${Math.max(1, T + ph - y(v))}" rx="3" opacity="${op}"/>` : "";
    h += `<g class="grp" data-from="${pp.from}"><title>${esc(t("trend.tip", { m: pp.tip, i: won(pp.i), o: won(pp.s) }))}</title>` +
      (sel ? `<rect x="${cx - gw / 2 + 3}" y="${T - 12}" width="${gw - 6}" height="${ph + 12 + B}" rx="8" class="hl"/>` : "") +
      `<rect x="${cx - gw / 2}" y="${T - 12}" width="${gw}" height="${ph + 12 + B}" fill="transparent"/>` +
      bar(pp.i, cx - bw - 2, "bi") + bar(pp.s, cx + 2, "bs") +
      `<text x="${cx}" y="${H - 7}" text-anchor="middle" font-size="11.5" class="ml${sel ? " sel" : ""}">${pp.lab}</text></g>`;
  });
  svg.setAttribute("width", W); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = h;
  // keep the period being viewed in sight, without fighting the person's own swiping
  const want = sumMode + ps[si].from + "|" + W;
  if (trendScrolledTo !== want) { trendScrolledTo = want; const prevB = sc.style.scrollBehavior; sc.style.scrollBehavior = "auto"; sc.scrollLeft = Math.max(0, gw * si + gw / 2 - VW / 2); sc.style.scrollBehavior = prevB; }
}
$("trendSvg").addEventListener("click", e => {
  const g = e.target.closest(".grp"); if (!g) return; const f = g.dataset.from;
  if (sumMode === "cycle") { cycStart = f; ensureData(); renderSummary(); }
  else { const d = parseD(f); if (d.getFullYear() !== ym.y || d.getMonth() !== ym.m) setMonth(d.getFullYear(), d.getMonth()); }
});
const trendObs = new ResizeObserver(() => drawTrend()); trendObs.observe($("trend"));

function clean(id, v) {
  v = v || {};
  const at = typeof v.at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v.at) ? v.at.slice(0, 16) : null;
  const amount = Number(v.amount);
  if (!at || !(amount > 0)) return null;
  const t = v.type === "income" || v.type === "transfer" ? v.type : "spending";
  return { id, type: t, amount, at, category: normCat(String(v.category || "Extra")), content: String(v.content || ""), acct: v.acct === "joint" ? "joint" : "own",
    by: String(v.by || ""), byName: String(v.byName || v.name || "Someone"), createdAt: Number(v.createdAt) || 0, editedAt: Number(v.editedAt) || 0 };
}

/* ---------- live data ---------- */
// Load the entries both views need: the Log's month, the Summary period, and every bar of the trend chart.
let dataWin = null;
function neededWindow() {
  const lf = ym.y + "-" + pad(ym.m + 1) + "-01", lt = ym.y + "-" + pad(ym.m + 1) + "-" + pad(dim(ym.y, ym.m));
  const r = sumRange(), ps = periods();
  const from = "0000-01-01";   // everything from the start, for the carried-over balance
  const to = [lt, r.to, ...(ps.length ? [ps[ps.length - 1].to] : [])].sort().pop();
  return { from, to: addDays(to, 1) };
}
function ensureData() {
  if (!db || !current || isEv()) return;
  const w = neededWindow();
  if (dataWin && dataWin.id === current && w.from >= dataWin.from && w.to <= dataWin.to) return;   // already loaded
  subscribeEntries(w);
}
function subscribeEntries(w) {
  if (unsubEntries) { unsubEntries(); unsubEntries = null; }
  if (!w) { entries = []; ready = false; }
  if (!db || !current || isEv()) { ready = true; dataWin = null; render(); return; }
  w = w || neededWindow(); dataWin = { ...w, id: current };
  const timer = setTimeout(() => setMsg(t("msg.unreachable")), 10000);
  const q = fs.query(fs.collection(db, "ledgers", current, "entries"), fs.where("at", ">=", w.from), fs.where("at", "<", w.to));
  unsubEntries = fs.onSnapshot(q, s => {
    clearTimeout(timer); if (!sheetKind) setMsg("");
    entries = s.docs.map(d => clean(d.id, d.data())).filter(Boolean); ready = true;
    if (editingId && !entries.some(e => e.id === editingId)) { stopEdit(); setMsg(t("msg.editGone"), true); }
    render();
  }, err => { clearTimeout(timer); ready = true; setMsg(errText(err, t("msg.lost"))); render(); });
}
// Every joint-account entry ever, for the running balance.
function subscribeJoint() {
  if (unsubJoint) { unsubJoint(); unsubJoint = null; }
  jointAll = [];
  if (!db || !current || isEv()) return;
  const q = fs.query(fs.collection(db, "ledgers", current, "entries"), fs.where("acct", "==", "joint"));
  unsubJoint = fs.onSnapshot(q, s => { jointAll = s.docs.map(d => clean(d.id, d.data())).filter(Boolean); if (!editingId) setType(type); renderChips(); render(); }, () => {});
}

async function setCurrent(id, save) {
  if (id === current) { renderBar(); return; }
  current = id; filter = "all"; selDay = null; page = 1; cycStart = null; dataWin = null;
  if (editingId) stopEdit();
  if (evEditing) evStopEdit();
  evPaid = evWho = null; evSplitTouched = false; evTab = "expenses"; evDay = null;
  evCur = null; evRateIn = ""; evRateSrc = ""; evMode = "equal"; evShareVals = {};
  renderBar(); renderChips(); subscribeEntries(); subscribeJoint(); subscribeEv(); if (!editingId) setType(type === "transfer" && !jointOn() ? "spending" : type);
  if (isEv()) { evClearForm(); evSetType(evType); }
  if (save && id && profile.current !== id) { profile.current = id; try { await fs.setDoc(fs.doc(db, "users", uid), { current: id }, { merge: true }); } catch {} }
}

function renderBar() {
  const L = cur();
  const ev = isEv(L);
  $("head").hidden = !L; $("tabpanel").hidden = !L || ev; $("evpanel").hidden = !L || !ev;
  $("evSub").hidden = !ev; $("shareBtn").hidden = !L;
  $("renBtn").setAttribute("aria-label", ev ? t("ev.renameAria") : t("top.rename"));
  $("acctBtn").hidden = !uid;
  if (L) { $("tName").textContent = L.name; endRename(); }
  $("avBtn").innerHTML = L ? avatar(L, "av-l") : "";
  renderRail();
}

/* currency: one per calendar, changeable by any member */
const curOptions = sel => CURRENCIES.map(c => `<option value="${c}"${c === sel ? " selected" : ""}>${esc(curLabel(c))}</option>`).join("");
function openCurrency(L) {
  const now = L.currency || "KRW";
  openSheet("currency", `<h2>${esc(t("cur.title", { name: L.name }))}</h2><p>${t("cur.body")}</p>
    <div class="curlist">${CURRENCIES.map(c => `<button class="mi${c === now ? " cur" : ""}" data-c="${c}">${esc(curLabel(c))}${c === now ? '<span class="ck">✓</span>' : ""}</button>`).join("")}</div>
    <button class="btn plain" id="cuX">${t("common.close")}</button><p class="derr" role="alert"></p>`);
  $("cuX").addEventListener("click", closeSheet);
  $("sheetBody").querySelector(".curlist").addEventListener("click", async e => {
    const b = e.target.closest("[data-c]"); if (!b) return;
    if (b.dataset.c === now) return closeSheet();
    try { await ledgerChange(L, { currency: b.dataset.c }, "currency", { from: now, to: b.dataset.c }); L.currency = b.dataset.c; closeSheet(); if (!editingId) setType(type); if (isEv(L)) { evSetType(evType); renderEv(); } render(); }
    catch (err) { sheetErr(errText(err, t("cur.fail"))); }
  });
}

$("shareBtn").addEventListener("click", () => openShare());
$("acctBtn").addEventListener("click", () => openSettings());

/* rename the calendar (any member can) */
function endRename() { $("tnRow").hidden = false; $("renRow").hidden = true; }
$("renBtn").addEventListener("click", () => { const L = cur(); if (!L) return; $("renIn").value = L.name; $("tnRow").hidden = true; $("renRow").hidden = false; $("renIn").focus(); });
$("renX").addEventListener("click", endRename);
async function saveRename() {
  const L = cur(), v = $("renIn").value.trim();
  if (!L || !v || v === L.name) return endRename();
  $("renSave").disabled = true;
  try { await ledgerChange(L, { name: v }, "rename", { from: L.name, to: v }); endRename(); }
  catch (err) { setMsg(errText(err, t("ren.fail"))); }
  finally { $("renSave").disabled = false; }
}
$("renSave").addEventListener("click", saveRename);
$("renIn").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); saveRename(); } if (e.key === "Escape") endRename(); });

function startLedgers() {
  const q = fs.query(fs.collection(db, "ledgers"), fs.where("members", "array-contains", uid));
  unsubLedgers = fs.onSnapshot(q, s => {
    allLedgers = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(l => Array.isArray(l.members));
    ledgers = allLedgers.filter(l => !l.deletedAt);
    ledgersLoaded = true;
    purgeExpired();
    if ($("msg").textContent === t("msg.loadingCals")) setMsg("");
    const next = current && ledgers.some(l => l.id === current) ? current
      : profile.current && ledgers.some(l => l.id === profile.current) ? profile.current
      : ledgers.some(l => l.id === HOUSE) ? HOUSE
      : ledgers.length ? ledgers.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0].id : null;
    if (next !== current) setCurrent(next, false);
    else {
      if (isEv() && !unsubEv) { subscribeEv(); evClearForm(); evSetType(evType); }
      renderBar(); renderChips(); render();
    }
    if (sheetKind === "share") openShare();
    if (sheetKind === "bin") openBin();
    nextStep();
  }, err => setMsg(errText(err, t("msg.loadCalsFail"))));
}

/* ---------- pop-up sheets ---------- */
function openSheet(kind, html) { sheetKind = kind; $("sheetBody").innerHTML = html; $("sheet").hidden = false; const f = $("sheetBody").querySelector("input"); if (f && kind !== "share" && kind !== "account" && kind !== "evset") setTimeout(() => f.focus(), 50); }
function closeSheet() { sheetKind = null; $("sheet").hidden = true; $("sheetBody").innerHTML = ""; }
function sheetErr(t) { const e = $("sheetBody").querySelector(".derr"); if (e) e.textContent = t; }
$("sheet").addEventListener("click", e => { if (e.target.id === "sheet" && (sheetKind === "share" || sheetKind === "account" || sheetKind === "joint" || sheetKind === "evset" || sheetKind === "history")) closeSheet(); });

function nextStep() {
  if (!uid || sheetKind) return;
  if (!myName) return openName();
  if (!ledgersLoaded) return;
  if (pendingJoin) { const c = pendingJoin; pendingJoin = null; return openJoin(c); }
  if (!ledgers.length) return openCreate(false);
}

function openName() {
  openSheet("name", `<h2>${t("name.title")}</h2><p>${t("name.body")}</p>
    <input id="nmIn" maxlength="30" autocomplete="name" enterkeyhint="done" placeholder="${esc(t("name.ph"))}" value="${esc((auth.currentUser && auth.currentUser.displayName || "").split(" ")[0])}">
    <button class="btn pri" id="nmGo">${t("name.go")}</button><p class="derr" role="alert"></p>`);
  const go = async () => {
    const n = $("nmIn").value.trim();
    if (!n) return sheetErr(t("name.empty"));
    $("nmGo").disabled = true;
    try { await fs.setDoc(fs.doc(db, "users", uid), { name: n }, { merge: true }); myName = n; profile.name = n; closeSheet(); renderBar(); nextStep(); }
    catch (err) { sheetErr(errText(err, t("name.fail"))); $("nmGo").disabled = false; }
  };
  $("nmGo").addEventListener("click", go);
  $("nmIn").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
}

let createKind = "ongoing";
function openCreate(canCancel, kind) {
  createKind = kind || createKind;
  const ev = createKind === "event", tk = todayKey();
  openSheet("create", `<h2>${canCancel ? t("new.title2") : t("new.titleFirst")}</h2>
    <div class="types two kinds" role="group" aria-label="${esc(t("new.kind"))}">
      <button type="button" class="ty${ev ? "" : " on"}" data-k="ongoing" aria-pressed="${!ev}">${t("new.kOngoing")}</button>
      <button type="button" class="ty tr${ev ? " on" : ""}" data-k="event" aria-pressed="${ev}">${t("new.kEvent")}</button>
    </div>
    <p>${ev ? t("new.bodyEvent") : t("new.body")}</p>
    <label for="cnIn">${ev ? t("new.nameEvent") : t("new.name")}</label><input id="cnIn" maxlength="40" enterkeyhint="done" placeholder="${esc(ev ? t("new.phEvent") : t("new.ph"))}">
    ${ev ? `<div class="two" style="margin-top:12px"><div><label for="cnStart">${t("es.start")}</label><input id="cnStart" type="date" value="${tk}"></div>
      <div><label for="cnEnd">${t("es.end")}</label><input id="cnEnd" type="date" value="${tk}"></div></div>` : ""}
    <label for="cnCur" style="margin-top:12px">${t("new.currency")}</label><select id="cnCur">${curOptions(DEFAULT_CURRENCY[lang] || "KRW")}</select>
    ${ev ? `<label for="cnBud" style="margin-top:12px">${t("new.budgetOpt")}</label><input id="cnBud" type="text" inputmode="decimal" autocomplete="off" placeholder="${esc(t("es.noBudget"))}">` : ""}
    <button class="btn pri" id="cnGo">${ev ? t("new.goEvent") : t("new.go")}</button>
    <button class="btn sec" id="cnJoin">${t("new.haveCode")}</button>
    ${!canCancel && binList().length ? `<button class="btn sec" id="cnBin">${t("bin.title")} (${binList().length})</button>` : ""}
    ${canCancel ? `<button class="btn plain" id="cnX">${t("common.cancel")}</button>` : ""}<p class="derr" role="alert"></p>`);
  $("sheetBody").querySelectorAll(".kinds button").forEach(b => b.addEventListener("click", () => { if (b.dataset.k !== createKind) { const n = $("cnIn").value; openCreate(canCancel, b.dataset.k); $("cnIn").value = n; } }));
  if (ev) {
    $("cnStart").addEventListener("change", () => { if ($("cnEnd").value < $("cnStart").value) $("cnEnd").value = $("cnStart").value; });
    $("cnBud").addEventListener("input", e => { const d = (CURRENCIES.includes($("cnCur").value) && new Intl.NumberFormat("en", { style: "currency", currency: $("cnCur").value }).resolvedOptions().maximumFractionDigits) || 0;
      const str = e.target.value.replace(/[^\d.]/g, ""), dot = str.indexOf("."), i = (dot < 0 ? str : str.slice(0, dot)).replace(/^0+(?=\d)/, "").slice(0, 13), f = dot < 0 ? null : str.slice(dot + 1).replace(/\./g, "").slice(0, d);
      e.target.value = (i ? Number(i).toLocaleString("en-US") : (f !== null && d ? "0" : "")) + (d && f !== null ? "." + f : ""); });
  }
  const go = async () => {
    const name = $("cnIn").value.trim();
    if (!name) return sheetErr(ev ? t("new.emptyEvent") : t("new.empty"));
    const extra = {};
    if (ev) {
      const st = $("cnStart").value, en = $("cnEnd").value || st;
      if (!st) return sheetErr(t("es.needStart"));
      if (en < st) return sheetErr(t("es.badDates"));
      Object.assign(extra, { kind: "event", start: st, end: en, budget: Number($("cnBud").value.replace(/,/g, "")) || 0 });
    }
    $("cnGo").disabled = true;
    try {
      const ref = fs.doc(fs.collection(db, "ledgers")), code = newCode(), b = fs.writeBatch(db);
      b.set(ref, { name, owner: uid, members: [uid], memberNames: { [uid]: myName }, inviteCode: code, currency: $("cnCur").value, createdAt: Date.now(), ...extra });
      b.set(fs.doc(db, "invites", code), { ledgerId: ref.id });
      if (ev) b.set(fs.doc(fs.collection(db, "ledgers", ref.id, "history")), { at: Date.now(), by: uid, byName: myName || "", act: "created", d: { name, cur: $("cnCur").value } });
      await b.commit();
      closeSheet(); profile.current = null; await setCurrent(ref.id, true);
    } catch (err) { sheetErr(errText(err, t("new.fail"))); $("cnGo").disabled = false; }
  };
  $("cnGo").addEventListener("click", go);
  $("cnIn").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  $("cnJoin").addEventListener("click", () => openJoin(""));
  if (canCancel) $("cnX").addEventListener("click", closeSheet);
  if ($("cnBin")) $("cnBin").addEventListener("click", openBin);
}

function openJoin(code) {
  openSheet("join", `<h2>${t("join.title")}</h2><p>${t("join.body")}</p>
    <label for="jnIn">${t("join.code")}</label><input id="jnIn" maxlength="13" autocapitalize="characters" autocomplete="off" enterkeyhint="go" placeholder="ABCDE-12345" value="${esc(code ? showCode(code) : "")}">
    <button class="btn pri" id="jnGo">${t("join.go")}</button>
    <button class="btn plain" id="jnX">${ledgers.length ? t("common.cancel") : t("common.back")}</button><p class="derr" role="alert"></p>`);
  const go = async () => {
    const c = normCode($("jnIn").value);
    if (c.length !== 10) return sheetErr(t("join.len"));
    $("jnGo").disabled = true;
    try {
      const inv = await fs.getDoc(fs.doc(db, "invites", c));
      if (!inv.exists()) { $("jnGo").disabled = false; return sheetErr(t("join.bad")); }
      const lid = inv.data().ledgerId;
      if (!ledgers.some(l => l.id === lid)) {
        await fs.updateDoc(fs.doc(db, "ledgers", lid), { members: fs.arrayUnion(uid), ["memberNames." + uid]: myName, via: c });
        try { const ls = await fs.getDoc(fs.doc(db, "ledgers", lid)); if (ls.exists() && (ls.data() || {}).kind === "event") await logOnly(lid, "join"); } catch {}
      }
      closeSheet(); await setCurrent(lid, true); setMsg(t("msg.joined"), true); setTimeout(() => setMsg(""), 3000);
    } catch (err) { $("jnGo").disabled = false; sheetErr(err && err.code === "permission-denied" ? t("join.denied") : errText(err, t("join.fail"))); }
  };
  $("jnGo").addEventListener("click", go);
  $("jnIn").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  $("jnX").addEventListener("click", () => { if (ledgers.length) closeSheet(); else openCreate(false); });
}

let shareArm = null;
function openShare() {
  const L = cur(); if (!L) return closeSheet();
  const owner = L.owner === uid;
  const link = location.origin + location.pathname + "?join=" + L.inviteCode;
  const sorted = L.members.slice().sort((a, b) => (a === L.owner ? -1 : b === L.owner ? 1 : memberName(L, a).localeCompare(memberName(L, b))));
  openSheet("share", `<h2>${esc(t("share.title", { name: L.name }))}</h2>
    <p>${t("share.body")}</p>
    <div class="lbl">${t("share.code")}</div><div class="code">${esc(showCode(L.inviteCode || ""))}</div>
    <button class="btn pri" id="shLink">${t("share.copyLink")}</button>
    <button class="btn sec" id="shCopy">${t("share.copyCode")}</button>
    <div class="lbl">${t("share.members", { n: L.members.length })}</div>
    ${sorted.map(id => `<div class="mem"><span>${esc(memberName(L, id))}${id === uid ? `<small>${t("common.you")}</small>` : ""}${id === L.owner ? `<small>${t("share.owner")}</small>` : ""}</span>${owner && id !== uid ? `<button class="sm${shareArm === id ? " arm" : ""}" data-rm="${esc(id)}">${shareArm === id ? t("share.removeAgain") : t("share.remove")}</button>` : ""}</div>`).join("")}
    ${owner ? `<p style="margin-top:12px">${t("share.removeNote")}</p>` : ""}
    <button class="btn plain" id="shX">${t("common.close")}</button><p class="derr" role="alert"></p>`);
  const copy = async (text, btn, label) => {
    try { await navigator.clipboard.writeText(text); btn.textContent = t("common.copied"); }
    catch { btn.textContent = t("share.copyFail"); }
    setTimeout(() => { if (btn.isConnected) btn.textContent = label; }, 2000);
  };
  $("shLink").addEventListener("click", e => copy(t("share.invite", { name: L.name, link }), e.target, t("share.copyLink")));
  $("shCopy").addEventListener("click", e => copy(showCode(L.inviteCode), e.target, t("share.copyCode")));
  $("shX").addEventListener("click", () => { shareArm = null; closeSheet(); });
  $("sheetBody").querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", async () => {
    const m = b.dataset.rm;
    if (shareArm !== m) { shareArm = m; openShare(); return; }
    shareArm = null; b.disabled = true; b.textContent = t("share.removing");
    try {
      const code = newCode(), batch = fs.writeBatch(db);
      batch.update(fs.doc(db, "ledgers", L.id), isEv(L) ? { members: fs.arrayRemove(m), inviteCode: code } : { members: fs.arrayRemove(m), ["memberNames." + m]: fs.deleteField(), inviteCode: code });
      if (isEv(L)) addHist(batch, L.id, "remove", { name: memberName(L, m) });
      if (L.inviteCode) batch.delete(fs.doc(db, "invites", L.inviteCode));
      batch.set(fs.doc(db, "invites", code), { ledgerId: L.id });
      await batch.commit();
    } catch (err) { sheetErr(errText(err, t("share.removeFail"))); b.disabled = false; }
  }));
  const lv = $("shLeave");
  if (lv) lv.addEventListener("click", async () => {
    if (shareArm !== "__leave") { shareArm = "__leave"; openShare(); return; }
    shareArm = null; lv.disabled = true; lv.textContent = t("share.leaving");
    try {
      if (isEv(L)) { await logOnly(L.id, "leave"); await fs.updateDoc(fs.doc(db, "ledgers", L.id), { members: fs.arrayRemove(uid) }); }
      else await fs.updateDoc(fs.doc(db, "ledgers", L.id), { members: fs.arrayRemove(uid), ["memberNames." + uid]: fs.deleteField() });
      closeSheet();
    }
    catch (err) { sheetErr(errText(err, t("share.leaveFail"))); lv.disabled = false; }
  });
}

/* ---------- turning on the joint account ---------- */
function openJointIntro() {
  const L = cur(); if (!L) return;
  openSheet("joint", `<h2>${t("joint.title")}</h2>
    <p>${t("joint.b1", { name: esc(L.name) })}</p>
    <p>${t("joint.b2", { zero: esc(won(0)) })}</p>
    <p>${t("joint.b3")}</p>
    <button class="btn pri" id="jaYes">${t("joint.go")}</button>
    <button class="btn plain" id="jaNo">${t("common.notNow")}</button><p class="derr" role="alert"></p>`);
  $("jaNo").addEventListener("click", closeSheet);
  $("jaYes").addEventListener("click", async () => {
    $("jaYes").disabled = true;
    try { await fs.updateDoc(fs.doc(db, "ledgers", L.id), { joint: true }); L.joint = true; closeSheet(); setType("transfer"); renderChips(); render(); }
    catch (err) { $("jaYes").disabled = false; sheetErr(errText(err, t("joint.fail"))); }
  });
}

/* ---------- "are you sure?" ---------- */
// back: reopens the sheet you came from if they cancel. run: does the work and throws to show an error.
function confirmBox({ title, body, yes, back, run, busy }) {
  openSheet("confirm", `<h2>${esc(title)}</h2>${body}
    <button class="btn dng solid" id="cfYes">${esc(yes)}</button>
    <button class="btn sec" id="cfNo">${t("common.cancel")}</button><p class="derr" role="alert"></p>`);
  $("cfNo").addEventListener("click", () => back ? back() : closeSheet());
  $("cfYes").addEventListener("click", async () => {
    const b = $("cfYes"); b.disabled = true; $("cfNo").disabled = true; b.textContent = busy || t("common.deleting");
    try { await run(); closeSheet(); }
    catch (err) { b.disabled = false; $("cfNo").disabled = false; b.textContent = yes; sheetErr(err && err.code === "auth/popup-closed-by-user" ? t("del.reauth") : errText(err, t("err.generic"))); }
  });
}

/* ---------- one-time repair of the first move ---------- */
// 1) Entries brought over from the claude.ai tracker were saved with the importer's account, so some of
//    one person's entries showed under the other. This credits each entry to the name written on it.
// 2) Entries added to the old app after the first move were never copied. This copies any that are missing.
async function houseRepair(map) {
  const ref = fs.doc(db, "ledgers", HOUSE), snap = await fs.getDoc(ref);
  if (snap.exists()) {
    const nameToUid = {}; for (const [u, n] of Object.entries(map)) nameToUid[n] = u;
    const [old, cur] = await Promise.all([fs.getDocs(fs.collection(db, "entries")), fs.getDocs(fs.collection(db, "ledgers", HOUSE, "entries"))]);
    const have = new Map(cur.docs.map(d => [d.id, d.data() || {}]));
    const ops = [];
    for (const d of old.docs) {
      const c = clean(d.id, d.data()); if (!c) continue;
      const who = nameToUid[c.byName] || c.by || uid, h = have.get(c.id);
      if (!h) ops.push([c.id, { type: c.type, amount: c.amount, category: c.category, content: c.content, at: c.at, acct: "own", by: who, byName: c.byName, createdAt: c.createdAt || Date.now() }]);
      else if (h.by !== who && (h.byName || "") === c.byName) ops.push([c.id, { ...h, by: who }]);
    }
    if (ops.length) setMsg(t("msg.updating"), true);
    for (let i = 0; i < ops.length; i += 400) {
      const b = fs.writeBatch(db);
      for (const [id, data] of ops.slice(i, i + 400)) b.set(fs.doc(db, "ledgers", HOUSE, "entries", id), data);
      await b.commit();
    }
    if (ops.length) setMsg("");
  }
  profile.fix1 = true;
  try { await fs.setDoc(fs.doc(db, "users", uid), { fix1: true }, { merge: true }); } catch {}
}

/* ---------- delete a whole calendar (owner only) ---------- */
async function deleteLedger(L) {
  if (L.id === current) { if (unsubEntries) unsubEntries(); if (unsubJoint) unsubJoint(); if (unsubEv) unsubEv(); if (unsubHist) unsubHist(); unsubEntries = unsubJoint = unsubEv = unsubHist = null; }
  for (const sub of ["entries", "history"]) {
    let s; try { s = await fs.getDocs(fs.collection(db, "ledgers", L.id, sub)); } catch (e) { if (sub === "history") continue; throw e; }
    for (let i = 0; i < s.docs.length; i += 8) { const b = fs.writeBatch(db); s.docs.slice(i, i + 8).forEach(d => b.delete(fs.doc(db, "ledgers", L.id, sub, d.id))); await b.commit(); }
  }
  const b = fs.writeBatch(db); if (L.inviteCode) b.delete(fs.doc(db, "invites", L.inviteCode)); b.delete(fs.doc(db, "ledgers", L.id)); await b.commit();
}
function askDeleteLedger(L, back = () => openSettings("cal")) {
  const others = L.members.length - 1;
  confirmBox({
    title: t("del.calTitle", { name: L.name }),
    body: `<p>${t("del.trashBody", { name: esc(L.name) })}</p>${others > 0 ? `<p>${t("del.trashAll", { n: others })}</p>` : ""}`,
    yes: t("del.trashYes"),
    back,
    run: async () => { await fs.updateDoc(fs.doc(db, "ledgers", L.id), { deletedAt: Date.now(), deletedBy: uid }); setMsg(t("msg.trashed", { name: L.name }), true); setTimeout(() => setMsg(""), 4000); }
  });
}

/* ---------- Recently deleted: calendars wait here 30 days before they're deleted for good (v16) ---------- */
const BIN_DAYS = 30, DAY_MS = 86400000;
const binList = () => allLedgers.filter(l => l.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt);
const daysLeft = l => Math.max(0, BIN_DAYS - Math.floor((Date.now() - l.deletedAt) / DAY_MS));
const purging = new Set();
function purgeExpired() {
  for (const L of allLedgers) {
    if (!L.deletedAt || L.owner !== uid || purging.has(L.id) || Date.now() - L.deletedAt < BIN_DAYS * DAY_MS) continue;
    purging.add(L.id); deleteLedger(L).catch(() => purging.delete(L.id));
  }
}
function openBin() {
  const list = binList();
  openSheet("bin", `<h2>${t("bin.title")}</h2><p>${t("bin.body")}</p>
    <div class="slist">${list.length ? list.map(l => `<div class="binrow">${avatar(l, "av-s")}<span class="bn"><b>${esc(l.name)}</b><small>${esc(fmtD(new Date(l.deletedAt).toISOString().slice(0, 10), true))} · ${esc(t("bin.left", { n: daysLeft(l) }))}${l.owner !== uid ? " · " + esc(t("bin.by", { name: memberName(l, l.owner) })) : ""}</small></span>
      ${l.owner === uid ? `<span class="ba"><button class="pg" data-pg="${esc(l.id)}">${t("bin.purge")}</button><button class="rs" data-rs="${esc(l.id)}">${t("bin.restore")}</button></span>` : ""}</div>`).join("") : `<p class="empty" style="margin:10px">${t("bin.empty")}</p>`}</div>
    <button class="btn sec" id="bnBack">${t("common.back")}</button><p class="derr" role="alert"></p>`);
  $("bnBack").addEventListener("click", () => ledgers.length ? openSettings("cal") : (closeSheet(), nextStep()));
  $("sheetBody").querySelectorAll("[data-rs]").forEach(b => b.addEventListener("click", async () => {
    const L = allLedgers.find(l => l.id === b.dataset.rs); if (!L) return;
    b.disabled = true;
    try {
      await fs.updateDoc(fs.doc(db, "ledgers", L.id), { deletedAt: fs.deleteField(), deletedBy: fs.deleteField() });
      closeSheet(); await setCurrent(L.id, true); setMsg(t("bin.restored", { name: L.name }), true); setTimeout(() => setMsg(""), 3000);
    } catch (err) { b.disabled = false; sheetErr(errText(err, t("bin.fail"))); }
  }));
  $("sheetBody").querySelectorAll("[data-pg]").forEach(b => b.addEventListener("click", () => {
    const L = allLedgers.find(l => l.id === b.dataset.pg); if (!L) return;
    confirmBox({
      title: t("bin.purgeTitle", { name: L.name }), body: `<p>${t("bin.purgeBody")}</p>`, yes: t("bin.purgeYes"), back: openBin,
      run: async () => { purging.add(L.id); await deleteLedger(L); }
    });
  }));
}

/* ---------- Settings: two tabs, Calendar and Account (v16) ---------- */
const setTabs = on => `<h2>${t("acc.title")}</h2><div class="stabs" role="tablist"><button data-st="cal" class="${on === "cal" ? "on" : ""}" role="tab" aria-selected="${on === "cal"}">${t("set.tabCal")}</button><button data-st="acc" class="${on === "acc" ? "on" : ""}" role="tab" aria-selected="${on === "acc"}">${t("set.tabAcc")}</button></div>`;
function wireTabs() { $("sheetBody").querySelectorAll("[data-st]").forEach(b => b.addEventListener("click", () => openSettings(b.dataset.st))); }
let setTab = "cal";
function openSettings(tab) {
  setTab = tab || setTab;
  if (setTab === "acc") return openAccount();
  const L = cur(), mine = binList().length;
  const go = (id, label, extra = "") => `<button class="mi" id="${id}">${label}<span class="ck">${extra}›</span></button>`;
  openSheet("account", setTabs("cal") +
    (L ? `<div class="scur">${avatar(L, "av-s")}<span><b>${esc(L.name)}</b>${isEv(L) && L.start ? `<small>${esc(evRange(L))}</small>` : ""}</span></div>
    <div class="slist">${go("stShare", t("set.share"), `${L.members.length}&ensp;`)}${isEv(L) ? go("stTrip", t("set.trip")) : ""}${go("stCur", esc(t("menu.currency", { cur: symbol(curCode()) + " " + curCode() })))}
      ${L.owner === uid ? `<button class="mi dng" id="stDel">${esc(t("menu.delete", { name: L.name }))}</button>` : `<button class="mi dng" id="stLeave">${esc(t("menu.leave", { name: L.name }))}</button>`}</div>` : "") +
    `<div class="slh">${t("set.other")}</div>
    <div class="slist">${go("stNew", t("set.newCal"))}${go("stJoin", t("menu.join"))}${go("stBin", t("bin.title"), mine ? mine + "&ensp;" : "")}</div>
    <button class="btn plain" id="stX">${t("common.close")}</button><p class="derr" role="alert"></p>`);
  wireTabs();
  $("stX").addEventListener("click", closeSheet);
  $("stNew").addEventListener("click", () => openCreate(true));
  $("stJoin").addEventListener("click", () => openJoin(""));
  $("stBin").addEventListener("click", openBin);
  if (!L) return;
  $("stShare").addEventListener("click", () => openShare());
  if ($("stTrip")) $("stTrip").addEventListener("click", openEvSettings);
  $("stCur").addEventListener("click", () => openCurrency(L));
  if ($("stDel")) $("stDel").addEventListener("click", () => askDeleteLedger(L));
  if ($("stLeave")) $("stLeave").addEventListener("click", () => confirmBox({
    title: t("menu.leave", { name: L.name }), body: `<p>${t("leave.body", { name: esc(L.name) })}</p>`, yes: t("leave.yes"), busy: t("share.leaving"),
    back: () => openSettings("cal"),
    run: async () => {
      if (isEv(L)) { await logOnly(L.id, "leave"); await fs.updateDoc(fs.doc(db, "ledgers", L.id), { members: fs.arrayRemove(uid) }); }
      else await fs.updateDoc(fs.doc(db, "ledgers", L.id), { members: fs.arrayRemove(uid), ["memberNames." + uid]: fs.deleteField() });
    }
  }));
}

/* ---------- account: name, sign out, delete account (required by Google Play) ---------- */
function openAccount() {
  const email = auth && auth.currentUser && auth.currentUser.email || "";
  setTab = "acc";
  openSheet("account", setTabs("acc") + `<p>${esc(email)}</p>
    <label for="acName">${t("acc.name")}</label><input id="acName" maxlength="30" value="${esc(myName || "")}">
    <button class="btn sec" id="acSave">${t("acc.saveName")}</button>
    <label for="acLang" style="margin-top:18px">${t("acc.lang")}</label><select id="acLang">${langOptions()}</select>
    <div class="lbl" style="margin-top:18px">${t("acc.look")}</div>
    <div class="themes"><button data-t="dark">${t("acc.dark")}</button><button data-t="light">${t("acc.light")}</button><button data-t="system">${t("acc.system")}</button></div>
    <button class="btn sec" id="acOut">${t("acc.signOut")}</button>
    <div class="lbl" style="margin-top:22px">${t("acc.delete")}</div>
    <p>${t("acc.deleteBody")}</p>
    <button class="btn dng" id="acDel">${t("acc.deleteBtn")}</button>
    <button class="btn plain" id="acX">${t("common.close")}</button>
    <p class="derr" role="alert"></p>
    <p class="legal"><a href="./privacy.html" target="_blank" rel="noopener">${t("acc.privacy")}</a></p>`);
  wireTabs();
  $("acX").addEventListener("click", closeSheet);
  $("acLang").addEventListener("change", e => { changeLang(e.target.value); openAccount(); });
  for (const b of $("sheetBody").querySelectorAll(".themes button")) { b.classList.toggle("on", b.dataset.t === themePref()); b.addEventListener("click", () => applyTheme(b.dataset.t)); }
  $("acOut").addEventListener("click", () => { closeSheet(); if (auth) au.signOut(auth); });
  $("acSave").addEventListener("click", async () => {
    const n = $("acName").value.trim(); if (!n) return sheetErr(t("name.empty"));
    $("acSave").disabled = true;
    try {
      await fs.setDoc(fs.doc(db, "users", uid), { name: n }, { merge: true });
      for (const L of ledgers) await fs.updateDoc(fs.doc(db, "ledgers", L.id), { ["memberNames." + uid]: n });
      myName = n; $("acSave").textContent = t("common.saved"); renderChips(); render();
    } catch (err) { sheetErr(errText(err, t("name.fail"))); }
    finally { $("acSave").disabled = false; }
  });
  $("acDel").addEventListener("click", () => {
    const solo = allLedgers.filter(L => L.members.length === 1).map(L => "“" + esc(L.name) + "”");
    confirmBox({
      title: t("del.accTitle"),
      body: `<p>${t("del.accSure")}</p>
        <p>${t("del.acc1")}<br>${t("del.acc2")}<br>${solo.length ? t("del.acc3", { list: solo.join(", ") }) + "<br>" : ""}${t("del.acc4")}</p>
        <p>${t("del.acc5")}</p>`,
      yes: t("del.accYes"),
      back: openAccount,
      run: deleteAccount
    });
  });
}

/* ---------- language (each person's own choice, saved on this phone) ---------- */
const langOptions = () => Object.entries(LANGS).map(([k, v]) => `<option value="${k}"${k === lang ? " selected" : ""}>${v}</option>`).join("");
function changeLang(l) {
  setLang(l); applyStatic();
  $("signLang").innerHTML = langOptions();
  if (!editingId) setType(type); else $("add").textContent = addLabel();
  resetDel(); renderBar(); renderChips(); if (isEv()) { evSetType(evType); evResetDel(); } render(); applyTheme(themePref());
}
$("signLang").addEventListener("change", e => changeLang(e.target.value));
async function deleteAccount() {
  // Ask Google to confirm it's really you first, so the final step can't fail half-way.
  if (!DEMO && au.reauthenticateWithPopup) await au.reauthenticateWithPopup(auth.currentUser, new au.GoogleAuthProvider());
  for (const L of allLedgers.slice()) {
    const ref = fs.doc(db, "ledgers", L.id), others = L.members.filter(x => x !== uid);
    if (!others.length) await deleteLedger(L);
    else if (L.owner === uid) {
      await fs.updateDoc(ref, { owner: others[0], members: fs.arrayRemove(uid), ["memberNames." + uid]: fs.deleteField() });
    } else {
      await fs.updateDoc(ref, { members: fs.arrayRemove(uid), ["memberNames." + uid]: fs.deleteField() });
    }
  }
  await fs.deleteDoc(fs.doc(db, "users", uid));
  if (au.deleteUser) await au.deleteUser(auth.currentUser); else await au.signOut(auth);
}

/* ---------- one-time move from the original two-person tracker ---------- */
// The first version kept everything in a top-level "entries" list, with "people/Charlene" and
// "people/Woojung" linking names to Google accounts. Only those two accounts can read it.
// On first sign-in this makes the shared calendar "ledgers/household" with both of them in it
// and copies every old entry into it (same ids, so running it twice changes nothing).
// The old entries are left where they are, as a backup.
const HOUSE = "household";
async function legacySetup() {
  let ppl;
  try { ppl = await fs.getDocs(fs.collection(db, "people")); } catch { return; } // not one of the original two: nothing to do
  const map = {};
  for (const d of ppl.docs) { const v = d.data() || {}; if (typeof v.uid === "string") map[v.uid] = String(v.name || d.id); }
  if (!map[uid]) return;
  if (!profile.houseDone) await houseSetup(map);
  if (!profile.fix1) await houseRepair(map);
}
async function houseSetup(map) {
  if (!myName) { myName = map[uid]; profile.name = myName; try { await fs.setDoc(fs.doc(db, "users", uid), { name: myName }, { merge: true }); } catch {} }
  const ref = fs.doc(db, "ledgers", HOUSE);
  const snap = await fs.getDoc(ref);
  const data = snap.exists() ? (snap.data() || {}) : null;
  if (!data) {
    const code = newCode(), b = fs.writeBatch(db);
    b.set(ref, { name: "JJ and Chin", owner: uid, members: Object.keys(map), memberNames: map, inviteCode: code, createdAt: Date.now(), migrated: false });
    b.set(fs.doc(db, "invites", code), { ledgerId: HOUSE });
    await b.commit();
  } else if (!(data.members || []).includes(uid)) {
    await fs.updateDoc(ref, { members: fs.arrayUnion(uid), ["memberNames." + uid]: myName });
  }
  const done = async () => { profile.houseDone = true; try { await fs.setDoc(fs.doc(db, "users", uid), { houseDone: true }, { merge: true }); } catch {} };
  if (data && data.migrated) return done();
  setMsg(t("msg.moving"), true);
  const old = await fs.getDocs(fs.collection(db, "entries"));
  const rows = old.docs.map(d => clean(d.id, d.data())).filter(Boolean);
  const nameToUid = {}; for (const [u, n] of Object.entries(map)) nameToUid[n] = u;
  for (let i = 0; i < rows.length; i += 400) {
    const b = fs.writeBatch(db);
    for (const c of rows.slice(i, i + 400)) b.set(fs.doc(db, "ledgers", HOUSE, "entries", c.id), { type: c.type, amount: c.amount, category: c.category, content: c.content, at: c.at, acct: "own", by: nameToUid[c.byName] || c.by || uid, byName: c.byName, createdAt: c.createdAt || Date.now() });
    await b.commit();
  }
  profile.fix1 = true; try { await fs.setDoc(fs.doc(db, "users", uid), { fix1: true }, { merge: true }); } catch {}
  await fs.updateDoc(ref, { migrated: true });
  await done();
  setMsg("");
}



/* ---------- side rail: every calendar's picture, for quick switching (v10) ---------- */
const DOTS_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
let railOpen = (() => { try { return localStorage.getItem("mt.rail") === "1"; } catch { return false; } })();
function renderRail() {
  $("railBtn").hidden = !uid || !ledgers.length;
  const open = railOpen && !!uid && ledgers.length > 0;
  $("rail").hidden = !open; document.body.classList.toggle("railopen", open);
  $("railBtn").setAttribute("aria-expanded", open); $("railBtn").setAttribute("aria-label", open ? t("rail.hide") : t("rail.show"));
  if (!open) return;
  const by = (a, b) => String(a.name).localeCompare(String(b.name));
  const cals = ledgers.filter(l => !isEv(l)).sort(by), evs = ledgers.filter(l => isEv(l)).sort((a, b) => String(b.start || "").localeCompare(String(a.start || "")));
  const item = l => `<button type="button" class="ri${l.id === current ? " on" : ""}" data-id="${esc(l.id)}" title="${esc(l.name)}" aria-label="${esc(l.name)}"${l.id === current ? ' aria-current="true"' : ""}>${avatar(l)}</button>`;
  $("rail").innerHTML = `<button type="button" class="rx" id="railX" aria-label="${esc(t("rail.hide"))}">${DOTS_X}</button>` +
    cals.map(item).join("") + (cals.length && evs.length ? '<span class="rsep" aria-hidden="true"></span>' : "") + evs.map(item).join("") +
    `<button type="button" class="radd" data-new="1" title="${esc(t("menu.new").replace(/^＋\s*/, ""))}" aria-label="${esc(t("menu.new").replace(/^＋\s*/, ""))}">＋</button>`;
}
function setRail(v) { railOpen = v; try { localStorage.setItem("mt.rail", v ? "1" : "0"); } catch {} renderRail(); }
$("railBtn").addEventListener("click", () => setRail(!railOpen));
$("rail").addEventListener("click", e => {
  if (e.target.closest("#railX")) return setRail(false);
  if (e.target.closest("[data-new]")) return openCreate(true);
  const b = e.target.closest(".ri[data-id]"); if (b && b.dataset.id !== current) setCurrent(b.dataset.id, true);
});

/* ---------- calendar pictures (v8) ---------- */
// Each calendar shows a picture: an uploaded photo, a chosen emoji, or (by default) its first letter on a colour.
const AV_COLORS = ["#5ab8ff", "#ff9966", "#b88cff", "#4fd1c5", "#ff7eb6", "#ffd166", "#5fd4a0", "#a9b8ff"];
const AV_EMOJI = ["🏠", "💑", "👨‍👩‍👧", "✈️", "🏝️", "⛰️", "🎉", "🎂", "🍜", "☕", "🛒", "🚗", "🎓", "💼", "💰", "🐶", "🐱", "👶", "🎄", "⚽", "🎮", "🎵", "❤️", "⭐"];
function avatar(L, cls = "") {
  if (!L) return "";
  const photo = typeof L.photo === "string" && L.photo.startsWith("data:image/") ? L.photo : "";
  if (photo) return `<span class="av ${cls}"><img src="${esc(photo)}" alt=""></span>`;
  if (L.icon) return `<span class="av emo ${cls}" aria-hidden="true">${esc(L.icon)}</span>`;
  let h = 0; for (const c of String(L.name || "?")) h = (h * 31 + c.codePointAt(0)) >>> 0;
  const ch = [...String(L.name || "?").trim()][0] || "?";
  return `<span class="av let ${cls}" style="--avc:${AV_COLORS[h % AV_COLORS.length]}" aria-hidden="true">${esc(ch.toUpperCase())}</span>`;
}
// Shrinks a photo to a 192×192 square (centre crop), small enough to keep inside the calendar itself.
function squarePhoto(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const n = 192, c = document.createElement("canvas"); c.width = c.height = n;
      const s = Math.min(img.naturalWidth, img.naturalHeight), x = (img.naturalWidth - s) / 2, y = (img.naturalHeight - s) / 2;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, n, n); g.drawImage(img, x, y, s, s, 0, 0, n, n);
      URL.revokeObjectURL(url);
      let q = 0.85, out = c.toDataURL("image/jpeg", q);
      while (out.length > 60000 && q > 0.4) { q -= 0.15; out = c.toDataURL("image/jpeg", q); }
      res(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("bad image")); };
    img.src = url;
  });
}
function openPicture() {
  const L = cur(); if (!L) return;
  let pick = { icon: L.icon || "", photo: L.photo || "" };
  const draw = () => {
    openSheet("picture", `<h2>${t("pic.title")}</h2><p>${t("pic.body")}</p>
      <div class="picprev">${avatar({ name: L.name, ...pick }, "av-xl")}</div>
      <label class="btn sec filebtn" for="picFile">${t("pic.upload")}</label><input id="picFile" type="file" accept="image/*" hidden>
      <div class="lbl">${t("pic.orIcon")}</div>
      <div class="emogrid">${AV_EMOJI.map(e => `<button type="button" class="emo${pick.icon === e && !pick.photo ? " on" : ""}" data-e="${e}">${e}</button>`).join("")}</div>
      <button class="btn plain" id="picLetter">${t("pic.letter")}</button>
      <button class="btn pri" id="picSave">${t("common.save")}</button>
      <button class="btn plain" id="picX">${t("common.cancel")}</button><p class="derr" role="alert"></p>`);
    $("picX").addEventListener("click", closeSheet);
    $("picLetter").addEventListener("click", () => { pick = { icon: "", photo: "" }; draw(); });
    $("sheetBody").querySelector(".emogrid").addEventListener("click", e => { const b = e.target.closest("[data-e]"); if (b) { pick = { icon: b.dataset.e, photo: "" }; draw(); } });
    $("picFile").addEventListener("change", async e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      try { pick = { icon: "", photo: await squarePhoto(f) }; draw(); } catch { sheetErr(t("pic.bad")); }
    });
    $("picSave").addEventListener("click", async () => {
      if (pick.icon === (L.icon || "") && pick.photo === (L.photo || "")) return closeSheet();
      $("picSave").disabled = true;
      try { await ledgerChange(L, { icon: pick.icon, photo: pick.photo }, "picture", {}); Object.assign(L, pick); closeSheet(); renderBar(); }
      catch (err) { $("picSave").disabled = false; sheetErr(errText(err, t("pic.fail"))); }
    });
  };
  draw();
}
$("avBtn").addEventListener("click", openPicture);

/* ======================= Trips & events (v7) ======================= */
// An event is a calendar with kind "event": start and end dates, an optional budget, and three kinds of entry:
//  • contribution: someone puts money into the shared account (who)
//  • expense: paid from the shared account ("pool") or by one person (paidBy), split equally among split[]
//  • settle: a payment that evens things up (from → to; either side can be "pool")
// Every change is also written to ledgers/{id}/history, shown under the trip settings (sliders) button.
const EV_CATS = ["Food", "Transport", "Lodging", "Activities", "Shopping", "Extra"];
Object.assign(CAT_COLORS, { Lodging: "#b88cff", Activities: "#ffd166", Shopping: "#ff7eb6", Contribution: "#a9b8ff", Settle: "#8d8d99" });
const isEv = (L = cur()) => !!L && L.kind === "event";
let evEntries = [], evHist = [], evReady = false, unsubEv = null, unsubHist = null;
let evType = "expense", evEditing = null, evTab = "expenses", evSplit = new Set(), evPaid = null, evWho = null, evDelArm = false, evDelTimer = null, evSplitTouched = false;

const dShort = (k, withYear) => { const d = new Date(k + "T00:00"); return isNaN(d) ? k : d.toLocaleDateString(locale(), withYear ? { year: "numeric", month: "short", day: "numeric" } : { month: "short", day: "numeric" }); };
function evRange(L) {
  if (!L.start) return "";
  const y = new Date().getFullYear(), sy = Number(L.start.slice(0, 4)), ey = Number((L.end || L.start).slice(0, 4));
  const yr = sy !== y || ey !== y;
  return L.start === L.end ? dShort(L.start, yr) : dShort(L.start, yr && sy !== ey) + " – " + dShort(L.end || L.start, yr);
}
const dayIdx = k => Math.round(new Date(k + "T12:00") / 864e5);
function evStatus(L) {
  if (!L.start) return "";
  const tk = todayKey(), end = L.end || L.start;
  if (tk < L.start) { const n = dayIdx(L.start) - dayIdx(tk); return n === 1 ? t("ev.startsTomorrow") : t("ev.startsIn", { n }); }
  if (tk > end) return t("ev.ended");
  return t("ev.dayOf", { n: dayIdx(tk) - dayIdx(L.start) + 1, total: dayIdx(end) - dayIdx(L.start) + 1 });
}
const evDefaultAt = L => { const tk = todayKey(); return !L.start || (tk >= L.start && tk <= (L.end || L.start)) ? nowLocal() : (tk < L.start ? L.start : L.end) + "T12:00"; };
const poolName = () => t("ev.pool");
const pName = (L, id) => id === "pool" ? poolName() : memberName(L, id);

function cleanEv(id, v) {
  v = v || {};
  const at = typeof v.at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v.at) ? v.at.slice(0, 16) : null;
  const amount = Number(v.amount);
  if (!at || !(amount > 0)) return null;
  const type = v.type === "contribution" || v.type === "settle" ? v.type : "expense";
  const side = x => x === "pool" ? "pool" : String(x || "");
  return { id, type, amount, at, category: type === "contribution" ? "Contribution" : type === "settle" ? "Settle" : String(v.category || "Extra"),
    content: String(v.content || ""), who: String(v.who || v.by || ""), paidBy: v.paidBy === "pool" ? "pool" : String(v.paidBy || v.by || ""),
    split: Array.isArray(v.split) ? v.split.map(String).filter(Boolean) : [], from: side(v.from), to: side(v.to),
    shares: v.shares && typeof v.shares === "object" && Object.keys(v.shares).length ? Object.fromEntries(Object.entries(v.shares).map(([k, x]) => [String(k), Number(x) || 0])) : null,
    origAmount: Number(v.origAmount) || 0, origCur: typeof v.origCur === "string" && v.origCur.length === 3 ? v.origCur : "", rate: Number(v.rate) || 0,
    by: String(v.by || ""), byName: String(v.byName || ""), createdAt: Number(v.createdAt) || 0, editedAt: Number(v.editedAt) || 0 };
}

/* ---------- live data for an event ---------- */
function subscribeEv() {
  if (unsubEv) { unsubEv(); unsubEv = null; }
  if (unsubHist) { unsubHist(); unsubHist = null; }
  evEntries = []; evHist = []; evReady = false;
  if (!db || !isEv()) return;
  const lid = current;
  unsubEv = fs.onSnapshot(fs.collection(db, "ledgers", lid, "entries"), s => {
    if (lid !== current) return;
    evEntries = s.docs.map(d => cleanEv(d.id, d.data())).filter(Boolean); evReady = true;
    if (evEditing && !evEntries.some(e => e.id === evEditing)) { evStopEdit(); setMsg(t("msg.editGone"), true); }
    renderEv();
  }, err => { evReady = true; setMsg(errText(err, t("msg.lost"))); renderEv(); });
  unsubHist = fs.onSnapshot(fs.collection(db, "ledgers", lid, "history"), s => {
    if (lid !== current) return;
    evHist = s.docs.map(d => ({ id: d.id, ...(d.data() || {}) })).sort((a, b) => (b.at || 0) - (a.at || 0));
    if (sheetKind === "history") renderHistList(); else if (sheetKind === "evset") { const c = $("esHistN"); if (c) c.textContent = evHist.length; }
  }, () => {});
}

/* ---------- change history ---------- */
// Names are written into the history (not just account ids), so it still reads well after someone leaves.
function snapE(L, e) {
  const s = { type: e.type, amount: e.amount, at: e.at, content: e.content || "" };
  if (e.origCur && e.origCur !== curCode() && e.origAmount) { s.orig = e.origAmount; s.origCur = e.origCur; s.rate = e.rate; }
  if (e.type === "contribution") s.who = pName(L, e.who);
  else if (e.type === "settle") { s.from = pName(L, e.from); s.to = pName(L, e.to); }
  else {
    s.category = e.category; s.paidBy = pName(L, e.paidBy); s.split = e.split.map(x => memberName(L, x));
    if (e.shares) s.shares = Object.entries(e.shares).map(([x, v]) => [memberName(L, x), v]);
  }
  return s;
}
function addHist(batch, lid, act, d) {
  batch.set(fs.doc(fs.collection(db, "ledgers", lid, "history")), { at: Date.now(), by: uid, byName: myName || "", act, d: { cur: curCode(), ...(d || {}) } });
}
// For a single ledger change: writes the change and its history line together (history only for events).
async function ledgerChange(L, fields, act, d) {
  const b = fs.writeBatch(db);
  b.update(fs.doc(db, "ledgers", L.id), fields);
  if (isEv(L) && act) addHist(b, L.id, act, d);
  await b.commit();
}
async function logOnly(lid, act, d) { const b = fs.writeBatch(db); addHist(b, lid, act, d); await b.commit(); }

/* ---------- totals and who owes whom ---------- */
function evTotals(L) {
  const ids = new Set(L.members);
  for (const e of evEntries) {
    if (e.type === "contribution") ids.add(e.who);
    else if (e.type === "settle") { ids.add(e.from); ids.add(e.to); }
    else { ids.add(e.paidBy); e.split.forEach(x => ids.add(x)); if (e.shares) Object.keys(e.shares).forEach(x => ids.add(x)); }
  }
  ids.delete(""); ids.delete("pool");
  const P = {}; for (const id of ids) P[id] = { put: 0, paid: 0, share: 0, got: 0, gave: 0 };
  let contrib = 0, spent = 0, poolSpent = 0, pool = 0; const byCat = {};
  for (const e of evEntries) {
    if (e.type === "contribution") { contrib += e.amount; pool += e.amount; P[e.who].put += e.amount; continue; }
    if (e.type === "settle") {
      if (e.from === "pool") pool -= e.amount; else P[e.from].gave += e.amount;
      if (e.to === "pool") pool += e.amount; else P[e.to].got += e.amount;
      continue;
    }
    spent += e.amount; byCat[e.category] = (byCat[e.category] || 0) + e.amount;
    if (e.paidBy === "pool") { poolSpent += e.amount; pool -= e.amount; } else P[e.paidBy].paid += e.amount;
    if (e.shares) { for (const [x, v] of Object.entries(e.shares)) { if (!P[x]) P[x] = { put: 0, paid: 0, share: 0, got: 0, gave: 0 }; P[x].share += v; } continue; }
    const sp = (e.split.length ? e.split : L.members).filter(x => P[x]);
    for (const x of sp) P[x].share += e.amount / sp.length;
  }
  for (const p of Object.values(P)) p.bal = p.put + p.paid + p.gave - p.share - p.got;   // + means they get money back
  return { P, contrib, spent, poolSpent, pool, byCat };
}
// The fewest payments that make everyone even. Money still in the shared account goes back to whoever is owed.
function settleUp(T) {
  const half = 10 ** -decimals(curCode()) / 2;
  const rows = Object.entries(T.P).map(([id, p]) => [id, p.bal]);
  rows.push(["pool", -T.pool]);
  const cred = rows.filter(r => r[1] > half).sort((a, b) => b[1] - a[1]).map(r => [r[0], r[1]]);
  const debt = rows.filter(r => r[1] < -half).sort((a, b) => a[1] - b[1]).map(r => [r[0], -r[1]]);
  const out = []; let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const x = Math.min(debt[i][1], cred[j][1]);
    if (x > half) out.push({ from: debt[i][0], to: cred[j][0], amt: x });
    debt[i][1] -= x; cred[j][1] -= x;
    if (debt[i][1] <= half) i++;
    if (cred[j][1] <= half) j++;
  }
  return out;
}
const roundCur = n => { const f = 10 ** decimals(curCode()); return Math.round(n * f) / f; };

/* ---------- drawing the event page ---------- */
function renderEv() {
  const L = cur(); if (!isEv(L)) return;
  $("evSub").innerHTML = `<span>${esc(evRange(L))}</span>${evStatus(L) ? `<span class="evst${evStatus(L) === t("ev.ended") ? " end" : ""}">${esc(evStatus(L))}</span>` : ""}`;
  for (const b of $("evViews").children) { const on = b.dataset.v === evTab; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); }
  $("evVExp").hidden = evTab !== "expenses"; $("evVBal").hidden = evTab !== "balances";
  const T = evTotals(L), budget = Number(L.budget) || 0;

  // budget card
  const left = budget - T.spent, pct = budget ? Math.min(100, T.spent / budget * 100) : 0;
  $("evBudget").innerHTML = `
    <div class="sums">
      <div class="sum r"><span>${t("ev.spent")}</span><b>${esc(won(T.spent))}</b></div>
      <div class="sum${budget && left < 0 ? " r" : ""}"><span>${budget ? (left < 0 ? t("ev.over") : t("ev.left")) : t("ev.budget")}</span><b>${budget ? esc(won(Math.abs(left))) : `<button class="linkbtn" id="evSetBudget">${t("ev.setBudget")}</button>`}</b></div>
      <div class="sum j"><span>${t("ev.inPool")}</span><b>${esc(won(T.pool))}</b></div>
    </div>
    ${budget ? `<div class="meter${left < 0 ? " over" : ""}" role="img" aria-label="${esc(t("ev.meterAria", { pct: Math.round(T.spent / budget * 100) }))}"><i style="width:${pct}%"></i></div>
    <p class="note">${t("ev.ofBudget", { spent: esc(won(T.spent)), budget: esc(won(budget)), pct: Math.round(T.spent / budget * 100) })}</p>` : ""}
    <div class="putin"><span class="lb">${t("ev.putIn")}</span>${Object.entries(T.P).filter(([id, p]) => p.put || L.members.includes(id)).sort((a, b) => b[1].put - a[1].put)
      .map(([id, p]) => `<span class="pp"><b>${esc(memberName(L, id))}</b>${esc(won(p.put))}</span>`).join("")}</div>`;
  const sb = $("evSetBudget"); if (sb) sb.addEventListener("click", openEvSettings);

  if (evTab === "expenses") renderEvList(L); else renderEvBal(L, T);
  renderEvForm(L);
}

function evLine(L, e) {
  const dt = new Date(e.at), when = isNaN(dt) ? e.at : dt.toLocaleDateString(locale(), { month: "short", day: "numeric" }) + " · " + e.at.slice(11, 16);
  const fx = e.origCur && e.origCur !== curCode() && e.origAmount ? ` · ${t("fx.was", { amt: money(e.origAmount, e.origCur), rate: fmtRate(e.rate) })}` : "";
  if (e.type === "contribution") return { title: e.content || t("ev.contribTitle", { name: memberName(L, e.who) }), sign: "+", cls: "j", meta: `${when} · ${t("ev.contribMeta", { name: memberName(L, e.who) })}${fx}` };
  if (e.type === "settle") return { title: t("ev.settleTitle", { from: pName(L, e.from), to: pName(L, e.to) }), sign: "", cls: "t", meta: `${when} · ${t("ev.settleMeta")}` };
  const n = (e.split.length ? e.split : L.members).length, all = L.members.every(x => e.split.includes(x)) && e.split.length === L.members.length;
  const forWho = e.shares ? t("ev.splitCustom", { list: Object.entries(e.shares).map(([x, v]) => memberName(L, x) + " " + won(v)).join(", ") })
    : all ? t("ev.splitAll", { n }) : n === 1 ? t("ev.forOne", { name: memberName(L, e.split[0]) }) : t("ev.splitN", { n });
  return { title: e.content || catName(e.category), sign: "−", cls: "r", meta: `${when} · ${catName(e.category)} · ${e.paidBy === "pool" ? t("ev.fromPool") : t("ev.paidByName", { name: memberName(L, e.paidBy) })} · ${forWho}${fx}` };
}

let evDay = null;   // the day shown in the trip's list (YYYY-MM-DD)
const addDay = (k, n) => { const d = new Date(k + "T12:00"); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
// Every day of the trip, plus any day outside it that has an entry (e.g. money put in beforehand).
function evDays(L) {
  const set = new Set(evEntries.map(e => e.at.slice(0, 10)));
  if (L.start) { let k = L.start, n = 0; const end = L.end || L.start; while (k <= end && n++ < 120) { set.add(k); k = addDay(k, 1); } }
  if (!set.size) set.add(todayKey());
  return [...set].sort();
}
function renderEvList(L) {
  const days = evDays(L), tk = todayKey(), has = new Set(evEntries.map(e => e.at.slice(0, 10)));
  if (!evDay || !days.includes(evDay)) evDay = days.includes(tk) && (has.has(tk) || !has.size || (tk >= L.start && tk <= (L.end || L.start))) ? tk : ([...has].sort().pop() || days[0]);
  const i = days.indexOf(evDay), inTrip = k => L.start && k >= L.start && k <= (L.end || L.start);
  const list = evEntries.filter(e => e.at.startsWith(evDay)).sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : (b.createdAt || 0) - (a.createdAt || 0));
  const spent = list.filter(e => e.type === "expense").reduce((a, e) => a + e.amount, 0);
  const dLabel = new Date(evDay + "T00:00").toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" });
  $("evLTitle").innerHTML = `<span>${esc(dLabel)}</span><small>${esc(inTrip(evDay) ? t("ev.dayN", { n: dayIdx(evDay) - dayIdx(L.start) + 1 }) + " / " + (dayIdx(L.end || L.start) - dayIdx(L.start) + 1) : t("ev.outside"))}</small>`;
  $("evDayTot").textContent = spent ? "−" + won(spent) : "";
  $("evDayPrev").disabled = i <= 0; $("evDayNext").disabled = i >= days.length - 1;
  let lastM = null;
  $("evDays").innerHTML = days.map(k => {
    const d = new Date(k + "T00:00"), m = d.getMonth(), showM = m !== lastM; lastM = m;
    return `<button type="button" class="dchip${k === evDay ? " on" : ""}${k === tk ? " today" : ""}${inTrip(k) ? "" : " out"}" data-k="${k}" aria-label="${esc(d.toLocaleDateString(locale(), { month: "long", day: "numeric" }))}"${k === evDay ? ' aria-current="date"' : ""}>
      <small>${esc(showM ? d.toLocaleDateString(locale(), { month: "short" }) : d.toLocaleDateString(locale(), { weekday: "narrow" }))}</small><b>${d.getDate()}</b><i${has.has(k) ? "" : ' class="no"'}></i></button>`;
  }).join("");
  const on = $("evDays").querySelector(".dchip.on");
  if (on) { const sc = $("evDays"); sc.scrollLeft = Math.max(0, on.offsetLeft - sc.clientWidth / 2 + on.offsetWidth / 2); }
  $("evList").innerHTML = list.length ? list.map(e => {
    const x = evLine(L, e);
    return `<button class="ent${evEditing === e.id ? " cur" : ""}" data-id="${esc(e.id)}"><span class="c"><b style="background:${catColor(e.category)}"></b>${esc(x.title)}</span><span class="a ${x.cls}">${x.sign}${esc(won(e.amount))}</span><span class="d">${esc(x.meta.replace(/^[^·]*· /, ""))} · ${esc(e.byName && e.by !== uid ? t("ev.loggedBy", { name: memberName(L, e.by) === t("common.someone") ? e.byName : memberName(L, e.by) }) : t("ev.loggedByYou"))}${e.editedAt ? " · " + t("list.edited") : ""}</span></button>`;
  }).join("") : `<p class="empty">${!evReady ? t("list.loading") : evEntries.length ? t("ev.noDay") : t("ev.noEntries")}</p>`;
  $("evAllN").textContent = evEntries.length ? t("ev.allN", { n: evEntries.length, d: has.size }) : "";
}
$("evDays").addEventListener("click", e => { const b = e.target.closest(".dchip"); if (b && b.dataset.k !== evDay) { evDay = b.dataset.k; renderEvList(cur()); } });
$("evDayPrev").addEventListener("click", () => { const d = evDays(cur()), i = d.indexOf(evDay); if (i > 0) { evDay = d[i - 1]; renderEvList(cur()); } });
$("evDayNext").addEventListener("click", () => { const d = evDays(cur()), i = d.indexOf(evDay); if (i < d.length - 1) { evDay = d[i + 1]; renderEvList(cur()); } });

function renderEvBal(L, T) {
  const moves = settleUp(T), ended = (L.end || L.start) < todayKey();
  $("evSetNote").textContent = ended ? t("ev.setNoteEnded") : t("ev.setNoteNow");
  $("evSettle").innerHTML = moves.length ? moves.map((m, i) => {
    const line = m.from === "pool" ? t("ev.mvPool", { to: esc(pName(L, m.to)) }) : m.to === "pool" ? t("ev.mvToPool", { from: esc(pName(L, m.from)) }) : t("ev.mvPay", { from: esc(pName(L, m.from)), to: esc(pName(L, m.to)) });
    return `<div class="mv"><span class="mvt">${line}</span><b>${esc(won(roundCur(m.amt)))}</b><button class="sm ok" data-mv="${i}">${t("ev.markPaid")}</button></div>`;
  }).join("") : `<p class="even">${evEntries.length ? t("ev.allEven") : t("ev.nothingYet")}</p>`;
  $("evSettle").querySelectorAll("[data-mv]").forEach(b => b.addEventListener("click", () => askMarkPaid(L, moves[Number(b.dataset.mv)])));

  const people = Object.entries(T.P).sort((a, b) => b[1].bal - a[1].bal);
  $("evPeople").innerHTML = people.map(([id, p]) => {
    const r = roundCur(p.bal), cls = r > 0 ? "g" : r < 0 ? "r" : "";
    const parts = [t("ev.ppPut", { amt: won(p.put) }), t("ev.ppPaid", { amt: won(p.paid) }), t("ev.ppShare", { amt: won(roundCur(p.share)) })];
    if (p.gave) parts.push(t("ev.ppSent", { amt: won(p.gave) }));
    if (p.got) parts.push(t("ev.ppGot", { amt: won(p.got) }));
    return `<div class="per"><div class="perh"><b>${esc(memberName(L, id))}${id === uid ? ` <small>${t("common.you")}</small>` : ""}</b><span class="${cls}">${r > 0 ? t("ev.getsBack", { amt: esc(won(r)) }) : r < 0 ? t("ev.owes", { amt: esc(won(-r)) }) : t("ev.even")}</span></div><div class="perd">${esc(parts.join(" · "))}</div></div>`;
  }).join("") || `<p class="empty">${t("ev.nothingYet")}</p>`;

  const cats = Object.entries(T.byCat).sort((a, b) => b[1] - a[1]), max = cats.length ? cats[0][1] : 1;
  $("evBars").innerHTML = cats.length ? cats.map(([c, v]) => `<div class="bar"><span class="nm"><b style="background:${catColor(c)}"></b>${esc(catName(c))}</span><span class="t"><i style="width:${Math.max(2, v / max * 100)}%;background:${catColor(c)}"></i></span><em>${won(v)}</em></div>`).join("") : `<p class="empty">${t("ev.noSpend")}</p>`;
}

function askMarkPaid(L, m) {
  const amt = roundCur(m.amt);
  const line = m.from === "pool" ? t("ev.mvPool", { to: esc(pName(L, m.to)) }) : m.to === "pool" ? t("ev.mvToPool", { from: esc(pName(L, m.from)) }) : t("ev.mvPay", { from: esc(pName(L, m.from)), to: esc(pName(L, m.to)) });
  openSheet("markpaid", `<h2>${t("ev.markTitle")}</h2><p>${line} <b>${esc(won(amt))}</b></p><p>${t("ev.markBody")}</p>
    <button class="btn pri" id="mpYes">${t("ev.markYes")}</button><button class="btn plain" id="mpNo">${t("common.cancel")}</button><p class="derr" role="alert"></p>`);
  $("mpNo").addEventListener("click", closeSheet);
  $("mpYes").addEventListener("click", async () => {
    $("mpYes").disabled = true;
    try {
      const data = { type: "settle", amount: amt, from: m.from, to: m.to, at: nowLocal(), content: "", category: "Settle", by: uid, byName: myName, createdAt: Date.now() };
      const b = fs.writeBatch(db), ref = fs.doc(fs.collection(db, "ledgers", L.id, "entries"));
      b.set(ref, data); addHist(b, L.id, "entry.add", { e: snapE(L, cleanEv(ref.id, data)) });
      await b.commit(); closeSheet();
    } catch (err) { $("mpYes").disabled = false; sheetErr(errText(err, t("err.save"))); }
  });
}
function askUndoSettle(L, e) {
  const x = evLine(L, e);
  confirmBox({ title: t("ev.undoTitle"), body: `<p>${esc(x.title)} <b>${esc(won(e.amount))}</b></p><p>${t("ev.undoBody")}</p>`, yes: t("ev.undoYes"),
    run: async () => { const b = fs.writeBatch(db); b.delete(fs.doc(db, "ledgers", L.id, "entries", e.id)); addHist(b, L.id, "entry.del", { e: snapE(L, e) }); await b.commit(); } });
}

/* ---------- the event entry form ---------- */
// v9: an entry can be in another currency (converted with a rate), and an expense can be split in exact amounts.
let evCur = null, evRateIn = "", evRateSrc = "", evMode = "equal", evShareVals = {};
const fxMem = {}, fxUsed = {};   // fxUsed: the rate this trip last saved, per currency
const entCur = () => evCur || curCode();
const fxOn = () => entCur() !== curCode();
const evRate = () => fxOn() ? (Number(String(evRateIn).replace(/,/g, "")) || 0) : 1;
const evOrig = () => Number($("evAmt").value.replace(/,/g, "")) || 0;
const toBase = v => roundCur(v * evRate());
const fmtRate = r => String(Math.round(r * 1e4) / 1e4);
// Today's rate from the European Central Bank (free, no sign-up). Fails quietly when offline or for currencies it doesn't cover.
async function fetchRate(from, to) {
  const k = from + to;
  if (fxMem[k]) return fxMem[k];
  try {
    const r = await fetch(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`);
    if (!r.ok) return null;
    const j = await r.json(), v = j && j.rates && Number(j.rates[to]);
    if (!(v > 0)) return null;
    return fxMem[k] = { rate: v, date: String(j.date || "") };
  } catch { return null; }
}
async function pickRate() {
  if (!fxOn()) { evRateIn = ""; evRateSrc = ""; renderFx(); return; }
  const c = entCur(), L = cur();
  // The rate this group used last time for this currency comes first (it's what their cards actually charged).
  const last = fxUsed[L.id + c] ? { rate: fxUsed[L.id + c] } : evEntries.filter(e => e.origCur === c && e.rate > 0).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (last) { evRateIn = fmtRate(last.rate); evRateSrc = t("fx.srcLast"); renderFx(); return; }
  evRateIn = ""; evRateSrc = t("fx.srcLoading"); renderFx();
  const got = await fetchRate(c, curCode());
  if (entCur() !== c || !isEv(L) || current !== L.id) return;
  if (got) { evRateIn = fmtRate(got.rate); evRateSrc = t("fx.srcEcb", { date: got.date ? dShort(got.date, true) : "" }); }
  else evRateSrc = t("fx.srcNone");
  renderFx();
}
function renderFx() {
  const on = fxOn();
  $("evFx").hidden = !on;
  $("evCurSel").classList.toggle("fx", on);
  if (on) {
    $("evFxLbl").textContent = t("fx.rateLbl", { a: entCur(), b: curCode() });
    if (document.activeElement !== $("evRate")) $("evRate").value = evRateIn;
    const o = evOrig(), r = evRate();
    $("evFxOut").textContent = o > 0 && r > 0 ? "≈ " + won(toBase(o)) : "";
    $("evFxSrc").textContent = evRateSrc;
  }
  evSplitHint();
}

function evSetType(ty) {
  evType = ty;
  $("evTyExp").classList.toggle("on", ty === "expense"); $("evTyCon").classList.toggle("on", ty === "contribution");
  $("evTyExp").setAttribute("aria-pressed", ty === "expense"); $("evTyCon").setAttribute("aria-pressed", ty === "contribution");
  $("evCatBox").hidden = ty !== "expense"; $("evSplitBox").hidden = ty !== "expense";
  $("evWhoLbl").textContent = ty === "expense" ? t("ev.paidBy") : t("ev.from");
  $("evWhoBox").classList.toggle("wide", ty !== "expense");
  $("evTxtLbl").textContent = t("f.contentOpt");
  $("evTxt").placeholder = ty === "expense" ? t("ev.phExpense") : t("ev.phContrib");
  $("evAdd").classList.toggle("tr", ty === "contribution");
  $("evAdd").textContent = evEditing ? t("f.saveChanges") : ty === "expense" ? t("ev.addExpense") : t("ev.addContrib");
  $("evErr").textContent = "";
  renderEvForm(cur());
}
function renderEvForm(L) {
  if (!isEv(L)) return;
  $("evAmtLbl").textContent = t("ev.amountLbl"); $("evAmt").inputMode = decimals(entCur()) ? "decimal" : "numeric";
  $("evAmt").placeholder = money(0, entCur());
  const cs = [curCode(), ...CURRENCIES.filter(c => c !== curCode())];
  if (!cs.includes(entCur())) cs.push(entCur());
  $("evCurSel").innerHTML = cs.map(c => `<option value="${c}"${c === entCur() ? " selected" : ""}>${esc(symbol(c) === c ? c : symbol(c) + " " + c)}</option>`).join("");
  // categories
  const was = $("evCat").value;
  $("evCat").innerHTML = EV_CATS.map(c => `<option value="${c}">${esc(catName(c))}</option>`).join("");
  if (was && EV_CATS.includes(was)) $("evCat").value = was;
  // paid by / from
  const mem = L.members.slice().sort((a, b) => a === uid ? -1 : b === uid ? 1 : memberName(L, a).localeCompare(memberName(L, b)));
  if (evType === "expense") {
    // Default: the shared account once anyone has put money in, otherwise yourself (decided once the entries have loaded).
    if (evPaid === null && evReady) evPaid = evEntries.some(e => e.type === "contribution") ? "pool" : uid;
    const shown = evPaid === null ? uid : evPaid;
    const opts = [["pool", poolName()], ...mem.map(id => [id, memberName(L, id) + (id === uid ? " " + t("common.you") : "")])];
    if (!opts.some(o => o[0] === shown)) opts.push([shown, memberName(L, shown)]);
    $("evWho").innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}"${v === shown ? " selected" : ""}>${esc(l)}</option>`).join("");
    $("evWho").classList.toggle("joint", shown === "pool");
  } else {
    if (!evWho) evWho = uid;
    const opts = mem.map(id => [id, memberName(L, id) + (id === uid ? " " + t("common.you") : "")]);
    if (!opts.some(o => o[0] === evWho)) opts.push([evWho, memberName(L, evWho)]);
    $("evWho").innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}"${v === evWho ? " selected" : ""}>${esc(l)}</option>`).join("");
    $("evWho").classList.remove("joint");
  }
  // split between
  if (!evSplitTouched && !evEditing) evSplit = new Set(L.members);
  const ids = [...new Set([...mem, ...evSplit])];
  const all = L.members.every(x => evSplit.has(x));
  for (const b of $("evModes").children) { const on = b.dataset.m === evMode; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }
  $("evSplit").innerHTML = `<button type="button" class="chip all${all ? " on" : ""}" data-all="1">${t("ev.everyone")}</button>` +
    ids.map(id => `<button type="button" class="chip${evSplit.has(id) ? " on" : ""}" data-s="${esc(id)}" aria-pressed="${evSplit.has(id)}">${esc(memberName(L, id))}</button>`).join("");
  // exact amounts: one box per chosen person, in the entry's currency
  const chosen = ids.filter(id => evSplit.has(id));
  $("evShares").hidden = evMode !== "exact";
  if (evMode === "exact") {
    const focused = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.sh;
    $("evShares").innerHTML = chosen.map(id => `<div class="shr"><label for="sh_${esc(id)}">${esc(memberName(L, id))}${id === uid ? ` <small>${t("common.you")}</small>` : ""}</label>
      <input id="sh_${esc(id)}" data-sh="${esc(id)}" type="text" inputmode="${decimals(entCur()) ? "decimal" : "numeric"}" autocomplete="off" placeholder="${esc(money(0, entCur()))}" value="${esc(evShareVals[id] || "")}"></div>`).join("") +
      `<button type="button" class="linkbtn" id="evFill">${t("ev.fillRest")}</button>`;
    if (focused) { const f = $("sh_" + focused); if (f) { f.focus(); const v = f.value; f.value = ""; f.value = v; } }
  }
  renderFx();
}
const shareSum = () => [...evSplit].reduce((a, id) => a + (Number(String(evShareVals[id] || "").replace(/,/g, "")) || 0), 0);
function evSplitHint() {
  const n = evSplit.size, a = evOrig(), em = v => money(v, entCur());
  if (evMode === "exact" && n) {
    const left = Math.round((a - shareSum()) * 100) / 100, half = 10 ** -decimals(entCur()) / 2;
    const el = $("evSplitHint");
    el.className = "hint " + (Math.abs(left) < half && a > 0 ? "okc" : left < 0 ? "badc" : "");
    el.textContent = !(a > 0) ? t("ev.exactFirst") : Math.abs(left) < half ? t("ev.exactDone") : left > 0 ? t("ev.exactLeft", { amt: em(left), total: em(a) }) : t("ev.exactOver", { amt: em(-left) });
    return;
  }
  $("evSplitHint").className = "hint";
  $("evSplitHint").textContent = !n ? t("ev.pickSomeone") : a > 0 ? t("ev.each", { amt: fxOn() ? em(a / n) + " (" + won(toBase(a) / n) + ")" : won(roundCur(a / n)), n }) : n === 1 ? t("ev.onlyOne") : t("ev.eachN", { n });
}
$("evTyExp").addEventListener("click", () => evSetType("expense"));
$("evTyCon").addEventListener("click", () => evSetType("contribution"));
$("evWho").addEventListener("change", e => { if (evType === "expense") evPaid = e.target.value; else evWho = e.target.value; $("evWho").classList.toggle("joint", evType === "expense" && evPaid === "pool"); });
$("evSplit").addEventListener("click", e => {
  const b = e.target.closest(".chip"); if (!b) return; const L = cur(); evSplitTouched = true;
  if (b.dataset.all) { const all = L.members.every(x => evSplit.has(x)); evSplit = all ? new Set() : new Set(L.members); }
  else { evSplit.has(b.dataset.s) ? evSplit.delete(b.dataset.s) : evSplit.add(b.dataset.s); }
  renderEvForm(L);
});
$("evModes").addEventListener("click", e => { const b = e.target.closest("[data-m]"); if (!b || b.dataset.m === evMode) return; evMode = b.dataset.m; evSplitTouched = true; renderEvForm(cur()); });
$("evShares").addEventListener("input", e => { const i = e.target.closest("[data-sh]"); if (!i) return; i.value = fmtAmt(i.value, entCur()); evShareVals[i.dataset.sh] = i.value; evSplitHint(); });
$("evShares").addEventListener("click", e => {
  if (e.target.id !== "evFill") return;
  // Splits whatever is still unassigned equally between the people whose box is empty.
  const a = evOrig(), empty = [...evSplit].filter(id => !(Number(String(evShareVals[id] || "").replace(/,/g, "")) > 0));
  const left = a - shareSum(); if (!(left > 0) || !empty.length) return;
  const f = 10 ** decimals(entCur()), each = Math.floor(left / empty.length * f) / f;
  empty.forEach((id, i) => { const v = i === empty.length - 1 ? Math.round((left - each * (empty.length - 1)) * f) / f : each; evShareVals[id] = fmtAmt(String(v), entCur()); });
  renderEvForm(cur());
});
$("evCurSel").addEventListener("change", e => {
  const prev = evOrig(); evCur = e.target.value === curCode() ? null : e.target.value;
  $("evAmt").value = prev ? fmtAmt(String(prev), entCur()) : "";
  for (const k of Object.keys(evShareVals)) evShareVals[k] = evShareVals[k] ? fmtAmt(evShareVals[k], entCur()) : "";
  renderEvForm(cur()); pickRate();
});
$("evRate").addEventListener("input", e => { e.target.value = e.target.value.replace(/[^\d.,]/g, ""); evRateIn = e.target.value; evRateSrc = t("fx.srcYours"); renderFx(); });
$("evAmt").addEventListener("input", e => { e.target.value = fmtAmt(e.target.value, entCur()); renderFx(); });
$("evAmt").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("evTxt").focus(); } });
$("evViews").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (!b || b.dataset.v === evTab) return; evTab = b.dataset.v; renderEv(); });
$("evList").addEventListener("click", e => {
  const b = e.target.closest(".ent[data-id]"); if (!b) return;
  const en = evEntries.find(x => x.id === b.dataset.id); if (!en) return;
  if (en.type === "settle") askUndoSettle(cur(), en); else evStartEdit(en);
});

function evResetDel() { evDelArm = false; clearTimeout(evDelTimer); $("evDel").classList.remove("arm"); $("evDel").textContent = t("f.delete"); }
function evStartEdit(e) {
  evEditing = e.id;
  const fx = e.origCur && e.origCur !== curCode() && e.rate > 0;
  evCur = fx ? e.origCur : null; evRateIn = fx ? fmtRate(e.rate) : ""; evRateSrc = fx ? t("fx.srcSaved") : "";
  const orig = fx ? e.origAmount : e.amount;
  evShareVals = {}; evMode = "equal";
  if (e.type === "expense") {
    evPaid = e.paidBy; evSplit = new Set(e.split); evSplitTouched = true;
    if (e.shares) { evMode = "exact"; for (const [id, v] of Object.entries(e.shares)) evShareVals[id] = fmtAmt(String(fx ? Math.round(v / e.rate * 100) / 100 : v), entCur()); }
  } else evWho = e.who;
  evSetType(e.type);
  $("evDt").value = e.at; $("evAmt").value = fmtAmt(String(orig), entCur()); $("evTxt").value = e.content;
  if (e.type === "expense") { if (![...$("evCat").options].some(o => o.value === e.category)) $("evCat").insertAdjacentHTML("beforeend", `<option value="${esc(e.category)}">${esc(catName(e.category))}</option>`); $("evCat").value = e.category; }
  $("evEditNote").hidden = false; $("evCancel").hidden = false; $("evDel").hidden = false; evResetDel();
  $("evTyExp").disabled = $("evTyCon").disabled = true;
  renderEvForm(cur()); renderEvList(cur());
  $("evForm").scrollIntoView({ behavior: "smooth", block: "start" });
}
function evClearForm() {
  const L = cur();
  $("evAmt").value = ""; $("evTxt").value = ""; $("evDt").value = L ? evDefaultAt(L) : nowLocal(); $("evErr").textContent = "";
  evShareVals = {}; evMode = "equal";
  if (evCur && L && !evEditing) pickRate();   // keep the currency picked for the next entry (handy abroad)
}
function evStopEdit() {
  if (!evEditing) return;
  evEditing = null; evSplitTouched = false; evPaid = null; evWho = null; evCur = null; evRateIn = ""; evRateSrc = "";
  $("evEditNote").hidden = true; $("evCancel").hidden = true; $("evDel").hidden = true; evResetDel();
  $("evTyExp").disabled = $("evTyCon").disabled = false;
  evClearForm(); evSetType(evType); if (isEv()) renderEvList(cur());
}
$("evCancel").addEventListener("click", evStopEdit);
$("evDel").addEventListener("click", async () => {
  const b = $("evDel");
  if (!evDelArm) { evDelArm = true; b.classList.add("arm"); b.textContent = t("f.tapAgain"); evDelTimer = setTimeout(evResetDel, 4000); return; }
  const L = cur(), en = evEntries.find(x => x.id === evEditing); if (!L || !en) return;
  b.disabled = true;
  try { const bt = fs.writeBatch(db); bt.delete(fs.doc(db, "ledgers", L.id, "entries", en.id)); addHist(bt, L.id, "entry.del", { e: snapE(L, en) }); await bt.commit(); evStopEdit(); }
  catch (err) { $("evErr").textContent = errText(err, t("err.delete")); }
  finally { b.disabled = false; evResetDel(); }
});
$("evForm").addEventListener("submit", async e => {
  e.preventDefault();
  const L = cur(); if (!isEv(L)) return;
  const orig = evOrig(), at = $("evDt").value, content = $("evTxt").value.trim();
  const miss = [];
  if (!at) miss.push(t("f.missDate"));
  if (!(orig > 0)) miss.push(t("f.missAmount"));
  if (miss.length) { $("evErr").textContent = t("f.pleaseAdd", { list: miss.length > 1 ? miss[0] + t("f.and") + miss[1] : miss[0] }); return; }
  if (fxOn() && !(evRate() > 0)) { $("evErr").textContent = t("fx.needRate", { a: entCur(), b: curCode() }); return; }
  if (evType === "expense" && !evSplit.size) { $("evErr").textContent = t("ev.pickSomeone"); return; }
  const amount = toBase(orig);
  if (!(amount > 0)) { $("evErr").textContent = t("f.pleaseAdd", { list: t("f.missAmount") }); return; }
  let shares = null;
  if (evType === "expense" && evMode === "exact") {
    const half = 10 ** -decimals(entCur()) / 2;
    if (Math.abs(orig - shareSum()) >= half) { $("evErr").textContent = t("ev.exactMismatch", { sum: money(shareSum(), entCur()), total: money(orig, entCur()) }); return; }
    // Converted to the trip's currency; the last person absorbs any rounding so the shares add up exactly.
    const ids = [...evSplit]; shares = {}; let acc = 0;
    ids.forEach((id, i) => { const v = i === ids.length - 1 ? roundCur(amount - acc) : toBase(Number(String(evShareVals[id] || "0").replace(/,/g, "")) || 0); shares[id] = v; acc += v; });
    for (const id of ids) if (!(shares[id] > 0)) { delete shares[id]; evSplit.delete(id); }
  }
  const fx = fxOn() ? { origAmount: orig, origCur: entCur(), rate: evRate() } : { origAmount: null, origCur: null, rate: null };
  if (fxOn()) fxUsed[L.id + entCur()] = evRate();
  const data = evType === "expense"
    ? { type: "expense", amount, at: at.slice(0, 16), content, category: $("evCat").value, paidBy: $("evWho").value || uid, split: [...evSplit], shares, ...fx }
    : { type: "contribution", amount, at: at.slice(0, 16), content, category: "Contribution", who: $("evWho").value || uid, ...fx };
  const wasEditing = evEditing;
  $("evAdd").disabled = true; $("evErr").textContent = "";
  try {
    const b = fs.writeBatch(db);
    if (wasEditing) {
      const before = evEntries.find(x => x.id === wasEditing);
      const ref = fs.doc(db, "ledgers", L.id, "entries", wasEditing);
      b.update(ref, { ...data, editedAt: Date.now(), editedBy: uid });
      addHist(b, L.id, "entry.edit", { before: snapE(L, before), after: snapE(L, cleanEv(wasEditing, { ...before, ...data })) });
    } else {
      const ref = fs.doc(fs.collection(db, "ledgers", L.id, "entries")), full = { ...data, by: uid, byName: myName, createdAt: Date.now() };
      b.set(ref, full); addHist(b, L.id, "entry.add", { e: snapE(L, cleanEv(ref.id, full)) });
    }
    await b.commit();
    if (wasEditing) evStopEdit(); else evClearForm();
    evDay = data.at.slice(0, 10); renderEvList(L); renderEvForm(L);
    if (document.activeElement) document.activeElement.blur();
    $("evAdd").textContent = wasEditing ? t("f.savedOk") : t("f.added");
    setTimeout(() => { $("evAdd").textContent = evEditing ? t("f.saveChanges") : evType === "expense" ? t("ev.addExpense") : t("ev.addContrib"); }, 1500);
  } catch (err) { $("evErr").textContent = errText(err, t("err.save")); }
  finally { $("evAdd").disabled = false; }
});

/* ---------- trip settings (sliders): dates, budget, currency, change history ---------- */
const parseAmt = s => Number(String(s || "").replace(/,/g, "")) || 0;
function openEvSettings() {
  const L = cur(); if (!isEv(L)) return;
  openSheet("evset", `<h2>${t("es.title")}</h2><p>${t("es.body")}</p>
    <div class="two"><div><label for="esStart">${t("es.start")}</label><input id="esStart" type="date" value="${esc(L.start || "")}"></div>
    <div><label for="esEnd">${t("es.end")}</label><input id="esEnd" type="date" value="${esc(L.end || "")}"></div></div>
    <label for="esBud" style="margin-top:12px">${t("es.budget", { sym: esc(symbol(curCode())) })}</label>
    <input id="esBud" type="text" inputmode="${decimals(curCode()) ? "decimal" : "numeric"}" autocomplete="off" placeholder="${esc(t("es.noBudget"))}" value="${esc(L.budget ? fmtAmt(String(L.budget)) : "")}">
    <button class="btn pri" id="esSave">${t("f.saveChanges")}</button>
    <div class="lbl" style="margin-top:20px">${t("es.more")}</div>
    <div class="setlist">
      <button class="mi" id="esHist">${t("es.history")}<span class="ck"><span id="esHistN">${evHist.length}</span> ›</span></button>
      <button class="mi" id="esCur">${esc(t("menu.currency", { cur: symbol(curCode()) + " " + curCode() }))}<span class="ck">›</span></button>
      <button class="mi" id="esShare">${t("es.members", { n: L.members.length })}<span class="ck">›</span></button>
    </div>
    <button class="btn plain" id="esX">${t("common.close")}</button><p class="derr" role="alert"></p>`);
  $("esBud").addEventListener("input", e => { e.target.value = fmtAmt(e.target.value); });
  $("esX").addEventListener("click", closeSheet);
  $("esHist").addEventListener("click", openHistory);
  $("esCur").addEventListener("click", () => openCurrency(L));
  $("esShare").addEventListener("click", () => openShare());
  $("esSave").addEventListener("click", async () => {
    const s = $("esStart").value, en = $("esEnd").value || s, bud = parseAmt($("esBud").value);
    if (!s) return sheetErr(t("es.needStart"));
    if (en < s) return sheetErr(t("es.badDates"));
    const fields = {}, b = fs.writeBatch(db);
    if (s !== L.start || en !== L.end) { fields.start = s; fields.end = en; addHist(b, L.id, "dates", { from: [L.start || "", L.end || ""], to: [s, en] }); }
    if (bud !== (Number(L.budget) || 0)) { fields.budget = bud; addHist(b, L.id, "budget", { from: Number(L.budget) || 0, to: bud }); }
    if (!Object.keys(fields).length) return closeSheet();
    b.update(fs.doc(db, "ledgers", L.id), { start: s, end: en, budget: bud });
    $("esSave").disabled = true;
    try { await b.commit(); Object.assign(L, { start: s, end: en, budget: bud }); closeSheet(); renderEv(); }
    catch (err) { $("esSave").disabled = false; sheetErr(errText(err, t("err.save"))); }
  });
}


let histShown = 30;
function openHistory() {
  histShown = 30;
  openSheet("history", `<h2>${t("hist.title")}</h2><p>${t("hist.body")}</p><div id="histList" class="hist"></div>
    <button class="btn sec" id="hsMore" hidden>${t("hist.more")}</button>
    <button class="btn plain" id="hsBack">${t("common.back")}</button>`);
  $("hsBack").addEventListener("click", openEvSettings);
  $("hsMore").addEventListener("click", () => { histShown += 30; renderHistList(); });
  renderHistList();
}
function histMoney(n, d) { return money(Number(n) || 0, (d && d.cur) || curCode()); }
const histAmt = (s, d) => histMoney(s.amount, d) + (s.origCur ? ` (${money(s.orig, s.origCur)})` : "");
const histSplit = (s, d) => s.shares ? s.shares.map(([n, v]) => n + " " + histMoney(v, d)).join(", ") : (s.split || []).join(", ") || "—";
function histEntry(s, d) {
  if (!s) return "";
  const amt = histAmt(s, d);
  if (s.type === "contribution") return t("hist.eContrib", { name: s.who || "?", amt }) + (s.content ? ` · ${s.content}` : "");
  if (s.type === "settle") return t("hist.eSettle", { from: s.from || "?", to: s.to || "?", amt });
  return `${s.content || catName(s.category || "Extra")} · ${amt} · ${s.paidBy === poolName() || s.paidBy === "pool" ? t("ev.fromPool") : t("ev.paidByName", { name: s.paidBy || "?" })} · ${t("hist.forList", { list: histSplit(s, d) })}`;
}
function histDiff(a, b, d) {
  if (!a || !b) return [];
  const out = [], f = (k, show) => { const x = show(a), y = show(b); if (x !== y) out.push(`${t("hist.f." + k)}: ${x} → ${y}`); };
  f("amount", s => histAmt(s, d));
  f("date", s => (s.at || "").replace("T", " "));
  if (b.type === "expense") {
    f("category", s => catName(s.category || "Extra"));
    f("paidBy", s => s.paidBy || "?");
    f("split", s => histSplit(s, d));
  } else if (b.type === "contribution") f("from", s => s.who || "?");
  f("content", s => s.content || "—");
  return out;
}
function histText(h) {
  const d = h.d || {}, who = h.byName || t("common.someone");
  const dr = x => x && x[0] ? (x[0] === x[1] ? dShort(x[0], true) : dShort(x[0], true) + " – " + dShort(x[1], true)) : "—";
  switch (h.act) {
    case "created": return { main: t("hist.created", { who }), sub: d.name || "" };
    case "entry.add": return { main: t(d.e && d.e.type === "contribution" ? "hist.addContrib" : d.e && d.e.type === "settle" ? "hist.addSettle" : "hist.addExpense", { who }), sub: histEntry(d.e, d) };
    case "entry.edit": return { main: t("hist.edit", { who, what: (d.after && (d.after.content || catName(d.after.category || ""))) || t("hist.anEntry") }), sub: histDiff(d.before, d.after, d).join("\n") || histEntry(d.after, d) };
    case "entry.del": return { main: t(d.e && d.e.type === "settle" ? "hist.delSettle" : "hist.del", { who }), sub: histEntry(d.e, d) };
    case "budget": return { main: t("hist.budget", { who }), sub: `${d.from ? histMoney(d.from, d) : t("es.noBudget")} → ${d.to ? histMoney(d.to, d) : t("es.noBudget")}` };
    case "dates": return { main: t("hist.dates", { who }), sub: `${dr(d.from)} → ${dr(d.to)}` };
    case "currency": return { main: t("hist.currency", { who }), sub: `${d.from || "KRW"} → ${d.to || ""}` };
    case "rename": return { main: t("hist.rename", { who }), sub: `${d.from || ""} → ${d.to || ""}` };
    case "picture": return { main: t("hist.picture", { who }), sub: "" };
    case "join": return { main: t("hist.join", { who }), sub: "" };
    case "leave": return { main: t("hist.leave", { who }), sub: "" };
    case "remove": return { main: t("hist.remove", { who, name: d.name || t("common.someone") }), sub: "" };
    default: return { main: who, sub: h.act || "" };
  }
}
function renderHistList() {
  const el = $("histList"); if (!el) return;
  const rows = evHist.slice(0, histShown);
  el.innerHTML = rows.length ? rows.map(h => {
    const x = histText(h), when = h.at ? new Date(h.at).toLocaleString(locale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    return `<div class="hrow"><div class="hmain">${esc(x.main)}</div>${x.sub ? `<div class="hsub">${esc(x.sub)}</div>` : ""}<div class="hwhen">${esc(when)}</div></div>`;
  }).join("") : `<p class="empty">${t("hist.none")}</p>`;
  $("hsMore").hidden = evHist.length <= histShown;
}

/* ---------- sign-in ---------- */
function resetAll() {
  if (unsubEntries) unsubEntries(); if (unsubJoint) unsubJoint(); if (unsubLedgers) unsubLedgers();
  if (unsubEv) unsubEv(); if (unsubHist) unsubHist();
  unsubEntries = unsubJoint = unsubLedgers = unsubEv = unsubHist = null;
  evEntries = []; evHist = []; evEditing = null; evPaid = evWho = null; evSplitTouched = false;
  entries = []; jointAll = []; ledgers = []; allLedgers = []; dataWin = null; ledgersLoaded = false; current = null; myName = null; profile = {};
  filter = "all"; selDay = null; page = 1; editingId = null; ready = false;
  $("editNote").hidden = true; $("cancelEdit").hidden = true; $("delEdit").hidden = true; setType("spending");
  closeSheet(); renderBar(); renderChips();
}

$("gbtn").addEventListener("click", async () => {
  const m = $("signMsg"); m.textContent = "";
  const provider = new au.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try { await au.signInWithPopup(auth, provider); }
  catch (err) {
    if (err && (err.code === "auth/popup-blocked" || err.code === "auth/operation-not-supported-in-this-environment")) { try { await au.signInWithRedirect(auth, provider); return; } catch (e2) { err = e2; } }
    if (err && err.code === "auth/popup-closed-by-user") return;
    m.textContent = err && err.code === "auth/unauthorized-domain" ? t("signin.domain") : t("signin.fail");
  }
});

setLang(lang); applyStatic(); $("signLang").innerHTML = langOptions(); setType(type);
setView(view); renderChips(); render(); applyTheme(themePref());

(async () => {
  if (!firebaseConfig || !firebaseConfig.apiKey || /PASTE/.test(firebaseConfig.apiKey)) {
    setMsg(t("msg.setup")); $("add").disabled = true; ready = true; render(); return;
  }
  try {
    const [a, auMod, fsMod] = await Promise.all([import(FB + "firebase-app.js"), import(FB + "firebase-auth.js"), import(FB + "firebase-firestore.js")]);
    au = auMod; fs = fsMod;
    const app = a.initializeApp(firebaseConfig);
    auth = au.getAuth(app); db = fs.getFirestore(app);
  } catch (e) {
    setMsg(t("msg.loadFail")); ready = true; render(); return;
  }
  au.getRedirectResult(auth).catch(() => {});
  au.onAuthStateChanged(auth, async user => {
    resetAll();
    uid = user ? user.uid : null;
    $("signin").hidden = !!user;
    if (!user) { setMsg(""); ready = true; renderBar(); render(); return; }
    setMsg(t("msg.loadingCals"), true);
    try { const p = await fs.getDoc(fs.doc(db, "users", uid)); profile = p.exists() ? (p.data() || {}) : {}; } catch { profile = {}; }
    if (uid !== (user && user.uid)) return;
    myName = typeof profile.name === "string" && profile.name.trim() ? profile.name.trim() : null;
    try { await legacySetup(); } catch (e) { setMsg(t("msg.moveFail")); }
    if (uid !== (user && user.uid)) return;
    renderBar();
    startLedgers();
    nextStep();
  });
})();

if (!DEMO && "serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
