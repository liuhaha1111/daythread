import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ensureDay, hasMarker, hasStart, logicalDate, makeRaw, newId, parseNote, validDate,
  type Card, type DayOptions,
} from "../src/model";

const first = { date: "2026-12-26", id: "tb-a83f29" };
const between = { date: "2026-12-22", id: "tb-228899" };
const last = { date: "2026-12-18", id: "tb-000018" };
// A literal old record keeps the reader tests independent of the current writer.
const a = [
  "%% timebox-start v=1 id=tb-a83f29 star=1 %%",
  "## 2026-12-26", "", "片头节奏 ^tb-a83f29", "",
  "📽 开场\n\n- [x] 拍摄\n![[窗边.png]]",
  "%% timebox-end id=tb-a83f29 %%",
].join("\n");
const b = makeRaw(last.date, last.id, "场景", "补光");
const pair = a + "\n\n" + b;
const review = "\n\n## 第一阶段复盘\n\n仅供阅读。\n\n";
const separated = a + review + b;

function block(source: string, options: DayOptions, reason?: string) {
  const result = ensureDay(source, options);
  assert.equal(result.status, "blocked");
  assert.equal(result.source, source);
  if (reason) assert.equal(result.reason, reason);
}

function added(source: string, options: DayOptions) {
  const result = ensureDay(source, options);
  assert.equal(result.status, "created");
  assert.equal(result.card.id, options.id);
  assert.equal(result.card.date, options.date);
  const parsed = parseNote(result.source);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.cards.length, parseNote(source).cards.length + 1);
  for (const c of parsed.cards) checkOffsets(result.source, c);
  return result;
}

function checkOffsets(source: string, card: Card) {
  assert.equal(source.slice(card.start, card.end), card.raw);
  assert.equal(source.slice(card.bodyStart, card.bodyEnd), card.body);
  assert.equal(source.slice(0, card.start).split("\n").length - 1, card.line);
  assert.equal(source.slice(0, card.end).split("\n").length - 1, card.endLine);
  const prefix = card.raw.startsWith("%% daythread-start") ? "daythread" : "timebox";
  assert.equal(/^\r?\n%% (daythread|timebox)-end /.exec(source.slice(card.bodyEnd))?.[1], prefix);
}

test("new records use daythread markers with dt IDs and can retain existing tb links", () => {
  const current = { date: between.date, id: newId() };
  const { card, source } = added(pair, current);
  assert.equal(card.raw, [
    "%% daythread-start v=1 id=" + current.id + " star=0 %%",
    "## " + current.date, "", "当日记录 ^" + current.id, "", "",
    "%% daythread-end id=" + current.id + " %%",
  ].join("\n"));
  assert.equal(source, [a, card.raw, b].join("\n\n"));
  assert.deepEqual(parseNote(source).cards.map(c => c.id), [first.id, current.id, last.id]);
  assert.equal(parseNote(source).groups.length, 1);
  assert.equal(ensureDay(source, { ...first, id: newId() }).status, "existing");
  assert.equal(makeRaw(first.date, first.id, "片头节奏", parseNote(a).cards[0].body, true),
    a.replace(/%% timebox-/g, "%% daythread-"));
  assert.equal(added(a, { ...current, raw: card.raw }).source, a + "\n\n" + card.raw);
  block("外部段落 ^" + current.id, current);
});

test("quick marker checks cover both formats, including orphaned or damaged ends", () => {
  for (const raw of [a, b]) {
    assert.equal(hasStart("\uFEFF" + raw), true);
    assert.equal(hasMarker(raw), true);
    const end = raw.slice(raw.lastIndexOf("\n") + 1);
    assert.equal(hasStart(end), false);
    assert.equal(hasMarker(end), true);
    assert.equal(hasMarker(end.toUpperCase().replace("%% ", "  %%\t")), true);
  }
  assert.equal(hasStart("## 2026-12-26"), false);
  assert.equal(hasMarker("## 2026-12-26\n普通正文"), false);
});

test("a single record cannot mix marker prefixes or change its ID at the end", () => {
  for (const broken of [
    a.replace("timebox-end", "daythread-end"),
    b.replace("daythread-end", "timebox-end"),
  ]) {
    const note = parseNote(broken);
    assert.equal(note.cards.length, 0);
    assert.equal(note.issues[0].code, "MISMATCHED_MARKER");
    block(broken, between);
  }
  const modern = makeRaw(first.date, "dt-a83f29");
  block(modern.replace("end id=dt-", "end id=tb-"), between);
  block(modern.replace("^dt-", "^tb-"), between);
  block(modern.replace("daythread-start v=1", "daythread-start v=2"), between);
  block(modern + "\n\n另一个段落 ^dt-a83f29", between);
  assert.equal(parseNote(a + "\n\n" + makeRaw(last.date, first.id)).issues.some(i => i.code === "DUPLICATE_ID"), true);
});

test("empty frame reserves a real line, typed text and terminal blank lines stay in the body", () => {
  const { card: c, source } = added("", first);
  assert.equal(c.bodyStart, c.bodyEnd);
  assert.equal(c.body, "");
  assert.equal(c.title, "当日记录");
  const body = "\n\n周记 🥝\n\n- [ ] 明天\n\n";
  const edited = source.slice(0, c.bodyStart) + body + source.slice(c.bodyEnd);
  const parsed = parseNote(edited);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.cards[0].body, body);
  checkOffsets(edited, parsed.cards[0]);
  const again = ensureDay(edited, { ...first, id: newId() });
  assert.equal(again.status, "existing");
  assert.equal(again.source, edited);
  assert.equal(again.card.id, c.id);
});

test("UTF-16 offsets preserve BOM, CRLF, Markdown, emoji and optional title whitespace", () => {
  const raw = "\uFEFF" + a.replace(/\n/g, "\r\n");
  const card = parseNote(raw).cards[0];
  assert.equal(card.start, 1);
  assert.equal(card.title, "片头节奏");
  assert.equal(card.star, true);
  assert.equal(card.body, "📽 开场\r\n\r\n- [x] 拍摄\r\n![[窗边.png]]");
  checkOffsets(raw, card);
  const old = "\uFEFF---\r\ntags: [拍摄]\r\n---\r\n\r\n普通段落 🙂\r\n\r\n" +
    pair.replace(/\n/g, "\r\n") + "\r\n\r\n尾注\r\n";
  const result = added(old, between);
  assert.equal(result.source.replace(result.card.raw + "\r\n\r\n", ""), old);
  assert.ok(!/(?<!\r)\n/.test(result.source));
  assert.equal(parseNote(makeRaw(first.date, first.id, " ")).cards[0].title, "当日记录");
});

test("calendar validation, stable identifiers, local midnight and shifted year/leap boundaries", () => {
  for (const date of ["2025-02-29", "2026-11-31", "2026-00-10", "0000-01-01", "26-12-01"]) {
    assert.equal(validDate(date), false);
    block("", { ...first, date });
  }
  assert.equal(validDate("2024-02-29"), true);
  const id = newId();
  assert.match(id, /^dt-[a-f0-9]{32}$/);
  assert.notEqual(newId(), id);
  assert.throws(() => makeRaw(first.date, id, "跨行\n标题"), RangeError);
  assert.equal(logicalDate(new Date(2026, 0, 1, 3, 59), 4), "2025-12-31");
  assert.equal(logicalDate(new Date(2026, 0, 1, 4), 4), "2026-01-01");
  assert.equal(logicalDate(new Date(2024, 2, 1, 0, 1), 4), "2024-02-29");
  assert.equal(logicalDate(new Date(2026, 0, 1, 0)), "2026-01-01");
  for (const bad of [NaN, 24, -1, 2.5]) assert.throws(() => logicalDate(new Date(), bad), RangeError);
  assert.throws(() => logicalDate(new Date(NaN)), RangeError);
});

test("automatic insertion at start, middle and end in either order never reorders existing frames", () => {
  for (const ascending of [false, true]) {
    const source = "前言\n\n" + (ascending ? b + "\n\n" + a : pair) + "\n\n结语";
    for (const day of ["31", "22", "01"]) {
      const date = "2026-12-" + day;
      const { source: next } = added(source, { ...between, date, ascending });
      const dates = [first.date, last.date, date].sort();
      assert.deepEqual(parseNote(next).cards.map(c => c.date), ascending ? dates : dates.reverse());
      assert.ok(next.includes(a) && next.includes(b) && next.startsWith("前言\n\n") && next.endsWith("\n\n结语"));
    }
    block(source, { ...between, ascending: !ascending }, "UNSORTED_GROUP");
  }
});

test("two disjoint regions require a choice, but a repeated request for today needs no choice", () => {
  block(separated, between, "CHOOSE_GROUP");
  block(separated, { ...between, group: 2 });
  assert.equal(ensureDay(separated, first).status, "existing");
  const upper = added(separated, { ...between, group: 0 });
  const lower = added(separated, { ...between, group: 1 });
  assert.equal(upper.source, a + "\n\n" + upper.card.raw + review + b);
  assert.equal(lower.source, a + review + lower.card.raw + "\n\n" + b);
});

test("explicit cursor placement works at safe paragraph boundaries, not inside structures", () => {
  const source = "前言\n\n正文\n\n" + a;
  const placement = added(source, { ...between, at: 3 });
  assert.equal(placement.source, "前言\n\n" + placement.card.raw + "\n\n正文\n\n" + a);
  assert.equal(placement.card.group, 0);
  assert.equal(added("结束", { ...first, at: 2 }).source, "结束\n\n" + makeRaw(first.date, first.id));
  assert.equal(added("开头", { ...first, at: 0 }).source, makeRaw(first.date, first.id) + "\n\n开头");
  for (const at of [-1, 1, 2.5, source.length + 1, source.indexOf("📽"), source.indexOf("##")]) {
    block(source, { ...between, at });
  }
  block("---\nname: demo\n---", { ...first, at: 0 });
  block("| 名称 | 价格 |", { ...first, at: 0 });
  block("前言\r\n\r\n结语", { ...first, at: 3 });
  block(source, { ...between, at: 3, group: 0 });
});

test("unsorted cards permit explicit placement immediately before or after an intact card", () => {
  const unsorted = "前言\n\n" + b + "\n\n" + a + "\n\n结语";
  block(unsorted, between, "UNSORTED_GROUP");
  const [left, right] = parseNote(unsorted).cards;
  const middle = makeRaw(between.date, between.id);
  for (const at of [left.end, right.start]) {
    const r = added(unsorted, { ...between, at });
    assert.equal(r.source, "前言\n\n" + b + "\n\n" + middle + "\n\n" + a + "\n\n结语");
  }
  const before = added(unsorted, { ...between, at: left.start });
  assert.equal(before.card.start, left.start);
  const after = added(unsorted, { ...between, at: right.end });
  assert.equal(after.card.start, right.end + 2);
  block(unsorted, { ...between, at: right.start + 1 });
  block(unsorted, { ...between, at: right.end - 1 });
});

test("ordinary dates, quotes, code, YAML, formulas and comments cannot masquerade as cards", () => {
  for (const [start, end] of [
    ["---", "---"], ["```markdown", "```"], ["~~~~", "~~~~"], ["%%", "%%"],
    ["<!--", "-->"], ["$$", "$$"],
  ]) {
    const sample = start + "\n\n" + pair + "\n" + end;
    const source = sample + "\n\n## 2026-12-22\n\n" + a;
    const parsed = parseNote(source);
    assert.deepEqual(parsed.issues, []);
    assert.equal(parsed.cards.length, 1);
    assert.equal(parsed.cards[0].raw, a);
    block(sample, { ...between, at: start.length + 1 });
  }
  const plain = "## 2026-12-26\n\n" + a.split("\n").map(s => "> " + s).join("\n");
  assert.deepEqual(parseNote(plain).cards, []);
  const nestedCode = makeRaw(first.date, first.id, "说明", "````md\n```\n" + pair + "\n````");
  assert.deepEqual(parseNote(nestedCode).issues, []);
  assert.equal(parseNote(nestedCode).cards.length, 1);
});

test("multi-line HTML comments and raw blocks hide literal examples without consuming the next record", () => {
  for (const [start, end] of [
    ["说明 <!-- 演示", "-->"], ["<!-- 第一条 -->正文<!-- 第二条", "--> 说明"],
    ["<pre>", "</pre>"], ["  <PRE class='sample'><code>", "</code></pre >"],
    ["<script type='application/json'>", "</SCRIPT>"], ["<style scoped>", "</style>"],
    ["<textarea", "</textarea>"], ["<div><pre>", "</pre></div>"],
    ["<!-- 已闭合 --> <pre>", "</pre>"],
    ["<pre>\n</pre><!-- 补充说明", "-->"],
    ["<!-- 说明\n--> <script>", "</script>"],
  ]) {
    const sample = start + "\n\n" + pair + "\n" + end;
    const source = sample + "\n\n" + a;
    const parsed = parseNote(source);
    assert.deepEqual(parsed.issues, [], start);
    assert.deepEqual(parsed.cards.map(c => c.raw), [a], start);
    block(sample, { ...between, at: start.length + 1 });
    const wrap = makeRaw(between.date, between.id, "示例", sample);
    assert.equal(parseNote(wrap).cards[0]?.body, sample);
  }
});

test("unclosed HTML blocks prevent insertion, while escaped or inline mentions remain prose", () => {
  for (const opening of ["说明 <!--", "<pre>", "<script src='incomplete'", "<style>", "<textarea>"]) {
    const source = "前言\n" + opening + "\n" + pair + "\n</div>";
    const result = parseNote(source);
    assert.equal(result.cards.length, 0);
    assert.equal(result.issues[0].code, "UNCLOSED_CONTEXT");
    assert.equal(result.issues[0].line, 1);
    block(source, between);
  }
  for (const prose of [
    "演示 `<!--` 的写法", "示例 `` ` <!-- ``", "请使用 <pre> 标签", "\\<!-- 文本",
    "<prelude>", "<scripture>", "<style-guide>", "<pre>同一行结束</pre>",
    "<!-- 提示 -->", "示例 `<script>` 的写法", "<script>hello()</script><style></style>",
  ]) {
    const source = prose + "\n\n" + a;
    const parsed = parseNote(source);
    assert.deepEqual(parsed.issues, [], prose);
    assert.equal(parsed.cards[0]?.raw, a, prose);
  }
});

test("malformed structure stops a write without losing either side of a conflict", () => {
  for (const broken of [
    a + "\n" + makeRaw(first.date, "tb-123abc"),
    a + "\n" + makeRaw(last.date, first.id),
    a + "\n正文 ^tb-a83f29",
    a.replace("^tb-a83f29", "^tb-888888"),
    a.replace("timebox-end id=tb-a83f29", "timebox-end id=tb-111111"),
    a.replace("v=1", "v=2"),
    a.replace("2026-12-26", "2026-02-30"),
    a.slice(0, -2), a.slice(0, a.lastIndexOf("%% timebox-end")),
    a.slice(a.indexOf("##")), makeRaw(first.date, first.id, "标题", b),
    "~~~\n" + a, "%%\n" + a,
  ]) {
    assert.ok(parseNote(broken).issues.length);
    block(broken, between);
  }
  const conflict = parseNote(a + "\n" + makeRaw(first.date, last.id));
  assert.equal(conflict.cards.length, 2);
  assert.equal(conflict.issues[0].code, "DUPLICATE_DATE");
  assert.equal(conflict.issues[0].line, a.split("\n").length);
});

test("recovery accepts exactly one intact raw frame and preserves title, ID, body, task and star", () => {
  assert.equal(added(b, { ...first, raw: a }).source, pair);
  for (const raw of ["", a + "\n\n" + b, b, "覆盖\n" + a, a + "\n额外内容", a.replace("v=1", "v=2")]) {
    block("", { ...first, raw });
  }
  block(a, { ...first, raw: a });
  block(a, { ...between, id: first.id });
  block("重复引用 ^tb-a83f29", first);
  block("", { ...first, id: "bad" });
});

test("large note retains 1,825 distinct days and every character in the per-day body", t => {
  const body = "记".repeat(1000);
  const rows = Array.from({ length: 1825 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 11, 26 - i)).toISOString().slice(0, 10);
    return makeRaw(date, (i % 2 ? "tb-" : "dt-") + i.toString(16).padStart(6, "0"), "当日记录", body);
  });
  const source = rows.join("\n\n");
  const start = performance.now();
  const parsed = parseNote(source);
  t.diagnostic("1,825-day pure parse, single sample " + (performance.now() - start).toFixed(1) + " ms");
  assert.equal(parsed.cards.length, 1825);
  assert.equal(parsed.groups.length, 1);
  assert.deepEqual(parsed.issues, []);
  assert.ok(parsed.cards.every(c => c.body === body));
  assert.equal(parsed.cards.map(c => c.raw).join("\n\n"), source);
});
