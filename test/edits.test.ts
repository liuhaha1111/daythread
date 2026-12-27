import assert from "node:assert/strict";
import { test } from "node:test";
import { append, change, lineBelow, merge, nearDate, proposedId, repairProposal, replace, retitle, unwrap } from "../src/edits";
import { ensureDay, makeRaw, parseNote, type Card } from "../src/model";

const date = "2026-12-26", id = "tb-11aa22";
const before = "# 摄影\n\n## 基本说明\n\n请保留 🪶\n\n";
const after = "\n\n## 拍摄复盘\n\n备忘录\n";
const body = "近景 · 📷\n\n- [x] 拍摄\n- [ ] 复盘\n\n![[图.png]]\n";
const raw = makeRaw(date, id, "片头", body, true).replace(/%% daythread-/g, "%% timebox-");
const original = before + raw + after;
const conflict = makeRaw(date, "tb-334455", "第二版", "远景\n\n- [x] 导出", true);

function one(source: string): Card {
  const parsed = parseNote(source);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.cards.length, 1);
  return parsed.cards[0];
}

function applyPatch(source: string, next: string) {
  const patch = change(source, next);
  assert.ok(0 <= patch.from && patch.from <= patch.to && patch.to <= source.length);
  assert.equal(source.slice(0, patch.from) + patch.insert + source.slice(patch.to), next);
  return patch;
}

test("patches reproduce the exact next string for creation, no-op, deletion and boundary changes", () => {
  for (const [from, to] of [
    ["", original], [original, ""], [original, original], ["", ""],
    [original, "前缀\n" + original], [original, original + "后缀"],
    ["原文\r\n🪶\r\n", "原文\r\n📷\r\n"],
    [original, original.replace("近景", "窗边近景")],
  ]) {
    applyPatch(from, to);
    applyPatch(to, from);
  }
  assert.deepEqual(change(original, before + after), {
    from: before.length, to: before.length + raw.length, insert: "",
  });
});

test("leaving a frame preserves its Markdown and reuses a blank line, including at EOF", () => {
  for (const nl of ["\n", "\r\n"]) {
    const base = (before + raw).replaceAll("\n", nl);
    for (const suffix of ["", nl, nl + nl, nl + "复盘", nl + nl + "复盘", nl + nl + nl + "复盘"]) {
      const source = base + suffix;
      const c = one(source);
      const exit = lineBelow(source, c);
      assert.equal(exit.pos, c.end + nl.length);
      assert.equal(exit.source, base + (suffix === "" || suffix === nl + "复盘" ? nl : "") + suffix);
      assert.equal(one(exit.source).raw, c.raw);
      assert.deepEqual(lineBelow(exit.source, c), exit);
      assert.throws(() => lineBelow(source.replace("近景", "替换"), c));
    }
  }
});

test("placing the next day below a card overrides descending order without changing dates or prose", () => {
  const next = { id: "dt-112233", date: nearDate(date, 1), ascending: false };
  const source = original + makeRaw("2026-12-20", "dt-445566", "资料", "原文");
  const c = parseNote(source).cards[0];
  const placed = ensureDay(source, { ...next, at: c.end });
  assert.equal(placed.status, "created");
  const parsed = parseNote(placed.source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.cards.map(c => c.date), [date, "2026-12-27", "2026-12-20"]);
  assert.equal(placed.source, before + raw + "\n\n" + placed.card.raw + source.slice(c.end));
  const again = ensureDay(placed.source, { ...next, at: c.end });
  assert.equal(again.status, "existing");
  assert.equal(again.source, placed.source);
  assert.equal(ensureDay(source, { ...next, at: c.bodyEnd }).status, "blocked");
});

test("append keeps both frame boundaries and positions the cursor immediately after the timestamp", () => {
  for (const cBody of ["", "一条记录", "正文\n\n", "- [ ] 清单\n\n![[图.png]]"]) {
    const source = before + makeRaw(date, id, "片头", cBody) + after;
    for (const stamp of ["14:26", ""]) {
      const card = one(source);
      const result = append(source, card, stamp);
      const edited = one(result.source);
      assert.ok(edited.body.startsWith(cBody));
      assert.equal(edited.body.slice(cBody.length), stamp ? (cBody ? "\n\n" : "") + stamp + "　" : (cBody ? "\n\n" : "\n"));
      assert.equal(result.pos, edited.bodyEnd);
      assert.equal(result.source.slice(0, card.bodyStart), source.slice(0, card.bodyStart));
      assert.equal(result.source.slice(result.pos), source.slice(card.bodyEnd));
      applyPatch(source, result.source);
    }
  }
});

test("recovery round trip preserves the exact raw block and never overwrites an occupied date", () => {
  const c = one(original);
  const removed = replace(original, c, "");
  assert.equal(removed, before + after);
  const restored = ensureDay(removed, { date: c.date, id: c.id, raw: c.raw, at: before.length });
  assert.equal(restored.status, "created");
  assert.equal(restored.source, original);
  assert.deepEqual(one(restored.source), c);
  const duplicate = ensureDay(original, { date: c.date, id: c.id, raw: c.raw });
  assert.equal(duplicate.status, "blocked");
  assert.equal(duplicate.source, original);
  const occupied = before + conflict + after;
  const collision = ensureDay(occupied, { date: c.date, id: c.id, raw: c.raw });
  assert.equal(collision.status, "blocked");
  assert.equal(collision.source, occupied);
});

test("unwrapping retains heading, anchor, final user newline, link and surrounding text", () => {
  for (const nl of ["\n", "\r\n"]) {
    const source = original.replace(/\n/g, nl);
    const c = one(source);
    const plain = replace(source, c, unwrap(c));
    const expected = before + "## " + date + "\n\n片头 ^" + id + "\n\n" + body + after;
    assert.equal(plain, expected.replace(/\n/g, nl));
    assert.deepEqual(parseNote(plain).cards, []);
    applyPatch(source, plain);
  }
});

test("changing date or title keeps the original ID, star and body, and blocks structural titles", () => {
  const c = one(original);
  const revised = retitle(original, c, "  夜景  ", "2024-02-29");
  const result = one(revised);
  assert.equal(result.id, c.id);
  assert.equal(result.title, "夜景");
  assert.equal(result.date, "2024-02-29");
  assert.equal(result.star, true);
  assert.equal(result.body, c.body);
  assert.equal(revised, before + result.raw + after);
  assert.equal(one(retitle(original, c, " ", date)).title, "当日记录");
  assert.throws(() => retitle(original, c, "正常标题", "2026-02-29"));
  for (const bad of ["两行\n标题", "A\rB", "%% timebox-start", "%% daythread-start", "^tb-other", "^dt-other", "## 另一标题", "$$公式", "> 引用"]) {
    assert.throws(() => retitle(original, c, bad, date));
  }
  applyPatch(original, revised);
});

test("retitle and restore keep the exact link target across legacy and current records", () => {
  for (const frame of [raw, makeRaw(date, id, "旧标识", body), makeRaw(date, "dt-1234ef", "新记录", body)]) {
    const source = before + frame + after;
    const c = one(source);
    const revision = retitle(source, c, "复盘", "2026-12-22");
    const renamed = one(revision);
    assert.equal(renamed.id, c.id);
    assert.equal(renamed.body, c.body);
    assert.equal(renamed.star, c.star);
    assert.ok(renamed.raw.includes("复盘 ^" + c.id + "\n"));
    for (const version of [source, revision]) {
      const saved = one(version);
      const removed = replace(version, saved, "");
      const restored = ensureDay(removed, { date: saved.date, id: saved.id, at: saved.start, raw: saved.raw });
      assert.equal(restored.status, "created");
      assert.equal(restored.source, version);
    }
  }
});

test("a stale selection cannot mutate a different frame or silently discard new writing", () => {
  const card = one(original);
  for (const revised of ["新段落\n" + original, original.replace("近景", "中景"), before + after]) {
    assert.throws(() => replace(revised, card, ""));
    assert.throws(() => retitle(revised, card, "新标题", date));
    assert.throws(() => append(revised, card, "14:26"));
  }
});

test("repair is explicit and restricted to matching bounded frames with one fixable discrepancy", () => {
  for (const damaged of [
    raw.replace("^" + id, "^tb-998877"),
    raw.replace(" ^" + id, ""),
    raw.replace("timebox-end id=" + id, "timebox-end id=tb-876543"),
  ]) {
    const source = before + damaged + after;
    const { issues } = parseNote(source);
    assert.ok(issues.length);
    const proposal = repairProposal(source, issues[0].line);
    assert.ok(proposal);
    assert.equal(proposal.old, damaged);
    assert.equal(proposal.edited, raw);
    assert.equal(proposal.source, original);
    assert.deepEqual(one(proposal.source), one(original));
    applyPatch(source, proposal.source);
  }
  const line = one(original).line;
  for (const value of [
    raw, raw.replace(date, "2026-02-29"), raw.replace("v=1", "v=2"),
    raw.slice(0, raw.indexOf("%% timebox-end")), "普通文字", raw + "\n" + conflict,
  ]) assert.equal(repairProposal(before + value + after, line), null);
});

test("repairs keep the marker format, line endings, and the two matching identifiers", () => {
  for (const frame of [raw, makeRaw(date, "dt-abc123", "标题", body), makeRaw(date, id)]) {
    const key = one(frame).id;
    const expected = "\uFEFF" + frame.replace(/\n/g, "\r\n") + "\r\n\r\n后记";
    for (const damaged of [
      expected.replace("v=1 id=" + key, "v=1 id=dt-999999"),
      expected.replace("end id=" + key, "end id=tb-999999"),
      expected.replace("^" + key, "^dt-999999"),
      expected.replace(" ^" + key, ""),
    ]) {
      const issue = parseNote(damaged).issues[0];
      assert.equal(issue.code, "BAD_CARD");
      assert.equal(repairProposal(damaged, issue.line)?.source, expected);
    }
    for (const ambiguous of [
      frame.replace("^" + key, "^unrelated"),
      frame.replace("^" + key, "^dt-999999").replace("end id=" + key, "end id=tb-999999"),
      frame.replace(" ^" + key, "").replace("end id=" + key, "end id=dt-999999"),
      frame.replace(/(?:timebox|daythread)-end/, frame === raw ? "daythread-end" : "timebox-end"),
    ]) assert.equal(repairProposal(ambiguous, 0), null);
    const literal = "~~~md\n" + frame.replace(" ^" + key, "") + "\n~~~";
    assert.equal(repairProposal(literal, 1), null);
  }
});

test("merge preserves both bodies in document order, headings outside cards and the first fixed ID", () => {
  const first = makeRaw(date, id, "片头", body, false);
  const middle = "\n\n## 点评\n\n这段正文不能移动。\n\n";
  const source = before + first + middle + conflict + after;
  const [a, b] = parseNote(source).cards;
  const combined = merge(source, b, a);
  assert.equal(combined, merge(source, a, b));
  const c = one(combined);
  assert.equal(c.id, a.id);
  assert.equal(c.title, "片头");
  assert.equal(c.star, true);
  assert.equal(c.body, body + "\n\n第二版\n\n" + b.body);
  assert.equal(combined, before + c.raw + middle + after);
  assert.throws(() => merge(source, a, a));
  assert.throws(() => merge(source, a, { ...b, date: "2026-12-25" }));
  assert.throws(() => merge(source.replace("远景", "近景"), a, b));
  applyPatch(source, combined);
});

test("duplicate IDs can be reassigned, unique IDs remain stable", () => {
  assert.equal(proposedId(original, one(original)), id);
  const source = raw + "\n\n" + makeRaw("2026-12-20", id, "测试", "副本");
  const card = parseNote(source).cards[1];
  const fresh = proposedId(source, card);
  assert.match(fresh, /^dt-[0-9a-f]{32}$/);
  assert.notEqual(fresh, id);
  const resolved = parseNote(retitle(source, card, card.title, card.date, fresh));
  assert.deepEqual(resolved.issues, []);
  assert.deepEqual(resolved.cards.map(c => c.id), [id, fresh]);
  assert.equal(resolved.cards[1].body, "副本");
});

test("merging either format first keeps its anchor and both bodies in source order", () => {
  const modern = makeRaw(date, "dt-334455", "新记录", "补记");
  const gap = "\n\n普通段落\n\n";
  for (const [left, right] of [[raw, modern], [modern, raw]]) {
    const source = left + gap + right;
    const [a, b] = parseNote(source).cards;
    const result = merge(source, b, a);
    const card = one(result);
    assert.equal(card.id, a.id);
    assert.equal(card.body, a.body + "\n\n" + b.title + "\n\n" + b.body);
    assert.equal(card.star, true);
    assert.equal(result, card.raw + gap);
  }
});

test("relative calendar days cross years, daylight-saving dates and leap years in both directions", () => {
  for (const [a, b] of [
    ["2026-12-31", "2027-01-01"], ["2024-02-28", "2024-02-29"],
    ["2024-02-29", "2024-03-01"], ["2026-02-28", "2026-03-01"],
    ["2026-03-08", "2026-03-09"], ["2026-11-01", "2026-11-02"],
  ]) {
    assert.equal(nearDate(a, 1), b);
    assert.equal(nearDate(b, -1), a);
  }
  assert.equal(nearDate("2027-01-01", -6), date);
});
