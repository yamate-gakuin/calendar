// 大学ごとの詳しいページ：学部・方式ごとに 日程・受験科目と配点・前年度の入試結果 を並べる
(async () => {
  const { $, $$, esc, KINDS } = App;
  const STORE = "nyushi-plan-v1";
  const params = new URLSearchParams(location.search);
  const id = params.get("id");
  const DB = await App.loadData();
  let DET = { universities: {} };
  try { DET = await (await fetch("details.json", { cache: "no-store" })).json(); } catch {}
  const u = DB.universities.find((x) => x.id === id);
  const main = $("#main");
  if (!u) {
    main.innerHTML = `<div class="panel empty-u">大学が見つかりませんでした。<br><a href="./">カレンダーに戻る</a></div>`;
    return;
  }
  document.title = `${u.name}｜大学入試カレンダー`;
  const det = DET.universities[u.id] || { programs: {} };

  // 選んだ受験校（カレンダーと同じ保存場所）
  const loadPlan = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  const isAdded = (pid) => (loadPlan().selections || []).includes(pid);
  function toggle(pid) {
    const p = loadPlan();
    p.selections = Array.isArray(p.selections) ? p.selections : [];
    p.custom = p.custom || []; p.days = p.days || {};
    if (p.selections.includes(pid)) { p.selections = p.selections.filter((x) => x !== pid); delete p.days[pid]; }
    else p.selections.push(pid);
    try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { alert("このブラウザでは保存できませんでした。"); }
  }

  const num = (v) => (typeof v === "number" ? v.toLocaleString("ja-JP") : "－");
  const link = (href, text) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : "");

  function schedHtml(p) {
    return `<div class="sched">${p.events.map((e) =>
      `<span class="item k-${esc(e.kind)}"><span class="tag">${esc(e.kind)}</span>${esc(App.fmt(App.parse(e.date)))}${e.note ? `<span class="n">${esc(e.note)}</span>` : ""}</span>`).join("")}</div>
      ${p.note ? `<div class="src">${esc(p.note)}</div>` : ""}`;
  }
  function subjectsHtml(d) {
    if (!d || !d.subjects) return `<div class="none">まだ収録していません。大学の募集要項で確認してください。</div>`;
    const rows = d.subjects.map((s) => `<tr><td class="nm">${esc(s.name)}</td><td>${esc(s.detail || "")}</td><td class="pt">${typeof s.points === "number" ? esc(s.points) + "点" : ""}</td></tr>`).join("");
    const total = typeof d.total === "number" ? `<tr class="total"><td colspan="2">合計</td><td class="pt">${esc(d.total)}点</td></tr>` : "";
    return `<div class="table-wrap"><table class="sub"><thead><tr><th>教科</th><th>科目・内容</th><th style="text-align:right">配点</th></tr></thead><tbody>${rows}${total}</tbody></table></div>
      ${d.subjects_note ? `<div class="src">${esc(d.subjects_note)}</div>` : ""}`;
  }
  function resultsHtml(d) {
    if (!d || !d.results) return `<div class="none">まだ収録していません。${det.results_url ? "下の「入試結果（公式）」から確認できます。" : ""}</div>`;
    const hasMin = d.results.some((r) => r.min_score);
    const hasLabel = d.results.some((r) => r.label);
    const year = [...new Set(d.results.map((r) => r.year).filter(Boolean))].join("・");
    const rows = d.results.map((r) => `<tr>${hasLabel ? `<td class="lb">${esc(r.label || "")}</td>` : ""}<td class="num">${num(r.applicants)}</td><td class="num">${num(r.examinees)}</td><td class="num">${num(r.passed)}</td>
      <td class="num"><b>${typeof r.ratio === "number" ? esc(r.ratio.toFixed(1)) + "倍" : "－"}</b></td>${hasMin ? `<td class="num">${esc(r.min_score || "－")}</td>` : ""}</tr>
      ${r.note ? `<tr><td colspan="${5 + hasLabel + hasMin}" class="src" style="border-top:0;padding-top:0">${esc(r.note)}</td></tr>` : ""}`).join("");
    return `<div class="table-wrap"><table class="res"><thead><tr>${hasLabel ? "<th>区分</th>" : ""}<th class="num">志願者</th><th class="num">受験者</th><th class="num">合格者</th><th class="num">倍率</th>${hasMin ? '<th class="num">合格最低点</th>' : ""}</tr></thead><tbody>${rows}</tbody></table></div>
      ${year ? `<div class="src">${esc(year)}年度入試（前年度）の大学発表</div>` : ""}`;
  }

  function render() {
    const groups = [];
    u.programs.forEach((p) => {
      const g = groups[groups.length - 1];
      if (g && g.faculty === p.faculty) g.items.push(p); else groups.push({ faculty: p.faculty, items: [p] });
    });
    const nDet = Object.keys(det.programs).length;
    main.innerHTML = `
      <section class="panel"><div class="panel-body">
        <div class="u-head"><h2>${esc(u.name)}</h2><span class="badge ${esc(u.type)}">${esc(u.type)}</span><span class="muted">${esc(u.pref)}</span></div>
        <div class="links">${link(u.url, "大学の入試情報（日程）")}${link(det.results_url, "入試結果（公式）")}${link(det.subjects_url, "試験科目・配点（公式）")}</div>
        <p class="note">日程は ${esc(u.checked)} 時点。${nDet ? "" : "この大学の受験科目・配点・入試結果はまだ収録していません。"}出願前に必ず大学の募集要項で確認してください。</p>
        <div class="toolbar"><input class="input" id="filter" type="search" placeholder="学部名・方式で絞り込み" aria-label="学部名・方式で絞り込み"><span class="muted">${u.programs.length}件の学部・方式</span></div>
      </div></section>
      ${groups.map((g) => `<section class="fac" data-fac><h3>${esc(g.faculty)}</h3>${g.items.map((p) => {
        const d = det.programs[p.id];
        const added = isAdded(p.id);
        return `<article class="prog" id="${esc(p.id.replace(":", "-"))}" data-text="${esc(`${p.faculty} ${p.method}`.toLowerCase())}">
          <div class="prog-head"><h4>${esc(p.method)}</h4>
            <button class="btn small ${added ? "added" : ""}" data-toggle="${esc(p.id)}">${added ? "✓ カレンダーに追加済み" : "＋ カレンダーに追加"}</button></div>
          <div class="prog-body">
            <div class="blk wide"><h5>日程</h5>${schedHtml(p)}</div>
            <div class="blk"><h5>受験科目・配点</h5>${subjectsHtml(d)}</div>
            <div class="blk"><h5>前年度の入試結果</h5>${resultsHtml(d)}</div>
          </div></article>`;
      }).join("")}</section>`).join("")}`;

    $("#filter").addEventListener("input", (e) => {
      const f = e.target.value.trim().toLowerCase();
      $$("[data-fac]").forEach((g) => {
        let any = false;
        $$(".prog", g).forEach((el) => { const v = !f || el.dataset.text.includes(f); el.hidden = !v; any ||= v; });
        g.hidden = !any;
      });
    });
  }
  render();
  main.addEventListener("click", (e) => {
    const b = e.target.closest("[data-toggle]");
    if (!b) return;
    toggle(b.dataset.toggle);
    const added = isAdded(b.dataset.toggle);
    b.classList.toggle("added", added);
    b.textContent = added ? "✓ カレンダーに追加済み" : "＋ カレンダーに追加";
  });

  // ?p=<program id> で開いたら、その学部・方式までスクロール
  const target = params.get("p");
  if (target) {
    const el = document.getElementById(target.replace(":", "-"));
    if (el) { el.scrollIntoView({ block: "start" }); el.classList.add("highlight"); setTimeout(() => el.classList.remove("highlight"), 2500); }
  }
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
