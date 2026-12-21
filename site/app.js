import {
  TYPE_NAMES, TYPE_SHORT, typeShares, siteLeaders, rxSites, totals,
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

  // 결론
  const crumbs = pathOf(key).slice(0, -1).map((p) => (p.week ? `<a href="${catLink(p.key)}">${esc(p.name)}</a>` : esc(p.name)));
  crumbs.push(esc(cat.name));
  const stale = cat.week !== catalog.week ? ` · 다른 업종보다 오래된 자료` : "";
  $("crumb").innerHTML = `${crumbs.join(" / ")} · ${esc(cat.week)}에 시작한 주${stale}`;
  $("headline").textContent = headline(cat);
  $("f-q").textContent = `${meta.questions}개`;
  $("f-a").textContent = `${answers}개`;
  $("f-a-label").textContent = `AI 답변 (${models.filter((_, i) => cat.surfaces[i][1]).length}곳)`;
  $("f-c").textContent = answers ? pct(cited / answers) : "–";

  // 어디서 읽나
  const shares = typeShares(cat).filter((s) => s.responses > 0);
  const max = Math.max(...shares.map((s) => s.share), 0.01);
  $("bars").classList.remove("all");
  $("bars").innerHTML = shares.map((s, i) => `<li class="${i < 2 ? "hi" : ""}">
      <span class="name">${TYPE_NAMES[s.type]}</span>
      <span class="track" role="img" aria-label="${TYPE_NAMES[s.type]} ${pct(s.share)}"><span class="fill" style="display:block;width:${(s.share / max) * 100}%"></span></span>
      <span class="v">${pct(s.share)}</span></li>`).join("");
  const hiddenCount = Math.max(0, shares.length - 6);
  $("bars-more").hidden = !hiddenCount;
  $("bars-more").textContent = `나머지 ${hiddenCount}종류 보기`;

  // 처방
  $("rx-for").textContent = `이번 주 ${cat.name} 손님을 위해 먼저 챙길 곳`;
  $("rx").innerHTML = prescription(cat, models).map((it) => `<li><div><div class="t">${esc(it.title)}</div><div class="d">${esc(it.text)}</div></div></li>`).join("");
  const s = $("seal");
  s.classList.remove("stamp");
  void s.offsetWidth;
  s.classList.add("stamp");

  // AI마다: 사이트 표(넓은 화면)와 목록(휴대폰). 열은 많이 인용된 사이트에, AI마다 1순위인 사이트를 더한다.
  const leaders = siteLeaders(cat, models);
  const ranked = rxSites(cat);
  const cols = [...new Set([...ranked.slice(0, 6).map((d) => d.d), ...leaders.filter((l) => l.site).map((l) => l.site)])]
    .map((d) => ranked.find((x) => x.d === d));
  $("heat").innerHTML = `<thead><tr><th scope="col" style="width:16%"><span class="sr">AI 서비스</span></th>${cols.map((d) => `<th scope="col" class="site" style="width:${(84 / cols.length).toFixed(1)}%">${esc(displayDomain(d.d))}</th>`).join("")}</tr></thead><tbody>${
    models.map((m, i) => {
      const answered = cat.surfaces[i][1];
      return `<tr><th scope="row">${esc(m.name)}</th>${cols.map((d) => {
        if (!answered) return `<td class="na">답변 없음</td>`;
        const v = d.by[i] / answered;
        const best = leaders[i].site === d.d;
        return `<td class="l${siteHeatLevel(v)}${best ? " best" : ""}" title="${esc(m.name)} · ${esc(displayDomain(d.d))} 답변 ${d.by[i]}개">${pct(v)}${best ? `<span class="sr"> (가장 많음)</span>` : ""}</td>`;
      }).join("")}</tr>`;
    }).join("")
  }</tbody>`;
  $("leaders").innerHTML = leaders.map((l) => `<li><b>${esc(l.name)}</b>${l.site
    ? `<span>${esc(displayDomain(l.site))}<span class="pill" style="background:var(--h${siteHeatLevel(l.share)});${siteHeatLevel(l.share) === 4 ? "color:#fff" : ""}">${pct(l.share)}</span></span>`
    : `<span>${l.answered ? "많이 인용된 사이트 없음" : "이번 주 답변 없음"}</span>`}</li>`).join("");

  // 많이 읽은 사이트
  $("sites-lead").textContent = `이번 주 ${cat.name} 답변에서 인용이 많은 순서입니다. 「많이 인용된 글」을 누르면 펼쳐집니다.`;
  const top = cat.domains.slice(0, 10);
  const topR = Math.max(...top.map((d) => d.r), 1);
  $("sites").innerHTML = `<thead><tr><th scope="col" style="width:7%">순위</th><th scope="col" style="width:37%">사이트</th><th scope="col" style="width:16%">종류</th><th scope="col" style="width:14%">인용한 AI</th><th scope="col" style="width:26%" class="num">인용한 답변</th></tr></thead><tbody>${
    top.map((d, i) => {
      const n = d.by.filter((x) => x > 0).length;
      const who = models.map((m, j) => [m.name, d.by[j]]).filter(([, k]) => k > 0).sort((x, y) => y[1] - x[1]);
      return `<tr><td class="rank">${i + 1}</td>
        <th scope="row"><span class="dom">${esc(displayDomain(d.d))}</span>${d.urls.length ? `<details><summary>많이 인용된 글 ${d.urls.length}개</summary><ul>${d.urls.map((u) => `<li><a href="${esc(u.u)}" rel="nofollow noopener" target="_blank">${esc(u.t || u.u)}</a> (${u.r})</li>`).join("")}</ul></details>` : ""}</th>
        <td><span class="dot" style="--c:var(--t-${esc(d.t)})">${TYPE_SHORT[d.t] || esc(d.t)}</span></td>
        <td title="${esc(who.map(([nm, k]) => `${nm} ${k}`).join(", "))}">${n === models.length ? `${n}곳 모두` : `${n}곳`}</td>
        <td><div class="meter"><span class="track" aria-hidden="true"><span class="fill" style="display:block;width:${(d.r / topR) * 100}%"></span></span><b>${d.r}</b></div></td></tr>`;
    }).join("")
  }</tbody>`;

  $("rx-empty").hidden = true;
  $("rx-body").hidden = false;
  $("tab-rx").href = catLink(key); // 탭을 오가도 고른 업종을 잃지 않게
  document.title = `${cat.name} — AI 출처 처방전`;
}

// ---------- 내 주소 찾기 ----------
function aiTags(by) {
  return `<div class="tags">${catalog.models.map((m, i) => [m.name, by[i]]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([n, k]) => `<span>${esc(n)} ${k}</span>`).join("")}</div>`;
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
  $("bars-more").addEventListener("click", () => { $("bars").classList.add("all"); $("bars-more").hidden = true; });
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
