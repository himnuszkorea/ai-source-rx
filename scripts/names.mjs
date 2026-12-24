// 47개 지역의 장례식장 질문에서 AI 가 부른 이름과 횟수만 GenRank API 로 받는다(화면 긁기 금지라서 이 길만 쓴다).
//   GENRANK_API_KEY=... node 이름모으기.mjs [나갈파일.json]
// 부르는 횟수: 지역 목록 1번 + 지역마다 1번 = 48번쯤. 답변 원문은 저장하지 않는다. 키는 환경 변수로만 받고 찍지 않는다.
import { writeFile } from "node:fs/promises";
const BASE = process.env.GENRANK_BASE || "https://www.genrank.com/api/v2";
const GAP = Number(process.env.GAP_MS || 60000 / 18); // 분당 20건 한도보다 조금 느리게
const LEAF = "services-care-funeral";
const key = process.env.GENRANK_API_KEY;
if (!key) { console.error("GENRANK_API_KEY 가 없습니다."); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0, calls = 0;
async function get(path) {
  for (let i = 0; i < 4; i++) {
    const w = last + GAP - Date.now(); if (w > 0) await sleep(w);
    last = Date.now(); calls++;
    const res = await fetch(`${BASE}${path}?language=ko`, { headers: { Authorization: `Bearer ${key}` } });
    if (res.ok) return res.json();
    const body = await res.json().catch(() => ({}));
    if (body.code === "QUOTA_EXCEEDED") throw Object.assign(new Error("한도를 다 썼습니다"), { quota: true });
    if (res.status !== 429 && res.status !== 503) throw new Error(`${res.status} ${path}`);
    await sleep(Number(res.headers.get("retry-after") || 30) * 1000);
  }
  throw new Error(`다시 시도해도 실패 ${path}`);
}
const { regions } = await get("/regions");
const todo = regions.filter((r) => r.leaves?.some((l) => l.key === LEAF));
const out = [], failed = [];
for (const r of todo) {
  try {
    const q = await get(`/questions/${LEAF}--${r.slug}/results`);
    const hit = {};
    for (const c of q.cells_4w?.cells || []) hit[c.entity_id] = (hit[c.entity_id] || 0) + (c.mentions || 0);
    const names = new Map((q.entities || []).map((e) => [e.id, e.name]));
    for (const a of q.responses || []) for (const e of a.entities || []) if (!names.has(e.id)) names.set(e.id, e.name);
    out.push({ slug: r.slug, name_ko: r.name_ko, week: q.week_start, names: [...names].map(([id, name]) => ({ name, hits: hit[id] || 0 })).sort((a, b) => b.hits - a.hits) });
  } catch (e) { failed.push({ slug: r.slug, why: e.message }); if (e.quota) break; }
}
await writeFile(process.argv[2] || "ai이름.json", JSON.stringify({ source: "GenRank.com", regions: out, failed }));
console.log(`지역 ${todo.length}곳 중 ${out.length}곳, 이름 ${out.reduce((s, r) => s + r.names.length, 0)}개, 호출 ${calls}번, 실패 ${failed.length}`, failed);
if (failed.length) process.exitCode = 1;
