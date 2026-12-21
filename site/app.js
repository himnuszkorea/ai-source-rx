import {
  TYPE_NAMES, TYPE_SHORT, COMMON_SITES, typeShares, siteLeaders, rxSites, totals,
  findAddress, normalizeAddress, shardOf, prescription, headline, siteHeatLevel, displayDomain, josa,
} from "./lib.mjs";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (x) => Math.round(x * 100) + "%";
const POPULAR = ["services-health-dental", "places-cafes", "services-beauty-hair", "services-logistics-moving", "services-restaurant-brands"];
const FIRST_ROWS = 4; // 주소 찾기 결과를 처음에 보여 줄 줄 수

let catalog, byKey, children;
const findShards = new Map(); // 조각 번호 → 주소 찾기 색인 조각
let currentKey = null;
const catCache = new Map();

async function getJson(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

function pathOf(key) {
  const out = [];
  for (let c = byKey[key]; c; c = byKey[c.parent]) out.unshift(c);
  return out;
}
const catLink = (k) => `#c=${encodeURIComponent(k)}`;

// ---------- 업종 고르기 ----------
function setupPicker() {
  const input = $("catq");
  const list = $("catlist");
  let items = [];
  let active = -1;

  const close = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  };
  const choose = (key) => {
    location.hash = catLink(key);
    input.value = "";
    close();
    input.blur();
  };
  const paint = () => {
    list.innerHTML = items.length
      ? items.map((c, i) => {
          const parent = byKey[c.parent];
          return `<li role="option" id="opt-${i}" data-key="${esc(c.key)}" aria-selected="${i === active}" aria-disabled="${!c.week}" class="${c.week ? "" : "off"}">${esc(c.name)}<small>${parent ? esc(parent.name) : ""}${c.week ? "" : " · 이번 주 자료 없음"}</small></li>`;
        }).join("")
      : `<li class="off">맞는 업종이 없습니다. 더 짧게 넣어 보세요.</li>`;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (active >= 0) input.setAttribute("aria-activedescendant", `opt-${active}`);
    list.querySelector(`#opt-${active}`)?.scrollIntoView({ block: "nearest" });
  };
  input.addEventListener("input", () => {
    const q = input.value.trim().replace(/\s+/g, "");
    if (!q) return close();
    items = catalog.categories
      .filter((c) => c.name.replace(/\s+/g, "").includes(q))
      .sort((a, b) => (b.week ? 1 : 0) - (a.week ? 1 : 0) || a.name.length - b.name.length)
      .slice(0, 30);
    active = items.findIndex((c) => c.week);
    paint();
  });
  input.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      for (let i = active + step; i >= 0 && i < items.length; i += step) if (items[i].week) { active = i; break; }
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items[active]?.week) choose(items[active].key);
    } else if (e.key === "Escape") close();
  });
  list.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-key]");
    if (li && !li.classList.contains("off")) choose(li.dataset.key);
  });
  input.addEventListener("blur", () => setTimeout(close, 120));

  const branch = (key) => {
    const kids = (children[key] || []).slice().sort((a, b) => a.name.localeCompare(b.name, "ko"));
    if (!kids.length) return "";
    return `<ul>${kids.map((c) => {
      const label = c.week ? `<a href="${catLink(c.key)}">${esc(c.name)}</a>` : `<span class="off">${esc(c.name)}</span>`;
      return children[c.key]?.length
        ? `<li><details><summary>${esc(c.name)}</summary>${c.week ? `<ul><li><a href="${catLink(c.key)}">${esc(c.name)} 전체</a></li></ul>` : ""}${branch(c.key)}</details></li>`
        : `<li>${label}</li>`;
    }).join("")}</ul>`;
  };
  $("tree").innerHTML = branch(null);
}

function paintChips() {
  $("chips").innerHTML = `<span class="label">많이 찾는 업종</span>` + POPULAR.filter((k) => byKey[k]?.week)
    .map((k) => `<a class="chip" href="${catLink(k)}" aria-current="${k === currentKey}">${esc(byKey[k].name)}</a>`).join("");
}

// ---------- 업종 처방전 ----------
// 색에는 뜻이 있다: AI 서비스마다 제 색(표 열·처방 ②·태그), 출처 종류마다 제 색(1·2·3위·막대). 흰 글자 대비 모두 4.5 이상.
const AIC = ["#4C5FD5", "#177A45", "#B54A24", "#2F6FD6", "#B8367A", "#7656C9"];
const ALPHA = [0, 0.14, 0.32, 0.58, 1];
const aiColor = (i) => AIC[i % AIC.length];
const tint = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const cellStyle = (i, v) => { const l = siteHeatLevel(v); return `--bg:${tint(aiColor(i), ALPHA[l])};--fg:${l === 4 ? "#fff" : "var(--ink)"}`; };
const typeColor = (t) => `var(--t-${TYPE_SHORT[t] ? t : "other"})`;
const siteLabel = (d) => COMMON_SITES[d] || displayDomain(d);
const MAP_ROWS = 8, MAP_MAX = 15;
let mapMode = "count", mapAll = false, shown = null; // 지금 화면의 업종 자료

async function showCategory(key) {
  const meta = byKey[key];
  currentKey = key;
  paintChips();
  if (!meta || !meta.week) {
    $("rx-body").hidden = true;
    $("rx-empty").hidden = false;
    $("rx-empty").innerHTML = `<h2>${esc(meta ? meta.name : key)}</h2><p style="margin:0;color:var(--body)">이번 주 이 업종의 인용 자료가 없습니다. 위에서 다른 업종을 골라 보세요.</p>`;
    return;
  }
  let cat = catCache.get(key);
  if (!cat) {
    cat = await getJson(`data/cat/${encodeURIComponent(key)}.json`);
    catCache.set(key, cat);
  }
  const models = catalog.models;
  const [, answers, cited] = totals(cat);
  const ranked = rxSites(cat);
  const leaders = siteLeaders(cat, models);
  if (shown?.key !== key) mapAll = false;
  shown = { key, cat, models, ranked, leaders, answers };

  // 위치와 숫자
  const crumbs = pathOf(key).slice(0, -1).map((p) => (p.week ? `<a href="${catLink(p.key)}">${esc(p.name)}</a>` : esc(p.name)));
  crumbs.push(`<b style="color:var(--ink)">${esc(cat.name)}</b>`);
  const stale = cat.week !== catalog.week ? ` · 다른 업종보다 오래된 자료` : "";
  $("crumb").innerHTML = `${crumbs.join(" › ")} · ${esc(cat.week)}에 시작한 주${stale}`;
  $("f-q").textContent = `${meta.questions}개`;
  $("f-a").textContent = `${answers}개`;
  $("f-a-label").textContent = `AI ${models.filter((_, i) => cat.surfaces[i][1]).length}곳 답변`;
  $("f-c").textContent = answers ? pct(cited / answers) : "–";

  // 결론과 1·2·3위
  $("headline").textContent = headline(cat);
  const top3 = ranked.slice(0, 3);
  const max = Math.max(...top3.map((d) => d.share), 0.01);
  $("podium").innerHTML = top3.map((d, k) => `<li style="--c:${typeColor(d.t)}">
      <div class="rk"><span>${k + 1}위</span><span>${esc(TYPE_SHORT[d.t] || d.t)}</span></div>
      <div class="name">${esc(siteLabel(d.d))}</div>
      <div class="num"><b>${pct(d.share)}</b><span>답변 ${d.r}개</span></div>
      <div class="track" aria-hidden="true"><div class="fill" style="width:${(d.share / max) * 100}%"></div></div></li>`).join("");
  $("podium").hidden = !top3.length;
  $("podium-note").textContent = top3.length ? `AI 답변 ${answers}개 가운데 그 사이트를 인용한 답변의 비율입니다. 한 답변이 여러 곳을 인용하므로 합이 100%를 넘을 수 있습니다.` : "";

  // 처방
  $("rx-for").textContent = `이번 주 ${cat.name} 손님을 위해 먼저 챙길 곳`;
  const items = prescription(cat, models);
  $("rx").innerHTML = items.map((it, k) => {
    const isPage = k === items.length - 1 && k > 0 && it.title.includes("글");
    const c = it.ai != null ? `--c:${aiColor(it.ai)}` : isPage ? "--c:var(--amber);--cf:var(--amber-ink)" : "";
    let title = esc(it.title);
    if (it.ai != null) title = title.replace(esc(models[it.ai].name), `<span style="color:${aiColor(it.ai)}">${esc(models[it.ai].name)}</span>`);
    return `<li><span class="n" style="${c}" aria-hidden="true">${k + 1}</span><div><div class="t">${title}${isPage ? `<span class="badge">글</span>` : ""}</div><div class="d">${esc(it.text)}</div></div></li>`;
  }).join("");
  $("rx-copied").textContent = "";
  const s = $("seal");
  s.classList.remove("stamp");
  void s.offsetWidth;
  s.classList.add("stamp");

  paintMap();

  // 휴대폰: AI마다 1순위, 많이 읽은 사이트
  $("leaders").innerHTML = leaders.map((l) => `<li style="--c:${aiColor(l.i)}"><span class="who"><i aria-hidden="true"></i>${esc(l.name)}</span>${l.site
    ? `<span>${esc(siteLabel(l.site))}</span><span class="pill" style="${cellStyle(l.i, l.share)}">${pct(l.share)}</span>`
    : `<span style="grid-column:2 / 4;color:var(--muted)">${l.answered ? "인용한 사이트 없음" : "이번 주 답변 없음"}</span>`}</li>`).join("");
  const six = ranked.slice(0, 6);
  const sixMax = Math.max(...six.map((d) => d.r), 1);
  $("msites").innerHTML = six.map((d, k) => `<li style="--c:${typeColor(d.t)}"><span class="r">${k + 1}</span><span class="nm">${esc(siteLabel(d.d))}</span><span class="p">${pct(d.share)}</span>
      <span class="track" aria-hidden="true"><span class="fill" style="display:block;width:${(d.r / sixMax) * 100}%"></span></span>
      <span class="sub">${esc(TYPE_SHORT[d.t] || d.t)} · AI ${d.by.filter((x) => x > 0).length}곳이 인용</span></li>`).join("");

  // 출처 종류
  const shares = typeShares(cat).filter((x) => x.responses > 0);
  const tmax = Math.max(...shares.map((x) => x.share), 0.01);
  $("bars").innerHTML = shares.map((x) => `<li style="--c:${typeColor(x.type)}">
      <span class="name"><i aria-hidden="true"></i>${TYPE_NAMES[x.type]}</span>
      <span class="track" role="img" aria-label="${TYPE_NAMES[x.type]} ${pct(x.share)}"><span class="fill" style="display:block;width:${(x.share / tmax) * 100}%"></span></span>
      <span class="v">${pct(x.share)}</span></li>`).join("");

  $("rx-empty").hidden = true;
  $("rx-body").hidden = false;
  $("tab-rx").href = catLink(key); // 탭을 오가도 고른 업종을 잃지 않게
  document.title = `${cat.name} — AI 출처 처방전`;
}

/** 사이트 × AI 한 표. 행은 많이 인용된 사이트에 AI마다 1순위인 사이트를 더한다. 칸은 답변 수 또는 그 AI 답변 가운데 비율. */
function paintMap() {
  const { cat, models, ranked, leaders, answers } = shown;
  const lead = new Set(leaders.filter((l) => l.site).map((l) => l.site));
  const base = ranked.filter((d, k) => k < MAP_ROWS || lead.has(d.d));
  const rows = mapAll ? ranked.slice(0, Math.max(MAP_MAX, base.length)).filter((d, k) => k < MAP_MAX || lead.has(d.d)) : base;
  const extra = Math.min(ranked.length, MAP_MAX) - base.filter((d) => ranked.indexOf(d) < MAP_MAX).length;
  const rMax = Math.max(...ranked.map((d) => d.r), 1);
  $("map-lead").textContent = mapMode === "count"
    ? `이번 주 ${cat.name} 답변 ${answers}개에서 인용이 많은 사이트입니다. AI 열의 숫자는 그 AI가 그 사이트를 인용한 답변 수, 진할수록 자주 읽고, 굵은 테두리는 그 AI의 1순위입니다.`
    : `AI 열의 비율은 그 AI 답변 가운데 그 사이트를 인용한 답변의 비율입니다. 진할수록 자주 읽고, 굵은 테두리는 그 AI의 1순위입니다.`;
  $("map").innerHTML = `<thead><tr><th scope="col">순위</th><th scope="col">사이트</th><th scope="col">전체 답변</th>${models.map((m, i) => `<th scope="col" class="ai"><span class="ai-pill" style="--c:${aiColor(i)}">${esc(m.name)}</span></th>`).join("")}</tr></thead><tbody>${
    rows.map((d) => {
      const k = ranked.indexOf(d);
      return `<tr><td>${k + 1}</td>
        <th scope="row"><div class="dom">${esc(siteLabel(d.d))}</div><div class="kind" style="--c:${typeColor(d.t)}"><i aria-hidden="true"></i>${esc(TYPE_SHORT[d.t] || d.t)}</div>${d.urls.length ? `<details><summary>많이 인용된 글 ${d.urls.length}개</summary><ul>${d.urls.map((u) => `<li><a href="${esc(u.u)}" rel="nofollow noopener" target="_blank">${esc(u.t || u.u)}</a> (${u.r})</li>`).join("")}</ul></details>` : ""}</th>
        <td class="all"><div class="meter" style="--c:${typeColor(d.t)}"><span class="track" aria-hidden="true"><span class="fill" style="display:block;width:${(d.r / rMax) * 100}%"></span></span><b>${mapMode === "count" ? d.r : pct(d.share)}</b></div></td>${
        models.map((m, i) => {
          const answered = cat.surfaces[i][1];
          if (!answered) return `<td class="cell na"><span>답변 없음</span></td>`;
          const n = d.by[i], v = n / answered, best = leaders[i].site === d.d;
          return `<td class="cell${n ? "" : " zero"}" title="${esc(m.name)} · ${esc(siteLabel(d.d))} 답변 ${n}개 (${pct(v)})"><span class="${best ? "best" : ""}" style="${cellStyle(i, v)}">${mapMode === "count" ? n : pct(v)}${best ? `<span class="sr"> (이 AI의 1순위)</span>` : ""}</span></td>`;
        }).join("")}</tr>`;
    }).join("")
  }</tbody>`;
  $("map-more").hidden = mapAll || extra <= 0;
  $("map-more").textContent = `사이트 ${extra}곳 더 보기`;
  for (const b of document.querySelectorAll(".seg button")) b.setAttribute("aria-pressed", String(b.dataset.mode === mapMode));
}

function prescriptionText() {
  const items = [...$("rx").querySelectorAll("li")].map((li, k) => `${k + 1}. ${li.querySelector(".t").textContent.replace(/글$/, "")}\n   ${li.querySelector(".d").textContent}`);
  return `[AI 출처 처방전] ${shown.cat.name} (${shown.cat.week}에 시작한 주)\n${items.join("\n")}\n출처: GenRank.com 데이터로 이 앱이 계산 · ${location.href}`;
}

// ---------- 내 주소 찾기 ----------
function aiTags(by) {
  return `<div class="tags">${catalog.models.map((m, i) => [m.name, by[i], i]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([n, k, i]) => `<span style="--c:${aiColor(i)}"><i aria-hidden="true"></i>${esc(n)} ${k}</span>`).join("")}</div>`;
}

async function showFind(addr) {
  $("q").value = addr;
  const out = $("result");
  $("copied").textContent = "";
  if (!addr) { out.hidden = true; return; }
  const domain = normalizeAddress(addr).domain;
  let shard = { domains: {}, pages: {} };
  if (domain.includes(".")) {
    const n = shardOf(domain);
    if (!findShards.has(n)) findShards.set(n, await getJson(`data/find/${n}.json`));
    shard = findShards.get(n);
  }
  const r = findAddress(shard, addr);
  // 하위 업종에서 이미 찾은 것은 상위 업종 줄을 뺀다(상위 업종은 하위 업종의 답변을 합쳐 센다)
  if (r.hits) {
    const id = (h) => h.url || "";
    const has = new Set(r.hits.map((h) => h.key + "|" + id(h)));
    r.hits = r.hits.filter((h) => !catalog.categories.some((c) => c.key !== h.key && pathOf(c.key).some((p) => p.key === h.key) && has.has(c.key + "|" + id(h))));
  }
  const name = (k) => byKey[k]?.name || k;
  const link = (k) => `<a href="${catLink(k)}" style="font-weight:700">${esc(name(k))}</a>`;
  const okIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>`;
  const head = (ok, text, label) => `<div class="res-head"><span class="status ${ok ? "ok" : "no"}">${ok ? okIcon + "찾았습니다" : label || "찾지 못했습니다"}</span><h2>${text}</h2></div>`;
  const rows = (list, render) => ({
    shown: list.slice(0, FIRST_ROWS).map(render).join(""),
    rest: list.slice(FIRST_ROWS).map(render).join(""),
    more: list.length - FIRST_ROWS,
  });
  const moreBtn = (n) => (n > 0 ? `<button type="button" class="more" style="display:inline-flex;align-self:flex-start" data-more>나머지 ${n}줄 더 보기</button>` : "");
  const tail = (w) => josa(w, "은는").slice(-1);

  if (r.kind === "empty") {
    out.innerHTML = head(false, "점(.)이 들어간 주소가 필요합니다", "주소 확인") + `<p style="margin:0">가게 이름으로는 찾을 수 없습니다. 예: 우리가게.kr, blog.naver.com/내아이디</p>`;
  } else if (r.kind === "need-path") {
    out.innerHTML = head(false, `${esc(r.addr.domain)}${tail(r.addr.domain)} 여러 사람이 함께 쓰는 사이트입니다`, "주소를 더 넣어 주세요") +
      `<p style="margin:0">내 블로그나 계정, 글 주소까지 넣어 주세요. 예: ${esc(r.addr.domain)}/내아이디</p>`;
  } else if (r.kind === "none") {
    out.innerHTML = head(false, `${esc(r.addr.full)}${tail(r.addr.full)} 이번 주 많이 읽은 사이트에 없습니다`) +
      `<p style="margin:0">아래 「찾지 못했다면」을 읽어 보세요. 업종 처방전에서 우리 업종 AI가 많이 읽는 곳을 먼저 챙기는 것이 지름길입니다.</p>`;
  } else if (r.kind === "site") {
    const t = rows(r.hits, (h) => `<tr><th scope="row">${link(h.key)}</th><td>${aiTags(h.by)}</td><td class="num"><b style="font-size:20px">${h.r}</b></td></tr>`);
    out.innerHTML = head(true, `${esc(r.addr.domain)} — 업종 ${r.hits.length}곳의 AI 답변이 인용했습니다`) +
      `<p class="lead" style="margin:0">${esc(catalog.week)}에 시작한 주 기준. 하위 업종에서 찾은 것은 상위 업종 줄을 빼고 보여 줍니다.</p>
      <div class="scroll"><table class="list" style="min-width:600px"><thead><tr><th scope="col" style="width:24%">업종</th><th scope="col" style="width:58%">인용한 AI</th><th scope="col" style="width:18%" class="num">인용한 답변</th></tr></thead>
      <tbody>${t.shown}</tbody><tbody hidden data-rest>${t.rest}</tbody></table></div>${moreBtn(t.more)}`;
  } else {
    const pages = new Set(r.hits.map((h) => h.url)).size;
    const t = rows(r.hits.sort((x, y) => y.r - x.r), (h) => `<tr><th scope="row">${link(h.key)}</th><td><a href="https://${esc(h.url)}" rel="nofollow noopener" target="_blank">${esc(h.title || h.url)}</a></td><td class="num"><b style="font-size:20px">${h.r}</b></td></tr>`);
    out.innerHTML = head(true, `${esc(r.addr.full)} — 글 ${pages}개가 AI 답변에 인용됐습니다`) +
      `<p class="lead" style="margin:0">${esc(catalog.week)}에 시작한 주 기준.</p>
      <div class="scroll"><table class="list" style="min-width:600px"><thead><tr><th scope="col" style="width:24%">업종</th><th scope="col" style="width:58%">글</th><th scope="col" style="width:18%" class="num">인용한 답변</th></tr></thead>
      <tbody>${t.shown}</tbody><tbody hidden data-rest>${t.rest}</tbody></table></div>${moreBtn(t.more)}`;
  }
  out.hidden = false;
}

// ---------- 화면 전환 ----------
function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  const isFind = h === "find" || h.startsWith("find=");
  $("p-rx").hidden = isFind;
  $("p-find").hidden = !isFind;
  $("tab-rx").removeAttribute("aria-current");
  $("tab-find").removeAttribute("aria-current");
  (isFind ? $("tab-find") : $("tab-rx")).setAttribute("aria-current", "page");
  if (isFind) {
    document.title = "내 주소 찾기 — AI 출처 처방전";
    return showFind(h.startsWith("find=") ? h.slice(5) : "");
  }
  if (h.startsWith("c=")) return showCategory(h.slice(2));
  currentKey = null;
  paintChips();
  $("rx-body").hidden = true;
  $("rx-empty").hidden = false;
  document.title = "AI 출처 처방전";
}

async function main() {
  try {
    catalog = await getJson("data/catalog.json");
  } catch (e) {
    $("rx-empty").innerHTML = `<h2>자료를 불러오지 못했습니다</h2><p style="margin:0">자료 파일(data/catalog.json)을 읽지 못했습니다. 새로고침해 보고, 계속되면 저장소의 안내대로 자료를 다시 만들어 주세요.</p>`;
    return;
  }
  byKey = Object.fromEntries(catalog.categories.map((c) => [c.key, c]));
  children = {};
  for (const c of catalog.categories) (children[c.parent ?? null] ||= []).push(c);
  $("mock").hidden = !catalog.mock;
  $("weeklabel").textContent = `기준: ${catalog.week}에 시작한 주 · AI 서비스 ${catalog.models.length}곳.`;
  if (catalog.mock) {
    $("findchips").innerHTML = `<span class="label">해 보기</span>` + ["smile-dental.example", "blog.naver.com/coffee_daily", "blog.naver.com", "my-new-shop.kr"]
      .map((a) => `<a class="chip" href="#find=${encodeURIComponent(a)}">${esc(a)}</a>`).join("");
  }
  setupPicker();
  $("map-more").addEventListener("click", () => { mapAll = true; paintMap(); });
  for (const b of document.querySelectorAll(".seg button")) b.addEventListener("click", () => { mapMode = b.dataset.mode; if (shown) paintMap(); });
  $("rx-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(prescriptionText());
      $("rx-copied").textContent = "처방을 복사했습니다. 메모나 메신저에 붙여 넣으세요.";
    } catch {
      $("rx-copied").textContent = "복사하지 못했습니다. 화면의 글을 직접 골라 복사해 주세요.";
    }
  });
  $("quickform").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("qq").value.trim();
    if (v) location.hash = "find=" + encodeURIComponent(v);
  });
  $("result").addEventListener("click", (e) => {
    if (!e.target.matches("[data-more]")) return;
    e.target.closest("#result").querySelector("[data-rest]").hidden = false;
    e.target.remove();
  });
  $("findform").addEventListener("submit", (e) => {
    e.preventDefault();
    location.hash = "find=" + encodeURIComponent($("q").value.trim());
  });
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      $("copied").textContent = "복사했습니다";
    } catch {
      $("copied").textContent = "주소창의 주소를 직접 복사해 주세요";
    }
  });
  showSourceLink();
  window.addEventListener("hashchange", route);
  route();
}

// GitHub Pages(<계정>.github.io/<저장소>/)에서 열리면 그 저장소로 가는 「소스 코드」 링크를 단다.
function showSourceLink() {
  const m = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
  const first = location.pathname.split("/").filter(Boolean)[0];
  const repo = first && !first.includes(".") ? first : null; // 첫 칸이 파일 이름이면 계정 대표 저장소
  if (!m) return;
  $("srclink").href = `https://github.com/${m[1]}/${repo || m[0]}`;
  $("srclink").hidden = false;
}

main();
