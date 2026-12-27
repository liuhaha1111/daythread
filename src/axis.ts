import { App, ItemView, Modal, setIcon, WorkspaceLeaf } from 'obsidian';
import type { Card } from './model';

export const VIEW_TYPE = 'daythread-axis';
type FoldMode = 'smart' | 'open' | 'focus' | 'all';
type AxisState = {
  path: string;
  cards: Card[];
  issues: { code: string; line: number; message: string }[];
  current: string;
  today: string;
  canReturn: boolean;
  mode: FoldMode;
};
export interface AxisHost {
  state(): AxisState | null;
  go(id: string, query?: string): void;
  writeToday(): void;
  pick(): void;
  back(): void;
  setMode(mode: FoldMode): void;
  more(id: string): void;
  diagnose(): void;
}

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls: string, text?: string) {
  return parent.createEl(tag, {cls, text});
}
function button(parent: HTMLElement, cls: string, label: string, run: () => void, icon?: string, hideLabel = false) {
  const b = add(parent, 'button', cls);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  if (icon) setIcon(add(b, 'span', 'tb-axis-icon'), icon);
  if (hideLabel) b.title = label;
  else add(b, 'span', 'tb-axis-label', label);
  b.onclick = run;
  return b;
}
function input(parent: HTMLElement, cls: string, type: string, label: string) {
  const field = add(parent, 'input', cls);
  field.type = type;
  field.setAttribute('aria-label', label);
  if (type === 'date') {
    field.min = '0001-01-01';
    field.max = '9999-12-31';
  } else field.placeholder = label;
  return field;
}
function excerpt(card: Card, query: string): string {
  const title = card.title === '当日记录' ? '' : card.title;
  if (!query || title.toLowerCase().includes(query)) {
    return title || card.body.trimStart().split(/\r?\n/, 1)[0].slice(0, 120).trim();
  }
  const at = card.body.toLowerCase().indexOf(query);
  if (at < 0) return title;
  const from = Math.max(0, at - 8);
  return (from ? '…' : '') + card.body.slice(from, at + query.length + 40).replace(/\s+/g, ' ');
}
function weekday(date: string) {
  return '周' + '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()];
}

export class AxisView extends ItemView {
  private path = '';
  private snap: AxisState | null = null;
  private current = '';
  private compact = false;
  private composing = false;
  private collapsed = new Set<string>();
  private nodes = new Map<string, HTMLElement>();
  private months = new Map<string, Card[]>();
  private duplicates = new Set<string>();
  private groups = new Map<string, { toggle: HTMLButtonElement; body: HTMLElement }>();
  private partition = '';
  private root!: HTMLElement;
  private name!: HTMLElement;
  private count!: HTMLElement;
  private controls!: HTMLElement;
  private search!: HTMLInputElement;
  private start!: HTMLInputElement;
  private end!: HTMLInputElement;
  private dates!: HTMLElement;
  private range!: HTMLButtonElement;
  private backButton!: HTMLButtonElement;
  private todayButton!: HTMLButtonElement;
  private compactButton!: HTMLButtonElement;
  private mode!: HTMLSelectElement;
  private warning!: HTMLButtonElement;
  private list!: HTMLElement;
  private clear!: HTMLButtonElement;
  private empty!: HTMLElement;

  constructor(leaf: WorkspaceLeaf, private readonly host: AxisHost) {
    super(leaf);
    this.icon = 'list-tree';
    this.navigation = false;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return '日笺 · 时间轴'; }

  async onOpen() {
    this.contentEl.replaceChildren();
    this.contentEl.classList.add('tb-axis-pane');
    const root = this.root = add(this.contentEl, 'section', 'tb-axis');
    root.setAttribute('aria-label', '日笺时间轴');
    const heading = add(root, 'div', 'tb-axis-line');
    this.name = add(heading, 'strong', 'tb-axis-name');
    this.count = add(heading, 'span', 'tb-axis-count');
    const controls = this.controls = add(root, 'div', 'tb-axis-controls');
    const actions = add(controls, 'div', 'tb-axis-line tb-axis-actions');
    button(actions, 'tb-axis-write mod-cta', '记录今天', () => this.host.writeToday(), 'plus');
    button(actions, 'tb-axis-pick', '选择日期', () => this.host.pick(), 'calendar-days');
    this.backButton = button(controls, 'tb-axis-back', '返回上次编辑位置', () => this.host.back(), 'undo-2');

    const searchRow = add(controls, 'div', 'tb-axis-line');
    const search = this.search = input(searchRow, 'tb-axis-query', 'search', '搜索这篇笔记');
    search.addEventListener('compositionstart', () => { this.composing = true; });
    search.addEventListener('compositionend', () => { this.composing = false; this.filterChanged(); });
    search.oninput = () => { if (!this.composing) this.filterChanged(); };
    search.onkeydown = e => {
      if (e.isComposing || this.composing) return;
      if (e.key === 'Enter' || e.key === 'ArrowDown') {
        const first = this.list.querySelector<HTMLButtonElement>('.tb-axis-go');
        if (first) {
          e.preventDefault();
          if (e.key === 'Enter') first.click();
          else first.focus();
        }
      }
    };
    this.range = button(searchRow, 'tb-axis-tool', '筛选日期范围', () => this.showDates(this.dates.hidden), 'calendar-range', true);
    this.compactButton = button(searchRow, 'tb-axis-tool', '只显示日期', () => {
      this.compact = !this.compact;
      this.updateCompact();
    }, 'list', true);
    this.updateCompact();

    this.dates = add(controls, 'div', 'tb-axis-dates');
    this.start = input(add(this.dates, 'label', '', '从'), 'tb-axis-from', 'date', '起始日期');
    this.end = input(add(this.dates, 'label', '', '至'), 'tb-axis-to', 'date', '结束日期');
    this.start.onchange = this.end.onchange = () => this.filterChanged();
    this.showDates(false);
    const tools = add(controls, 'div', 'tb-axis-line tb-axis-navigation');
    this.todayButton = button(tools, 'tb-axis-today', '回到今天', () => {
      const today = this.snap?.cards.find(c => c.date === this.snap?.today);
      if (!today) return;
      this.resetFilters();
      this.updateList();
      this.host.go(today.id);
    });
    this.mode = add(tools, 'select', 'tb-axis-mode');
    this.mode.setAttribute('aria-label', '折叠模式');
    for (const [value, label] of Object.entries({ smart: '智能折叠', open: '全部展开', focus: '专注模式', all: '全部折叠' })) {
      add(this.mode, 'option', '', label).value = value;
    }
    this.mode.onchange = () => this.host.setMode(this.mode.value as FoldMode);
    this.clear = button(controls, 'tb-axis-clear', '清除筛选', () => {
      this.resetFilters();
      this.filterChanged();
      search.focus();
    }, 'x');
    this.warning = button(root, 'tb-axis-warning', '查看异常', () => this.host.diagnose(), 'alert-triangle');
    this.empty = add(root, 'p', 'tb-axis-empty');
    this.empty.setAttribute('role', 'status');
    this.list = add(root, 'div', 'tb-axis-list');
    this.list.onkeydown = e => this.moveFocus(e);
    this.render();
  }

  async onClose() {
    this.contentEl.replaceChildren();
    this.contentEl.classList.remove('tb-axis-pane');
    this.partition = this.current = this.path = '';
    this.snap = null;
    this.nodes.clear();
    this.months.clear();
    this.duplicates.clear();
    this.groups.clear();
  }

  private updateCompact() {
    this.root.classList.toggle('tb-axis-compact', this.compact);
    this.compactButton.setAttribute('aria-pressed', String(this.compact));
  }

  private showDates(open: boolean) {
    this.dates.hidden = !open;
    this.range.setAttribute('aria-expanded', String(open));
  }

  private resetFilters() {
    this.composing = false;
    this.search.value = this.start.value = this.end.value = '';
    this.showDates(false);
  }

  private filterChanged() {
    if (this.search.value || this.start.value || this.end.value) {
      this.collapsed.clear();
      this.partition = '';
    }
    this.updateList();
    this.list.scrollTop = 0;
  }

  public render() {
    if (!this.root?.parentElement) return;
    const snap = this.snap = this.host.state();
    const changed = this.path !== (snap?.path ?? '');
    if (changed) {
      this.path = snap?.path ?? '';
      this.resetFilters();
      this.partition = this.current = '';
      this.collapsed.clear();
      // Avoid creating thousands of buttons when opening a multi-year journal.
      if (snap && snap.cards.length > 150) {
        const months = new Set(snap.cards.map(card => card.date.slice(0, 7)));
        for (const month of Array.from(months).sort().reverse().slice(3)) this.collapsed.add(month);
      }
      this.list.scrollTop = 0;
    }
    this.name.textContent = snap ? this.path.split('/').pop()!.replace(/\.md$/i, '') : '时间轴';
    this.name.title = this.path;
    this.controls.hidden = !snap;
    this.count.hidden = !snap;
    this.warning.hidden = !snap?.issues.length;
    if (snap) {
      this.mode.value = snap.mode;
      this.backButton.hidden = !snap.canReturn;
      this.todayButton.disabled = !snap.cards.some(c => c.date === snap.today);
      this.todayButton.title = this.todayButton.disabled ? '今天还没有记录' : '只查看今天的记录';
      if (snap.issues.length) {
        const text = '查看 ' + snap.issues.length + ' 处异常';
        this.warning.querySelector('.tb-axis-label')!.textContent = text;
        this.warning.setAttribute('aria-label', text);
        this.warning.title = snap.issues[0].message;
      }
    }
    const prior = this.current;
    this.current = snap?.current ?? '';
    this.updateList();
    if (this.current && (changed || prior !== this.current)) this.highlight(this.current);
  }

  private updateList() {
    const state = this.snap;
    const q = this.search.value.trim().toLowerCase();
    const from = this.start.value, to = this.end.value;
    const reversed = !!(from && to && from > to);
    this.clear.hidden = !(q || from || to);
    this.range.setAttribute('aria-pressed', String(!!(from || to)));
    const visible = (state?.cards ?? []).filter(c =>
      (!from || c.date >= from) && (!to || c.date <= to) &&
      (!q || c.date.includes(q) || (c.title !== '当日记录' && c.title.toLowerCase().includes(q)) ||
        c.body.toLowerCase().includes(q))
    ).sort((a, b) => b.date.localeCompare(a.date));
    this.count.textContent = visible.length + ' 条';
    this.months.clear();
    this.duplicates.clear();
    if (state?.issues.length) {
      const ids = new Set<string>();
      for (const {id} of state.cards) {
        if (ids.has(id)) this.duplicates.add(id);
        ids.add(id);
      }
    }
    this.empty.hidden = visible.length > 0;
    if (!visible.length) {
      this.empty.textContent = !state ? '请先打开一篇 Markdown 笔记。'
        : reversed ? '起始日期不能晚于结束日期。'
        : state.cards.length ? '当前筛选条件下没有记录。'
        : state.issues.length ? '请检查日期框的边界或标识。'
        : '这篇笔记还没有记录。点「记录今天」开始写，也可以选择其他日期。';
      this.list.replaceChildren();
      this.nodes.clear();
      this.groups.clear();
      this.partition = '';
      return;
    }
    for (const card of visible) {
      const month = card.date.slice(0, 7);
      const cards = this.months.get(month);
      if (cards) cards.push(card);
      else this.months.set(month, [card]);
    }
    // Keep input fields, scroll position, focus and disclosure buttons stable as text changes.
    const partition = state!.today + '/' + visible.map(c => c.id + ':' + c.date).join(',');
    if (this.partition !== partition) {
      this.partition = partition;
      const y = this.list.scrollTop;
      this.nodes.clear();
      this.groups.clear();
      this.list.replaceChildren();
      for (const month of this.months.keys()) {
        const year = month.slice(0, 4);
        const parent = this.group(this.list, year, year + ' 年');
        this.group(parent, month, Number(month.slice(-2)) + ' 月');
        this.renderMonth(month, q);
      }
      this.list.scrollTop = y;
    } else {
      for (const month of this.months.keys()) this.renderMonth(month, q);
    }
  }

  private createRow(group: HTMLElement, id: string, date: string) {
    const row = add(group, 'div', 'tb-axis-node');
    row.dataset.date = date;
    row.dataset.id = id;
    const go = button(row, 'tb-axis-go', '查看 ' + date, () => {
      if (this.duplicates.has(id)) this.host.diagnose();
      else this.host.go(id, this.search.value.trim() || undefined);
    }, undefined, true);
    const head = add(go, 'span', 'tb-axis-day');
    add(head, 'b', '', Number(date.slice(-2)) + ' 日');
    add(head, 'span', 'tb-axis-week', weekday(date));
    if (this.snap && date >= this.snap.today) add(head, 'span', 'tb-axis-badge', date === this.snap.today ? '今天' : '计划');
    add(go, 'span', 'tb-axis-excerpt');
    button(row, 'tb-axis-more', date + ' 更多', () => {
      if (this.duplicates.has(id)) this.host.diagnose();
      else this.host.more(id);
    }, 'more-horizontal', true);
    this.nodes.set(id, row);
    return row;
  }

  private renderMonth(month: string, q: string) {
    const body = this.groups.get(month)?.body;
    if (!body || body.hidden || this.collapsed.has(month.slice(0, 4))) return;
    this.months.get(month)?.forEach((card, i) => {
      const row = (body.children[i] as HTMLElement | undefined) ?? this.createRow(body, card.id, card.date);
      const line = row.querySelector<HTMLElement>('.tb-axis-excerpt')!;
      const text = excerpt(card, q);
      if (line.textContent !== text || line.dataset.query !== q) {
        line.dataset.query = q;
        const index = q ? text.toLowerCase().indexOf(q) : -1;
        if (index < 0) line.textContent = text;
        else {
          line.replaceChildren(text.slice(0, index));
          add(line, 'mark', '', text.slice(index, index + q.length));
          line.append(text.slice(index + q.length));
        }
        line.title = text;
      }
      this.mark(row, card.id === this.current);
    });
  }

  private group(parent: HTMLElement, key: string, label: string) {
    const old = this.groups.get(key);
    if (old) return old.body;
    const holder = add(parent, 'section', key.length === 4 ? 'tb-axis-year' : 'tb-axis-month');
    const toggle = button(holder, 'tb-axis-group', label, () => {
      this.expand(key, body.hidden);
      if (!body.hidden) {
        const q = this.search.value.trim().toLowerCase();
        for (const month of this.months.keys()) {
          if (month.startsWith(key)) this.renderMonth(month, q);
        }
      }
    }, 'chevron-down');
    const body = add(holder, 'div', 'tb-axis-children');
    this.groups.set(key, {toggle, body});
    this.expand(key, !this.collapsed.has(key));
    return body;
  }

  private expand(key: string, open: boolean) {
    const group = this.groups.get(key);
    if (!group) return;
    group.body.hidden = !open;
    group.toggle.setAttribute('aria-expanded', String(open));
    if (open) this.collapsed.delete(key);
    else this.collapsed.add(key);
  }

  private mark(row: HTMLElement, active: boolean) {
    if (row.classList.contains('tb-axis-current') === active) return;
    row.classList.toggle('tb-axis-current', active);
    row.querySelector('.tb-axis-go')!.setAttribute('aria-current', String(active));
  }

  public highlight(id: string) {
    const prior = this.nodes.get(this.current);
    if (prior && this.current !== id) this.mark(prior, false);
    this.current = id;
    const date = this.nodes.get(id)?.dataset.date || this.snap?.cards.find(c => c.id === id)?.date;
    if (!date || !this.months.has(date.slice(0, 7))) return;
    const reveal = this.collapsed.has(date.slice(0, 4)) || this.collapsed.has(date.slice(0, 7));
    this.expand(date.slice(0, 4), true);
    this.expand(date.slice(0, 7), true);
    if (reveal) {
      const q = this.search.value.trim().toLowerCase();
      for (const month of this.months.keys()) {
        if (month.startsWith(date.slice(0, 4))) this.renderMonth(month, q);
      }
    }
    const row = this.nodes.get(id);
    if (!row) return;
    this.mark(row, true);
    const bounds = this.list.getBoundingClientRect();
    const target = row.getBoundingClientRect();
    if (target.top < bounds.top) this.list.scrollTop += target.top - bounds.top;
    else if (target.bottom > bounds.bottom) this.list.scrollTop += target.bottom - bounds.bottom;
  }

  private moveFocus(e: KeyboardEvent) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const buttons = Array.from(this.list.querySelectorAll<HTMLButtonElement>('.tb-axis-go, .tb-axis-group'))
      .filter(b => !b.closest('[hidden]'));
    const index = buttons.indexOf(this.list.ownerDocument.activeElement as HTMLButtonElement);
    if (index < 0) return;
    e.preventDefault();
    buttons[index + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
  }
}

class Calendar extends Modal {
  private readonly days: Set<string>;
  private selected: string;
  private label!: HTMLElement;
  private grid!: HTMLElement;
  private field!: HTMLInputElement;
  private commit!: HTMLButtonElement;
  private prev!: HTMLButtonElement;
  private next!: HTMLButtonElement;

  constructor(app: App, private readonly today: string, cards: Card[], private readonly choose: (date: string) => void,
              private readonly below?: {date: string; selected: string}) {
    super(app);
    this.days = new Set(cards.map(c => c.date));
    this.selected = below?.selected ?? today;
  }
  onOpen() {
    this.modalEl.classList.add('tb-calendar-modal');
    this.titleEl.textContent = this.below ? '在 ' + this.below.date + ' 下方插入' : '选择日期';
    const root = add(this.contentEl, 'div', 'tb-calendar');
    add(root, 'p', 'tb-calendar-help', '有圆点的日期可以直接查看。空白日期请选中后确认创建。');
    const nav = add(root, 'div', 'tb-axis-line');
    this.prev = button(nav, 'tb-calendar-nav', '上个月', () => this.shift(-1), 'chevron-left', true);
    this.label = add(nav, 'strong', 'tb-calendar-label');
    this.next = button(nav, 'tb-calendar-nav', '下个月', () => this.shift(1), 'chevron-right', true);
    this.grid = add(root, 'div', 'tb-calendar-grid');
    const bottom = add(root, 'div', 'tb-axis-line');
    this.field = input(bottom, 'tb-calendar-field', 'date', '输入日期');
    this.field.onchange = () => {
      if (this.field.value && this.field.validity.valid) {
        this.selected = this.field.value;
        this.draw();
      } else this.commit.disabled = true;
    };
    button(bottom, 'tb-calendar-now', '今天', () => { this.selected = this.today; this.draw(); });
    const footer = add(root, 'div', 'tb-axis-line tb-calendar-footer');
    button(footer, 'tb-calendar-cancel', '取消', () => this.close());
    this.commit = button(footer, 'tb-calendar-commit mod-cta', '确认', () => this.finish(this.selected));
    this.draw();
  }

  private shift(delta: number) {
    const date = new Date(this.selected.slice(0, 7) + '-01T00:00:00Z');
    date.setUTCMonth(date.getUTCMonth() + delta);
    if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return;
    this.selected = date.toISOString().slice(0, 10);
    this.draw();
  }

  private draw() {
    const month = this.selected.slice(0, 7);
    const monthStart = new Date(month + '-01T00:00:00Z');
    this.field.value = this.selected;
    this.label.textContent = month.slice(0, 4) + ' 年 ' + Number(month.slice(-2)) + ' 月';
    this.prev.disabled = month === '0001-01';
    this.next.disabled = month === '9999-12';
    this.grid.replaceChildren();
    for (const day of '一二三四五六日') add(this.grid, 'span', 'tb-calendar-week', day);
    const offset = (monthStart.getUTCDay() + 6) % 7;
    for (let i = 0; i < offset; i++) add(this.grid, 'span', '');
    monthStart.setUTCMonth(monthStart.getUTCMonth() + 1, 0);
    for (let i = 1; i <= monthStart.getUTCDate(); i++) {
      const date = month + '-' + String(i).padStart(2, '0');
      const has = this.days.has(date);
      const btn = button(this.grid, 'tb-calendar-day', String(i), () => {
        if (has) { this.finish(date); return; }
        this.selected = date;
        this.draw();
        this.grid.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
      });
      btn.dataset.date = date;
      btn.setAttribute('aria-pressed', String(date === this.selected));
      btn.setAttribute('aria-label', date + (has ? ' 已有记录' : ''));
      if (date === this.today) btn.setAttribute('aria-current', 'date');
      if (has) btn.classList.add('tb-calendar-has');
    }
    this.commit.disabled = false;
    const label = (this.days.has(this.selected) ? '查看 ' : '创建 ') + this.selected;
    this.commit.textContent = label;
    this.commit.setAttribute('aria-label', label);
  }

  private finish(date: string) {
    this.shouldRestoreSelection = false;
    this.close();
    this.choose(date);
  }
  onClose() { this.contentEl.replaceChildren(); }
}

export function openCalendar(app: App, today: string, cards: Card[], choose: (date: string) => void,
                             below?: {date: string; selected: string}) {
  new Calendar(app, today, cards, choose, below).open();
}
