/** All ranges use UTF-16 offsets [start, end). Line numbers are zero-based. */
export interface Card {
  id: string;
  date: string;
  title: string;
  star: boolean;
  start: number;
  end: number;
  bodyStart: number;
  bodyEnd: number;
  raw: string;
  body: string;
  group: number;
  line: number;
  endLine: number;
}

export interface Note {
  cards: Card[];
  groups: Card[][];
  issues: { code: string; line: number; message: string }[];
}

export interface DayOptions {
  date: string;
  id: string;
  group?: number;
  at?: number;
  ascending?: boolean;
  raw?: string;
}

export type DayResult =
  | { status: "blocked"; source: string; reason: string; card?: undefined }
  | { status: "existing" | "created"; source: string; card: Card; reason?: undefined };

// A block ID is a link target. Its prefix is independent of the marker format.
const ID = /^(?:dt|tb)-[a-f0-9]{6,32}$/;
export const START_MARKER = /^%% (daythread|timebox)-start v=1 id=((?:dt|tb)-[a-f0-9]{6,32}) star=([01]) %%[ \t]*$/;
export const END_MARKER = /^%% (daythread|timebox)-end id=((?:dt|tb)-[a-f0-9]{6,32}) %%[ \t]*$/;
export const TITLE_ANCHOR = /^(.+?)\s+\^((?:dt|tb)-[a-f0-9]{6,32})[ \t]*$/;
const MARKER = /^ {0,3}%%\s*(?:daythread|timebox)-(?:start|end)\b/i;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const YAML = /^\uFEFF?---[ \t]*$/;

/** Fast prefilters only. The full parser checks context, structure and IDs. */
export function hasMarker(source: string): boolean {
  return /%%\s*(?:daythread|timebox)-(?:start|end)\b/i.test(source);
}

export function hasStart(source: string): boolean {
  return source.includes("%% daythread-start") || source.includes("%% timebox-start");
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

/** Use local calendar components, never a fixed 24-hour subtraction across DST. */
export function logicalDate(localTime: Date, cutoffHour = 0): string {
  if (!Number.isFinite(localTime.getTime()) ||
      !Number.isInteger(cutoffHour) || cutoffHour < 0 || cutoffHour > 23) {
    throw new RangeError("换日时间必须为 0 至 23 的整点");
  }
  const date = new Date(0);
  date.setUTCFullYear(localTime.getFullYear(), localTime.getMonth(),
    localTime.getDate() - (localTime.getHours() < cutoffHour ? 1 : 0));
  return date.toISOString().slice(0, 10);
}

export function newId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return "dt-" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

/** One required blank line follows the title. Any more belong to the user. */
export function makeRaw(date: string, id: string, title = "当日记录", body = "", star = false): string {
  if (!validDate(date) || !ID.test(id) || /[\r\n]/.test(title)) {
    throw new RangeError("日期、标识或单行标题无效");
  }
  return [
    "%% daythread-start v=1 id=" + id + " star=" + (star ? "1" : "0") + " %%",
    "## " + date,
    "",
    (title.trim() || "当日记录") + " ^" + id,
    "",
    body,
    "%% daythread-end id=" + id + " %%",
  ].join("\n");
}

/** Skip document contexts in which a line that looks like a marker is literal. */
interface Context {
  line: number;
  close: RegExp;
  html?: boolean;
}

// Comments can start after prose. Raw HTML blocks start at the beginning of
// a line (or after another tag). A mention such as "use <pre> here" is text.
function htmlContext(text: string, line: number, from = 0): Context | undefined {
  if (!text.includes("<", from)) return undefined;
  const token = /\\.|`+|<!--|<(pre|script|style|textarea)(?=[\s/>]|$)/gi;
  token.lastIndex = from;
  let ticks = 0, part: RegExpExecArray | null;
  while ((part = token.exec(text))) {
    if (part[0][0] === "`") {
      if (!ticks) ticks = part[0].length;
      else if (ticks === part[0].length) ticks = 0;
      continue;
    }
    if (ticks || part[0][0] === "\\") continue;
    const tag = part[1];
    if (tag && part.index > from) {
      const previous = text.slice(from, part.index).trimEnd();
      if (previous && !previous.endsWith(">")) continue;
    }
    const close = tag ? new RegExp("</" + tag + "[ \\t]*>", "i") : /-->/;
    const rest = text.slice(token.lastIndex);
    const end = close.exec(rest);
    if (!end) return { line, close, html: true };
    token.lastIndex += end.index + end[0].length;
    from = token.lastIndex;
  }
  return undefined;
}

function opensContext(text: string, line: number): Context | undefined {
  if (line === 0 && YAML.test(text)) return { line, close: /^(?:---|\.\.\.)[ \t]*$/ };
  const fence = FENCE.exec(text);
  if (fence) {
    const run = fence[1];
    return { line, close: new RegExp("^ {0,3}" + run[0] + "{" + run.length + ",}[ \\t]*$") };
  }
  if (/^ {0,3}%%/.test(text) && !text.includes("%%", text.indexOf("%%") + 2)) {
    return { line, close: /%%/ };
  }
  if (/^ {0,3}\$\$/.test(text) && !text.includes("$$", text.indexOf("$$") + 2)) {
    return { line, close: /\$\$/ };
  }
  return htmlContext(text, line);
}

export function parseNote(source: string): Note {
  const cards: Card[] = [], groups: Card[][] = [], issues: Note["issues"] = [];
  const dates = new Set<string>(), ids = new Set<string>(), anchors = new Set<string>();
  const lines = source.split("\n");
  let open: { start: number; line: number; prefix: string; id: string; star: boolean } | undefined;
  let context: Context | undefined;
  let offset = 0, lastEnd = 0;
  const issue = (code: string, line: number, message: string) => issues.push({ code, line, message });
  const field = (line: number) => (lines[line] ?? "").replace(/\r$/, "");
  for (let n = 0; n < lines.length; n++) {
    const bom = n === 0 && source.startsWith("\uFEFF") ? 1 : 0;
    const start = offset + bom;
    const text = field(n).slice(bom);
    offset += lines[n].length + 1;
    if (context) {
      const close = !MARKER.test(text) && context.close.exec(text);
      if (close) context = context.html ? htmlContext(text, n, close.index + close[0].length) : undefined;
      continue;
    }
    if (!MARKER.test(text)) {
      context = opensContext(text, n);
      if (context) continue;
      const anchor = /(?:^|\s)\^((?:dt|tb)-[a-f0-9]{6,32})[ \t]*$/.exec(text);
      if (anchor) {
        if (anchors.has(anchor[1])) issue("DUPLICATE_ANCHOR", n, "块标识重复，引用可能跳到其他段落");
        anchors.add(anchor[1]);
      }
      continue;
    }
    const begin = START_MARKER.exec(text);
    if (begin) {
      if (open) issue("NESTED", n, "日期框内还有起始标记，请检查上一个结束标记");
      else open = { start, line: n, prefix: begin[1], id: begin[2], star: begin[3] === "1" };
      continue;
    }
    const finish = END_MARKER.exec(text);
    if (!finish) {
      issue("MALFORMED_MARKER", n, "日期框标记损坏或版本不受支持");
      continue;
    }
    if (!open) {
      issue("UNEXPECTED_END", n, "结束标记缺少相应的起始标记");
      continue;
    }
    const { prefix, id, star, line, start: from } = open;
    open = undefined;
    if (prefix !== finish[1]) {
      issue("MISMATCHED_MARKER", line, "日期框的起始与结束标记前缀不一致，请检查原文");
      continue;
    }
    const date = /^## (\d{4}-\d{2}-\d{2})[ \t]*$/.exec(field(line + 1))?.[1];
    const anchor = TITLE_ANCHOR.exec(field(line + 3));
    if (n < line + 6 || field(line + 2).trim() || field(line + 4).trim() ||
        !date || !validDate(date) || !anchor || !anchor[1].trim() ||
        anchor[2] !== id || finish[2] !== id) {
      issue("BAD_CARD", line, "日期、标题、标识或必要的换行不完整，请检查原文");
      continue;
    }
    if (dates.has(date)) issue("DUPLICATE_DATE", line, date + " 已有其他记录");
    if (ids.has(id)) issue("DUPLICATE_ID", line, "日期框标识重复");
    dates.add(date);
    ids.add(id);
    let bodyStart = from - (line === 0 && source.startsWith("\uFEFF") ? 1 : 0);
    for (let i = line; i < line + 5; i++) bodyStart += lines[i].length + 1;
    // The structural newline immediately preceding the end marker is never editable body text.
    const bodyEnd = start - (source[start - 2] === "\r" ? 2 : 1);
    const end = start + text.length;
    if (!groups.length || source.slice(lastEnd, from).trim()) groups.push([]);
    const card = {
      id, date, title: anchor[1], star, line, endLine: n, group: groups.length - 1,
      start: from, end, bodyStart, bodyEnd, body: source.slice(bodyStart, bodyEnd),
      raw: source.slice(from, end),
    };
    cards.push(card);
    groups[card.group].push(card);
    lastEnd = end;
  }
  if (open) issue("UNCLOSED_CARD", open.line, "日期框缺少结束标记");
  if (context) issue("UNCLOSED_CONTEXT", context.line, context.html
    ? "HTML 注释或代码区未闭合，请检查结束标记" : "属性、代码块、公式或注释未闭合");
  return { cards, groups, issues };
}

/** Probe a cursor only at text boundaries. Also reparse the candidate after insertion. */
function safePosition(source: string, at: number, cards: Card[]): boolean {
  if (!Number.isInteger(at) || at < 0 || at > source.length) return false;
  // Deliberate placement beside an existing card is safe even when the group is unsorted.
  for (const card of cards) {
    if (at === card.start || at === card.end) return true;
    if (card.start < at && at < card.end) return false;
  }
  if (at === 0 && source.startsWith("\uFEFF")) return false;
  const lineStart = at ? source.lastIndexOf("\n", at - 1) + 1 : 0;
  const lf = source.indexOf("\n", at);
  const lineEnd = lf < 0 ? source.length : lf - (source[lf - 1] === "\r" ? 1 : 0);
  if (at > lineEnd) return false;
  const line = source.slice(lineStart, lineEnd);
  if (!line.trim()) return true;
  if ((lineStart === 0 && YAML.test(line)) || FENCE.test(line) ||
      /^\s*(?:\||>|%%|<!--|\$\$)/.test(line)) return false;
  if (at === lineStart) return !at || /\n[ \t\r]*\n$/.test(source.slice(0, at));
  if (at === lineEnd) return lf < 0 || /^[ \t\r]*(?:\n|$)/.test(source.slice(lf + 1));
  return false;
}

/**
 * Plan one insertion, never a rewrite of pre-existing text. A returned existing
 * card is a navigation target, not permission to replace it with recovered text.
 */
export function ensureDay(source: string, options: DayOptions): DayResult {
  const { date, id, at, group, ascending, raw: recovery } = options;
  const block = (reason: string): DayResult => ({ status: "blocked", source, reason });
  if (!validDate(date)) return block("请选择有效日期");
  const { cards, groups, issues } = parseNote(source);
  if (issues.length) return block("第 " + (issues[0].line + 1) + " 行：" + issues[0].message);
  const found = cards.find(c => c.date === date);
  if (found) return recovery === undefined ? { status: "existing", source, card: found }
    : block("这一天已有记录，请先检查与待恢复内容的冲突");
  if (!ID.test(id) || cards.some(c => c.id === id)) return block("日期框标识无效或已经存在");
  if (at !== undefined && group !== undefined) return block("请只选择一个插入位置");
  let pos: number;
  if (at !== undefined) {
    if (!safePosition(source, at, cards)) return block("请将光标移至日期框外的空白行");
    pos = at;
  } else {
    if (groups.length > 1 && group === undefined) return block("CHOOSE_GROUP");
    if (group !== undefined && (!Number.isInteger(group) || !groups[group])) return block("记录区已变化，请重新选择");
    const batch = groups[group ?? 0] ?? [];
    const after = (a: string, b: string) => ascending ? a > b : a < b;
    if (batch.some((c, i) => i > 0 && after(batch[i - 1].date, c.date))) return block("UNSORTED_GROUP");
    pos = batch.find(c => after(c.date, date))?.start ?? batch[batch.length - 1]?.end ?? source.length;
  }
  const nl = source.match(/\r?\n/)?.[0] ?? "\n";
  const raw = recovery ?? makeRaw(date, id).replace(/\n/g, nl);
  const left = source.slice(0, pos), right = source.slice(pos);
  const before = !left || left === "\uFEFF" || /\n\r?\n$/.test(left) ? "" : left.endsWith("\n") ? nl : nl + nl;
  const after = !right || /^\r?\n\r?\n/.test(right) ? "" : /^\r?\n/.test(right) ? nl : nl + nl;
  const candidate = left + before + raw + after + right;
  const checked = parseNote(candidate);
  const card = checked.cards.find(c => c.id === id);
  if (checked.issues.length || checked.cards.length !== cards.length + 1 || !card ||
      card.raw !== raw || card.date !== date || card.start !== pos + before.length) {
    return block("此处无法安全插入，请检查标记、代码块和重复引用");
  }
  return { status: "created", source: candidate, card };
}
