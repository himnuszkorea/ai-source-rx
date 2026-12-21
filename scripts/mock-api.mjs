// 가짜 GenRank.com API. 응답 모양은 /api/v2/docs.md(2.11.1)를 그대로 따르고 숫자만 지어낸다.
// 키를 받기 전에 화면과 수집 경로를 끝까지 돌려 보기 위한 것이다. 업종 이름 일부는 짐작이다.

const MODELS = [
  ["chatgpt", "ChatGPT", "OpenAI"],
  ["claude", "Claude", "Anthropic"],
  ["gemini", "Gemini", "Google"],
  ["google-aio", "구글 AI 개요", "Google"],
  ["naver-briefing", "네이버 AI 브리핑", "NAVER"],
  ["naver-aitab", "네이버 AI탭", "NAVER"],
];

// [key, 이름, 부모, 질문 수, 갈래]
const CATS = [
  ["services", "서비스", null, 0],
  ["products", "제품", null, 0],
  ["places", "장소 및 위치", null, 0],
  ["services-health", "의료 서비스", "services", 0],
  ["services-health-dental", "치과", "services-health", 5, "health"],
  ["services-health-ent", "이비인후과", "services-health", 6, "health"],
  ["services-health-dermatology", "피부과", "services-health", 5, "health"],
  ["services-health-pediatrics", "소아과", "services-health", 8, "health"],
  ["services-health-orthopedics", "정형외과", "services-health", 6, "health"],
  ["services-health-oriental", "한의원", "services-health", 8, "health"],
  ["services-beauty", "뷰티 및 미용 서비스", "services", 0],
  ["services-beauty-hair", "미용실", "services-beauty", 6, "local"],
  ["services-beauty-nails", "네일숍", "services-beauty", 5, "local"],
  ["services-pets", "반려동물 서비스", "services", 0],
  ["services-pets-vets", "동물병원", "services-pets", 6, "health"],
  ["services-pets-grooming", "반려동물 미용", "services-pets", 5, "local"],
  ["services-logistics", "이사 및 물류 서비스", "services", 0],
  ["services-logistics-moving", "포장이사", "services-logistics", 7, "service"],
  ["services-home", "홈 서비스", "services", 0],
  ["services-home-cleaning", "청소 대행", "services-home", 6, "service"],
  ["services-events", "웨딩 및 이벤트 서비스", "services", 0],
  ["services-events-wedding", "웨딩홀", "services-events", 6, "service"],
  ["services-education", "교육 서비스", "services", 0],
  ["services-education-tutoring", "과외", "services-education", 5, "service"],
  ["services-restaurant-brands", "외식 프랜차이즈", "services", 8, "food"],
  ["products-health", "건강 제품", "products", 0],
  ["products-health-hearing", "보청기", "products-health", 5, "product"],
  ["places-cafes", "카페", "places", 8, "food"],
  ["places-study-cafes", "스터디카페", "places", 5, "local"],
];

// 서비스별로 즐겨 읽는 유형(가짜 성향)
const LEAN = {
  chatgpt: { portal: 0.25, directory: 0.3, community: 0.15, social: 0.1, media: 0.3, reference: 0.25, public: 0.1, shopping: 0.08, other: 0.35 },
  claude: { portal: 0.12, directory: 0.25, community: 0.1, social: 0.05, media: 0.35, reference: 0.3, public: 0.15, shopping: 0.05, other: 0.4 },
  gemini: { portal: 0.2, directory: 0.35, community: 0.12, social: 0.2, media: 0.25, reference: 0.2, public: 0.1, shopping: 0.1, other: 0.3 },
  "google-aio": { portal: 0.3, directory: 0.4, community: 0.15, social: 0.25, media: 0.2, reference: 0.15, public: 0.08, shopping: 0.12, other: 0.3 },
  "naver-briefing": { portal: 0.8, directory: 0.25, community: 0.1, social: 0.05, media: 0.1, reference: 0.05, public: 0.03, shopping: 0.15, other: 0.05 },
  "naver-aitab": { portal: 0.72, directory: 0.3, community: 0.12, social: 0.08, media: 0.12, reference: 0.08, public: 0.04, shopping: 0.15, other: 0.08 },
};
const KIND_BOOST = {
  health: { public: 2.2, reference: 1.5, media: 1.4 },
  local: { directory: 1.6, social: 1.6 },
  food: { social: 1.8, directory: 1.4 },
  service: { community: 1.8, directory: 1.3 },
  product: { shopping: 3, media: 1.3 },
};

const DOMAINS = {
  all: [["blog.naver.com", "portal"], ["cafe.naver.com", "portal"], ["map.naver.com", "directory"], ["youtube.com", "social"], ["namu.wiki", "reference"], ["tistory.com", "portal"]],
  health: [["health.example.go.kr", "public"], ["medi-news.example", "media"], ["clinic-review.example", "directory"], ["smile-dental.example", "other"], ["haneul-ent.example", "other"]],
  local: [["instagram.com", "social"], ["map.kakao.com", "directory"], ["salon-finder.example", "directory"], ["bom-hair.example", "other"]],
  food: [["instagram.com", "social"], ["map.kakao.com", "directory"], ["food-magazine.example", "media"], ["dalcom-bakery.example", "other"]],
  service: [["move-compare.example", "directory"], ["mom-community.example", "community"], ["consumer-news.example", "media"], ["hanbit-moving.example", "other"]],
  product: [["shop-mall.example", "shopping"], ["gadget-review.example", "media"], ["hear-well.example", "other"]],
};

function rng(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function citations(key, week) {
  const row = CATS.find((c) => c[0] === key);
  if (!row) return null;
  const [, name, , q, kind] = row;
  const R = rng(key);
  const boost = KIND_BOOST[kind] || {};
  const answers = MODELS.map(([id]) => {
    const asked = q * 5;
    const ans = Math.round(asked * (id.startsWith("naver") ? 0.7 + R() * 0.2 : 0.9 + R() * 0.1));
    const cited = Math.round(ans * (id === "claude" ? 0.55 + R() * 0.2 : 0.8 + R() * 0.18));
    return { model_id: id, asked, answers: ans, cited_answers: cited };
  });
  const types = ["portal", "social", "community", "directory", "shopping", "media", "reference", "public", "other"].map((type) => ({
    type,
    by_model: answers.map((a) => {
      const p = Math.min(0.95, LEAN[a.model_id][type] * (boost[type] || 1) * (0.7 + R() * 0.6));
      const responses = Math.min(a.cited_answers, Math.round(a.answers * p));
      return { model_id: a.model_id, responses, questions: Math.min(q, Math.ceil(responses / 5)), answers: a.answers };
    }),
  }));
  const pool = [...DOMAINS.all, ...(DOMAINS[kind] || [])];
  const domains = pool
    .map(([domain, type]) => {
      const by_model = answers.map((a) => {
        const base = types.find((t) => t.type === type).by_model.find((b) => b.model_id === a.model_id).responses;
        const responses = Math.round(base * (0.15 + R() * 0.6));
        return { model_id: a.model_id, responses, questions: Math.min(q, Math.ceil(responses / 5)), answers: a.answers };
      });
      const responses = by_model.reduce((s, b) => s + b.responses, 0);
      const nUrls = Math.min(10, Math.max(1, Math.round(responses / 4)));
      const shared = /naver|tistory|youtube|instagram|namu|kakao/.test(domain);
      const urls = Array.from({ length: nUrls }, (_, i) => ({
        url: shared
          ? `https://${domain}/${["daily_log", "coffee_daily", "mom_note", "review_king", "local_pick"][(i + key.length) % 5]}/${1000 + Math.floor(R() * 9000)}`
          : `https://www.${domain}/${["", "notice", "price", "review", "about"][i % 5]}`,
        title: `${name} ${["후기", "추천 정리", "가격 안내", "방문기", "비교"][i % 5]} ${i + 1}`,
        responses: Math.max(1, Math.round(responses / (i + 2))),
      }));
      return { domain, type, responses, questions: Math.min(q, Math.ceil(responses / 6)), models: by_model.filter((b) => b.responses).length, by_model, urls };
    })
    .filter((d) => d.responses > 0)
    .sort((a, b) => b.responses - a.responses);
  return {
    meta: { generated_at: new Date().toISOString() },
    category: { key, name_ko: name, name_en: key, level: key.split("-").length - 1, geo_mode: "country" },
    week_start: week,
    weeks: [week],
    answers,
    types,
    domains,
  };
}

export function mockClient(week = "2026-12-13") {
  return async function get(path) {
    if (path === "/models") {
      return { models: MODELS.map(([model_id, name, provider]) => ({ model_id, name, provider, weight: 1 / MODELS.length, web_search: true })) };
    }
    if (path === "/categories") {
      // 자식 질문 수를 부모에 더한다(API 의 questions 는 하위 트리 합)
      const sum = (key) => CATS.filter((c) => c[2] === key).reduce((s, c) => s + c[3] + sum(c[0]), 0);
      return {
        total: CATS.length,
        categories: CATS.map(([key, name_ko, parent_key, q]) => ({
          key, name_ko, name_en: key, level: key.split("-").length - 1, geo_mode: "country", parent_key,
          questions: q + sum(key), regional_questions: 0, brands: 0, leaders: [],
        })),
      };
    }
    const m = path.match(/^\/categories\/([^/]+)\/citations$/);
    if (m) {
      const key = decodeURIComponent(m[1]);
      const row = CATS.find((c) => c[0] === key);
      // 부모 업종은 자식들을 합친 모양 대신 대표 자식 하나를 돌려준다(가짜 응답의 단순화)
      const firstLeaf = (k) => {
        for (const c of CATS.filter((c) => c[2] === k)) {
          if (c[3]) return c[0];
          const deeper = firstLeaf(c[0]);
          if (deeper) return deeper;
        }
        return null;
      };
      const leaf = row && row[3] ? key : row && firstLeaf(key);
      const res = leaf && citations(leaf, week);
      if (!res) throw new Error(`404 ${path}`);
      res.category = { ...res.category, key, name_ko: row[1] };
      return res;
    }
    throw new Error(`가짜 API 에 없는 경로: ${path}`);
  };
}
