// GenRank.com API 에서 업종 목록과 업종별 인용 출처를 받아 site/data/ 에 화면용으로 줄여 저장한다.
//
//   GENRANK_API_KEY=grk_... node scripts/fetch.mjs            실제 API
//   node scripts/fetch.mjs --mock                             가짜 응답(API 모양 그대로)으로 같은 길을 지난다
//   --budget 900    이번에 부를 업종 수 상한. 오래된 업종부터 부른다(한도가 작은 달에도 조금씩 돌며 채운다).
//
// 키는 환경 변수로만 받는다. 저장소·화면에는 키가 없다.

import { mkdir, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { compactCitations } from "../site/lib.mjs";
import { mockClient } from "./mock-api.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "site", "data");
const BASE = "https://www.genrank.com/api/v2";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i === -1 ? def : args[i + 1];
};
const MOCK = args.includes("--mock");
const BUDGET = Number(opt("--budget", 900));
const PER_MINUTE = Number(opt("--per-minute", 18)); // 대회 키 분당 20건보다 조금 낮게

// 이 앱은 동네 가게를 위한 것이라 서비스·장소 분류만 받는다(제품·인물·콘텐츠 같은 분류는 받지 않는다).
const SCOPE = ["services", "places"];
// 법률·노무 업종은 「이 출처를 챙기라」는 처방이 특정 사무소 홍보처럼 읽힐 수 있어 다루지 않는다.
const EXCLUDE = ["services-legal", "services-professional-labor"];
const under = (key, roots) => roots.some((r) => key === r || key.startsWith(r + "-"));
export const inScope = (key) => under(key, SCOPE) && !under(key, EXCLUDE);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function realClient(key) {
  let last = 0;
  return async function get(path, params = {}) {
    const qs = new URLSearchParams({ language: "ko", ...params });
    for (let attempt = 0; attempt < 5; attempt++) {
      const wait = last + 60000 / PER_MINUTE - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      const res = await fetch(`${BASE}${path}?${qs}`, { headers: { Authorization: `Bearer ${key}` } });
      if (res.ok) return res.json();
      if (res.status === 429 || res.status === 503) {
        const body = await res.json().catch(() => ({}));
        if (body.code === "QUOTA_EXCEEDED") throw Object.assign(new Error("이번 달 또는 오늘 한도를 다 썼습니다"), { quota: true });
        await sleep(Number(res.headers.get("retry-after") || 30) * 1000);
        continue;
      }
      const body = await res.text();
      throw new Error(`${res.status} ${path}: ${body.slice(0, 200)}`);
    }
    throw new Error(`다시 시도해도 실패: ${path}`);
  };
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function main() {
  const key = process.env.GENRANK_API_KEY;
  if (!MOCK && !key) {
    console.error("GENRANK_API_KEY 가 없습니다. 실제 데이터 대신 가짜 응답으로 해 보려면 --mock 을 붙이세요.");
    process.exit(1);
  }
  const get = MOCK ? mockClient() : realClient(key);
  // 가짜 자료와 실제 자료가 한 화면에 섞이지 않게: 지난번과 종류가 다르면 업종 파일을 비우고 처음부터 받는다.
  const prev = await readJson(join(DATA, "source.json"), null);
  if (prev && !!prev.mock !== MOCK) await rm(join(DATA, "cat"), { recursive: true, force: true });
  await mkdir(join(DATA, "cat"), { recursive: true });

  const modelsRes = await get("/models");
  const models = modelsRes.models.map((m) => ({ id: m.model_id, name: m.name }));

  const catRes = await get("/categories", { limit: 1000 });
  const tree = catRes.categories.filter((c) => inScope(c.key)).map((c) => ({
    key: c.key,
    name: c.name_ko,
    parent: c.parent_key || null,
    level: c.level,
    questions: c.questions,
  }));

  // 이미 받은 업종은 주가 오래된 것부터 다시 받는다. 처음 보는 업종이 가장 먼저.
  const have = {};
  for (const f of await readdir(join(DATA, "cat")).catch(() => [])) {
    const c = await readJson(join(DATA, "cat", f), null);
    if (c && inScope(c.key)) have[c.key] = c.week || "";
    else await rm(join(DATA, "cat", f), { force: true }); // 범위 밖이 된 업종 파일은 지운다
  }
  const todo = tree
    .filter((c) => c.questions > 0)
    .sort((a, b) => (have[a.key] ?? "").localeCompare(have[b.key] ?? ""))
    .slice(0, BUDGET);

  let done = 0;
  let stopped = null;
  for (const c of todo) {
    try {
      const res = await get(`/categories/${encodeURIComponent(c.key)}/citations`, { limit: 50, urls: 10 });
      if (!res.week_start) continue; // 아직 인용 자료가 없는 업종
      await writeFile(join(DATA, "cat", `${c.key}.json`), JSON.stringify(compactCitations(res, models)));
      done++;
    } catch (e) {
      if (e.quota) {
        stopped = e.message;
        break;
      }
      console.error(`건너뜀 ${c.key}: ${e.message}`);
    }
  }

  await writeFile(join(DATA, "tree.json"), JSON.stringify({ models, categories: tree }));
  console.log(`업종 ${tree.length}개 중 ${done}개를 새로 받았습니다${stopped ? ` — 멈춘 까닭: ${stopped}` : ""}.`);
  console.log(MOCK ? "가짜 응답입니다. 화면 맨 위에 「가짜 데이터」 띠가 뜹니다." : "");
  await writeFile(join(DATA, "source.json"), JSON.stringify({ mock: MOCK, fetched_at: new Date().toISOString() }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
