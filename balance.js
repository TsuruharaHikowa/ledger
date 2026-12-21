'use strict';

/* 每个币种每天一张表。盘点只记余额，不生成收支流水。 */
const BALANCE = (() => {
  const accounts = { bank: '银行卡', wechat: '微信', alipay: '支付宝', cash: '现金' };
  const fields = { ...accounts, stocks: '股市', receivable: '当月应收账款', due: '当月应还', future: '未来应还' };
  const keys = Object.keys(fields);
  let records = [];
  let selected = null;
  // 旧盘点和旧备份没有股市字段。
  const withDefaults = b => ({ stocks: 0, ...b });
  const read = async () => (await run('balances', 'readonly', store => store.getAll())).map(withDefaults);
  const count = () => records.length;
  async function load() {
    records = await read();
    selected = null;
  }

  function totals(b) {
    const available = Object.keys(accounts).reduce((sum, key) => sum + b[key], 0);
    const assets = available + b.stocks + b.receivable;
    const debt = b.due + b.future;
    const now = available - b.due;
    return { available, assets, debt, net: assets - debt, now, after: now + b.receivable };
  }

  function valid(b) {
    if (!b || !CUR_KEYS.includes(b.cur) || typeof b.date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || b.date.startsWith('0000')) return false;
    const date = new Date(b.date + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === b.date &&
      keys.every(k => Number.isSafeInteger(b[k]) && b[k] >= 0 && (CUR[b.cur].dec || b[k] % 100 === 0)) &&
      Object.values(totals(b)).every(Number.isSafeInteger);
  }

  function readBackup(list = []) {
    if (!Array.isArray(list)) return null;
    const seen = new Set();
    const result = [];
    for (const item of list) {
      const b = withDefaults(item);
      if (!valid(b) || seen.has(b.cur + b.date)) return null;
      seen.add(b.cur + b.date);
      const clean = Object.fromEntries(['date', 'cur', ...keys].map(k => [k, b[k]]));
      // 以备份中的金额为准，仅恢复与金额相符的算式。
      for (const key of keys) {
        const expr = b.expressions?.[key];
        if (typeof expr === 'string' && calculate(expr, b.cur).value === b[key])
          (clean.expressions ??= {})[key] = expr;
      }
      result.push(clean);
    }
    return result;
  }

  const amount = n => (n < 0 ? '−' : '') + money(Math.abs(n), S.cur);
  const row = (label, n, style = '') =>
    `<div class="balance-row ${style}"><span>${label}</span><b>${amount(n)}</b></div>`;
  function repayment(label, n) {
    return `<div class="balance-row"><span>${label}</span><b class="${n < 0 ? 'short' : ''}">${n < 0 ? '还差' : '剩余'} ${amount(Math.abs(n))}</b></div>`;
  }

  function view() {
    const list = inCur(records).sort((a, b) => b.date.localeCompare(a.date));
    const index = selected?.cur === S.cur ? Math.max(0, list.findIndex(b => b.date === selected.date)) : 0;
    const b = list[index];
    const top = `<div class="top balance-top">
      <div class="title"><h1>资产负债表</h1>${curPill()}</div>
      <button class="trip-primary" data-action="balance-new">＋ 盘点</button>
    </div>`;
    if (!b) return top + `<section class="hero balance-intro">
      <h2>盘点手上有多少钱</h2>
      <p>填入银行卡、微信、支付宝、现金和股市账户余额，再记下当月应收、当月应还和未来应还。</p>
      <p>可以随时补记过去某一天，查看还款缺口和每次盘点的变化。</p>
      <button data-action="balance-new">开始第一次盘点 ›</button>
    </section>`;

    const { available, assets, debt, net, now, after } = totals(b);
    const prev = list[index + 1];
    const change = prev && net - totals(prev).net;
    const month = Number(b.date.slice(5, 7)) + '月';
    return top + `<div class="balance">
      <section class="hero">
        <div class="balance-row balance-date">
          <span>${b.date} · ${index ? '历史盘点' : '最近盘点'}</span>
          <button data-action="balance-edit" data-date="${b.date}">编辑</button>
        </div>
        <div class="k">资产负债净额</div>
        <div class="v">${amount(net)}</div>
        ${prev ? `<div class="balance-change">较 ${prev.date} ${change === 0 ? '持平' : (change > 0 ? '增加 ' : '减少 ') + amount(Math.abs(change))}</div>` : ''}
        <div class="row">
          <div class="cell"><span class="k">流动资产</span><b>${amount(assets)}</b></div>
          <div class="cell"><span class="k">总负债</span><b>${amount(debt)}</b></div>
        </div>
      </section>
      <div class="group-title">${month}还款测算 · 仅扣当月应还，不动用股市资金</div>
      <section class="card balance-card">
        ${repayment('应收到账前', now)}
        ${repayment('应收全部到账后', after)}
      </section>
      <div class="group-title">流动资产</div>
      <section class="card balance-card">
        ${row('可用余额', available, 'subtotal')}
        ${Object.entries(accounts).map(([key, label]) => row(label, b[key], 'account')).join('')}
        ${row('股市', b.stocks, 'subtotal')}
        ${row('当月应收账款', b.receivable, 'subtotal')}
      </section>
      <div class="group-title">负债</div>
      <section class="card balance-card balance-debt">
        ${row('当月应还', b.due)}
        ${row('未来应还', b.future)}
      </section>
      <div class="group-title">盘点记录 · 资产负债净额</div>
      <div class="card">${list.map(item => `<button class="item" data-action="balance-show" data-date="${item.date}"
        aria-pressed="${item === b}"><span class="t">${item.date}</span><b>${amount(totals(item).net)}</b><span class="arrow">${item === b ? '✓' : '›'}</span></button>`).join('')}</div>
      <p class="foot">盘点只保存在本机，可在设置中导出备份。<br>盘点不计入生活收支，也不会随记账自动变化。</p>
    </div>`;
  }

  function open(record) {
    S.sheet = { kind: 'balance', record, cur: S.cur };
    renderSheet();
    $('#sheet').scrollTop = 0;
    preview($('#balance-form'));
  }

  function sheet() {
    const { record, cur } = S.sheet;
    const input = key => {
      const value = record ? record.expressions?.[key] ?? (record[key] / 100).toFixed(CUR[cur].dec) : '';
      return `<div class="balance-field">
        <label class="balance-row"><span>${fields[key]}</span>
          <input type="text" inputmode="${CUR[cur].dec ? 'decimal' : 'numeric'}" name="${key}" value="${esc(value)}"
            placeholder="${CUR[cur].dec ? '0.00' : '0'}" autocomplete="off" enterkeyhint="done"></label>
        <div class="balance-calc">
          <button type="button" data-action="balance-op" data-op="+" aria-label="加">＋</button>
          <button type="button" data-action="balance-op" data-op="-" aria-label="减">−</button>
          <output aria-live="polite"></output>
        </div>
      </div>`;
    };
    return `<div class="sheet-head">
      <button class="txt" data-action="close-sheet">取消</button>
      <div class="sheet-title">${record ? '编辑' : '资产'}盘点 · ${CUR[cur].name}</div>
      ${record ? '<button class="txt del" data-action="balance-delete">删除</button>' : '<span class="txt"></span>'}
    </div>
    <form id="balance-form">
      <label class="balance-row balance-day">盘点日期<input type="date" name="date" required value="${record?.date || today()}" ${record ? 'readonly' : ''}></label>
      <button type="button" id="balance-existing" data-action="balance-edit" hidden>当天已有盘点，点此编辑原记录 ›</button>
      <div class="group-title">可用余额 · 各项均可加减 <output id="balance-available"></output></div>
      <div class="card">${Object.keys(accounts).map(input).join('')}</div>
      <div class="group-title">填写证券账户总资产，含持仓市值和账户资金</div>
      <div class="card">${input('stocks')}</div>
      <div class="group-title">只填当月尚未到账的款项</div>
      <div class="card">${input('receivable')}</div>
      <div class="group-title">只填未还金额，未来应还从下月算起</div>
      <div class="card">${input('due')}${input('future')}</div>
      <div class="balance-row balance-result"><span>资产负债净额</span><output id="balance-net"></output></div>
      <button class="trip-primary" type="submit">保存盘点</button>
    </form>`;
  }

  // 每笔先转成分再加减，避免小数运算误差。
  function calculate(expr, cur) {
    const parts = expr.replace(/＋/g, '+').replace(/[−－]/g, '-').split(/([+-])/);
    const decimal = CUR[cur].dec;
    const pattern = decimal ? /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/ : /^\d+$/;
    let value = 0;
    for (let i = 0; i < parts.length; i += 2) {
      const term = parts[i].trim();
      if (!term) return { error: '请补全算式' };
      if (!pattern.test(term)) return { error: decimal ? '每项最多两位小数' : '请填写整数' };
      const [whole, fraction = ''] = term.split('.');
      const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
      value += parts[i - 1] === '-' ? -cents : cents;
      if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(value)) return { error: '金额过大' };
    }
    if (value < 0) return { error: '合计不能为负数' };
    return { value, multiple: parts.length > 1 };
  }

  function parse(form) {
    const { cur } = S.sheet;
    const b = { cur, date: form.elements.date.value };
    let error;
    for (const key of keys) {
      const input = form.elements[key];
      const expr = input.value.trim() || '0';
      const result = calculate(expr, cur);
      const output = $('output', input.closest('.balance-field'));
      output.value = result.error || (result.multiple ? '= ' + amount(result.value) : '');
      output.classList.toggle('invalid', !!result.error);
      if (result.error) error ||= fields[key] + '：' + result.error;
      if (result.multiple) (b.expressions ??= {})[key] = expr;
      b[key] = result.value;
    }
    if (error) return { error };
    return valid(b) ? { b } : { error: '请检查日期和金额大小' };
  }

  function preview(form) {
    const { b } = parse(form);
    const result = b && totals(b);
    const existing = $('#balance-existing');
    const date = form.elements.date.value;
    existing.dataset.date = date;
    existing.hidden = !!S.sheet.record || !records.some(item => item.cur === S.cur && item.date === date);
    $('#balance-available').value = b ? amount(result.available) : '—';
    $('#balance-net').value = b ? amount(result.net) : '—';
  }
  document.addEventListener('input', event => {
    if (event.target.form?.id === 'balance-form') preview(event.target.form);
  });
  document.addEventListener('pointerdown', event => {
    if (event.target.closest('[data-action="balance-op"]')) event.preventDefault();
  });

  async function commit(b, remove = false) {
    const editor = S.sheet;
    if (editor.busy) return;
    editor.busy = true;
    try {
      await run('balances', 'readwrite', store => {
        if (remove) store.delete([b.cur, b.date]);
        else if (editor.record) store.put(b);
        else store.add(b);
      });
      await load();
      if (!remove) selected = b;
      if (S.sheet === editor) closeSheet();
      render();
      scrollTo(0, 0);
      toast(remove ? '已删除盘点' : '已保存盘点');
    } catch (error) {
      toast(error?.name === 'ConstraintError' ? '当天已有盘点，请在记录中编辑' : '保存失败，请重试');
    } finally {
      editor.busy = false;
    }
  }

  document.addEventListener('submit', event => {
    const form = event.target;
    if (form.id !== 'balance-form') return;
    event.preventDefault();
    const { b, error } = parse(form);
    if (error) return toast(error);
    if (keys.every(k => !form.elements[k].value.trim())) return toast('请至少填写一项金额');
    if (!$('#balance-existing').hidden)
      return toast('当天已有盘点，请在记录中编辑');
    commit(b);
  });

  const actions = {
    'balance-op'(el) {
      const input = $('input', el.closest('.balance-field'));
      input.focus();
      const start = input.selectionStart, end = input.selectionEnd;
      if (!start) return;
      const replace = /[+＋−－-]/.test(input.value[start - 1]);
      input.setRangeText(el.dataset.op, replace ? start - 1 : start, end, 'end');
      preview(input.form);
    },
    'balance-new'() { open(null); },
    'balance-edit'(el) {
      if (el.id === 'balance-existing' && keys.some(k => el.form.elements[k].value.trim()) &&
          !confirm('放弃刚填写的金额，打开已有盘点？')) return;
      open(records.find(b => b.cur === S.cur && b.date === el.dataset.date));
    },
    'balance-show'(el) {
      selected = { cur: S.cur, date: el.dataset.date };
      render();
      scrollTo(0, 0);
    },
    'balance-delete'() {
      const b = S.sheet.record;
      if (confirm(`删除 ${b.date} 的${CUR[b.cur].name}盘点？`)) commit(b, true);
    },
  };
  return { read, load, count, readBackup, view, sheet, actions };
})();
