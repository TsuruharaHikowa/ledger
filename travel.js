'use strict';

/* 旅行账保存在独立的本地行程中；每个行程的修改在同一个数据库事务里完成。 */
const TRAVEL = (() => {
  const cats = [
    { id: 'transport', name: '交通' },
    { id: 'stay', name: '住宿' },
    { id: 'food', name: '餐饮' },
    { id: 'tickets', name: '门票' },
    { id: 'shopping', name: '购物' },
    { id: 'other', name: '其他' },
  ];
  const cat = id => cats.find(c => c.id === id) || cats[cats.length - 1];
  function isDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  let trips = [];
  let selectedId = null;
  const find = id => trips.find(trip => trip.id === id);
  const read = () => run('trips', 'readonly', store => store.getAll());
  const expenseCount = () => trips.reduce((count, trip) => count + trip.expenses.length, 0);

  async function load() {
    trips = await read();
    if (!find(selectedId)) selectedId = null;
  }

  function dates(trip) {
    if (trip.start && trip.end && trip.start !== trip.end) return `${trip.start} 至 ${trip.end}`;
    if (trip.start) return trip.start;
    return trip.end ? `截至 ${trip.end}` : '';
  }

  function tripRow(trip) {
    const totals = sumByCur(trip.expenses, 'expense');
    const dateLabel = dates(trip);
    return `<button class="item trip-item" data-action="trip-open" data-id="${esc(trip.id)}">
      <span class="t">${esc(trip.name)}<small>${dateLabel ? `${esc(dateLabel)} · ` : ''}${trip.expenses.length} 笔支出</small></span>
      <span class="trip-row-totals">${totals.map(([cur, total]) => `<span>${money(total, cur)}</span>`).join('')}</span>
      <span class="arrow" aria-hidden="true">›</span>
    </button>`;
  }

  function view() {
    const trip = find(selectedId);
    if (!trip) {
      const latest = [...trips].sort((a, b) =>
        (b.start || b.end).localeCompare(a.start || a.end) || b.created - a.created);
      return `<div class="top">
        <h1>旅行账本</h1>
        <button class="trip-primary" data-action="trip-new">＋ 新建行程</button>
      </div>
      ${latest.length ? `<div class="card">${latest.map(tripRow).join('')}</div>`
        : '<div class="empty">还没有旅行行程<br>新建行程后，就可以开始记旅行支出</div>'}
      <p class="foot">旅行账目保存在本机，可在设置中导出备份。</p>`;
    }

    const totals = sumByCur(trip.expenses, 'expense');
    const days = groupDays(trip.expenses);
    const dateLabel = dates(trip);
    return `<div class="top trip-detail-nav">
      <button class="trip-link" data-action="trip-back">‹ 所有行程</button>
      <button class="trip-link" data-action="trip-rename">编辑行程</button>
    </div>
    <section class="hero trip-hero">
      <h1>${esc(trip.name)}</h1>
      ${dateLabel ? `<p class="trip-dates">${esc(dateLabel)}</p>` : ''}
      <div class="trip-metrics">
        <div class="trip-totals">
          <div class="k">累计支出 · ${trip.expenses.length} 笔</div>
          ${totals.map(([cur, total]) => `<div class="trip-amount"><b>${money(total, cur)}</b><span>${CUR[cur].name}</span></div>`).join('')}
        </div>
        <button class="trip-primary" data-action="trip-add-expense">＋ 记支出</button>
      </div>
    </section>
    ${days.length ? days.map(day => dayBlock(day, trip.id)).join('') : '<div class="empty">这个行程还没有支出</div>'}`;
  }

  function openTrip(id) {
    selectedId = id;
    render();
    scrollTo(0, 0);
  }

  function openForm(trip) {
    S.sheet = { kind: 'trip', trip };
    renderSheet();
  }

  function sheet() {
    const trip = S.sheet.trip;
    return `<div class="sheet-head">
      <button class="txt" data-action="close-sheet">取消</button>
      <div class="sheet-title">${trip ? '编辑行程' : '新建行程'}</div>
      ${trip ? '<button class="txt del" data-action="trip-delete">删除</button>' : '<span class="txt"></span>'}
    </div>
    <form class="trip-form" id="trip-form">
      <label for="trip-name">行程名称</label>
      <input type="text" id="trip-name" name="name" placeholder="例如：京都五日游" value="${esc(trip?.name)}" maxlength="40" required enterkeyhint="done">
      <div class="trip-date-fields">
        <div><label for="trip-start">出发日期（可选）</label><input type="date" id="trip-start" name="start" value="${esc(trip?.start)}"></div>
        <div><label for="trip-end">结束日期（可选）</label><input type="date" id="trip-end" name="end" value="${esc(trip?.end)}"></div>
      </div>
      <button class="btn" type="submit">保存行程</button>
    </form>`;
  }

  async function updateTrip(id, update) {
    let result;
    await run('trips', 'readwrite', store => {
      const request = store.get(id);
      request.onsuccess = () => {
        const trip = request.result;
        if (!trip || !update(trip)) return;
        store.put(trip);
        result = trip;
      };
    });
    return result;
  }

  async function commit(editor, write, message) {
    if (editor.busy) return;
    editor.busy = true;
    try {
      const saved = await write();
      await load();
      if (S.sheet === editor) closeSheet();
      render();
      toast(saved ? message : '这条记录已不存在');
    } catch {
      toast('未能更新旅行账目，请重试');
    } finally {
      editor.busy = false;
    }
  }

  document.addEventListener('submit', event => {
    if (event.target.id !== 'trip-form') return;
    event.preventDefault();
    const editor = S.sheet;
    const { name: rawName, start, end } = Object.fromEntries(new FormData(event.target));
    const name = rawName.trim();
    if (!name) return toast('请输入行程名称');
    if ((start && !isDate(start)) || (end && !isDate(end))) return toast('请选择有效日期');
    if (start && end && end < start) return toast('结束日期应在出发日期当天或之后');

    return commit(editor, async () => {
      const details = { name, start, end };
      const trip = editor.trip
        ? await updateTrip(editor.trip.id, current => Object.assign(current, details))
        : { ...details, id: uid(), created: Date.now(), expenses: [] };
      if (!trip) return false;
      if (!editor.trip) await run('trips', 'readwrite', store => store.add(trip));
      selectedId = trip.id;
      return true;
    }, editor.trip ? '已更新行程' : '已新建行程');
  });

  function openExpense(tripId, expenseId = null) {
    const trip = find(tripId);
    if (!trip) return;
    const expense = expenseId ? trip.expenses.find(t => t.id === expenseId) : null;
    if (expenseId && !expense) return;
    openEdit(expense, trip);
  }

  function saveExpense(editor, expense) {
    return commit(editor, () => updateTrip(editor.tripId, trip => {
      const index = trip.expenses.findIndex(t => t.id === expense.id);
      if (index >= 0) trip.expenses[index] = expense;
      else if (editor.id) return false;
      else trip.expenses.push(expense);
      return true;
    }), editor.id ? '已修改支出' : '已记录旅行支出');
  }

  function deleteExpense(editor) {
    return commit(editor, () => updateTrip(editor.tripId, trip => {
      const index = trip.expenses.findIndex(t => t.id === editor.id);
      if (index < 0) return false;
      trip.expenses.splice(index, 1);
      return true;
    }), '已删除支出');
  }

  function readBackup(list) {
    if (!Array.isArray(list)) return [];
    const valid = new Map();
    for (const trip of list) {
      if (!trip || typeof trip.id !== 'string' || !trip.id || typeof trip.name !== 'string' || !trip.name.trim()) continue;
      const start = isDate(trip.start) ? trip.start : '';
      const end = isDate(trip.end) && trip.end >= start ? trip.end : '';
      const expenses = new Map();
      for (const t of Array.isArray(trip.expenses) ? trip.expenses : []) {
        if (!t || typeof t.id !== 'string' || !t.id || t.type !== 'expense' ||
            !Number.isSafeInteger(t.amount) || t.amount <= 0 || !isDate(t.date)) continue;
        expenses.set(t.id, {
          id: t.id, type: 'expense', amount: t.amount, date: t.date, cat: cat(t.cat).id,
          cur: CUR_KEYS.includes(t.cur) ? t.cur : 'CNY', note: String(t.note ?? '').slice(0, 40),
          created: Number.isFinite(t.created) ? t.created : Date.now(),
        });
      }
      valid.set(trip.id, {
        id: trip.id, name: trip.name.trim().slice(0, 40), start, end,
        created: Number.isFinite(trip.created) ? trip.created : Date.now(),
        expenses: [...expenses.values()],
      });
    }
    return [...valid.values()];
  }

  function mergeBackup(store, list) {
    for (const trip of list) {
      const request = store.get(trip.id);
      request.onsuccess = () => {
        const current = request.result;
        const expenses = new Map((current?.expenses || []).map(t => [t.id, t]));
        for (const expense of trip.expenses) expenses.set(expense.id, expense);
        store.put({ ...trip, expenses: [...expenses.values()] });
      };
    }
  }

  const actions = {
    'trip-new'() { openForm(null); },
    'trip-open'(el) { openTrip(el.dataset.id); },
    'trip-back'() { openTrip(null); },
    'trip-rename'() { const trip = find(selectedId); if (trip) openForm(trip); },
    'trip-add-expense'() { openExpense(selectedId); },
    'trip-delete'() {
      const editor = S.sheet;
      const trip = editor.trip;
      if (editor.busy || !confirm(`确定删除「${trip.name}」及行程中的全部支出吗？删除后无法恢复。`)) return;
      return commit(editor, async () => {
        await run('trips', 'readwrite', store => store.delete(trip.id));
        return true;
      }, '已删除行程');
    },
  };

  return { cats, cat, read, load, expenseCount, view, sheet, openExpense, saveExpense, deleteExpense, readBackup, mergeBackup, actions };
})();
