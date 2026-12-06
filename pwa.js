// 大学入試カレンダー（PWA 版）
// 選んだ受験校はこの端末の localStorage にだけ保存する。サーバーへは何も送らない。
(async () => {
  const { $, $$, esc, KINDS } = App;
  const STORE = "nyushi-plan-v1";
  const DB = await App.loadData();

  // ---------- 保存と読み込み ----------
  const emptyPlan = () => ({ selections: [], custom: [], days: {}, showCommon: true });
  const clean = (p) => ({
    selections: Array.isArray(p.selections) ? p.selections.filter((x) => typeof x === "string").slice(0, 200) : [],
    custom: Array.isArray(p.custom) ? p.custom.filter((c) => c && typeof c.title === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.date) && KINDS.includes(c.kind))
      .slice(0, 100).map((c) => ({ id: String(c.id || Math.random().toString(36).slice(2, 10)), title: c.title.slice(0, 60), kind: c.kind, date: c.date, note: String(c.note || "").slice(0, 100) })) : [],
    days: p.days && typeof p.days === "object" ? Object.fromEntries(Object.entries(p.days).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))])) : {},
    showCommon: p.showCommon !== false,
  });
  function loadMine() {
    try { return clean(JSON.parse(localStorage.getItem(STORE)) || emptyPlan()); } catch { return emptyPlan(); }
  }
  function saveMine() {
    try { localStorage.setItem(STORE, JSON.stringify(mine)); }
    catch { alert("このブラウザでは保存できませんでした（プライベートブラウズでは保存されません）。"); }
  }

  let mine = loadMine();
  let shared = null;           // 共有リンクで開いたときの予定（表示だけ）
  const plan = () => shared || mine;

  // ---------- 共有リンク（#p=...） ----------
  const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const canZip = typeof CompressionStream === "function" && typeof DecompressionStream === "function";
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

  async function encodePlan(p) {
    const compact = { s: p.selections };
    const days = Object.entries(p.days || {}).filter(([k, v]) => v.length && p.selections.includes(k));
    if (days.length) compact.d = Object.fromEntries(days.map(([k, v]) => [k, v.map((d) => d.slice(5).replace("-", ""))]));
    if (p.custom.length) compact.c = p.custom.map((c) => [c.title, KINDS.indexOf(c.kind), c.date, c.note || ""]);
    if (!p.showCommon) compact.k = 0;
    const raw = new TextEncoder().encode(JSON.stringify(compact));
    return canZip ? "1" + b64url(await pipe(raw, new CompressionStream("deflate-raw"))) : "0" + b64url(raw);
  }
  async function decodePlan(s) {
    let bytes = unb64url(s.slice(1));
    if (s[0] === "1") bytes = await pipe(bytes, new DecompressionStream("deflate-raw"));
    const c = JSON.parse(new TextDecoder().decode(bytes));
    const yearOf = (mmdd) => (Number(mmdd.slice(0, 2)) >= 8 ? "2026" : "2027");
    return clean({
      selections: c.s || [],
      days: Object.fromEntries(Object.entries(c.d || {}).map(([k, v]) => [k, v.map((x) => `${yearOf(x)}-${x.slice(0, 2)}-${x.slice(2)}`)])),
      custom: (c.c || []).map((x) => ({ title: x[0], kind: KINDS[x[1]], date: x[2], note: x[3] })),
      showCommon: c.k !== 0,
    });
  }
  async function readHash() {
    const m = location.hash.match(/^#p=([01][A-Za-z0-9_-]*)$/);
    if (!m) { shared = null; return; }
    try { shared = await decodePlan(m[1]); }
    catch { shared = null; alert("共有リンクを読み取れませんでした。リンクが途中で切れていないか確認してください。"); history.replaceState(null, "", location.pathname); }
  }

  // ---------- 画面 ----------
  $("#updated").textContent = `日程データ：${DB.updated} 時点（${DB.universities.length}大学）`;
  $$("[data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  const cal = App.createCalendar($("#cal"), () => App.planEvents(plan()), { icsName: "nyushi-calendar" });

  function renderAll() {
    $("#sharedBar").hidden = !shared;
    $("#editArea").hidden = !!shared;
    $("#shareBtn").hidden = !!shared;
    renderMine(); cal.reset(); cal.render();
  }
  function changed() { saveMine(); renderMine(); cal.render(); }

  // 検索
  function renderResults() {
    const q = $("#q").value.trim();
    const hits = App.searchUniversities(q).slice(0, 30);
    $("#results").innerHTML = hits.map((u) => {
      const n = mine.selections.filter((pid) => DB.programs[pid]?.univ === u).length;
      return `<li><button type="button" data-univ="${esc(u.id)}"><span class="name">${esc(u.name)}</span><span class="badge ${esc(u.type)}">${esc(u.type)}</span><span class="muted">${esc(u.pref)}</span>${n ? `<span class="badge" style="margin-left:auto">${n}件選択中</span>` : ""}</button><a class="more" href="univ.html?id=${encodeURIComponent(u.id)}">科目・結果</a></li>`;
    }).join("");
    $("#hint").textContent = q && !hits.length
      ? "見つかりませんでした。まだ収録していない大学は「予定を自分で追加」で入れられます。"
      : q ? "" : `収録大学：${DB.universities.length}校（国公立・私立）`;
  }
  $("#q").addEventListener("input", renderResults);
  $("#results").addEventListener("click", (e) => { const b = e.target.closest("[data-univ]"); if (b) openUniv(b.dataset.univ); });

  // 学部・方式を選ぶ
  let current = null;
  function openUniv(id) {
    current = DB.universities.find((u) => u.id === id);
    $("#progTitle").innerHTML = `${esc(current.name)} <span class="badge ${esc(current.type)}">${esc(current.type)}</span>`;
    $("#progMeta").innerHTML = `受験する学部・方式にチェックしてください。（${esc(current.checked)} 確認${current.url ? `・<a href="${esc(current.url)}" target="_blank" rel="noopener noreferrer">大学の入試情報</a>` : ""}）${current.notes ? "<br>" + esc(current.notes) : ""}
      <br><a href="univ.html?id=${encodeURIComponent(current.id)}"><b>受験科目・配点・前年度の入試結果を見る →</b></a>`;
    $("#progFilter").value = "";
    const sel = new Set(mine.selections), groups = [];
    current.programs.forEach((p) => {
      const g = groups[groups.length - 1];
      if (g && g.faculty === p.faculty) g.items.push(p); else groups.push({ faculty: p.faculty, items: [p] });
    });
    $("#progList").innerHTML = groups.map((g) => `<div class="fac-group"><div class="fac-h">${esc(g.faculty)}</div>${g.items.map((p) =>
      `<label class="prog" data-text="${esc(`${p.faculty} ${p.method}`.toLowerCase())}"><input type="checkbox" value="${esc(p.id)}" ${sel.has(p.id) ? "checked" : ""}>
        <div><div class="f">${esc(p.method)}</div><div class="s">${esc(App.programSummary(p))}</div>${p.note ? `<div class="s">${esc(p.note)}</div>` : ""}</div></label>`).join("")}</div>`).join("")
      || `<p class="muted">学部・方式のデータがまだありません。</p>`;
    countProgs();
    $("#progDlg").showModal();
  }
  function countProgs() { $("#progCount").textContent = `${$$("#progList input:checked").length}件選択`; }
  $("#progFilter").addEventListener("input", () => {
    const f = $("#progFilter").value.trim().toLowerCase();
    $$("#progList .fac-group").forEach((g) => {
      let any = false;
      $$(".prog", g).forEach((el) => { const v = !f || el.dataset.text.includes(f); el.hidden = !v; any ||= v; });
      g.hidden = !any;
    });
  });
  $("#progList").addEventListener("change", countProgs);
  $("#progForm").addEventListener("submit", () => {
    const ids = new Set(current.programs.map((p) => p.id));
    const chosen = $$("#progList input:checked").map((x) => x.value);
    mine.selections = mine.selections.filter((x) => !ids.has(x)).concat(chosen);
    Object.keys(mine.days).forEach((k) => { if (!mine.selections.includes(k)) delete mine.days[k]; });
    $("#q").value = ""; renderResults();
    changed();
  });

  // 選んだ受験校
  function renderMine() {
    const p0 = plan();
    const dayPicker = (pid, p) => {
      const exams = [...new Set(p.events.filter((e) => e.kind === "試験").map((e) => e.date))];
      if (exams.length < 2) return "";
      const chosen = new Set(p0.days[pid] || []);
      return `<div class="s" style="margin-top:4px">受ける日：${exams.map((d) =>
        `<button type="button" class="chip k-試験" data-day-pid="${esc(pid)}" data-date="${d}" aria-pressed="${!chosen.size || chosen.has(d)}">${esc(App.fmt(App.parse(d)))}</button>`).join(" ")}
        <div>${chosen.size ? "" : "（試験日を選べる方式・学科で日が違う方式は、受ける日だけ押して残してください）"}</div></div>`;
    };
    const html = p0.selections.map((pid) => {
      const p = DB.programs[pid];
      return p
        ? `<li><div><div class="u">${esc(p.univ.name)}</div><div class="s">${esc(p.faculty)}／${esc(p.method)}</div><div class="s">${esc(App.programSummary(p))}</div>
            <div class="s"><a href="univ.html?id=${encodeURIComponent(p.univ.id)}&p=${encodeURIComponent(pid)}">科目・配点・入試結果 →</a></div>${dayPicker(pid, p)}</div>
            <div class="row" style="align-items:start"><button class="btn small" data-edit="${esc(p.univ.id)}">変更</button><button class="btn small danger" data-del="${esc(pid)}">削除</button></div></li>`
        : `<li><div><div class="u">（日程データが更新されて見つからなくなった項目）</div><div class="s">もう一度選び直してください</div></div><button class="btn small danger" data-del="${esc(pid)}">削除</button></li>`;
    }).join("") + p0.custom.map((c) =>
      `<li><div><div class="u">${esc(c.title)}</div><div class="s">自分で追加：${esc(c.kind)} ${esc(App.fmt(App.parse(c.date)))}${c.note ? "　" + esc(c.note) : ""}</div></div>
        <button class="btn small danger" data-delc="${esc(c.id)}">削除</button></li>`).join("");
    $("#mine").innerHTML = html || `<li class="muted">まだ選んでいません。上の検索から大学を追加してください。</li>`;
    $("#showCommon").checked = p0.showCommon !== false;
  }
  $("#mine").addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t || shared) return;
    if (t.dataset.dayPid) {
      const pid = t.dataset.dayPid, d = t.dataset.date, cur = new Set(mine.days[pid] || []);
      if (!cur.size) cur.add(d); else cur.has(d) ? cur.delete(d) : cur.add(d);
      if (cur.size) mine.days[pid] = [...cur].sort(); else delete mine.days[pid];
      changed();
    } else if (t.dataset.del) { mine.selections = mine.selections.filter((x) => x !== t.dataset.del); delete mine.days[t.dataset.del]; changed(); }
    else if (t.dataset.delc) { mine.custom = mine.custom.filter((x) => x.id !== t.dataset.delc); changed(); }
    else if (t.dataset.edit) openUniv(t.dataset.edit);
  });
  $("#showCommon").onchange = (e) => { mine.showCommon = e.target.checked; changed(); };

  // 自分で追加
  $("#cKind").innerHTML = KINDS.map((k) => `<option ${k === "試験" ? "selected" : ""}>${k}</option>`).join("");
  $("#addCustom").onclick = () => { $("#customForm").reset(); $("#cKind").value = "試験"; $("#customDlg").showModal(); };
  $("#customForm").addEventListener("submit", () => {
    mine.custom.push({ id: Math.random().toString(36).slice(2, 10), title: $("#cTitle").value.trim(), kind: $("#cKind").value, date: $("#cDate").value, note: $("#cNote").value.trim() });
    changed();
  });

  $("#clearAll").onclick = () => {
    if (!confirm("このスマホに保存した受験校と予定をすべて消します。元に戻せません。よろしいですか？")) return;
    mine = emptyPlan(); saveMine(); renderAll(); renderResults();
  };

  // ---------- 共有 ----------
  $("#shareBtn").onclick = async () => {
    if (!mine.selections.length && !mine.custom.length) { alert("まだ受験校を選んでいません。"); return; }
    const url = `${location.origin}${location.pathname}#p=${await encodePlan(mine)}`;
    $("#shareUrl").value = url;
    const canvas = $("#qr");
    try {
      QR.draw(canvas, url);
      canvas.hidden = false;
      $("#qrNote").textContent = "相手のスマホのカメラで読み取れます";
    } catch {
      canvas.hidden = true;
      $("#qrNote").textContent = "選んだ数が多くQRコードに入りきらないため、リンクで送ってください。";
    }
    $("#shareNative").hidden = !navigator.share;
    $("#shareDlg").showModal();
  };
  $("#copyUrl").onclick = async () => {
    try { await navigator.clipboard.writeText($("#shareUrl").value); $("#copyUrl").textContent = "コピーしました"; }
    catch { $("#shareUrl").select(); document.execCommand("copy"); $("#copyUrl").textContent = "コピーしました"; }
    setTimeout(() => ($("#copyUrl").textContent = "リンクをコピー"), 2000);
  };
  $("#shareNative").onclick = () => navigator.share({ title: "大学入試カレンダー", text: "受験校の日程です", url: $("#shareUrl").value }).catch(() => {});

  $("#adoptShared").onclick = () => {
    const has = mine.selections.length || mine.custom.length;
    if (has && !confirm("このスマホに保存している予定を、共有された予定で置き換えます。よろしいですか？")) return;
    mine = clean(shared); saveMine();
    shared = null; history.replaceState(null, "", location.pathname);
    renderAll(); renderResults();
    alert("このスマホに保存しました。");
  };
  $("#closeShared").onclick = () => { shared = null; history.replaceState(null, "", location.pathname); renderAll(); };
  window.addEventListener("hashchange", async () => { await readHash(); renderAll(); });

  // ---------- ホーム画面に追加 ----------
  let installEvt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("#installBtn").hidden = false; });
  $("#installBtn").onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("#installBtn").hidden = true; };
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});

  await readHash();
  renderResults(); renderAll();
})();
