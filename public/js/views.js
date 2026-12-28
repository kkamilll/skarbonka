import {
  state, sum, plan, upcomingPayments, monthlyPayments, yearlyBills, yearlyPayment, expensesIn, yearlyPayments, monthlyIncomes, monthKey, shiftMonth,
  monthLabel, daysUntil, parseDate, freeSavings, totalSavings, savedIn, isGoalMoney, debtTotals, isMe, categorySpending
} from './state.js';
import { esc, money, row, icon, button, block, bar, dueText, shortDate, days } from './ui.js';

const openBill = b => `data-action="edit-entry" data-id="${esc(b.id)}"`;
const main = (text, action) => `<button type="button" class="btn main" data-action="${action}">${text}</button>`;
const second = (text, action) => `<button type="button" class="btn" data-action="${action}">${text}</button>`;
const addButtons = second('+ Income', 'add-income') + main('− Expense', 'add-expense');
const empty = (text, action = '') => `<div class="empty">${text}${action ? `<br>${action}` : ''}</div>`;

function paymentRow(p) {
  const late = daysUntil(p.date) < 0;
  return row({
    name: p.bill.name,
    open: openBill(p.bill),
    note: p.auto ? `${dueText(p.date)}, paid automatically` : dueText(p.date),
    bad: late,
    amount: money(p.amount),
    actions: (p.bill.account_number ? button('Copy account no.', 'copy-account', { id: p.bill.id }) : '') +
      (p.auto ? '' : button('Mark paid', 'toggle-paid', { id: p.bill.id, period: p.period }))
  });
}

function goalRow(g) {
  const missing = Math.max(0, g.target_amount - g.current_amount);
  let note = missing ? `${money(missing)} to go` : 'Goal reached';
  if (missing && g.target_date) {
    const left = daysUntil(g.target_date);
    const date = parseDate(g.target_date);
    const now = new Date();
    const months = Math.max(1, (date.getFullYear() - now.getFullYear()) * 12 + date.getMonth() - now.getMonth());
    note += left < 0 ? `, target date was ${shortDate(g.target_date)}` : `. Save ${money(Math.ceil(missing / months))} a month to get there by ${date.toLocaleDateString('en-GB')}`;
  }
  return `<div class="goal"><div class="line"><button type="button" class="name" data-action="edit-goal" data-id="${esc(g.id)}">${esc(g.name)}</button>
      <span><strong>${money(g.current_amount)}</strong> <span class="dim">of ${money(g.target_amount)}</span></span></div>
    ${bar(g.current_amount / g.target_amount * 100)}
    <div class="foot dim">${note}</div></div>`;
}

function month() {
  const m = state.month;
  const now = monthKey();
  const p = plan(m);
  const today = new Date();
  const daysLeft = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate() + 1;
  const prevKey = shiftMonth(m, -1);
  const prev = sum(expensesIn(prevKey));

  const balance = m === now ? state.account.balance : null;
  const unpaid = sum([...monthlyPayments(m), ...yearlyPayments(m)].filter(x => !x.paid));

  const notes = [];
  if (!p.living) notes.push('Complete the first steps to see how much you can spend.');
  else {
    const daily = p.left >= 0 && m === now ? `${money(p.left / daysLeft)} a day with ${days(daysLeft)} left this month.` : '';
    if (balance !== null) notes.push(p.left < 0 ? `You're ${money(-p.left)} over your everyday spending plan.` : `${money(p.left)} of it is left for everyday spending, or ${daily}`);
    else {
      if (daily) notes.push(`That's ${daily}`);
    }
  }
  if (balance !== null && unpaid) notes.push(`${balance < unpaid ? 'Not enough for recurring bills' : 'Still to pay this month'}: ${money(unpaid)}.`);
  if (prev && balance === null) notes.push(`${monthLabel(prevKey)} total: ${money(prev)}.`);

  const list = [...Map.groupBy(state.account.events.filter(e => e.date.startsWith(m)), e => e.date)].map(([date, group]) =>
    `<div class="subhead"><span>${shortDate(date)}</span></div>` + group.map(e => row({
      image: icon(e.type !== 'entry' ? e.type : e.amount > 0 ? 'income' : e.note),
      name: e.name,
      open: e.type === 'entry' ? `data-action="edit-entry" data-id="${esc(e.id)}"` : '',
      note: e.note + (e.on ? '' : ', paid by someone else') + (daysUntil(date) > 0 ? ', not counted yet' : ''),
      amount: e.amount > 0 ? `<span class="good">+${money(e.amount)}</span>` : money(e.amount)
    })).join('')).join('');

  const cats = categorySpending(m);
  const limited = cats.filter(c => c.limit);
  const others = cats.filter(c => !c.limit);
  const catRow = c => {
    const over = c.limit > 0 && c.left < 0;
    const side = c.limit ? `of ${money(c.limit)}` : `${Math.round(c.amount / p.spent * 100)}%`;
    const note = !c.limit ? '' : over ? `${money(-c.left)} over the limit` : c.left ? `${money(c.left)} left` : 'Limit used up';
    return `<div class="cat">${icon(c.name)}<div><div class="line"><span>${esc(c.name)}</span><span><strong>${money(c.amount)}</strong> <span class="dim">${side}</span></span></div>
      ${bar(c.amount / (c.limit || p.spent) * 100, over)}${note ? `<small class="${over ? 'bad' : 'dim'}">${note}</small>` : ''}</div></div>`;
  };
  const chart = limited.map(catRow).join('') +
    (limited.length && others.length ? '<div class="subhead split"><span>No limit</span></div>' : '') + others.map(catRow).join('');

  const line = (label, amount) => `<div><dt>${label}</dt><dd>${amount}</dd></div>`;
  const ledger = p.income
    ? `<div class="ledger"><dl>
        ${line('Income', money(p.income))}
        ${line('Recurring bills', money(-p.fixed))}
        ${line('Set aside for yearly bills', money(-p.reserve))}
        ${line('Savings', money(-p.savings))}
        ${line('Everyday spending', money(-p.living))}
        <div class="total"><dt>${p.free < 0 ? 'Short by' : 'Left unplanned'}</dt><dd class="${p.free < 0 ? 'bad' : ''}">${money(Math.abs(p.free))}</dd></div>
      </dl>${p.free < 0 ? '<p class="bad">The plan is higher than your income. Lower your savings or everyday spending.</p>' : ''}</div>`
    : empty('No income this month.');

  // First steps: they disappear once everything is filled in.
  const steps = [
    [state.account.balance !== null, 'Account balance', 'How much you have in the bank now', button('Set', 'account')],
    [state.bills.some(b => b.kind === 'income' && b.frequency === 'monthly'), 'Salary', 'How much comes in each month', button('Add', 'add-income', { freq: 'monthly' })],
    [state.bills.some(b => b.kind !== 'income' && b.frequency !== 'once'), 'Recurring bills', 'Rent, electricity, phone, subscriptions', button('Add', 'add-expense', { freq: 'monthly' })],
    [p.living > 0, 'Plan', 'How much to save and how much to spend', button('Set', 'plan')]
  ].filter(([done]) => !done);
  const start = steps.map(([, name, note, action]) => row({ name, note, amount: '', actions: action })).join('');

  return {
    label: balance !== null ? 'In your account' : !p.living ? 'Spent' : p.left < 0 ? 'Over your everyday spending plan by' : m < now ? 'Left over from everyday spending' : 'Left for everyday spending',
    figure: money(balance !== null ? balance : p.living ? Math.abs(p.left) : p.spent),
    note: notes.join(' '),
    meter: p.living ? { pct: p.spent / p.living * 100, text: `Everyday spending: ${money(p.spent)} of ${money(p.living)}` } : null,
    actions: addButtons,
    body: `<div class="cols">
      ${block('Account history', list || empty('Add expenses as you go to see where your money goes and how much you can still spend.'),
        state.account.balance !== null ? '<button type="button" class="link" data-action="account">Correct balance</button>' : '')}
      <div class="stack">
        ${start ? block('Getting started', start) : ''}
        ${chart || p.living ? block('Where your money goes', chart || empty('No expenses this month.'), `<button type="button" class="link" data-action="limits">${limited.length ? 'Edit limits' : 'Set limits'}</button>`) : ''}
        ${p.living ? block('Monthly plan', ledger, '<button type="button" class="link" data-action="plan">Edit</button>') : ''}
      </div></div>`
  };
}

function bills() {
  const items = monthlyPayments(state.month);
  const unpaid = items.filter(p => !p.paid);
  const paid = items.filter(p => p.paid);
  const upcoming = state.month === monthKey() ? upcomingPayments() : [];
  const paused = state.bills.filter(b => b.frequency === 'monthly' && b.active === 0);
  const group = (title, list, html) => (list.length ? `<div class="subhead"><span>${title}</span><span>${money(sum(list))}</span></div>${html}` : '');

  const monthly = group('To pay', unpaid, unpaid.map(paymentRow).join('')) +
    group('Early next month', upcoming, upcoming.map(paymentRow).join('')) +
    group('Paid', paid, paid.map(p => row({
      name: p.bill.name, open: openBill(p.bill), off: true, amount: money(p.amount),
      note: p.auto ? `${shortDate(p.date)}, paid automatically` : shortDate(p.date),
      actions: p.auto ? '' : button('Undo', 'toggle-paid', { id: p.bill.id, period: p.period })
    })).join('')) +
    group('Paused', paused, paused.map(b => row({ name: b.name, open: openBill(b), off: true, amount: money(b.amount) })).join(''));

  const incomes = monthlyIncomes(state.month);
  const incomeRows = incomes.map(p => row({ name: p.bill.name, open: openBill(p.bill), note: `Day ${p.bill.due_day} of the month`, amount: `<span class="good">+${money(p.amount)}</span>` })).join('');

  const year = state.month.slice(0, 4);
  const yearly = yearlyBills();
  const activeYearly = yearly.filter(b => b.active !== 0);
  const yearlyList = yearly.map(b => {
    const p = yearlyPayment(b, year);
    return row({
      name: b.name, open: openBill(b), off: p.paid || b.active === 0, amount: money(b.amount),
      note: `${b.due_day} ${parseDate(p.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }).split(' ')[1]}${b.active === 0 ? ', paused' : p.paid ? ', paid' : p.auto ? ', paid automatically' : ''}`,
      actions: p.auto || b.active === 0 ? '' : button(p.paid ? 'Undo' : 'Mark paid', 'toggle-paid', { id: b.id, period: p.period })
    });
  }).join('');

  return {
    label: 'Bills to pay', figure: money(sum(unpaid)),
    note: items.length ? `Paid ${money(sum(paid))} of ${money(sum(items))}.` : '',
    actions: addButtons,
    body: `<div class="cols">
      <div class="stack">${incomeRows ? block('Monthly income', incomeRows) : ''}
      ${block('Monthly bills', monthly || empty('Add rent, electricity or phone: “− Expense”, then “Monthly”.'))}</div>
      <section class="block"><header><h2>Yearly bills (${year})</h2></header>
        ${activeYearly.length ? `<p class="dim" style="margin-bottom:10px">${money(sum(activeYearly))} in total. One twelfth of it is included in the plan every month.</p>` : ''}
        <div class="sheet">${yearlyList || empty('Insurance, car service, tax: “− Expense”, then “Yearly”. The cost is spread over the whole year.')}</div></section>
    </div>`
  };
}

function savings() {
  const free = freeSavings();
  const saved = savedIn(monthKey());
  const target = state.settings.savings_goal;
  const names = new Map(state.goals.map(g => [g.id, g.name]));
  const history = state.transactions.slice(0, 50).map(t => {
    const goal = names.get(t.goal_id);
    const fallback = t.type === 'deposit' ? 'Saved' : 'Withdrawn';
    return row({
      name: t.note || fallback,
      note: `${new Date(t.timestamp).toLocaleDateString('en-GB')}${goal && goal !== t.note ? `, ${goal}` : ''}${isGoalMoney(t) ? '' : ', no goal'}`,
      amount: `<span class="${t.type === 'deposit' ? 'good' : ''}">${t.type === 'deposit' ? '+' : '−'}${money(t.amount)}</span>`,
      actions: button('Delete', 'delete-tx', { id: t.id }, 'danger')
    });
  }).join('');
  return {
    label: 'Your savings', figure: money(totalSavings()),
    note: target ? `This month: ${money(saved)} of the planned ${money(target)}.` : `This month: ${money(saved)}.`,
    actions: second('Withdraw', 'take-money') + main('Add savings', 'add-money'),
    body: `<div class="cols">
      ${block('Goals', state.goals.map(goalRow).join('') + row({ name: 'No goal', note: 'Rainy day money', amount: money(free) }), '<button type="button" class="link" data-action="add-goal">Add goal</button>')}
      ${block('History', history || empty('Deposits and withdrawals will show up here.'))}</div>`
  };
}

function debts() {
  const shown = state.debts.filter(d => (d.status === 'SETTLED') === state.showSettled);
  const groups = Map.groupBy(shown, d => (isMe(d.creditor_name) ? d.debtor_name : isMe(d.debtor_name) ? d.creditor_name : '').toLowerCase());
  const nameOf = key => state.people.find(p => p.toLowerCase() === key) || key;
  const all = Object.entries(debtTotals(state.debts)).filter(([, v]) => v);
  const mine = state.debts.filter(d => d.status !== 'SETTLED');

  const html = [...groups].map(([key, list]) => {
    const net = Object.entries(debtTotals(list)).filter(([, v]) => v);
    const words = net.map(([cur, v]) => (v > 0 ? `owes me ${money(v, cur)}` : `I owe ${money(-v, cur)}`)).join(', ');
    const remind = !state.showSettled && net.some(([, v]) => v > 0) ? button('Copy reminder', 'remind', { person: key }) : '';
    return `<section class="block"><header><h2>${key ? esc(nameOf(key)) : 'Between other people'}</h2>${remind}</header><div class="sheet">
      ${key && words && list.length > 1 ? `<div class="subhead"><span>Total</span><span>${words}</span></div>` : ''}
      ${list.map(d => {
        const settled = d.status === 'SETTLED';
        const who = !key ? `${d.debtor_name} → ${d.creditor_name}` : isMe(d.creditor_name) ? 'Owes me' : 'I owe';
        return row({
          name: d.title, open: `data-action="edit-debt" data-id="${d.id}"`, off: settled,
          note: [settled && key ? '' : who, new Date(`${d.created_at.replace(' ', 'T')}Z`).toLocaleDateString('en-GB'),
            d.status === 'PARTIALLY_PAID' ? `of ${money(d.amount, d.currency)}` : ''].filter(Boolean).join(', '),
          amount: money(settled ? d.amount : d.remaining_amount, d.currency),
          actions: settled ? '' : button('Repaid', 'pay', { id: d.id })
        });
      }).join('')}</div></section>`;
  }).join('');

  const oneSided = all.length && all.every(([, v]) => v < 0);
  return {
    label: oneSided ? 'You owe' : 'Friends owe you',
    figure: all.length ? all.map(([cur, v]) => money(oneSided ? -v : v, cur)).join(', ') : money(0),
    note: mine.length ? 'Debts in both directions are offset against each other.' : 'Nobody owes anybody anything.',
    actions: second('Split a bill', 'split') + main('Add debt', 'add-debt'),
    body: `<div class="stack">${html || `<div class="sheet">${empty(state.showSettled ? 'No repaid debts yet.' : 'No open debts.')}</div>`}
      <div><button type="button" class="link" data-action="toggle-settled">${state.showSettled ? 'Back to open debts' : 'Show repaid'}</button></div></div>`
  };
}

export const views = { month, bills, savings, debts };
export const TABS_WITH_MONTH = ['month', 'bills'];
