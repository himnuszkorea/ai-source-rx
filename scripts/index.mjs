// site/data/cat/*.json 을 모아 주소 찾기 색인(find.json)과 업종 목록(catalog.json)을 만든다.
// fetch.mjs 다음에 돌린다. 네트워크를 쓰지 않는다.

import { readFile, writeFile, readdir, mkdir, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFindIndex, splitFindIndex, totals } from "../site/lib.mjs";

const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "site", "data");

const tree = JSON.parse(await readFile(join(DATA, "tree.json"), "utf8"));
const source = JSON.parse(await readFile(join(DATA, "source.json"), "utf8").catch(() => "{}"));
const cats = [];
for (const f of (await readdir(join(DATA, "cat"))).filter((f) => f.endsWith(".json"))) {
  cats.push(JSON.parse(await readFile(join(DATA, "cat", f), "utf8")));
}
const byKey = Object.fromEntries(cats.map((c) => [c.key, c]));
const latest = cats.map((c) => c.week).sort().at(-1) || null;

// 업종 목록: 화면의 검색·분류 고르기에 쓴다. 인용 자료가 있는 업종만 고를 수 있게 표시한다.
const catalog = {
  week: latest,
  mock: !!source.mock,
  fetched_at: source.fetched_at || null,
  models: tree.models,
  categories: tree.categories.map((c) => {
    const d = byKey[c.key];
    return {
      key: c.key,
      name: c.name,
      parent: c.parent,
      questions: c.questions,
      week: d ? d.week : null,
      answers: d ? totals(d)[1] : 0,
    };
  }),
};

await writeFile(join(DATA, "catalog.json"), JSON.stringify(catalog));
// 주소 찾기 색인은 도메인별 조각(find/0.json …)으로 나눠, 화면이 찾는 주소의 조각 하나만 받게 한다.
const shards = splitFindIndex(buildFindIndex(cats));
await rm(join(DATA, "find"), { recursive: true, force: true });
await rm(join(DATA, "find.json"), { force: true });
await mkdir(join(DATA, "find"), { recursive: true });
for (const [i, s] of shards.entries()) await writeFile(join(DATA, "find", `${i}.json`), JSON.stringify(s));
console.log(`업종 ${catalog.categories.length}개(자료 있음 ${cats.length}) · 기준 주 ${latest}`);
