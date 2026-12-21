// 화면과 수집 스크립트가 함께 쓰는 순수 함수. 브라우저와 Node 양쪽에서 import 한다.

export const TYPE_NAMES = {
  portal: "포털 블로그·카페",
  directory: "지도·업체 정보",
  community: "커뮤니티",
  social: "SNS·영상",
  media: "언론",
  reference: "백과·사전",
  public: "공공기관",
  shopping: "쇼핑",
  other: "개별 사이트·기타",
};
export const TYPE_ORDER = Object.keys(TYPE_NAMES);

// 여러 사람이 함께 쓰는 사이트: 도메인만으로는 「내 글」을 가릴 수 없어 글 주소 앞부분으로 맞춘다.
export const SHARED_DOMAINS = [
  "blog.naver.com", "m.blog.naver.com", "cafe.naver.com", "post.naver.com",
  "tistory.com", "brunch.co.kr", "velog.io", "medium.com",
  "instagram.com", "youtube.com", "m.youtube.com", "facebook.com", "x.com", "threads.net",
  "namu.wiki", "ko.wikipedia.org", "map.naver.com", "map.kakao.com", "place.map.kakao.com",
];

/** GET /categories/{key}/citations 응답을 화면용으로 줄인다. 도메인은 `keepDomains` 개, 페이지는 응답에 온 만큼. */
export function compactCitations(res, models, keepDomains = 50) {
  const ids = models.map((m) => m.id);
  const byId = (arr) => Object.fromEntries((arr || []).map((x) => [x.model_id, x]));
  const ans = byId(res.answers);
  return {
    key: res.category.key,
    name: res.category.name_ko,
    week: res.week_start,
    // 서비스별 [질문한 칸, AI 답변, 출처를 단 답변]
    surfaces: ids.map((id) => {
      const a = ans[id];
      return a ? [a.asked, a.answers, a.cited_answers] : [0, 0, 0];
    }),
    // 유형별, 서비스별 [그 유형을 인용한 답변, 그 서비스의 AI 답변]
    types: Object.fromEntries(
      (res.types || []).map((t) => {
        const b = byId(t.by_model);
        return [t.type, ids.map((id) => (b[id] ? [b[id].responses, b[id].answers] : [0, 0]))];
      })
    ),
    domains: (res.domains || []).slice(0, keepDomains).map((d) => {
      const b = byId(d.by_model);
      return {
        d: d.domain,
        t: d.type,
        r: d.responses,
        q: d.questions,
        by: ids.map((id) => (b[id] ? b[id].responses : 0)),
        urls: (d.urls || []).map((u) => ({ u: u.url, t: u.title, r: u.responses })),
      };
    }),
  };
}

/** 유형별 비율: 서비스를 모두 더해 「AI 답변 가운데 그 유형을 한 번이라도 인용한 답변」의 비율. 큰 것부터. */
export function typeShares(cat) {
  return TYPE_ORDER.filter((t) => cat.types[t])
    .map((t) => {
      const cells = cat.types[t];
      const r = cells.reduce((s, c) => s + c[0], 0);
      const a = cells.reduce((s, c) => s + c[1], 0);
      return { type: t, responses: r, answers: a, share: a ? r / a : 0 };
    })
    .sort((x, y) => y.share - x.share || TYPE_ORDER.indexOf(x.type) - TYPE_ORDER.indexOf(y.type));
}

export function totals(cat) {
  return cat.surfaces.reduce((s, [q, a, c]) => [s[0] + q, s[1] + a, s[2] + c], [0, 0, 0]);
}

/** 사용자가 넣은 주소를 비교하기 좋은 모양으로: 프로토콜·www·끝 슬래시·쿼리·조각을 뗀다. */
export function normalizeAddress(input) {
  let s = String(input || "").trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "");
  s = s.split("#")[0].split("?")[0].replace(/\/+$/, "");
  const slash = s.indexOf("/");
  const domain = slash === -1 ? s : s.slice(0, slash);
  return { full: s, domain, hasPath: slash !== -1 };
}

export function isShared(domain) {
  return SHARED_DOMAINS.some((d) => domain === d || domain.endsWith("." + d) || (d.startsWith("m.") && domain === d.slice(2)));
}

/** 주소 찾기 색인: 도메인 → 업종별 [업종 키, 인용 답변 수, 서비스별 수] · 페이지 주소 → [업종 키, 제목, 인용 답변 수] */
export function buildFindIndex(cats) {
  const domains = {};
  const pages = {};
  for (const c of cats) {
    for (const d of c.domains) {
      (domains[d.d] ||= []).push([c.key, d.r, d.by]);
      for (const u of d.urls) {
        const k = normalizeAddress(u.u).full;
        (pages[k] ||= []).push([c.key, u.t, u.r]);
      }
    }
  }
  return { domains, pages };
}

// 주소 찾기 색인을 도메인별로 나눌 조각 수. 업종 561개를 다 받으면 색인이 수 MB 라, 한 번 찾을 때 조각 하나만 받는다.
export const FIND_SHARDS = 32;

/** 도메인 → 조각 번호(FNV-1a). 화면과 색인 만들기가 같은 함수를 써야 같은 조각을 본다. */
export function shardOf(domain, n = FIND_SHARDS) {
  let h = 0x811c9dc5;
  for (const ch of String(domain)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % n;
}

/** 색인을 조각으로 나눈다. 도메인 줄과 그 도메인의 페이지 줄은 같은 조각에 들어간다. */
export function splitFindIndex(index, n = FIND_SHARDS) {
  const shards = Array.from({ length: n }, () => ({ domains: {}, pages: {} }));
  for (const [d, rows] of Object.entries(index.domains)) shards[shardOf(d, n)].domains[d] = rows;
  for (const [u, rows] of Object.entries(index.pages)) shards[shardOf(normalizeAddress(u).domain, n)].pages[u] = rows;
  return shards;
}

/** 색인에서 주소를 찾는다. 결과 종류: empty · need-path(공용 사이트인데 글 주소 없음) · site(도메인 단위) · page(글 주소 단위) · none */
export function findAddress(index, input) {
  const a = normalizeAddress(input);
  if (!a.domain || !a.domain.includes(".")) return { kind: "empty", addr: a };
  if (isShared(a.domain)) {
    if (!a.hasPath) return { kind: "need-path", addr: a };
    const hits = [];
    for (const [url, rows] of Object.entries(index.pages)) {
      if (url === a.full || url.startsWith(a.full + "/")) for (const [key, title, r] of rows) hits.push({ key, title, url, r });
    }
    return hits.length ? { kind: "page", addr: a, hits } : { kind: "none", addr: a };
  }
  const rows = index.domains[a.domain] || [];
  const hits = rows.map(([key, r, by]) => ({ key, r, by }));
  return hits.length ? { kind: "site", addr: a, hits: hits.sort((x, y) => y.r - x.r) } : { kind: "none", addr: a };
}

/** 받침에 맞춰 조사를 붙인다. pair 는 "은는"·"을를"·"이가"·"과와". 영문으로 끝나면 읽는 소리로 짐작한다. */
export function josa(word, pair) {
  const ch = String(word).trim().slice(-1);
  const code = ch.charCodeAt(0) - 0xac00;
  let batchim;
  if (code >= 0 && code <= 11171) batchim = code % 28 !== 0;
  else batchim = /[lmnr0136]$/i.test(ch);
  return word + (batchim ? pair[0] : pair[1]);
}

/** 짧은 이름: 제목과 처방 요약 줄에 쓴다. */
export const TYPE_SHORT = {
  portal: "블로그·카페", directory: "지도", community: "커뮤니티", social: "SNS·영상",
  media: "언론", reference: "백과·사전", public: "공공기관", shopping: "쇼핑몰", other: "개별 사이트",
};

const pct = (x) => Math.round(x * 100) + "%";
// 거의 모든 업종에서 1위인 사이트(2026-12-20 주 실제 자료: 서비스·장소 166개 업종 중 160곳의 1위).
// 결론 줄에서는 이 사이트를 「기본」으로 두고, 그다음에 읽히는 곳을 앞세워 업종마다 다른 점을 보인다.
export const COMMON_SITES = { "blog.naver.com": "네이버 블로그" };
// 처방·결론에서 빼는 사이트: 자료를 낸 곳 자신을 「챙길 곳」으로 권하지 않는다(표에는 그대로 보인다).
export const SKIP_RX = ["genrank.com"];

/** 한글 도메인의 기계 표기(xn--…)를 사람이 읽는 글자로 바꾼다(RFC 3492 풀기). 풀 수 없으면 그대로 둔다. */
export function displayDomain(domain) {
  return String(domain).split(".").map((label) => {
    if (!label.startsWith("xn--")) return label;
    try {
      return decodePunycode(label.slice(4));
    } catch {
      return label;
    }
  }).join(".");
}

function decodePunycode(input) {
  const base = 36, tMin = 1, tMax = 26, skew = 38, damp = 700;
  const out = [];
  const cut = input.lastIndexOf("-");
  for (const ch of cut > 0 ? input.slice(0, cut) : "") out.push(ch.codePointAt(0));
  const digit = (c) => (c >= 48 && c <= 57 ? c - 22 : c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 97 : base);
  const adapt = (delta, numPoints, first) => {
    delta = first ? Math.floor(delta / damp) : delta >> 1;
    delta += Math.floor(delta / numPoints);
    let k = 0;
    for (; delta > ((base - tMin) * tMax) >> 1; k += base) delta = Math.floor(delta / (base - tMin));
    return k + Math.floor(((base - tMin + 1) * delta) / (delta + skew));
  };
  let n = 128, i = 0, bias = 72;
  for (let pos = cut > 0 ? cut + 1 : 0; pos < input.length; ) {
    const oldi = i;
    for (let w = 1, k = base; ; k += base) {
      if (pos >= input.length) throw new Error("bad punycode");
      const d = digit(input.charCodeAt(pos++));
      if (d >= base) throw new Error("bad punycode");
      i += d * w;
      const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
      if (d < t) break;
      w *= base - t;
    }
    bias = adapt(i - oldi, out.length + 1, oldi === 0);
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

const siteName = (d) => COMMON_SITES[d] || displayDomain(d);

/** 처방에 쓸 사이트: 인용 답변 수가 많은 순서, 자료 출처 사이트는 뺀다. share = 전체 AI 답변 가운데 이 사이트를 인용한 답변의 비율 */
export function rxSites(cat) {
  const answers = totals(cat)[1];
  return cat.domains
    .filter((d) => !SKIP_RX.includes(d.d) && d.r > 0)
    .map((d, i) => ({ ...d, i, share: answers ? d.r / answers : 0 }))
    .sort((a, b) => b.r - a.r || a.i - b.i);
}

/** 서비스마다 가장 많이 인용한 사이트. 같으면 전체에서 더 많이 인용된 사이트. 답변이 없거나 인용이 없으면 site 는 null */
export function siteLeaders(cat, models) {
  const sites = rxSites(cat);
  return models.map((m, i) => {
    const answered = cat.surfaces[i][1];
    const best = sites.slice().sort((a, b) => b.by[i] - a.by[i] || b.r - a.r || a.i - b.i)[0];
    if (!answered || !best || !best.by[i]) return { name: m.name, i, answered: !!answered, site: null, n: 0, share: 0 };
    return { name: m.name, i, answered: true, site: best.d, n: best.by[i], share: best.by[i] / answered };
  });
}

/** 화면 맨 위 결론 한 줄 */
export function headline(cat) {
  const s = rxSites(cat);
  if (!s.length) return `${josa(cat.name, "은는")} 이번 주 AI 답변에 인용한 출처가 없습니다`;
  const head = `${josa(cat.name, "을를")} 물으면 AI는`;
  if (COMMON_SITES[s[0].d] && s.length > 1) {
    const rest = s.slice(1, 3).map((x) => siteName(x.d));
    return `${head} ${siteName(s[0].d)} 다음으로 ${rest.length > 1 ? josa(rest[0], "과와") + " " + josa(rest[1], "을를") : josa(rest[0], "을를")} 많이 읽습니다`;
  }
  if (s.length === 1) return `${head} ${josa(siteName(s[0].d), "을를")} 가장 많이 읽습니다`;
  return `${head} ${josa(siteName(s[0].d), "과와")} ${josa(siteName(s[1].d), "을를")} 가장 많이 읽습니다`;
}

/** 처방 세 항목 [{title, text}]. 데이터에서 바로 나오는 사실과 「확인하세요」까지만 쓴다. */
export function prescription(cat, models) {
  const s = rxSites(cat);
  if (!s.length) return [{ title: "이번 주에는 처방이 없습니다", text: "이 업종 AI 답변에는 인용한 출처가 없습니다. 상위 업종을 보세요." }];
  const items = [];

  // 1. 많이 읽는 사이트
  const [a, b, c] = s;
  if (COMMON_SITES[a.d] && b) {
    const next = [b, c].filter(Boolean);
    items.push({
      title: `${siteName(a.d)}, 그다음 ${next.map((x) => siteName(x.d)).join("·")}`,
      text: `AI 답변의 ${pct(a.share)}가 ${josa(siteName(a.d), "을를")} 인용했고, 그다음은 ${next.map((x) => `${siteName(x.d)}(${pct(x.share)})`).join("·")}입니다. 이곳에 우리 가게 정보가 있는지, 맞는지 확인하세요.`,
    });
  } else {
    const top = [a, b].filter(Boolean);
    items.push({
      title: `${top.map((x) => siteName(x.d)).join("·")}부터 점검`,
      text: `AI 답변 가운데 ${top.map((x) => `${pct(x.share)}가 ${josa(siteName(x.d), "을를")}`).join(", ")} 인용했습니다. 이곳에 우리 가게 정보가 있는지, 맞는지 확인하세요.`,
    });
  }

  // 2. AI마다 다른 1순위
  const leaders = siteLeaders(cat, models).filter((x) => x.site);
  if (leaders.length) {
    const distinct = new Set(leaders.map((x) => x.site)).size;
    const pick = leaders.filter((x) => x.site !== a.d).sort((x, y) => y.share - x.share)[0] || leaders.slice().sort((x, y) => y.share - x.share)[0];
    items.push({
      ai: pick.i, // 화면이 이 AI의 색으로 칠한다
      title: `${pick.name} 손님이 많다면 ${siteName(pick.site)}`,
      text:
        `${josa(pick.name, "은는")} 답변의 ${pct(pick.share)}가 ${josa(siteName(pick.site), "을를")} 인용했습니다. ` +
        (distinct > 1 ? `AI ${leaders.length}곳이 가장 많이 읽는 사이트가 ${distinct}곳으로 갈립니다.` : `AI ${leaders.length}곳 모두 이곳을 가장 많이 읽습니다.`),
    });
  }

  // 3. 실제로 읽힌 글
  const page = s.flatMap((d) => d.urls.map((u) => ({ ...u, d: d.d }))).sort((x, y) => y.r - x.r)[0];
  items.push(
    page
      ? {
          title: "어떤 글이 읽히나 보기",
          text: `가장 많이 인용된 글은 「${page.t || page.u}」(${siteName(page.d)}, 답변 ${page.r}개)입니다. 우리 누리집이나 블로그 글은 「내 주소 찾기」에서 확인하세요.`,
        }
      : { title: "우리 글이 읽히는지 확인", text: "우리 누리집이나 블로그 글은 「내 주소 찾기」에서 확인하세요." }
  );
  return items;
}

/** 표 칸의 색 단계 0~4. 사이트 하나의 인용 비율은 유형 비율보다 작아 단계를 낮게 잡는다. */
export function siteHeatLevel(share) {
  return share < 0.03 ? 0 : share < 0.08 ? 1 : share < 0.15 ? 2 : share < 0.3 ? 3 : 4;
}
