import {
  editorInfoField, editorLivePreviewField, MarkdownRenderChild, Notice, setIcon,
  type MarkdownPostProcessorContext,
} from 'obsidian';
import {EditorState, Prec, StateEffect, StateField, type Extension, type Range, type Transaction} from '@codemirror/state';
import {Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate} from '@codemirror/view';
import {hasStart, parseNote, type Card} from './model';

export interface CardHost {
  today(): string;
  folded(path: string, card: Card): boolean;
  action(path: string, id: string, action: 'toggle'|'append'|'insert-below'|'more'|'edit-title'): void;
  exitCard(view: EditorView, id: string): boolean;
  onViewport(path: string, id: string): void;
}
export const refreshCards = StateEffect.define<null>();

type Action = Parameters<CardHost['action']>[2];
type Part = 'head' | 'end' | 'folded';
interface Layout {
  path: string;
  today: string;
  cards: Card[];
  closed: Set<string>;
  controls: DecorationSet;
}

function weekday(date: string): string {
  return '周' + '日一二三四五六'[new Date(date + 'T12:00:00').getDay()];
}

function tone(date: string, today: string): string {
  return date === today ? ' tb-today' : date > today ? ' tb-future' : '';
}

function count(body: string): string {
  return Array.from(body.replace(/\s/gu, '')).length + ' 字';
}

// Hold only the values used by this widget. A positional shift must not
// replace a mounted header or interrupt an IME composition in the body.
class Frame extends WidgetType {
  readonly id: string;
  readonly date: string;
  readonly label: string;
  readonly star: boolean;
  constructor(readonly host: CardHost, readonly path: string, card: Card,
              readonly today: string, readonly part: Part) {
    super();
    this.id = card.id;
    this.date = card.date;
    this.star = card.star;
    this.label = part === 'end' ? count(card.body) : card.title !== '当日记录' ? card.title :
      part === 'folded' ? card.body.trimStart().split('\n', 1)[0].slice(0, 54) : '';
  }
  eq(old: Frame): boolean {
    return this.part === old.part && this.id === old.id && this.path === old.path &&
      this.date === old.date && this.today === old.today && this.label === old.label &&
      this.star === old.star && this.host === old.host;
  }
  get estimatedHeight(): number {
    return this.part === 'end' ? 38 : this.part === 'head' && this.label ? 76 : 48;
  }
  toDOM(view: EditorView): HTMLElement {
    const wrapper = view.dom.ownerDocument.adoptNode(createDiv());
    const folded = this.part === 'folded';
    wrapper.className = (this.part === 'end' ? 'tb-card-end' : 'tb-card-head') +
      (folded ? ' tb-folded' : '') + tone(this.date, this.today);
    wrapper.dataset.tbId = this.id;
    wrapper.setAttribute('contenteditable', 'false');
    const row = wrapper.createDiv('tb-card-row');
    const text = (parent: HTMLElement, cls: string, value: string) => {
      return parent.createSpan({cls, text:value});
    };
    const button = (parent: HTMLElement, action: Action, title: string, cls: string, icon?: string) => {
      const control = parent.createEl('button');
      control.type = 'button';
      control.className = 'tb-card-action ' + cls;
      control.setAttribute('aria-label', title + ' · ' + this.date);
      control.title = title;
      if (icon) setIcon(control, icon);
      control.onmousedown = ev => ev.preventDefault();
      control.onclick = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        this.host.action(this.path, this.id, action);
      };
      return control;
    };
    if (this.part === 'end') {
      const append = button(row, 'append', '追加记录', 'tb-card-append', 'plus');
      text(append, 'tb-append-label', '追加记录');
      const below = button(row, 'insert-below', '在下方插入日期框', 'tb-card-below', 'calendar-plus');
      text(below, 'tb-below-label', '下方插入日期');
      text(row, 'tb-card-count', this.label);
    } else {
      const toggle = button(row, 'toggle', folded ? '展开记录' : '折叠记录', 'tb-card-toggle',
        folded ? 'chevron-right' : 'chevron-down');
      toggle.setAttribute('aria-expanded', String(!folded));
      text(toggle, 'tb-card-date', this.date);
      text(row, 'tb-card-weekday', weekday(this.date));
      if (this.date >= this.today) text(row, 'tb-card-tag', this.date === this.today ? '今天' : '计划');
      if (this.star) text(row, 'tb-card-star', '★');
      if (folded) {
        const summary = button(row, 'toggle', '展开记录', 'tb-card-summary');
        summary.textContent = this.label || '展开';
      } else if (!this.label) {
        button(row, 'edit-title', '添加标题', 'tb-card-name').textContent = '添加标题';
      }
      button(row, 'more', '更多操作', 'tb-card-more', 'ellipsis');
      if (!folded && this.label) {
        const name = button(wrapper, 'edit-title', '修改标题', 'tb-card-title');
        name.textContent = this.label;
      }
    }
    return wrapper;
  }
}

// First card ending at or after the given position.
function at(cards: Card[], pos: number): number {
  let lo = 0, hi = cards.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cards[mid].end < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function layout(state: EditorState, host: CardHost, path: string, known?: Card[]): Layout {
  const today = host.today();
  const closed = new Set<string>();
  const blank: Layout = {path, today, closed, cards: [], controls: Decoration.none};
  if (!path) return blank;
  let cards = known;
  if (!cards) {
    const text = state.doc.toString();
    if (!hasStart(text)) return blank;
    const parsed = parseNote(text);
    // Ambiguous regions must remain visible as source for manual repair.
    if (parsed.issues.length) return blank;
    cards = parsed.cards;
  }
  const ranges: Range<Decoration>[] = [];
  for (const card of cards) {
    const block = (part: Part, from: number, to: number) => {
      if (to <= from) return;
      const widget = new Frame(host, path, card, today, part);
      ranges.push(Decoration.replace({block: true, widget}).range(from, to));
    };
    if (host.folded(path, card)) {
      closed.add(card.id);
      block('folded', card.start, card.end);
    } else {
      // Preserve the two structural newlines on either side of the body.
      // In particular an empty card still has a real, focusable CM line.
      block('head', card.start, card.bodyStart - 1);
      block('end', state.doc.line(card.endLine + 1).from, card.end);
    }
  }
  return {path, today, cards, closed, controls: Decoration.set(ranges, true)};
}

// The common case of plain typing on one body line cannot change boundaries.
// All structural edits, including line breaks and punctuation, are reparsed.
function typing(tr: Transaction, old: Layout, host: CardHost): Layout | undefined {
  if (old.cards.length === 0 || tr.startState.doc.lines !== tr.newDoc.lines) return;
  let index = -1, chunks = 0;
  tr.changes.iterChanges((from, to, _a, _b, inserted) => {
    chunks++;
    const i = at(old.cards, from), card = old.cards[i];
    if (!card || old.closed.has(card.id) || from < card.bodyStart || to > card.bodyEnd) return;
    if (inserted.lines !== 1 || tr.startState.doc.lineAt(from).to < to) return;
    const plain = /^[\p{L}\p{N}\p{M}]*$/u;
    if (!plain.test(inserted.toString()) || !plain.test(tr.startState.sliceDoc(from, to))) return;
    // Keep the full parser in charge of lines that may gain/lose syntax.
    const line = tr.startState.doc.lineAt(from).text;
    if (/[~^%`<>$]/.test(line)) return;
    index = i;
  });
  if (index < 0 || chunks !== 1) return;
  const delta = tr.newDoc.length - tr.startState.doc.length;
  const cards = old.cards.slice(), c = old.cards[index];
  const card = cards[index] = {...c, bodyEnd: c.bodyEnd + delta, end: c.end + delta,
    raw: tr.newDoc.sliceString(c.start, c.end + delta),
    body: tr.newDoc.sliceString(c.bodyStart, c.bodyEnd + delta)};
  if (delta) {
    for (let i = index + 1; i < cards.length; ++i) {
      const next = cards[i];
      cards[i] = {...next, start: next.start + delta, end: next.end + delta,
        bodyStart: next.bodyStart + delta, bodyEnd: next.bodyEnd + delta};
    }
  }
  const from = tr.newDoc.line(card.endLine + 1).from;
  const nextFooter = new Frame(host, old.path, card, old.today, 'end');
  const controls = old.controls.map(tr.changes).update({
    filterFrom: from, filterTo: card.end, filter: start => start !== from,
    add: [Decoration.replace({block: true, widget: nextFooter}).range(from, card.end)],
  });
  return {...old, cards, controls};
}

function livePath(state: EditorState): string {
  if (!state.field(editorLivePreviewField, false)) return '';
  return state.field(editorInfoField, false)?.file?.path || '';
}

function bodyLines(view: EditorView, data: Layout): DecorationSet {
  const lines: Range<Decoration>[] = [];
  let last = -1;
  for (const range of view.visibleRanges) {
    for (let i = at(data.cards, range.from); i < data.cards.length; i++) {
      const c = data.cards[i];
      if (c.start > range.to) break;
      if (data.closed.has(c.id)) continue;
      const lo = Math.max(range.from, c.bodyStart);
      const hi = Math.min(range.to, c.bodyEnd);
      if (lo > hi) continue;
      const style = Decoration.line({attributes: {
        class: 'tb-card-body' + tone(c.date, data.today), 'data-tb-id': c.id,
      }});
      for (let pos = view.state.doc.lineAt(lo).from; pos <= hi;) {
        if (pos > last) { lines.push(style.range(pos)); last = pos; }
        pos = view.state.doc.lineAt(pos).to + 1;
      }
    }
  }
  return Decoration.set(lines);
}

export function cardExtension(host: CardHost): Extension {
  const field = StateField.define<Layout>({
    create(state) { return layout(state, host, livePath(state)); },
    update(old, tr) {
      const path = livePath(tr.state);
      if (path !== old.path || tr.reconfigured) return layout(tr.state, host, path);
      if (!path) return old;
      const force = tr.effects.some(e => e.is(refreshCards));
      if (tr.docChanged) return (!force && typing(tr, old, host)) || layout(tr.state, host, path);
      return force ? layout(tr.state, host, path, old.cards) : old;
    },
    provide: f => [
      EditorView.decorations.from(f, v => v.controls),
      EditorView.atomicRanges.of(view => view.state.field(f).controls),
    ],
  });
  const exit = Prec.highest(EditorView.domEventHandlers({
    keydown(event, view) {
      if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || view.composing ||
          event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
      const {state} = view, {main, ranges} = state.selection;
      if (state.readOnly || !state.facet(EditorView.editable) || ranges.length !== 1 || !main.empty) return false;
      const data = state.field(field);
      if (!data.path || !data.cards.length) return false;
      const card = data.cards[at(data.cards, main.head)];
      // The first Enter is a normal newline. Only the final, already empty
      // line in an expanded card can act as an exit. Leave new cards writable.
      if (!card || main.head !== card.bodyEnd || main.head === card.bodyStart ||
          data.closed.has(card.id) || state.doc.lineAt(main.head).length !== 0) return false;
      return host.exitCard(view, card.id);
    },
  }));
  let warned = 0;
  const protect = EditorState.changeFilter.of(tr => {
    // The source editor, undo/redo and explicit plugin transactions remain available.
    if (!tr.docChanged || !(tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('move'))) return true;
    const data = tr.startState.field(field, false);
    if (!data?.path || !data.cards.length) return true;
    let unsafe = false;
    tr.changes.iterChangedRanges((from, to) => {
      data.controls.between(Math.max(0, from - 1), Math.min(tr.startState.doc.length, to + 1), (a, b) => {
        if (to >= a && from <= b) { unsafe = true; return false; }
      });
    });
    if (unsafe && Date.now() - warned > 1800) {
      warned = Date.now();
      queueMicrotask(() => new Notice('请在框内编辑正文。移除整框请用日期右侧的「更多操作」，手动更改标记请切换到源码模式。'));
    }
    return !unsafe;
  });
  const visible = ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    frame = 0;
    win: Window;
    constructor(readonly view: EditorView) {
      this.win = view.dom.ownerDocument.defaultView || window;
      this.decorations = bodyLines(view, view.state.field(field));
      view.scrollDOM.addEventListener('scroll', this.scroll, {passive: true});
    }
    update(update: ViewUpdate) {
      const data = update.state.field(field);
      if (update.viewportChanged || data !== update.startState.field(field, false)) {
        this.decorations = bodyLines(update.view, data);
      }
    }
    scroll = () => {
      if (this.frame) return;
      this.frame = this.win.requestAnimationFrame(() => {
        this.frame = 0;
        const view = this.view, data = view.state.field(field, false);
        if (!data?.cards.length || !view.dom.isConnected || !view.scrollDOM.clientHeight) return;
        const y = view.scrollDOM.getBoundingClientRect().top - view.documentTop + 56;
        const pos = view.lineBlockAtHeight(Math.max(0, y)).from;
        const card = data.cards[at(data.cards, pos)];
        if (card && card.start <= view.viewport.to) host.onViewport(data.path, card.id);
      });
    };
    destroy() {
      this.view.scrollDOM.removeEventListener('scroll', this.scroll);
      if (this.frame) this.win.cancelAnimationFrame(this.frame);
    }
  }, {decorations: plugin => plugin.decorations});
  return [field, exit, protect, visible];
}

// Reading view renders a note in fragments. Never move, replace or hide the
// renderer's nodes. Its own heading disclosure control remains functional.
const preview = new WeakMap<CardHost, {source: string, path: string, cards: Card[]}>();
const scrolls = new WeakMap<HTMLElement, {refs: number, release: () => void}>();

function watchReading(root: HTMLElement, host: CardHost): () => void {
  let entry = scrolls.get(root);
  if (!entry) {
    const win = root.ownerDocument.defaultView || window;
    let frame = 0;
    const update = () => {
      if (frame) return;
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        const rect = root.getBoundingClientRect();
        if (!rect.height) return;
        for (const node of root.querySelectorAll<HTMLElement>('.tb-read-card[data-tb-id]')) {
          const box = node.getBoundingClientRect();
          if (!box.height || box.bottom < rect.top + 40 || box.top >= rect.bottom) continue;
          if (node.dataset.tbPath && node.dataset.tbId) host.onViewport(node.dataset.tbPath, node.dataset.tbId);
          break;
        }
      });
    };
    root.addEventListener('scroll', update, {passive: true});
    entry = {refs: 0, release: () => {
      root.removeEventListener('scroll', update);
      if (frame) win.cancelAnimationFrame(frame);
    }};
    scrolls.set(root, entry);
  }
  const ref = entry;
  ref.refs++;
  return () => { if (--ref.refs === 0) {ref.release(); scrolls.delete(root);} };
}

export function postProcess(host: CardHost, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
  if (el.closest('.markdown-embed, .markdown-source-view') || !ctx.sourcePath) return;
  const info = ctx.getSectionInfo(el);
  if (!info) return;
  let cached = preview.get(host);
  if (!cached || cached.source !== info.text || cached.path !== ctx.sourcePath) {
    if (!hasStart(info.text)) return;
    const parsed = parseNote(info.text);
    cached = {source: info.text, path: ctx.sourcePath, cards: parsed.issues.length ? [] : parsed.cards};
    preview.set(host, cached);
  }
  let lo = 0, hi = cached.cards.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cached.cards[mid].endLine < info.lineStart) lo = mid + 1;
    else hi = mid;
  }
  const card = cached.cards[lo];
  if (!card || card.line > info.lineStart || info.lineEnd > card.endLine + 1 ||
      el.classList.contains('tb-read-card') || el.classList.contains('tb-read-marker')) return;
  // Obsidian may emit a separate <div class="el-p"><p></p></div> for each
  // standalone comment. Give the empty placeholder no frame or scroll target.
  // Don't hide actual content, even if rendering combines sections.
  if ((info.lineStart === card.line || info.lineStart === card.endLine) &&
      el.childElementCount === 1 && el.firstElementChild?.matches('p:empty')) {
    el.classList.add('tb-read-marker');
    ctx.addChild(new class extends MarkdownRenderChild {
      onunload() { el.classList.remove('tb-read-marker'); }
    }(el));
    return;
  }
  const classes = ['tb-read-card'];
  if (info.lineStart <= card.line + 1) classes.push('tb-read-head');
  if (info.lineStart === card.line + 3) classes.push('tb-read-title');
  // Empty paragraphs and %% comments often have no rendered node. Close
  // the frame on the last nonblank body fragment (or on the title).
  let finalLine = card.endLine - 1;
  if (info.lineEnd < finalLine) {
    const body = card.body.trimEnd();
    finalLine = body ? finalLine - card.body.slice(body.length).split('\n').length + 1 : card.line + 3;
  }
  if (info.lineEnd >= finalLine) classes.push('tb-read-end');
  const state = tone(card.date, host.today()).trim();
  if (state) classes.push(state);
  el.classList.add(...classes);
  el.dataset.tbId = card.id;
  el.dataset.tbPath = ctx.sourcePath;
  ctx.addChild(new class extends MarkdownRenderChild {
    release?: () => void;
    onload() {
      const root = el.closest<HTMLElement>('.markdown-preview-view');
      if (root) this.release = watchReading(root, host);
    }
    onunload() {
      this.release?.();
      el.classList.remove(...classes);
      delete el.dataset.tbId;
      delete el.dataset.tbPath;
    }
  }(el));
}
