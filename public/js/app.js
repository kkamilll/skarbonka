import {
  state, CATEGORIES, CURRENCIES, MONTHS, monthKey, dateKey, shiftMonth, monthLabel,
  plan, urgentCount, passedPeriod, categorySpending, sum, debtTotals, isMe, freeSavings
} from './state.js';
import {
  $, $$, esc, money, plural, toast, openForm, closeForm, confirmBox, runConfirm, applyTheme, setTheme, getTheme, download, button
} from './ui.js';
import { api, loadData, showLock } from './api.js';
import { views, TABS_WITH_MONTH } from './views.js';

function render() {
  const view = views[state.tab]();
  $$('nav button').forEach(b => (b.dataset.tab === state.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const urgent = urgentCount();
  $('#due-count').textContent = urgent;
  $('#due-count').title = 'Overdue or due within 3 days';
  $('#due-count').hidden = !urgent;
  $('#month-nav').hidden = !TABS_WITH_MONTH.includes(state.tab);
  $('#month-name').textContent = monthLabel(state.month);
  $('#month-today').hidden = state.month === monthKey();
  $('#head-label').textContent = view.label;
  $('#head-figure').textContent = view.figure;
  $('#head-note').textContent = view.note;
  $('#head-meter').hidden = !view.meter;
  if (view.meter) {
    $('#head-meter i').style.width = `${Math.min(100, view.meter.pct)}%`;
    $('#head-meter small').textContent = view.meter.text;
  }
  $('#head-actions').innerHTML = view.actions;
  $('#view').innerHTML = view.body;
}

async function refresh(message) {
  await loadData();
  $('#people').innerHTML = options(state.people.filter(p => !isMe(p)));
  render();
  if (message) toast(message);
}

const bill = id => state.bills.find(b => b.id === id);
const debt = id => state.debts.find(d => d.id === Number(id));
const enc = encodeURIComponent;
const options = (list, label = x => x, value = x => x) => list.map(x => `<option value="${esc(value(x))}">${esc(label(x))}</option>`).join('');

// Shows only the fields that match the chosen option, and only those are required.
function showOnly(form, key, visible) {
  $$(`[data-only="${key}"]`, form).forEach(el => {
    el.hidden = !visible;
    $$('input, select', el).forEach(i => { i.required = visible; });
  });
}

function syncEntry(f) {
  const kind = f.elements.kind.value;
  const freq = f.elements.frequency.value;
  const flags = new Set([kind, freq, freq === 'once' ? '' : 'repeat', f.elements.id.value ? 'saved' : '']);
  $$('[data-show]', f).forEach(el => { el.hidden = !el.dataset.show.split(' ').every(x => flags.has(x)); });
  $$('[data-req]', f).forEach(i => { i.required = !i.closest('[hidden]'); });
}

function openEntry(kind, values = {}) {
  const income = kind === 'income';
  const f = openForm('entry', `${values.id ? 'Edit' : 'New'} ${income ? 'income' : 'expense'}`, {
    frequency: 'once', category: 'Food', ...values, kind,
    due_date: values.due_date || (state.month === monthKey() ? dateKey() : `${state.month}-01`),
    due_day: values.due_day || 10, due_month: values.due_month || new Date().getMonth() + 1
  });
  $('#entry-name-label').textContent = income ? 'From' : 'What for';
  f.elements.name.placeholder = income ? 'e.g. Salary, bonus' : 'e.g. Groceries, rent';
  $('#entry-names').innerHTML = options([...new Set(state.bills.filter(b => b.kind === kind).map(b => b.name))]);
  syncEntry(f);
  if (!values.id) f.elements.amount.focus();
}
function syncDebt(f) {
  const others = f.elements.direction.value === 'others';
  showOnly(f, 'others', others);
  showOnly(f, 'mine', !others);
  $('#on-account-label').textContent = f.elements.direction.value === 'pay' ? 'The money came into my account' : 'The money left my account';
  $$('[data-only="on-account"]', f).forEach(el => { el.hidden = others || f.elements.currency.value !== 'PLN'; });
}
function syncSplit(f) {
  const e = f.elements;
  const payer = e.payer_name.value.trim().toLowerCase();
  const people = new Set(e.people.value.split(',').map(p => p.trim().toLowerCase()).filter(p => p && p !== payer));
  const cents = Math.round((parseFloat(e.total_amount.value) || 0) * 100);
  const mine = isMe(payer) ? e.include_payer.checked : ['ja', 'me'].some(x => people.has(x));
  $('[data-only="my-share"]', f).hidden = !mine || e.currency.value !== 'PLN';
  const parts = people.size + (e.include_payer.checked ? 1 : 0);
  $('#split-preview').textContent = cents && people.size
    ? `${plural(people.size, 'person pays', 'people pay')} back ${money(Math.floor(cents / parts) / 100, e.currency.value)}${people.size > 1 ? ' each' : ''}.`
    : '';
}

function syncPlan(f) {
  const p = plan(state.month);
  const toSplit = p.income - p.fixed - p.reserve;
  const left = toSplit - (parseFloat(f.elements.savings_goal.value) || 0) - (parseFloat(f.elements.living_budget.value) || 0);
  $('#plan-preview').textContent = p.income
    ? `After recurring bills you have ${money(toSplit)} to allocate. ${left < 0 ? `That's ${money(-left)} too much.` : `${money(left)} is left.`}`
    : '';
}

function syncLimits(f) {
  const total = sum([...new FormData(f).values()], v => v || 0);
  const { living_budget: living } = state.settings;
  $('#limits-preview').textContent = !total ? '' : living
    ? `Limits add up to ${money(total)}. You plan ${money(living)} for everyday spending.`
    : `Limits add up to ${money(total)}.`;
}

// Message about the limit after adding or editing an expense. `before` is the entry as it was, if it existed.
function limitMessage({ category, amount, due_date }, before) {
  const month = due_date.slice(0, 7);
  const c = categorySpending(month).find(x => x.name === category);
  if (!c?.limit) return '';
  const counted = before?.frequency === 'once' && before.category === category && before.due_date.startsWith(month) ? before.amount : 0;
  const left = Math.round((c.left + counted - Number(amount)) * 100) / 100;
  return left < 0 ? `Saved. ${category} is ${money(-left)} over its limit.` : '';
}

function openMoney(type) {
  const f = openForm('money', type === 'deposit' ? 'Add to savings' : 'Withdraw from savings', { type });
  f.elements.goal.innerHTML = `<option value="">No goal (${money(freeSavings())})</option>` + options(state.goals, g => `${g.name} (${money(g.current_amount)})`, g => g.id);
}

function openSettings() {
  openForm('settings');
  $('#theme').value = getTheme();
  $('#password-section').hidden = Boolean(state.auth.inBrowser);
  $('#browser-info').hidden = !state.auth.inBrowser;
  $('#password-form').reset();
  $('#password-form').hidden = state.auth.envManaged;
  $('#password-env').hidden = !state.auth.envManaged;
  $$('#password-form [data-only]').forEach(el => { el.hidden = !state.auth.hasPassword; });
}

const actions = {
  close: closeForm,
  settings: openSettings,
  account() { openForm('account', '', { balance: state.account.balance ?? '' }); },
  plan() { syncPlan(openForm('plan', '', { savings_goal: state.settings.savings_goal || '', living_budget: state.settings.living_budget || '' })); },
  limits() {
    const f = openForm('limits', '', state.settings.category_limits);
    syncLimits(f);
  },
  tab({ tab }) { state.tab = tab; render(); scrollTo(0, 0); },
  month({ step }) { state.month = step === '0' ? monthKey() : shiftMonth(state.month, Number(step)); render(); },

  'add-income'({ freq }) { openEntry('income', { frequency: freq || 'once' }); },
  'add-expense'({ freq }) { openEntry('expense', { frequency: freq || 'once', category: freq ? 'Home and bills' : 'Food' }); },
  'edit-entry'({ id }) {
    const b = bill(id);
    openEntry(b.kind, { ...b, paused: b.active === 0 });
  },
  async 'toggle-paid'({ id, period }) {
    await api(`/api/bills/${enc(id)}/toggle-paid`, 'POST', { month: period });
    await refresh();
  },
  async 'copy-account'({ id }) {
    await navigator.clipboard.writeText(bill(id).account_number);
    toast('Account number copied');
  },
  'delete-entry'(_, el) {
    const b = bill(el.closest('form').elements.id.value);
    closeForm();
    confirmBox(`Delete “${b.name}”?`, b.frequency === 'once' ? 'Your balance will go back to what it was before this entry.' : `Earlier months stay in the account history, the current one is undone.${b.kind === 'income' ? '' : ' If this is only a break, pause it instead.'}`, 'Delete', async () => {
      await api(`/api/bills/${enc(b.id)}`, 'DELETE');
      await refresh('Deleted');
    });
  },

  'add-money'() { openMoney('deposit'); },
  'take-money'() { openMoney('withdraw'); },
  'add-goal'() { openForm('goal', 'New goal'); $('#goal-current').hidden = false; },
  'edit-goal'({ id }) { openForm('goal', 'Edit goal', state.goals.find(g => g.id === id)); $('#goal-current').hidden = true; },
  'delete-goal'(_, el) {
    const g = state.goals.find(x => x.id === el.closest('form').elements.id.value);
    closeForm();
    confirmBox(`Delete the goal “${g.name}”?`, g.current_amount ? `The ${money(g.current_amount)} saved will move to savings without a goal. If you're spending it, withdraw it from there.` : 'There is no money in it.', 'Delete', async () => {
      await api(`/api/goals/${enc(g.id)}`, 'DELETE');
      await refresh('Goal deleted');
    });
  },
  'delete-tx'({ id }) {
    confirmBox('Delete this transaction?', 'Savings and your account will go back to what they were before it.', 'Delete', async () => {
      await api(`/api/transactions/${enc(id)}`, 'DELETE');
      await refresh('Deleted');
    });
  },

  'add-debt'() { syncDebt(openForm('debt', 'New debt', { direction: 'receive', currency: 'PLN', on_account: true })); $('#debt-payments').innerHTML = ''; },
  'edit-debt'({ id }) {
    const d = debt(id);
    const toMe = isMe(d.creditor_name);
    const fromMe = isMe(d.debtor_name);
    syncDebt(openForm('debt', 'Edit debt', {
      ...d, direction: toMe ? 'receive' : fromMe ? 'pay' : 'others', person: toMe ? d.debtor_name : d.creditor_name, debtor: d.debtor_name, creditor: d.creditor_name
    }));
    $('#debt-payments').innerHTML = d.payments.length ? '<h3>Repaid so far</h3>' + d.payments.map(p =>
      `<div class="row"><span class="what">${esc(new Date(p.payment_date).toLocaleDateString('en-GB'))}</span><span class="sum">${money(p.amount, d.currency)}</span>${button('Undo', 'undo-payment', { id: p.id })}</div>`).join('') : '';
  },
  async 'undo-payment'({ id }) {
    await api(`/api/debts/payments/${id}`, 'DELETE');
    closeForm();
    await refresh('Repayment undone');
  },
  'delete-debt'(_, el) {
    const d = debt(el.closest('form').elements.id.value);
    closeForm();
    confirmBox(`Delete “${d.title}”?`, 'The debt and its repayments will also disappear from the account history. If it was paid back, use “Repaid” instead.', 'Delete', async () => {
      await api(`/api/debts/${d.id}`, 'DELETE');
      await refresh('Deleted');
    });
  },
  pay({ id }) {
    const d = debt(id);
    openForm('pay', '', { id, amount: d.remaining_amount });
    $('#pay-info').textContent = `${d.title}: ${money(d.remaining_amount, d.currency)} left`;
  },
  'toggle-settled'() { state.showSettled = !state.showSettled; render(); },
  async remind({ person }) {
    const list = state.debts.filter(d => d.status !== 'SETTLED' && [d.debtor_name, d.creditor_name].some(n => n.toLowerCase() === person));
    const due = Object.entries(debtTotals(list)).filter(([, v]) => v > 0).map(([cur, v]) => money(v, cur)).join(' and ');
    const titles = [...new Set(list.filter(d => isMe(d.creditor_name) && d.title !== 'Debt').map(d => d.title))].join(', ');
    await navigator.clipboard.writeText(`Hi! Just a reminder about the ${due}${titles ? ` (${titles})` : ''} you owe me. Thanks!`);
    toast('Message copied, ready to paste');
  },
  split() { syncSplit(openForm('split', '', { payer_name: 'Me', currency: 'PLN', include_payer: true, category: 'Food' })); },

  async backup() { download(`myBudget-backup-${dateKey()}.json`, JSON.stringify(await api('/api/backup'), null, 2), 'application/json'); },
  csv() {
    const cell = v => `"${String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
    const rows = state.bills.filter(b => b.frequency === 'once' && b.kind !== 'income').sort((a, b) => a.due_date.localeCompare(b.due_date))
      .map(b => [b.due_date, b.name, b.category, b.amount.toFixed(2).replace('.', ',')]);
    download(`expenses-${dateKey()}.csv`, '\ufeff' + [['Date', 'What for', 'Category', 'Amount'], ...rows].map(r => r.map(cell).join(';')).join('\r\n'), 'text/csv');
  },
  async logout() { await api('/api/auth/logout', 'POST', {}); await boot(); },
  async 'remove-password'(_, el) {
    await api('/api/auth/password', 'POST', { current_password: el.closest('form').elements.current_password.value, remove: true });
    state.auth = await api('/api/auth/status');
    showLock();
    openSettings();
    toast('Password turned off');
  }
};

// Each form returns the message shown after saving.
const forms = {
  async entry({ id, paused, autopay, ...v }) {
    const body = { ...v, autopay: autopay ? 1 : 0, active: paused ? 0 : 1 };
    let message = 'Saved';
    if (v.frequency === 'once') {
      body.paid_months = [v.due_date.slice(0, 7)];
      if (v.kind === 'expense') message = limitMessage(v, id && bill(id)) || message;
    }
    else if (!id && v.kind === 'expense' && !autopay) {
      const period = passedPeriod({ ...v, due_day: Number(v.due_day), due_month: Number(v.due_month) });
      if (period) {
        body.paid_months = [period];
        message = 'Saved. The due date has passed, so it is marked as paid.';
      }
    }
    await api(id ? `/api/bills/${enc(id)}` : '/api/bills', id ? 'PUT' : 'POST', body);
    return message;
  },
  async money({ goal, ...v }) {
    await api(goal ? `/api/goals/${enc(goal)}/contribute` : '/api/transactions', 'POST', v);
    return v.type === 'deposit' ? 'Added to savings' : 'Withdrawn';
  },
  async goal({ id, ...v }) {
    await api(id ? `/api/goals/${enc(id)}` : '/api/goals', id ? 'PUT' : 'POST', { ...v, current_amount: v.current_amount || 0, ...(id ? {} : { icon: '' }) });
    return 'Goal saved';
  },
  async debt(v) {
    const sides = v.direction === 'receive' ? [v.person, 'Me'] : v.direction === 'pay' ? ['Me', v.person] : [v.debtor, v.creditor];
    await api(v.id ? `/api/debts/${v.id}` : '/api/debts', v.id ? 'PUT' : 'POST', { debtor_name: sides[0], creditor_name: sides[1], amount: v.amount, currency: v.currency, title: v.title, on_account: v.on_account && v.currency === 'PLN' && v.direction !== 'others' ? 1 : 0 });
    return 'Debt saved';
  },
  async split(v) { await api('/api/debts/split', 'POST', { ...v, include_payer: Boolean(v.include_payer) }); return 'Bill split'; },
  async pay(v) { await api(`/api/debts/${v.id}/pay`, 'POST', { amount: v.amount }); return 'Saved. To undo it, click the name of the debt.'; },
  async account(v) { await api('/api/account', 'POST', v); return 'Balance saved'; },
  async plan(v) {
    await api('/api/settings', 'POST', { savings_goal: v.savings_goal || 0, living_budget: v.living_budget || 0 });
    return 'Plan saved';
  },
  async limits(v) {
    await api('/api/settings', 'POST', { category_limits: v });
    return 'Limits saved';
  },
  async password(v) {
    if (!v.new_password) throw new Error('Enter a new password.');
    await api('/api/auth/password', 'POST', v);
    state.auth = await api('/api/auth/status');
    showLock();
    return 'Password set';
  },
  async confirm() { closeForm(); await runConfirm(); }
};

document.addEventListener('click', async e => {
  if (e.target.matches('dialog')) {
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  try { await actions[el.dataset.action](el.dataset, el); } catch (err) { toast(err.message, true); }
});

document.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target;
  const save = forms[form.dataset.form];
  if (!save || form.dataset.busy) return;
  form.dataset.busy = '1';
  try {
    const message = await save(Object.fromEntries(new FormData(form)));
    if (message) { closeForm(); await refresh(message); }
  } catch (err) {
    toast(err.message, true);
  } finally {
    delete form.dataset.busy;
  }
});

document.addEventListener('input', e => {
  const form = e.target.form;
  const kind = form?.dataset.form;
  if (kind === 'entry') {
    syncEntry(form);
    const e2 = form.elements;
    if (e.target.name === 'name' && !e2.id.value) {
      // Known shop: suggest the category used last time.
      const same = state.bills.find(b => b.kind === 'expense' && b.name.toLowerCase() === e2.name.value.trim().toLowerCase());
      if (same) e2.category.value = same.category;
    }
    if (e.target.name === 'category' && !e2.id.value) e2.autopay.checked = e2.category.value === 'Subscriptions';
  } else if (kind === 'plan') syncPlan(form);
  else if (kind === 'limits') syncLimits(form);
  else if (kind === 'debt') syncDebt(form);
  else if (kind === 'split') syncSplit(form);
});

$('#theme').addEventListener('change', e => setTheme(e.target.value));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

$('#import').addEventListener('change', async e => {
  try {
    const res = await api('/api/backup/import', 'POST', JSON.parse(await e.target.files[0].text()));
    closeForm();
    await refresh(res.message);
  } catch (err) {
    toast(err instanceof SyntaxError ? 'This is not a myBudget backup file.' : err.message, true);
  }
  e.target.value = '';
});

$('#login-form').addEventListener('submit', async e => {
  const field = e.target.elements.password;
  const error = $('#login-error');
  error.hidden = true;
  try {
    await api('/api/auth/login', 'POST', { password: field.value });
    field.value = '';
    await boot();
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
  }
});

async function boot() {
  try {
    state.auth = await api('/api/auth/status');
    showLock();
    if (!state.auth.authenticated) return;
    $('#demo-info').hidden = !state.auth.isDemo;
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
}

applyTheme();
$$('[data-categories]').forEach(el => { el.innerHTML = options(CATEGORIES); });
$('#limit-fields').innerHTML = CATEGORIES.map(c => `<label>${esc(c)} <span class="unit"><input name="${esc(c)}" type="number" step="0.01" min="0" inputmode="decimal" placeholder="No limit"><i>zł</i></span></label>`).join('');
$$('[data-currencies]').forEach(el => { el.innerHTML = options(CURRENCIES); });
$('[data-months]').innerHTML = MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
boot();
