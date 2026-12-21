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
  other: "기타",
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

/** 서비스 i 의 유형별 비율 */
export function surfaceShare(cat, i, type) {
  const c = cat.types[type]?.[i];
  return c && c[1] ? c[0] / c[1] : 0;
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
  media: "언론", reference: "백과·사전", public: "공공기관", shopping: "쇼핑몰", other: "기타 사이트",
};

const pct = (x) => Math.round(x * 100) + "%";
// 「지도·업체 정보(44%)를」처럼 괄호 뒤에도 앞말 받침에 맞는 조사를 붙인다
const withPct = (word, share, pair) => `${word}(${pct(share)})${josa(word, pair).slice(-1)}`;

/** 서비스마다 가장 많이 인용한 유형 */
export function surfaceLeaders(cat, models) {
  const types = typeShares(cat).filter((s) => s.responses > 0).map((s) => s.type);
  return models
    .map((m, i) => {
      if (!cat.surfaces[i][1] || !types.length) return { name: m.name, i, type: null, share: 0 };
      const [type, share] = types.map((t) => [t, surfaceShare(cat, i, t)]).sort((x, y) => y[1] - x[1])[0];
      return { name: m.name, i, type, share };
    });
}

/** 화면 맨 위 결론 한 줄 */
export function headline(cat) {
  const s = typeShares(cat).filter((x) => x.responses > 0);
  if (!s.length) return `${josa(cat.name, "은는")} 이번 주 AI 답변에 인용한 출처가 없습니다`;
  const head = `${josa(cat.name, "을를")} 물으면 AI는`;
  if (s.length === 1) return `${head} ${josa(TYPE_SHORT[s[0].type], "을를")} 가장 많이 읽습니다`;
  return `${head} ${josa(TYPE_SHORT[s[0].type], "과와")} ${josa(TYPE_SHORT[s[1].type], "을를")} 가장 많이 읽습니다`;
}

/** 처방 세 항목 [{title, text}]. 데이터에서 바로 나오는 사실과 「확인하세요」까지만 쓴다. */
export function prescription(cat, models) {
  const shares = typeShares(cat).filter((s) => s.responses > 0);
  if (!shares.length) return [{ title: "이번 주에는 처방이 없습니다", text: "이 업종 AI 답변에는 인용한 출처가 없습니다. 상위 업종을 보세요." }];
  const items = [];
  const [a, b] = shares;
  items.push(
    b
      ? {
          title: `${josa(TYPE_SHORT[a.type], "과와")} ${TYPE_SHORT[b.type]}부터 점검`,
          text: `AI 답변의 ${pct(a.share)}가 ${josa(TYPE_NAMES[a.type], "을를")}, ${pct(b.share)}가 ${josa(TYPE_NAMES[b.type], "을를")} 인용했습니다. 두 곳의 가게 정보가 맞는지 확인하세요.`,
        }
      : {
          title: `${TYPE_SHORT[a.type]}부터 점검`,
          text: `AI 답변의 ${pct(a.share)}가 ${josa(TYPE_NAMES[a.type], "을를")} 인용했습니다. 이곳의 가게 정보가 맞는지 확인하세요.`,
        }
  );
  const leaders = surfaceLeaders(cat, models).filter((x) => x.type);
  if (leaders.length) {
    const peak = leaders.slice().sort((x, y) => y.share - x.share)[0];
    const other = leaders.filter((x) => x.type !== peak.type).sort((x, y) => y.share - x.share)[0];
    items.push({
      title: `${peak.name} 손님이 많다면 ${TYPE_SHORT[peak.type]}`,
      text:
        `${josa(peak.name, "은는")} 답변의 ${pct(peak.share)}가 ${TYPE_NAMES[peak.type]} 인용입니다. ` +
        (other ? `${josa(other.name, "은는")} ${withPct(TYPE_NAMES[other.type], other.share, "을를")} 더 읽습니다.` : `다른 AI도 같은 곳을 가장 많이 읽습니다.`),
    });
  }
  const top = cat.domains[0];
  if (top) {
    items.push({
      title: "우리 글이 읽히는지 확인",
      text: `가장 많이 인용된 곳은 ${top.d}(답변 ${top.r}개)입니다. 우리 누리집이나 블로그는 「내 주소 찾기」에서 확인하세요.`,
    });
  }
  return items;
}

/** 표 칸의 색 단계 0~4 */
export function heatLevel(share) {
  return share < 0.1 ? 0 : share < 0.2 ? 1 : share < 0.35 ? 2 : share < 0.55 ? 3 : 4;
}
