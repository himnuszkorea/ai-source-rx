import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compactCitations, typeShares, surfaceShare, normalizeAddress, isShared,
  buildFindIndex, splitFindIndex, shardOf, findAddress, prescription, josa, headline, heatLevel, surfaceLeaders,
} from "../site/lib.mjs";

const models = [{ id: "a", name: "ChatGPT" }, { id: "b", name: "네이버 AI탭" }];

// docs.md 의 CategoryCitationsResponse 모양을 줄여 옮긴 고정 자료
const res = {
  category: { key: "services-health-dental", name_ko: "치과", level: 2, geo_mode: "country" },
  week_start: "2026-12-13",
  answers: [
    { model_id: "a", asked: 25, answers: 20, cited_answers: 15 },
    { model_id: "b", asked: 25, answers: 10, cited_answers: 10 },
  ],
  types: [
    { type: "portal", by_model: [{ model_id: "a", responses: 2, answers: 20 }, { model_id: "b", responses: 9, answers: 10 }] },
    { type: "directory", by_model: [{ model_id: "a", responses: 8, answers: 20 }, { model_id: "b", responses: 1, answers: 10 }] },
    { type: "public", by_model: [{ model_id: "a", responses: 0, answers: 20 }, { model_id: "b", responses: 0, answers: 10 }] },
  ],
  domains: [
    {
      domain: "blog.naver.com", type: "portal", responses: 9, questions: 4, models: 2,
      by_model: [{ model_id: "a", responses: 1 }, { model_id: "b", responses: 8 }],
      urls: [{ url: "https://blog.naver.com/coffee_daily/2231", title: "후기", responses: 3 }],
    },
    {
      domain: "smile-dental.example", type: "other", responses: 4, questions: 2, models: 1,
      by_model: [{ model_id: "a", responses: 4 }],
      urls: [{ url: "https://www.smile-dental.example/price", title: "가격", responses: 2 }],
    },
  ],
};

const cat = compactCitations(res, models);

test("compactCitations 는 서비스 순서를 models 에 맞추고 빠진 서비스는 0 으로 채운다", () => {
  assert.deepEqual(cat.surfaces, [[25, 20, 15], [25, 10, 10]]);
  assert.deepEqual(cat.domains[1].by, [4, 0]);
  assert.equal(cat.domains[0].urls[0].u, "https://blog.naver.com/coffee_daily/2231");
});

test("typeShares 는 서비스를 더한 비율로 큰 것부터 낸다", () => {
  const s = typeShares(cat);
  assert.equal(s[0].type, "portal"); // (2+9)/30
  assert.equal(s[0].responses, 11);
  assert.equal(s[0].answers, 30);
  assert.equal(s[1].type, "directory"); // 9/30 — 동률이 아니어도 순서 확인
  assert.equal(s.at(-1).share, 0);
});

test("surfaceShare 는 서비스 하나의 비율", () => {
  assert.equal(surfaceShare(cat, 0, "directory"), 0.4);
  assert.equal(surfaceShare(cat, 1, "portal"), 0.9);
  assert.equal(surfaceShare(cat, 1, "없는유형"), 0);
});

test("normalizeAddress 는 프로토콜·www·쿼리·끝 슬래시를 뗀다", () => {
  assert.deepEqual(normalizeAddress(" HTTPS://www.Smile-Dental.example/price/?a=1#x "), {
    full: "smile-dental.example/price", domain: "smile-dental.example", hasPath: true,
  });
  assert.equal(normalizeAddress("blog.naver.com").hasPath, false);
});

test("isShared 는 공용 사이트와 그 하위 도메인을 알아본다", () => {
  assert.ok(isShared("blog.naver.com"));
  assert.ok(isShared("someone.tistory.com"));
  assert.ok(!isShared("smile-dental.example"));
});

test("findAddress: 가게 도메인은 사이트 단위로 찾는다", () => {
  const idx = buildFindIndex([cat]);
  const r = findAddress(idx, "https://smile-dental.example");
  assert.equal(r.kind, "site");
  assert.deepEqual(r.hits[0], { key: "services-health-dental", r: 4, by: [4, 0] });
});

test("findAddress: 공용 사이트는 글 주소가 있어야 하고, 앞부분이 맞는 글만 센다", () => {
  const idx = buildFindIndex([cat]);
  assert.equal(findAddress(idx, "blog.naver.com").kind, "need-path");
  assert.equal(findAddress(idx, "blog.naver.com/coffee_daily").kind, "page");
  assert.equal(findAddress(idx, "blog.naver.com/coffee").kind, "none"); // coffee_daily 와 섞이지 않는다
  assert.equal(findAddress(idx, "blog.naver.com/someone_else").kind, "none");
});

test("findAddress: 점이 없는 입력은 비어 있는 것으로 본다", () => {
  assert.equal(findAddress(buildFindIndex([cat]), "치과").kind, "empty");
});

test("headline 은 상위 두 유형을 조사까지 맞춰 쓴다", () => {
  assert.equal(headline(cat), "치과를 물으면 AI는 블로그·카페와 지도를 가장 많이 읽습니다");
});

test("surfaceLeaders 는 서비스마다 가장 많이 인용한 유형", () => {
  const l = surfaceLeaders(cat, models);
  assert.deepEqual(l.map((x) => [x.name, x.type]), [["ChatGPT", "directory"], ["네이버 AI탭", "portal"]]);
});

test("prescription 은 요약·설명 세 항목이고 가장 쏠린 AI와 다른 AI를 함께 짚는다", () => {
  const items = prescription(cat, models);
  assert.equal(items.length, 3);
  assert.equal(items[0].title, "블로그·카페와 지도부터 점검");
  assert.match(items[0].text, /AI 답변의 37%가 포털 블로그·카페를, 30%가 지도·업체 정보를 인용했습니다/);
  assert.equal(items[1].title, "네이버 AI탭 손님이 많다면 블로그·카페");
  assert.match(items[1].text, /네이버 AI탭은 답변의 90%가 포털 블로그·카페 인용입니다\. ChatGPT는 지도·업체 정보\(40%\)를 더 읽습니다\./);
  assert.match(items[2].text, /blog\.naver\.com\(답변 9개\)/);
});

test("heatLevel 은 다섯 단계", () => {
  assert.deepEqual([0, 0.1, 0.2, 0.35, 0.55, 0.9].map(heatLevel), [0, 1, 2, 3, 4, 4]);
});

test("josa 는 받침과 영문 끝소리를 본다", () => {
  assert.equal(josa("네이버 AI탭", "은는"), "네이버 AI탭은");
  assert.equal(josa("Claude", "은는"), "Claude는");
  assert.equal(josa("언론", "을를"), "언론을");
  assert.equal(josa("커뮤니티", "을를"), "커뮤니티를");
});

test("splitFindIndex 로 나눈 조각 하나만으로 통째 색인과 같은 답이 나온다", () => {
  const whole = buildFindIndex([cat]);
  const shards = splitFindIndex(whole, 4);
  for (const q of ["smile-dental.example", "blog.naver.com/coffee_daily", "blog.naver.com", "없는가게.kr", "가게이름"]) {
    const d = normalizeAddress(q).domain;
    assert.deepEqual(findAddress(shards[shardOf(d, 4)], q), findAddress(whole, q), q);
  }
  const total = shards.reduce((n, s) => n + Object.keys(s.domains).length + Object.keys(s.pages).length, 0);
  assert.equal(total, Object.keys(whole.domains).length + Object.keys(whole.pages).length);
});
