// 生徒画面・先生画面で共通に使う部品
window.App = (() => {
  const KINDS = ["出願開始", "出願締切", "試験", "合格発表", "手続締切"];
  const DOW = ["日", "月", "火", "水", "木", "金", "土"];
  // 2026年12月〜2027年4月の祝日
  const HOLIDAYS = new Set(["2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-21", "2027-03-22", "2027-04-29"]);

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const fmt = (d) => `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`;
  const fmtLong = (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日(${DOW[d.getDay()]})`;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const daysLeft = (d) => Math.round((d - today) / 86400000);

  // ---------- サーバーとのやりとり ----------
  async function api(method, path, body) {
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Requested-With": "nyushi" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (res.status === 401 && path !== "/api/login") { location.href = "/"; throw new Error("ログインしてください"); }
    if (!res.ok) throw new Error(data.error || `エラー (${res.status})`);
    return data;
  }
  const logout = async () => { try { await api("POST", "/api/logout"); } finally { location.href = "/"; } };

  // ---------- 大学データ ----------
  let DB = null;
  async function loadData() {
    if (DB) return DB;
    const res = await fetch("universities.json", { cache: "no-store" });
    const raw = await res.json();
    const programs = {};
    raw.universities.forEach((u) => u.programs.forEach((p) => { p.univ = u; programs[p.id] = p; }));
    DB = { ...raw, programs };
    return DB;
  }

  // ひらがな・カタカナ・全角英数をそろえて検索しやすくする
  const norm = (s) => String(s || "").normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s・()（）]/g, "").replace(/大学$|大學$/, "");
  function searchUniversities(q) {
    const n = norm(q);
    if (!n) return [];
    const hits = [];
    for (const u of DB.universities) {
      const names = [u.name, u.kana, ...(u.aliases || [])].map(norm);
      let score = -1;
      if (names.some((x) => x === n)) score = 0;
      else if (names.some((x) => x.startsWith(n))) score = 1;
      else if (names.some((x) => x.includes(n))) score = 2;
      if (score >= 0) hits.push({ u, score });
    }
    return hits.sort((a, b) => a.score - b.score || a.u.kana.localeCompare(b.u.kana, "ja")).map((h) => h.u);
  }

  // 生徒の受験プラン → カレンダー用の予定リスト
  function planEvents(plan) {
    const out = [];
    const sel = plan.selections || [];
    sel.forEach((pid) => {
      const p = DB.programs[pid];
      if (!p) return;
      const days = plan.days && Array.isArray(plan.days[pid]) && plan.days[pid].length ? new Set(plan.days[pid]) : null;
      p.events.forEach((e) => (e.kind === "試験" && days && !days.has(e.date)) || out.push({
        date: e.date, kind: e.kind, note: e.note || "",
        title: p.univ.name, sub: `${p.faculty}／${p.method}`, pid,
      }));
    });
    (plan.custom || []).forEach((c) => {
      if (c.date && KINDS.includes(c.kind)) out.push({ date: c.date, kind: c.kind, note: c.note || "", title: c.title, sub: "自分で追加", custom: c.id });
    });
    if (plan.showCommon !== false && sel.length) {
      const needKyotsu = sel.some((pid) => { const p = DB.programs[pid]; return p && (p.univ.type !== "私立" || /共通テスト|共テ/.test(p.method)); });
      (DB.common || []).forEach((c) => {
        if (c.only === "kyotsu" && !needKyotsu) return;
        out.push({ date: c.date, kind: c.kind, note: c.note || "", title: c.title, sub: "全国共通", common: true });
      });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  }

  // 同じ日に試験が2つ以上ある日
  function clashes(events) {
    const by = {};
    events.filter((e) => e.kind === "試験" && !e.common).forEach((e) => {
      (by[e.date] ||= new Map()).set(e.title + e.sub, e);
    });
    return Object.entries(by).filter(([, m]) => new Set([...m.values()].map((e) => e.title)).size > 1 || m.size > 1)
      .map(([date, m]) => ({ date, items: [...m.values()] }));
  }

  // ---------- カレンダー表示 ----------
  function createCalendar(root, getEvents, opts = {}) {
    const st = { view: "month", kinds: new Set(KINDS), month: null, selected: null };
    const cls = (e) => (e.common ? "k-共通" : `k-${e.kind}`);
    // マスに書く短い名前（例：明治大学→明治、大学入学共通テスト（1日目）→共通テスト1日目）
    const shortName = (e) => e.common
      ? e.title.replace("大学入学", "").replace(/（(\d)日目）/, "$1日目")
      : e.title.replace(/大学$|大學$/, "");

    function initialMonth(evs) {
      const m0 = new Date(today.getFullYear(), today.getMonth(), 1);
      if (!evs.length) return m0;
      const first = parse(evs[0].date), last = parse(evs[evs.length - 1].date);
      const upcoming = evs.find((e) => parse(e.date) >= today);
      const base = upcoming ? parse(upcoming.date) : last;
      if (m0 >= new Date(first.getFullYear(), first.getMonth(), 1) && m0 <= last) return m0;
      return new Date(base.getFullYear(), base.getMonth(), 1);
    }

    const evRow = (e, showDate) => `
      <li class="ev">
        <span class="tag ${cls(e)}">${esc(e.common ? "共通" : e.kind)}</span>
        <div>
          <div class="title">${esc(e.title)}</div>
          <div class="meta">${showDate ? esc(fmt(parse(e.date))) + "　" : ""}${esc(e.sub)}${e.note ? "　" + esc(e.note) : ""}</div>
        </div>
        <span class="meta">${(() => { const n = daysLeft(parse(e.date)); return n === 0 ? "今日" : n > 0 ? `あと${n}日` : "終了"; })()}</span>
      </li>`;

    function monthHtml(evs, clashDays) {
      const byDay = {};
      evs.forEach((e) => (byDay[e.date] ||= []).push(e));
      const y = st.month.getFullYear(), m = st.month.getMonth();
      const start = new Date(y, m, 1 - new Date(y, m, 1).getDay());
      const weeks = Math.ceil((new Date(y, m + 1, 0).getDate() + new Date(y, m, 1).getDay()) / 7);
      let cells = DOW.map((w, i) => `<div class="dow ${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${w}</div>`).join("");
      for (let i = 0; i < weeks * 7; i++) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        const k = key(d), list = byDay[k] || [];
        const c = ["cell", d.getMonth() !== m && "out", k === key(today) && "today", k === st.selected && "selected",
          d.getDay() === 0 && "sun", d.getDay() === 6 && "sat", HOLIDAYS.has(k) && "hol", clashDays.has(k) && "clash"].filter(Boolean).join(" ");
        // 同じ日・同じ大学・同じ種類は1つにまとめ、全部表示する（学部・方式は title とクリック後の詳細で見られる）
        const seen = new Map();
        list.forEach((e) => {
          const g = `${e.title}|${e.common ? "共通" : e.kind}`;
          if (seen.has(g)) seen.get(g).items.push(e); else seen.set(g, { e, items: [e] });
        });
        const pills = [...seen.values()].map(({ e, items }) =>
          `<div class="pill ${cls(e)}" title="${esc(items.map((x) => `${x.kind}：${x.title} ${x.sub}`).join("\n"))}"><span class="pn">${esc(shortName(e))}</span>${e.common ? "" : `<span class="pk">${esc(e.kind)}</span>`}${items.length > 1 ? `<span class="pc">×${items.length}</span>` : ""}</div>`).join("");
        cells += `<button type="button" class="${c}" data-day="${k}" aria-label="${esc(fmtLong(d))} ${list.length}件"><span class="num">${d.getDate()}</span>${pills}</button>`;
      }
      let detail = "";
      if (st.selected) {
        const list = byDay[st.selected] || [];
        detail = `<div class="day-detail"><h4>${esc(fmtLong(parse(st.selected)))} の予定</h4>
          ${list.length ? `<ul class="ev-list">${list.map((e) => evRow(e, false)).join("")}</ul>` : `<p class="muted">この日の予定はありません。</p>`}</div>`;
      }
      return `<div class="month-head"><h3>${y}年 ${m + 1}月</h3>
          <div class="nav"><button type="button" class="btn" data-nav="-1">‹ 前の月</button><button type="button" class="btn" data-nav="0">今月</button><button type="button" class="btn" data-nav="1">次の月 ›</button></div></div>
        <div class="grid">${cells}</div>${detail}`;
    }

    function listHtml(evs) {
      if (!evs.length) return `<div class="empty">表示する予定がありません。</div>`;
      const groups = [];
      evs.forEach((e) => { const g = groups[groups.length - 1]; if (g && g.date === e.date) g.items.push(e); else groups.push({ date: e.date, d: parse(e.date), items: [e] }); });
      const block = (g) => {
        const n = daysLeft(g.d);
        return `<div class="date-group ${n < 0 ? "past" : ""}"><h4>${esc(fmtLong(g.d))}<span class="left">${n === 0 ? "今日" : n > 0 ? `あと${n}日` : ""}</span></h4>
          <ul class="ev-list">${g.items.map((e) => evRow(e, false)).join("")}</ul></div>`;
      };
      const past = groups.filter((g) => g.d < today), up = groups.filter((g) => g.d >= today);
      return (up.map(block).join("") || `<div class="empty">今後の予定はありません。</div>`) +
        (past.length ? `<details class="past-box"><summary>終わった予定（${past.length}日分）を表示</summary>${past.map(block).join("")}</details>` : "");
    }

    function render() {
      const all = getEvents();
      if (!st.month) st.month = initialMonth(all);
      const evs = all.filter((e) => e.common || st.kinds.has(e.kind));
      const cl = clashes(all);
      const clashBox = cl.length ? `<div class="note clash-box"><strong>同じ日に試験が重なっています：</strong>${cl.map((c) => `${esc(fmt(parse(c.date)))} ${c.items.map((e) => esc(e.title.replace(/大学$/, "大") + "（" + e.sub.split("／")[0] + "）")).join("・")}`).join("／")}</div>` : "";
      root.innerHTML = `
        <div class="cal-toolbar">
          <div class="tabs" role="tablist"><button type="button" role="tab" data-view="month" aria-selected="${st.view === "month"}">月表示</button><button type="button" role="tab" data-view="list" aria-selected="${st.view === "list"}">日程一覧</button></div>
          <span class="spacer"></span>
          <button type="button" class="btn" data-act="ics">スマホのカレンダーに追加 (.ics)</button>
          <button type="button" class="btn" data-act="print">印刷</button>
        </div>
        <div class="cal-kinds">${KINDS.map((k) => `<button type="button" class="chip k-${k}" data-kind="${k}" aria-pressed="${st.kinds.has(k)}"><span class="dot"></span>${k}</button>`).join("")}</div>
        ${clashBox}
        ${st.view === "month" ? monthHtml(evs, new Set(cl.map((c) => c.date))) : listHtml(evs)}`;
    }

    root.addEventListener("click", (ev) => {
      const t = ev.target.closest("button"); if (!t || !root.contains(t)) return;
      if (t.dataset.view) { st.view = t.dataset.view; render(); }
      else if (t.dataset.kind) { st.kinds.has(t.dataset.kind) ? st.kinds.delete(t.dataset.kind) : st.kinds.add(t.dataset.kind); render(); }
      else if (t.dataset.nav !== undefined) {
        const n = Number(t.dataset.nav);
        st.month = n === 0 ? new Date(today.getFullYear(), today.getMonth(), 1) : new Date(st.month.getFullYear(), st.month.getMonth() + n, 1);
        render();
      } else if (t.dataset.day) { st.selected = st.selected === t.dataset.day ? null : t.dataset.day; render(); }
      else if (t.dataset.act === "ics") exportIcs(getEvents().filter((e) => e.common || st.kinds.has(e.kind)), opts.icsName);
      else if (t.dataset.act === "print") window.print();
    });

    return { render, reset() { st.month = null; st.selected = null; } };
  }

  function exportIcs(evs, name = "nyushi-calendar") {
    if (!evs.length) { alert("書き出す予定がありません。"); return; }
    const ymd = (d) => key(d).replace(/-/g, "");
    const icsEsc = (s) => String(s).replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//nyushi-calendar//JA", "CALSCALE:GREGORIAN", "X-WR-CALNAME:大学入試カレンダー"];
    evs.forEach((e, i) => {
      const d = parse(e.date), next = new Date(d); next.setDate(next.getDate() + 1);
      lines.push("BEGIN:VEVENT", `UID:${ymd(d)}-${i}-${Math.abs(hash(e.title + e.sub + e.kind))}@nyushi-calendar`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${ymd(d)}`, `DTEND;VALUE=DATE:${ymd(next)}`,
        `SUMMARY:${icsEsc(`【${e.common ? "共通" : e.kind}】${e.title}`)}`,
        `DESCRIPTION:${icsEsc([e.sub, e.note].filter(Boolean).join("\n"))}`, "END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    download(`${name}.ics`, lines.join("\r\n"), "text/calendar");
  }
  const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);

  function download(filename, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // 主な日程を短く（例: 試験 2/7・2/8）
  function programSummary(p) {
    const pick = (k) => p.events.filter((e) => e.kind === k).map((e) => fmt(parse(e.date)));
    return ["出願締切", "試験", "合格発表"].map((k) => { const d = pick(k); return d.length ? `${k} ${d.join("・")}` : ""; }).filter(Boolean).join("　") || "日程は未確認";
  }

  // パスワード変更ダイアログ（must_change のときは閉じられない）
  function passwordDialog(force) {
    let dlg = $("#pwDlg");
    if (!dlg) {
      dlg = document.createElement("dialog"); dlg.id = "pwDlg";
      dlg.innerHTML = `<form method="dialog" id="pwForm">
        <div class="dlg-head"><h3>パスワードの変更</h3><button type="button" class="close" id="pwClose" aria-label="閉じる">×</button></div>
        <div class="dlg-body">
          <p class="note" id="pwForce" style="margin-bottom:12px">はじめてのログインです。配られたパスワードを、自分だけが知っているパスワードに変えてください。</p>
          <label class="field"><span>今のパスワード</span><input class="input" type="password" id="pwOld" autocomplete="current-password" required></label>
          <label class="field"><span>新しいパスワード（8文字以上）</span><input class="input" type="password" id="pwNew" autocomplete="new-password" minlength="8" required></label>
          <label class="field"><span>新しいパスワード（確認）</span><input class="input" type="password" id="pwNew2" autocomplete="new-password" minlength="8" required></label>
          <p class="error" id="pwErr"></p>
        </div>
        <div class="dlg-foot"><button class="btn primary" id="pwSave">変更する</button></div></form>`;
      document.body.appendChild(dlg);
      $("#pwClose", dlg).onclick = () => dlg.close();
      $("#pwForm", dlg).addEventListener("submit", async (e) => {
        e.preventDefault();
        const err = $("#pwErr", dlg); err.textContent = "";
        if ($("#pwNew", dlg).value !== $("#pwNew2", dlg).value) { err.textContent = "確認用のパスワードが一致しません"; return; }
        try {
          await api("POST", "/api/me/password", { old: $("#pwOld", dlg).value, new: $("#pwNew", dlg).value });
          dlg.close(); alert("パスワードを変更しました");
        } catch (x) { err.textContent = x.message; }
      });
      dlg.addEventListener("cancel", (e) => { if (dlg.dataset.force === "1") e.preventDefault(); });
    }
    dlg.dataset.force = force ? "1" : "";
    $("#pwForce", dlg).hidden = !force;
    $("#pwClose", dlg).hidden = !!force;
    $("#pwForm", dlg).reset(); $("#pwErr", dlg).textContent = "";
    dlg.showModal();
  }

  return { KINDS, $, $$, esc, parse, key, fmt, fmtLong, today, daysLeft, api, logout, loadData, searchUniversities,
    planEvents, clashes, createCalendar, exportIcs, download, programSummary, passwordDialog };
})();
