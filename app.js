import { firebaseConfig } from "./config.js";

const FB = globalThis.MT_FIREBASE_BASE || "https://www.gstatic.com/firebasejs/13.1.0/";
const DEMO = !!globalThis.MT_FIREBASE_BASE;
const APP = "Shared Money Tracker";
const CATS = {
  spending: ["Food","Transport","Household","Apparel","Insurance","Sports","Investment","Hospital","Extra"],
  income: ["Salary","Interest","Extra"],
  transfer: []
};
const CAT_COLORS = { Food:"#ff9966", Transport:"#5ab8ff", Household:"#b88cff", Apparel:"#ff7eb6", Insurance:"#9fb0c8", Sports:"#ffd166", Investment:"#4fd1c5", Hospital:"#ff6b6b", Extra:"#8d8d99", Salary:"#5fd4a0", Interest:"#5fd4a0", Transfer:"#a9b8ff" };
const catColor = c => CAT_COLORS[c] || "#8d8d99";
const normCat = c => c === "Boxing" ? "Sports" : c;   // old entries used "Boxing"
const PAGE = 5, TREND_MONTHS = 12;
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const won = n => (n < 0 ? "−" : "") + "₩" + Math.abs(Math.round(n)).toLocaleString("en-US");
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
let entries = [], jointAll = [], ready = false;
let uid = null, myName = null, profile = {}, ledgers = [], ledgersLoaded = false, current = null;
let fs = null, au = null, db = null, auth = null;
let unsubEntries = null, unsubJoint = null, unsubLedgers = null, sheetKind = null;
let pendingJoin = (() => { try { const p = new URLSearchParams(location.search); const c = normCode(p.get("join")); if (c) { p.delete("join"); history.replaceState(null, "", location.pathname + (p.toString() ? "?" + p : "") + location.hash); } return c || null; } catch { return null; } })();

const cur = () => ledgers.find(l => l.id === current) || null;
const memberName = (L, id) => (L && L.memberNames && L.memberNames[id]) || "Someone";
const entryName = e => { const L = cur(); return (L && L.memberNames && L.memberNames[e.by]) || e.byName || "Someone"; };

function setMsg(text, info) { const m = $("msg"); if (!text) { m.hidden = true; return; } m.hidden = false; m.textContent = text; m.className = "msg" + (info ? " info" : ""); }
function errText(err, fallback) {
  const c = err && err.code;
  if (c === "permission-denied") return "You don't have access to do that here.";
  if (c === "unavailable") return "No connection. Check your internet and try again.";
  return fallback;
}

/* ---------- entry form ---------- */
const addLabel = () => editingId ? "Save changes" : type === "transfer" ? "Move to joint account" : "Add entry";
function setType(t) {
  type = t; const tr = t === "transfer";
  for (const [id, v] of [["tSp","spending"],["tIn","income"],["tTr","transfer"]]) { $(id).classList.toggle("on", t === v); $(id).setAttribute("aria-pressed", t === v); }
  const was = $("cat").value;
  $("cat").innerHTML = CATS[t].map(c => `<option>${c}</option>`).join("");
  if (CATS[t].includes(was)) $("cat").value = was;
  $("catBox").hidden = tr; $("acctRow").hidden = tr;
  $("acctLbl").textContent = t === "income" ? "Received in" : "Paid from";
  $("txtLbl").textContent = t === "spending" ? "Content" : "Content (optional)";
  $("txt").placeholder = tr ? "e.g. Monthly contribution" : "What was it for?";
  $("add").classList.toggle("in", t === "income"); $("add").classList.toggle("tr", tr);
  $("add").textContent = addLabel();
  $("err").textContent = "";
}
function setAcct(a) { acct = a; $("acctSel").value = a; $("acctSel").classList.toggle("joint", a === "joint"); }
$("tSp").addEventListener("click", () => setType("spending"));
$("tIn").addEventListener("click", () => setType("income"));
$("tTr").addEventListener("click", () => setType("transfer"));
$("acctSel").addEventListener("change", e => setAcct(e.target.value));
setType("spending");
$("dt").value = nowLocal();
const fmtAmt = d => d ? Number(d).toLocaleString("en-US") : "";
$("amt").addEventListener("input", e => { e.target.value = fmtAmt(e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 13)); });
$("amt").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("txt").focus(); } });

function resetDel() { delArm = false; clearTimeout(delTimer); $("delEdit").classList.remove("arm"); $("delEdit").textContent = "Delete entry"; }
function startEdit(e) {
  editingId = e.id;
  setType(e.type); setAcct(e.acct);
  $("dt").value = e.at;
  $("amt").value = fmtAmt(String(e.amount));
  if (e.type !== "transfer") {
    if (![...$("cat").options].some(o => o.value === e.category)) $("cat").insertAdjacentHTML("beforeend", `<option>${esc(e.category)}</option>`);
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
  if (!delArm) { delArm = true; b.classList.add("arm"); b.textContent = "Tap again to delete"; delTimer = setTimeout(resetDel, 4000); return; }
  const id = editingId; b.disabled = true;
  try { await fs.deleteDoc(fs.doc(db, "ledgers", current, "entries", id)); stopEdit(); }
  catch (err) { $("err").textContent = errText(err, "Couldn't delete. Try again."); }
  finally { b.disabled = false; resetDel(); }
});

$("form").addEventListener("submit", async e => {
  e.preventDefault();
  const amount = Number($("amt").value.replace(/\D/g, ""));
  const at = $("dt").value, content = $("txt").value.trim();
  const miss = [];
  if (!at) miss.push("the date and time");
  if (!(amount > 0)) miss.push("the amount");
  if (type === "spending" && !content) miss.push("what it was for (Content)");
  if (miss.length) { $("err").textContent = "Please add " + miss.join(", ").replace(/, ([^,]*)$/, " and $1") + "."; return; }
  if (!db || !uid) { $("err").textContent = "Sign in first."; return; }
  if (!current) { $("err").textContent = "Create or join a calendar first."; return; }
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
    $("add").textContent = wasEditing ? "Saved ✓" : "Added ✓";
    setTimeout(() => { $("add").textContent = addLabel(); }, 1500);
  } catch (err) { $("err").textContent = errText(err, "Couldn't save. Try again."); }
  finally { $("add").disabled = false; }
});

/* ---------- month view ---------- */
function setMonth(y, m) { ym = { y, m }; selDay = null; page = 1; subscribeEntries(); render(); }
$("prev").addEventListener("click", () => setMonth(ym.m ? ym.y : ym.y - 1, ym.m ? ym.m - 1 : 11));
$("next").addEventListener("click", () => setMonth(ym.m < 11 ? ym.y : ym.y + 1, ym.m < 11 ? ym.m + 1 : 0));
$("seg").addEventListener("click", e => { const b = e.target.closest("button[data-f]"); if (!b) return; filter = b.dataset.f; page = 1; renderChips(); render(); });
$("cal").addEventListener("click", e => { const b = e.target.closest(".day[data-d]"); if (!b) return; selDay = selDay === b.dataset.d ? null : b.dataset.d; page = 1; render(); });
$("whole").addEventListener("click", () => { selDay = null; page = 1; render(); });
$("pager").addEventListener("click", e => { const b = e.target.closest("button[data-p]"); if (!b || b.disabled) return; page = Number(b.dataset.p); render(); $("lTitle").scrollIntoView({ behavior: "smooth", block: "nearest" }); });
$("list").addEventListener("click", e => { const b = e.target.closest(".ent[data-id]"); if (!b) return; const en = entries.find(x => x.id === b.dataset.id); if (en) startEdit(en); });

function renderChips() {
  const L = cur(), ids = L ? L.members : [];
  if (filter !== "all" && filter !== "joint" && !ids.includes(filter)) filter = "all";
  const chips = [["all", "Everyone"], ...ids.map(id => [id, memberName(L, id) + (id === uid ? " (you)" : "")]), ["joint", "Joint"]];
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
  const mk = ym.y + "-" + pad(ym.m + 1), joint = filter === "joint";
  $("mlabel").textContent = new Date(ym.y, ym.m, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
  const month = entries.filter(e => e.at.startsWith(mk) && role(e));
  let inc = 0, sp = 0, moved = 0, skipped = 0; const byCat = {}, byDay = {};
  for (const e of month) {
    const r = role(e), d = e.at.slice(0, 10); byDay[d] = byDay[d] || { i: 0, s: 0 };
    if (r.dir === "in") { inc += e.amount; byDay[d].i += e.amount; }
    else if (r.dir === "out") { byDay[d].s += e.amount; if (r.tr) moved += e.amount; else { sp += e.amount; byCat[e.category] = (byCat[e.category] || 0) + e.amount; } }
    else skipped += e.amount;
  }
  const isNow = mk === todayKey().slice(0, 7), inL = joint ? "Money in" : "Income", spL = joint ? "Money out" : "Spending";
  $("lIn").textContent = inL; $("lSp").textContent = spL;
  $("lNet").textContent = joint ? (isNow ? "Balance now" : "Month-end balance") : "Net balance";
  $("sIn").textContent = won(inc); $("sSp").textContent = won(sp);
  let net = inc - sp - moved;
  if (joint) { net = 0; for (const e of jointAll) { if (e.at.slice(0, 7) > mk) continue; const r = role(e); if (r) net += r.dir === "in" ? e.amount : -e.amount; } }
  $("sNet").textContent = won(net); $("sNet").style.color = net < 0 ? "var(--r)" : net > 0 ? "var(--g)" : "";
  const nt = $("note");
  nt.textContent = moved ? won(moved) + " moved to the joint account this month. It comes out of the net balance but isn’t counted as spending."
    : skipped ? won(skipped) + " moved into the joint account this month isn’t counted here, since it’s money moving between your own accounts."
    : joint ? "Deposits from members, plus anything paid in or out of the joint account. The balance started at ₩0." : "";
  nt.hidden = !nt.textContent;

  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]); const max = cats.length ? cats[0][1] : 1;
  $("bars").innerHTML = cats.length ? cats.map(([c, v]) => `<div class="bar"><span class="nm"><b style="background:${catColor(c)}"></b>${esc(c)}</span><span class="t"><i style="width:${Math.max(2, v / max * 100)}%;background:${catColor(c)}"></i></span><em>${won(v)}</em></div>`).join("") : `<p class="empty">No spending this month.</p>`;

  const first = new Date(ym.y, ym.m, 1).getDay(), days = new Date(ym.y, ym.m + 1, 0).getDate(), tk = todayKey();
  let h = ["S","M","T","W","T","F","S"].map(d => `<div class="dow">${d}</div>`).join("") + "<div></div>".repeat(first);
  for (let d = 1; d <= days; d++) {
    const k = mk + "-" + pad(d), t = byDay[k];
    h += `<button class="day${k === tk ? " today" : ""}${k === selDay ? " sel" : ""}" data-d="${k}" aria-label="${k}"><span class="n">${d}</span>${t && t.i ? `<span class="p">+${short(t.i)}</span>` : ""}${t && t.s ? `<span class="m">−${short(t.s)}</span>` : ""}</button>`;
  }
  $("cal").innerHTML = h;

  const shown = (selDay ? month.filter(e => e.at.startsWith(selDay)) : month).slice().sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : (b.createdAt || 0) - (a.createdAt || 0));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  if (page > pages) page = pages;
  $("lTitle").textContent = (selDay ? new Date(selDay + "T00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "Entries") + (shown.length ? ` · ${shown.length}` : "");
  $("whole").hidden = !selDay;
  $("list").innerHTML = shown.length ? shown.slice((page - 1) * PAGE, page * PAGE).map(e => {
    const r = role(e), tr = r.tr, dt = new Date(e.at);
    const when = isNaN(dt) ? e.at : dt.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " · " + e.at.slice(11, 16);
    const sign = r.dir === "in" ? "+" : r.dir === "out" ? "−" : "↔ ", cls = tr ? "t" : r.dir === "in" ? "g" : "r";
    const what = tr ? "To joint account" : e.category + (e.acct === "joint" && !joint ? " · Joint account" : "");
    return `<button class="ent${editingId === e.id ? " cur" : ""}" data-id="${esc(e.id)}"><span class="c"><b style="background:${catColor(e.category)}"></b>${esc(e.content || (tr ? "Moved to joint account" : e.category))}</span><span class="a ${cls}">${sign}${won(e.amount)}</span><span class="d">${esc(when)} · ${esc(what)} · ${esc(entryName(e))}${e.editedAt ? " · edited" : ""}</span></button>`;
  }).join("") : `<p class="empty">${!current && ready ? "Create or join a calendar to start." : ready ? (selDay ? "No entries on this day." : "No entries this month.") : "Loading entries…"}</p>`;
  $("pager").innerHTML = pages > 1
    ? `<button data-p="${page - 1}" aria-label="Previous page"${page === 1 ? " disabled" : ""}>‹</button>` +
      pageList(pages, page).map(n => n ? `<button data-p="${n}" class="${n === page ? "on" : ""}" aria-label="Page ${n}"${n === page ? ' aria-current="page"' : ""}>${n}</button>` : "<span>…</span>").join("") +
      `<button data-p="${page + 1}" aria-label="Next page"${page === pages ? " disabled" : ""}>›</button>`
    : "";
  $("leg").innerHTML = `<span style="--c:var(--g)">${inL}</span><span style="--c:var(--r)">${spL}</span>`;
  drawTrend();
}

/* ---------- six-month trend ---------- */
// Months shown in the chart: the 12 months up to this month (or up to the month being viewed, if later),
// stretched back to include the month being viewed if it is older.
function trendRange() {
  const now = new Date(), nowI = now.getFullYear() * 12 + now.getMonth(), selI = ym.y * 12 + ym.m;
  const end = Math.max(nowI, selI), start = Math.min(end - (TREND_MONTHS - 1), selI - 1);
  return { start, end };
}
function trendMonths() {
  const { start, end } = trendRange(), out = [];
  for (let i = start; i <= end; i++) { const y = Math.floor(i / 12), m = i % 12; out.push({ y, m, key: y + "-" + pad(m + 1) }); }
  return out;
}
let trendScrolledTo = null;
function drawTrend() {
  const sc = $("tscroll"), svg = $("trendSvg"), H = sc.clientHeight, VW = sc.clientWidth;
  const ms = trendMonths(), tot = {};
  for (const m of ms) tot[m.key] = { i: 0, s: 0 };
  for (const e of entries) { const t = tot[e.at.slice(0, 7)]; if (!t) continue; const r = role(e); if (!r) continue; if (r.dir === "in") t.i += e.amount; else if (r.dir === "out" && !r.tr) t.s += e.amount; }
  // one-line takeaway about the month being viewed
  const spL = filter === "joint" ? "money out" : "spending", withData = ms.filter(m => tot[m.key].i || tot[m.key].s);
  const si = ms.findIndex(m => m.y === ym.y && m.m === ym.m), c = tot[ms[si].key], p = si > 0 ? tot[ms[si - 1].key] : null;
  let ins = withData.length ? `Average ${spL} <b>${won(withData.reduce((a, m) => a + tot[m.key].s, 0) / withData.length)}</b> a month over ${withData.length} month${withData.length > 1 ? "s" : ""}.` : "No entries in these months yet.";
  if (p && p.s > 0 && c.s > 0) { const ch = Math.round((c.s - p.s) / p.s * 100); ins += ch === 0 ? ` ${MONTHS[ms[si].m]} matches ${MONTHS[ms[si - 1].m]}.` : ` ${MONTHS[ms[si].m]} is <b>${Math.abs(ch)}% ${ch > 0 ? "higher" : "lower"}</b> than ${MONTHS[ms[si - 1].m]}.`; }
  $("insight").innerHTML = ins;
  if (!VW || !H) return;
  const top = Math.max(1, ...ms.map(m => Math.max(tot[m.key].i, tot[m.key].s)));
  const step = 10 ** Math.floor(Math.log10(top)), nice = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(k => k * step).find(v => v >= top);
  const T = 16, B = 26, ph = H - T - B, gw = Math.max(58, VW / Math.min(ms.length, 6)), W = gw * ms.length;
  const bw = Math.max(6, Math.min(18, gw * 0.24)), y = v => T + ph - v / nice * ph;
  $("yax").innerHTML = [0, 0.5, 1].map(f => `<span style="top:${y(nice * f)}px">${f ? short(nice * f) : "0"}</span>`).join("");
  let h = "";
  for (const f of [0, 0.5, 1]) h += `<line x1="0" x2="${W}" y1="${y(nice * f)}" y2="${y(nice * f)}" stroke="${f ? "#22222a" : "#34343d"}"${f ? ' stroke-dasharray="2 4"' : ""}/>`;
  ms.forEach((m, i) => {
    const cx = gw * i + gw / 2, t = tot[m.key], sel = i === si, op = sel ? 1 : .5;
    const bar = (v, x, col) => v ? `<rect x="${x}" y="${y(v)}" width="${bw}" height="${Math.max(1, T + ph - y(v))}" rx="3" fill="${col}" opacity="${op}"/>` : "";
    const lab = MONTHS[m.m] + (m.m === 0 || i === 0 ? " ’" + String(m.y).slice(2) : "");
    h += `<g class="grp" data-y="${m.y}" data-m="${m.m}"><title>${MONTHS[m.m]} ${m.y}: in ${won(t.i)}, out ${won(t.s)}</title>` +
      (sel ? `<rect x="${cx - gw / 2 + 3}" y="${T - 12}" width="${gw - 6}" height="${ph + 12 + B}" rx="8" fill="#ffffff" fill-opacity="0.05"/>` : "") +
      `<rect x="${cx - gw / 2}" y="${T - 12}" width="${gw}" height="${ph + 12 + B}" fill="transparent"/>` +
      bar(t.i, cx - bw - 2, "#5fd4a0") + bar(t.s, cx + 2, "#ff7b7b") +
      `<text x="${cx}" y="${H - 7}" text-anchor="middle" font-size="11.5" font-weight="${sel ? 600 : 400}" fill="${sel ? "#f3f3f6" : "#8d8d99"}">${lab}</text></g>`;
  });
  svg.setAttribute("width", W); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = h;
  // keep the month being viewed in sight, without fighting the person's own swiping
  const want = ms[si].key + "|" + W;
  if (trendScrolledTo !== want) { trendScrolledTo = want; const prevB = sc.style.scrollBehavior; sc.style.scrollBehavior = "auto"; sc.scrollLeft = Math.max(0, gw * si + gw / 2 - VW / 2); sc.style.scrollBehavior = prevB; }
}
$("trendSvg").addEventListener("click", e => { const g = e.target.closest(".grp"); if (!g) return; const yy = Number(g.dataset.y), mm = Number(g.dataset.m); if (yy !== ym.y || mm !== ym.m) setMonth(yy, mm); });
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
function subscribeEntries() {
  if (unsubEntries) { unsubEntries(); unsubEntries = null; }
  entries = []; ready = false;
  if (!db || !current) { ready = true; render(); return; }
  const r = trendRange(), key = i => Math.floor(i / 12) + "-" + pad(i % 12 + 1);
  const start = key(r.start), end = key(r.end + 1);
  const timer = setTimeout(() => setMsg("Can't reach the shared data right now. Check your connection — entries will appear when it's back."), 10000);
  const q = fs.query(fs.collection(db, "ledgers", current, "entries"), fs.where("at", ">=", start), fs.where("at", "<", end));
  unsubEntries = fs.onSnapshot(q, s => {
    clearTimeout(timer); if (!sheetKind) setMsg("");
    entries = s.docs.map(d => clean(d.id, d.data())).filter(Boolean); ready = true;
    if (editingId && !entries.some(e => e.id === editingId)) { stopEdit(); setMsg("The entry you were editing was deleted or moved to another month.", true); }
    render();
  }, err => { clearTimeout(timer); ready = true; setMsg(errText(err, "Lost connection to the shared data. Close and reopen the app.")); render(); });
}
// Every joint-account entry ever, for the running balance.
function subscribeJoint() {
  if (unsubJoint) { unsubJoint(); unsubJoint = null; }
  jointAll = [];
  if (!db || !current) return;
  const q = fs.query(fs.collection(db, "ledgers", current, "entries"), fs.where("acct", "==", "joint"));
  unsubJoint = fs.onSnapshot(q, s => { jointAll = s.docs.map(d => clean(d.id, d.data())).filter(Boolean); render(); }, () => {});
}

async function setCurrent(id, save) {
  if (id === current) { renderBar(); return; }
  current = id; filter = "all"; selDay = null; page = 1;
  if (editingId) stopEdit();
  renderBar(); renderChips(); subscribeEntries(); subscribeJoint();
  if (save && id && profile.current !== id) { profile.current = id; try { await fs.setDoc(fs.doc(db, "users", uid), { current: id }, { merge: true }); } catch {} }
}

function renderBar() {
  const L = cur();
  $("head").hidden = !L;
  $("acctBtn").hidden = !uid;
  if (L) { $("tName").textContent = L.name; endRename(); }
  const sorted = ledgers.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  $("ledgerSel").innerHTML = (ledgers.length > 1 ? `<option value="" disabled>Switch calendar</option>` : "") +
    sorted.map(l => `<option value="${esc(l.id)}"${l.id === current ? " selected" : ""}>${esc(l.name)}</option>`).join("") +
    `<option value="__new">＋ New calendar…</option><option value="__join">Join with a code…</option>`;
  if (L) $("ledgerSel").value = L.id;
}
$("ledgerSel").addEventListener("change", e => {
  const v = e.target.value;
  if (v === "__new") { e.target.value = current || ""; openCreate(true); }
  else if (v === "__join") { e.target.value = current || ""; openJoin(""); }
  else if (v) setCurrent(v, true);
});
$("shareBtn").addEventListener("click", () => openShare());
$("acctBtn").addEventListener("click", () => openAccount());

/* rename the calendar (any member can) */
function endRename() { $("tnRow").hidden = false; $("renRow").hidden = true; }
$("renBtn").addEventListener("click", () => { const L = cur(); if (!L) return; $("renIn").value = L.name; $("tnRow").hidden = true; $("renRow").hidden = false; $("renIn").focus(); });
$("renX").addEventListener("click", endRename);
async function saveRename() {
  const L = cur(), v = $("renIn").value.trim();
  if (!L || !v || v === L.name) return endRename();
  $("renSave").disabled = true;
  try { await fs.updateDoc(fs.doc(db, "ledgers", L.id), { name: v }); endRename(); }
  catch (err) { setMsg(errText(err, "Couldn't rename the calendar. Try again.")); }
  finally { $("renSave").disabled = false; }
}
$("renSave").addEventListener("click", saveRename);
$("renIn").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); saveRename(); } if (e.key === "Escape") endRename(); });

function startLedgers() {
  const q = fs.query(fs.collection(db, "ledgers"), fs.where("members", "array-contains", uid));
  unsubLedgers = fs.onSnapshot(q, s => {
    ledgers = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(l => Array.isArray(l.members));
    ledgersLoaded = true;
    if ($("msg").textContent.startsWith("Loading your calendars")) setMsg("");
    const next = current && ledgers.some(l => l.id === current) ? current
      : profile.current && ledgers.some(l => l.id === profile.current) ? profile.current
      : ledgers.some(l => l.id === HOUSE) ? HOUSE
      : ledgers.length ? ledgers.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0].id : null;
    if (next !== current) setCurrent(next, false); else { renderBar(); renderChips(); render(); }
    if (sheetKind === "share") openShare();
    nextStep();
  }, err => setMsg(errText(err, "Couldn't load your calendars. Close and reopen the app.")));
}

/* ---------- pop-up sheets ---------- */
function openSheet(kind, html) { sheetKind = kind; $("sheetBody").innerHTML = html; $("sheet").hidden = false; const f = $("sheetBody").querySelector("input"); if (f && kind !== "share" && kind !== "account") setTimeout(() => f.focus(), 50); }
function closeSheet() { sheetKind = null; $("sheet").hidden = true; $("sheetBody").innerHTML = ""; }
function sheetErr(t) { const e = $("sheetBody").querySelector(".derr"); if (e) e.textContent = t; }
$("sheet").addEventListener("click", e => { if (e.target.id === "sheet" && (sheetKind === "share" || sheetKind === "account")) closeSheet(); });

function nextStep() {
  if (!uid || sheetKind) return;
  if (!myName) return openName();
  if (!ledgersLoaded) return;
  if (pendingJoin) { const c = pendingJoin; pendingJoin = null; return openJoin(c); }
  if (!ledgers.length) return openCreate(false);
}

function openName() {
  openSheet("name", `<h2>What's your name?</h2><p>People you share a calendar with will see this name on your entries.</p>
    <input id="nmIn" maxlength="30" autocomplete="name" enterkeyhint="done" placeholder="Your name" value="${esc((auth.currentUser && auth.currentUser.displayName || "").split(" ")[0])}">
    <button class="btn pri" id="nmGo">Continue</button><p class="derr" role="alert"></p>`);
  const go = async () => {
    const n = $("nmIn").value.trim();
    if (!n) return sheetErr("Please type your name.");
    $("nmGo").disabled = true;
    try { await fs.setDoc(fs.doc(db, "users", uid), { name: n }, { merge: true }); myName = n; profile.name = n; closeSheet(); renderBar(); nextStep(); }
    catch (err) { sheetErr(errText(err, "Couldn't save your name. Try again.")); $("nmGo").disabled = false; }
  };
  $("nmGo").addEventListener("click", go);
  $("nmIn").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
}

function openCreate(canCancel) {
  openSheet("create", `<h2>${canCancel ? "New calendar" : "Start your calendar"}</h2>
    <p>A calendar is a shared money book for one household. Invite family to it with a code.</p>
    <label for="cnIn">Calendar name</label><input id="cnIn" maxlength="40" enterkeyhint="done" placeholder="e.g. Our household">
    <button class="btn pri" id="cnGo">Create calendar</button>
    <button class="btn sec" id="cnJoin">I have an invite code</button>
    ${canCancel ? `<button class="btn plain" id="cnX">Cancel</button>` : ""}<p class="derr" role="alert"></p>`);
  const go = async () => {
    const name = $("cnIn").value.trim();
    if (!name) return sheetErr("Please give the calendar a name.");
    $("cnGo").disabled = true;
    try {
      const ref = fs.doc(fs.collection(db, "ledgers")), code = newCode(), b = fs.writeBatch(db);
      b.set(ref, { name, owner: uid, members: [uid], memberNames: { [uid]: myName }, inviteCode: code, createdAt: Date.now() });
      b.set(fs.doc(db, "invites", code), { ledgerId: ref.id });
      await b.commit();
      closeSheet(); profile.current = null; await setCurrent(ref.id, true);
    } catch (err) { sheetErr(errText(err, "Couldn't create the calendar. Try again.")); $("cnGo").disabled = false; }
  };
  $("cnGo").addEventListener("click", go);
  $("cnIn").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  $("cnJoin").addEventListener("click", () => openJoin(""));
  if (canCancel) $("cnX").addEventListener("click", closeSheet);
}

function openJoin(code) {
  openSheet("join", `<h2>Join a calendar</h2><p>Type the invite code someone shared with you.</p>
    <label for="jnIn">Invite code</label><input id="jnIn" maxlength="13" autocapitalize="characters" autocomplete="off" enterkeyhint="go" placeholder="ABCDE-12345" value="${esc(code ? showCode(code) : "")}">
    <button class="btn pri" id="jnGo">Join</button>
    <button class="btn plain" id="jnX">${ledgers.length ? "Cancel" : "Back"}</button><p class="derr" role="alert"></p>`);
  const go = async () => {
    const c = normCode($("jnIn").value);
    if (c.length !== 10) return sheetErr("Invite codes have 10 letters and numbers, like ABCDE-12345.");
    $("jnGo").disabled = true;
    try {
      const inv = await fs.getDoc(fs.doc(db, "invites", c));
      if (!inv.exists()) { $("jnGo").disabled = false; return sheetErr("That code didn't work. It may be mistyped, or the owner made a new code."); }
      const lid = inv.data().ledgerId;
      if (!ledgers.some(l => l.id === lid)) await fs.updateDoc(fs.doc(db, "ledgers", lid), { members: fs.arrayUnion(uid), ["memberNames." + uid]: myName, via: c });
      closeSheet(); await setCurrent(lid, true); setMsg("You joined the calendar.", true); setTimeout(() => setMsg(""), 3000);
    } catch (err) { $("jnGo").disabled = false; sheetErr(err && err.code === "permission-denied" ? "That code didn't work. Ask for a new one." : errText(err, "Couldn't join. Try again.")); }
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
  openSheet("share", `<h2>Share “${esc(L.name)}”</h2>
    <p>Anyone with this code can join, and see, add, edit and delete entries. Share it only with family or people you trust.</p>
    <div class="lbl">Invite code</div><div class="code">${esc(showCode(L.inviteCode || ""))}</div>
    <button class="btn pri" id="shLink">Copy invite link</button>
    <button class="btn sec" id="shCopy">Copy code</button>
    <div class="lbl">Members (${L.members.length})</div>
    ${sorted.map(id => `<div class="mem"><span>${esc(memberName(L, id))}${id === uid ? "<small>(you)</small>" : ""}${id === L.owner ? "<small>· owner</small>" : ""}</span>${owner && id !== uid ? `<button class="sm${shareArm === id ? " arm" : ""}" data-rm="${esc(id)}">${shareArm === id ? "Tap again to remove" : "Remove"}</button>` : ""}</div>`).join("")}
    ${owner ? `<p style="margin-top:12px">Removing someone also changes the invite code, so the old code stops working.</p><button class="btn dng" id="shDelCal">Delete this calendar</button>` : `<button class="btn dng${shareArm === "__leave" ? " arm" : ""}" id="shLeave">${shareArm === "__leave" ? "Tap again to leave" : "Leave this calendar"}</button>`}
    <button class="btn plain" id="shX">Close</button><p class="derr" role="alert"></p>`);
  const copy = async (text, btn, label) => {
    try { await navigator.clipboard.writeText(text); btn.textContent = "Copied ✓"; }
    catch { btn.textContent = "Copy didn't work — press and hold the code instead"; }
    setTimeout(() => { if (btn.isConnected) btn.textContent = label; }, 2000);
  };
  $("shLink").addEventListener("click", e => copy(`Join my ${APP} calendar “${L.name}”: ${link}`, e.target, "Copy invite link"));
  $("shCopy").addEventListener("click", e => copy(showCode(L.inviteCode), e.target, "Copy code"));
  $("shX").addEventListener("click", () => { shareArm = null; closeSheet(); });
  $("sheetBody").querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", async () => {
    const m = b.dataset.rm;
    if (shareArm !== m) { shareArm = m; openShare(); return; }
    shareArm = null; b.disabled = true; b.textContent = "Removing…";
    try {
      const code = newCode(), batch = fs.writeBatch(db);
      batch.update(fs.doc(db, "ledgers", L.id), { members: fs.arrayRemove(m), ["memberNames." + m]: fs.deleteField(), inviteCode: code });
      if (L.inviteCode) batch.delete(fs.doc(db, "invites", L.inviteCode));
      batch.set(fs.doc(db, "invites", code), { ledgerId: L.id });
      await batch.commit();
    } catch (err) { sheetErr(errText(err, "Couldn't remove them. Try again.")); b.disabled = false; }
  }));
  if ($("shDelCal")) $("shDelCal").addEventListener("click", () => { shareArm = null; askDeleteLedger(L); });
  const lv = $("shLeave");
  if (lv) lv.addEventListener("click", async () => {
    if (shareArm !== "__leave") { shareArm = "__leave"; openShare(); return; }
    shareArm = null; lv.disabled = true; lv.textContent = "Leaving…";
    try { await fs.updateDoc(fs.doc(db, "ledgers", L.id), { members: fs.arrayRemove(uid), ["memberNames." + uid]: fs.deleteField() }); closeSheet(); }
    catch (err) { sheetErr(errText(err, "Couldn't leave. Try again.")); lv.disabled = false; }
  });
}

/* ---------- "are you sure?" ---------- */
// back: reopens the sheet you came from if they cancel. run: does the work and throws to show an error.
function confirmBox({ title, body, yes, back, run }) {
  openSheet("confirm", `<h2>${esc(title)}</h2>${body}
    <button class="btn dng" id="cfYes" style="background:#2a1616">${esc(yes)}</button>
    <button class="btn sec" id="cfNo">Cancel</button><p class="derr" role="alert"></p>`);
  $("cfNo").addEventListener("click", () => back ? back() : closeSheet());
  $("cfYes").addEventListener("click", async () => {
    const b = $("cfYes"); b.disabled = true; $("cfNo").disabled = true; b.textContent = "Deleting…";
    try { await run(); closeSheet(); }
    catch (err) { b.disabled = false; $("cfNo").disabled = false; b.textContent = yes; sheetErr(err && err.code === "auth/popup-closed-by-user" ? "You need to confirm with Google to continue. Try again." : errText(err, "Something went wrong. Try again.")); }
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
    if (ops.length) setMsg("Updating your entries…", true);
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
  if (L.id === current) { if (unsubEntries) unsubEntries(); if (unsubJoint) unsubJoint(); unsubEntries = unsubJoint = null; }
  const s = await fs.getDocs(fs.collection(db, "ledgers", L.id, "entries"));
  for (let i = 0; i < s.docs.length; i += 8) { const b = fs.writeBatch(db); s.docs.slice(i, i + 8).forEach(d => b.delete(fs.doc(db, "ledgers", L.id, "entries", d.id))); await b.commit(); }
  const b = fs.writeBatch(db); if (L.inviteCode) b.delete(fs.doc(db, "invites", L.inviteCode)); b.delete(fs.doc(db, "ledgers", L.id)); await b.commit();
}
function askDeleteLedger(L) {
  const others = L.members.length - 1;
  confirmBox({
    title: `Delete “${L.name}”?`,
    body: `<p>This permanently deletes the calendar and <b>every entry in it</b>${others ? `, for <b>all ${L.members.length} members</b>. ${others === 1 ? "The other member loses" : "The other members lose"} it too` : ""}.</p>
      <p>Deleted entries can’t be recovered.</p>`,
    yes: "Yes, delete this calendar",
    back: openShare,
    run: async () => { await deleteLedger(L); setMsg(`“${L.name}” was deleted.`, true); setTimeout(() => setMsg(""), 3000); }
  });
}

/* ---------- account: name, sign out, delete account (required by Google Play) ---------- */
function openAccount() {
  const email = auth && auth.currentUser && auth.currentUser.email || "";
  openSheet("account", `<h2>Account</h2><p>${esc(email)}</p>
    <label for="acName">Your name</label><input id="acName" maxlength="30" value="${esc(myName || "")}">
    <button class="btn sec" id="acSave">Save name</button>
    <button class="btn sec" id="acOut">Sign out</button>
    <div class="lbl" style="margin-top:22px">Delete account</div>
    <p>Removes you from every calendar, deletes your profile and sign-in, and deletes any calendar where you are the only member. Entries you added to calendars shared with others stay there for the other members. This can’t be undone.</p>
    <button class="btn dng" id="acDel">Delete my account</button>
    <button class="btn plain" id="acX">Close</button>
    <p class="derr" role="alert"></p>
    <p class="legal"><a href="./privacy.html" target="_blank" rel="noopener">Privacy policy</a></p>`);
  $("acX").addEventListener("click", closeSheet);
  $("acOut").addEventListener("click", () => { closeSheet(); if (auth) au.signOut(auth); });
  $("acSave").addEventListener("click", async () => {
    const n = $("acName").value.trim(); if (!n) return sheetErr("Please type your name.");
    $("acSave").disabled = true;
    try {
      await fs.setDoc(fs.doc(db, "users", uid), { name: n }, { merge: true });
      for (const L of ledgers) await fs.updateDoc(fs.doc(db, "ledgers", L.id), { ["memberNames." + uid]: n });
      myName = n; $("acSave").textContent = "Saved ✓"; renderChips(); render();
    } catch (err) { sheetErr(errText(err, "Couldn't save your name. Try again.")); }
    finally { $("acSave").disabled = false; }
  });
  $("acDel").addEventListener("click", () => {
    const solo = ledgers.filter(L => L.members.length === 1).map(L => "“" + esc(L.name) + "”");
    confirmBox({
      title: "Delete your account?",
      body: `<p>Are you sure? <b>This can’t be undone, and your data can’t be recovered.</b></p>
        <p>• Your profile and Google sign-in for this app will be deleted.<br>
        • You’ll be removed from every calendar you’re in.<br>
        ${solo.length ? `• ${solo.join(", ")} ${solo.length === 1 ? "has" : "have"} only you in ${solo.length === 1 ? "it" : "them"}, so ${solo.length === 1 ? "it" : "they"} and all ${solo.length === 1 ? "its" : "their"} entries will be deleted.<br>` : ""}
        • Entries you added to calendars shared with others stay there for the other members.</p>
        <p>Google may ask you to sign in once more to confirm.</p>`,
      yes: "Yes, delete my account",
      back: openAccount,
      run: deleteAccount
    });
  });
}
async function deleteAccount() {
  // Ask Google to confirm it's really you first, so the final step can't fail half-way.
  if (!DEMO && au.reauthenticateWithPopup) await au.reauthenticateWithPopup(auth.currentUser, new au.GoogleAuthProvider());
  for (const L of ledgers.slice()) {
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
  setMsg("Moving your entries into the new version…", true);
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

/* ---------- sign-in ---------- */
function resetAll() {
  if (unsubEntries) unsubEntries(); if (unsubJoint) unsubJoint(); if (unsubLedgers) unsubLedgers();
  unsubEntries = unsubJoint = unsubLedgers = null;
  entries = []; jointAll = []; ledgers = []; ledgersLoaded = false; current = null; myName = null; profile = {};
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
    m.textContent = err && err.code === "auth/unauthorized-domain" ? "This web address isn't authorized in Firebase yet (Authentication → Settings → Authorized domains)." : "Sign-in didn't work. Check your connection and try again.";
  }
});

renderChips(); render();

(async () => {
  if (!firebaseConfig || !firebaseConfig.apiKey || /PASTE/.test(firebaseConfig.apiKey)) {
    setMsg("Setup isn't finished: paste your Firebase settings into config.js."); $("add").disabled = true; ready = true; render(); return;
  }
  try {
    const [a, auMod, fsMod] = await Promise.all([import(FB + "firebase-app.js"), import(FB + "firebase-auth.js"), import(FB + "firebase-firestore.js")]);
    au = auMod; fs = fsMod;
    const app = a.initializeApp(firebaseConfig);
    auth = au.getAuth(app); db = fs.getFirestore(app);
  } catch (e) {
    setMsg("Couldn't load the app. Check your internet connection and reopen it."); ready = true; render(); return;
  }
  au.getRedirectResult(auth).catch(() => {});
  au.onAuthStateChanged(auth, async user => {
    resetAll();
    uid = user ? user.uid : null;
    $("signin").hidden = !!user;
    if (!user) { setMsg(""); ready = true; renderBar(); render(); return; }
    setMsg("Loading your calendars…", true);
    try { const p = await fs.getDoc(fs.doc(db, "users", uid)); profile = p.exists() ? (p.data() || {}) : {}; } catch { profile = {}; }
    if (uid !== (user && user.uid)) return;
    myName = typeof profile.name === "string" && profile.name.trim() ? profile.name.trim() : null;
    try { await legacySetup(); } catch (e) { setMsg("Couldn't move your earlier entries yet. Close and reopen the app to try again."); }
    if (uid !== (user && user.uid)) return;
    renderBar();
    startLedgers();
    nextStep();
  });
})();

if (!DEMO && "serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
