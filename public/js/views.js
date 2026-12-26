import {
  state, sum, plan, upcomingPayments, monthlyPayments, yearlyBills, yearlyPayment, expensesIn, yearlyPayments, monthlyIncomes, monthKey, shiftMonth,
  monthLabel, daysUntil, parseDate, freeSavings, totalSavings, savedIn, isGoalMoney, debtTotals, isMe
} from './state.js';
import { esc, money, row, button, block, bar, dueText, shortDate, days } from './ui.js';

const openBill = b => `data-action="edit-entry" data-id="${esc(b.id)}"`;
const main = (text, action) => `<button type="button" class="btn main" data-action="${action}">${text}</button>`;
const second = (text, action) => `<button type="button" class="btn" data-action="${action}">${text}</button>`;
const addButtons = second('+ Wpływ', 'add-income') + main('− Wydatek', 'add-expense');
const empty = (text, action = '') => `<div class="empty">${text}${action ? `<br>${action}` : ''}</div>`;

function paymentRow(p) {
  const late = daysUntil(p.date) < 0;
  return row({
    name: p.bill.name,
    open: openBill(p.bill),
    note: p.auto ? `${dueText(p.date)}, pobierze się samo` : dueText(p.date),
    bad: late,
    amount: money(p.amount),
    actions: (p.bill.account_number ? button('Kopiuj konto', 'copy-account', { id: p.bill.id }) : '') +
      (p.auto ? '' : button('Odhacz', 'toggle-paid', { id: p.bill.id, period: p.period }))
  });
}

function goalRow(g) {
  const missing = Math.max(0, g.target_amount - g.current_amount);
  let note = missing ? `Brakuje ${money(missing)}` : 'Uzbierane';
  if (missing && g.target_date) {
    const left = daysUntil(g.target_date);
    const date = parseDate(g.target_date);
    const now = new Date();
    const months = Math.max(1, (date.getFullYear() - now.getFullYear()) * 12 + date.getMonth() - now.getMonth());
    note += left < 0 ? `, termin minął ${shortDate(g.target_date)}` : `. Odkładaj ${money(Math.ceil(missing / months))} miesięcznie, żeby zdążyć do ${date.toLocaleDateString('pl-PL')}`;
  }
  return `<div class="goal"><div class="line"><button type="button" class="name" data-action="edit-goal" data-id="${esc(g.id)}">${esc(g.name)}</button>
      <span><strong>${money(g.current_amount)}</strong> <span class="dim">z ${money(g.target_amount)}</span></span></div>
    ${bar(g.current_amount / g.target_amount * 100)}
    <div class="foot dim">${note}</div></div>`;
}

function month() {
  const m = state.month;
  const now = monthKey();
  const p = plan(m);
  const today = new Date();
  const daysLeft = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate() + 1;
  const items = expensesIn(m);
  const prevKey = shiftMonth(m, -1);
  const prev = sum(expensesIn(prevKey));

  const balance = m === now ? state.account.balance : null;
  const unpaid = sum([...monthlyPayments(m), ...yearlyPayments(m)].filter(x => !x.paid));

  const notes = [];
  if (!p.living) notes.push('Uzupełnij pierwsze kroki, a policzę, ile możesz wydawać.');
  else {
    const daily = p.left >= 0 && m === now ? `${money(p.left / daysLeft)} dziennie, do końca miesiąca ${days(daysLeft)}.` : '';
    if (balance !== null) notes.push(p.left < 0 ? `Plan na życie przekroczony o ${money(-p.left)}.` : `Na życie zostało z tego ${money(p.left)}, czyli ${daily}`);
    else {
      if (daily) notes.push(`To ${daily}`);
      notes.push(`Wydane ${money(p.spent)} z ${money(p.living)}.`);
    }
  }
  if (balance !== null && unpaid) notes.push(`${balance < unpaid ? 'Nie wystarczy na stałe opłaty' : 'Do zapłacenia w tym miesiącu'}: ${money(unpaid)}.`);
  if (prev && balance === null) notes.push(`Cały ${monthLabel(prevKey)}: ${money(prev)}.`);

  const list = [...Map.groupBy(state.account.events.filter(e => e.date.startsWith(m)), e => e.date)].map(([date, group]) =>
    `<div class="subhead"><span>${shortDate(date)}</span></div>` + group.map(e => row({
      name: e.name,
      open: e.type === 'entry' ? `data-action="edit-entry" data-id="${esc(e.id)}"` : '',
      note: e.note + (e.on ? '' : ', zapłacone przez kogoś innego') + (daysUntil(date) > 0 ? ', jeszcze nie policzone' : ''),
      amount: e.amount > 0 ? `<span class="good">+${money(e.amount)}</span>` : money(e.amount)
    })).join('')).join('');

  const cats = [...Map.groupBy(items, x => x.bill.category)].map(([name, g]) => [name, sum(g)]).sort((a, b) => b[1] - a[1]);
  const chart = cats.map(([name, v]) => `<div class="cat"><div><span>${esc(name)}</span><span><strong>${money(v)}</strong> <span class="dim">${Math.round(v / p.spent * 100)}%</span></span></div>${bar(v / cats[0][1] * 100)}</div>`).join('');

  const line = (label, amount) => `<div><dt>${label}</dt><dd>${amount}</dd></div>`;
  const ledger = p.income
    ? `<div class="ledger"><dl>
        ${line('Wpływy', money(p.income))}
        ${line('Stałe opłaty', money(-p.fixed))}
        ${line('Na opłaty roczne', money(-p.reserve))}
        ${line('Oszczędności', money(-p.savings))}
        ${line('Na życie', money(-p.living))}
        <div class="total"><dt>${p.free < 0 ? 'Brakuje' : 'Zostaje bez planu'}</dt><dd class="${p.free < 0 ? 'bad' : ''}">${money(Math.abs(p.free))}</dd></div>
      </dl>${p.free < 0 ? '<p class="bad">Plan przekracza wpływy. Zmniejsz oszczędności albo kwotę na życie.</p>' : ''}</div>`
    : empty('Brak wpływów w tym miesiącu.');

  // Pierwsze kroki: znikają same, gdy wszystko jest uzupełnione.
  const steps = [
    [state.account.balance !== null, 'Stan konta', 'Ile masz teraz w banku', button('Ustaw', 'account')],
    [state.bills.some(b => b.kind === 'income' && b.frequency === 'monthly'), 'Wypłata', 'Ile wpływa co miesiąc', button('Dodaj', 'add-income', { freq: 'monthly' })],
    [state.bills.some(b => b.kind !== 'income' && b.frequency !== 'once'), 'Stałe opłaty', 'Czynsz, prąd, telefon, subskrypcje', button('Dodaj', 'add-expense', { freq: 'monthly' })],
    [p.living > 0, 'Plan', 'Ile odkładać i ile wydawać na życie', button('Ustaw', 'plan')]
  ].filter(([done]) => !done);
  const start = steps.map(([, name, note, action]) => row({ name, note, amount: '', actions: action })).join('');

  return {
    label: balance !== null ? 'Na koncie' : !p.living ? 'Wydane' : p.left < 0 ? 'Przekroczone wydatki na życie o' : m < now ? 'Zostało z pieniędzy na życie' : 'Zostało na życie',
    figure: money(balance !== null ? balance : p.living ? Math.abs(p.left) : p.spent),
    note: notes.join(' '),
    actions: addButtons,
    body: `<div class="cols">
      ${block('Historia konta', list || empty('Wpisuj wydatki na bieżąco, a zobaczysz, na co idą pieniądze i ile jeszcze możesz wydać.'),
        state.account.balance !== null ? '<button type="button" class="link" data-action="account">Popraw stan konta</button>' : '')}
      <div class="stack">
        ${start ? block('Na początek', start) : ''}
        ${chart ? block('Na co idą pieniądze', chart) : ''}
        ${p.living ? block('Plan miesiąca', ledger, '<button type="button" class="link" data-action="plan">Zmień</button>') : ''}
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

  const monthly = group('Do zapłaty', unpaid, unpaid.map(paymentRow).join('')) +
    group('Na początku następnego miesiąca', upcoming, upcoming.map(paymentRow).join('')) +
    group('Zapłacone', paid, paid.map(p => row({
      name: p.bill.name, open: openBill(p.bill), off: true, amount: money(p.amount),
      note: p.auto ? `${shortDate(p.date)}, pobrane automatycznie` : shortDate(p.date),
      actions: p.auto ? '' : button('Cofnij', 'toggle-paid', { id: p.bill.id, period: p.period })
    })).join('')) +
    group('Wstrzymane', paused, paused.map(b => row({ name: b.name, open: openBill(b), off: true, amount: money(b.amount) })).join(''));

  const incomes = monthlyIncomes(state.month);
  const incomeRows = incomes.map(p => row({ name: p.bill.name, open: openBill(p.bill), note: `${p.bill.due_day}. dnia miesiąca`, amount: `<span class="good">+${money(p.amount)}</span>` })).join('');

  const year = state.month.slice(0, 4);
  const yearly = yearlyBills();
  const activeYearly = yearly.filter(b => b.active !== 0);
  const yearlyList = yearly.map(b => {
    const p = yearlyPayment(b, year);
    return row({
      name: b.name, open: openBill(b), off: p.paid || b.active === 0, amount: money(b.amount),
      note: `${b.due_day} ${parseDate(p.date).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' }).split(' ')[1]}${b.active === 0 ? ', wstrzymane' : p.paid ? ', zapłacone' : p.auto ? ', pobierze się samo' : ''}`,
      actions: p.auto || b.active === 0 ? '' : button(p.paid ? 'Cofnij' : 'Odhacz', 'toggle-paid', { id: b.id, period: p.period })
    });
  }).join('');

  return {
    label: 'Opłaty do zapłacenia', figure: money(sum(unpaid)),
    note: items.length ? `Zapłacone ${money(sum(paid))} z ${money(sum(items))}.` : '',
    actions: addButtons,
    body: `<div class="cols">
      <div class="stack">${incomeRows ? block('Wpływy co miesiąc', incomeRows) : ''}
      ${block('Opłaty co miesiąc', monthly || empty('Dodaj czynsz, prąd czy telefon: „− Wydatek”, a potem „Co miesiąc”.'))}</div>
      <section class="block"><header><h2>Opłaty raz w roku (${year})</h2></header>
        ${activeYearly.length ? `<p class="dim" style="margin-bottom:10px">Razem ${money(sum(activeYearly))}. Jedna dwunasta tej kwoty jest co miesiąc uwzględniona w planie.</p>` : ''}
        <div class="sheet">${yearlyList || empty('Ubezpieczenie, przegląd, podatek: „− Wydatek”, a potem „Raz w roku”. Koszt rozłoży się na cały rok.')}</div></section>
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
    const fallback = t.type === 'deposit' ? 'Odłożone' : 'Wyjęte';
    return row({
      name: t.note || fallback,
      note: `${new Date(t.timestamp).toLocaleDateString('pl-PL')}${goal && goal !== t.note ? `, ${goal}` : ''}${isGoalMoney(t) ? '' : ', bez celu'}`,
      amount: `<span class="${t.type === 'deposit' ? 'good' : ''}">${t.type === 'deposit' ? '+' : '−'}${money(t.amount)}</span>`,
      actions: button('Usuń', 'delete-tx', { id: t.id }, 'danger')
    });
  }).join('');
  return {
    label: 'Masz odłożone', figure: money(totalSavings()),
    note: target ? `W tym miesiącu: ${money(saved)} z planowanych ${money(target)}.` : `W tym miesiącu: ${money(saved)}.`,
    actions: second('Wyjmij', 'take-money') + main('Odłóż', 'add-money'),
    body: `<div class="cols">
      ${block('Cele', state.goals.map(goalRow).join('') + row({ name: 'Bez celu', note: 'Pieniądze na czarną godzinę', amount: money(free) }), '<button type="button" class="link" data-action="add-goal">Dodaj cel</button>')}
      ${block('Historia', history || empty('Tu pojawią się wpłaty i wypłaty.'))}</div>`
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
    const words = net.map(([cur, v]) => (v > 0 ? `wisi mi ${money(v, cur)}` : `wiszę ${money(-v, cur)}`)).join(', ');
    const remind = !state.showSettled && net.some(([, v]) => v > 0) ? button('Kopiuj przypomnienie', 'remind', { person: key }) : '';
    return `<section class="block"><header><h2>${key ? esc(nameOf(key)) : 'Między innymi osobami'}</h2>${remind}</header><div class="sheet">
      ${key && words && list.length > 1 ? `<div class="subhead"><span>Razem</span><span>${words}</span></div>` : ''}
      ${list.map(d => {
        const settled = d.status === 'SETTLED';
        const who = !key ? `${d.debtor_name} → ${d.creditor_name}` : isMe(d.creditor_name) ? 'Wisi mi' : 'Ja wiszę';
        return row({
          name: d.title, open: `data-action="edit-debt" data-id="${d.id}"`, off: settled,
          note: [settled && key ? '' : who, new Date(`${d.created_at.replace(' ', 'T')}Z`).toLocaleDateString('pl-PL'),
            d.status === 'PARTIALLY_PAID' ? `z ${money(d.amount, d.currency)}` : ''].filter(Boolean).join(', '),
          amount: money(settled ? d.amount : d.remaining_amount, d.currency),
          actions: settled ? '' : button('Oddane', 'pay', { id: d.id })
        });
      }).join('')}</div></section>`;
  }).join('');

  const oneSided = all.length && all.every(([, v]) => v < 0);
  return {
    label: oneSided ? 'Musisz oddać' : 'Znajomi mają Ci oddać',
    figure: all.length ? all.map(([cur, v]) => money(oneSided ? -v : v, cur)).join(', ') : money(0),
    note: mine.length ? 'Długi w obie strony są od siebie odjęte.' : 'Nikt nikomu nic nie wisi.',
    actions: second('Podziel rachunek', 'split') + main('Dodaj dług', 'add-debt'),
    body: `<div class="stack">${html || `<div class="sheet">${empty(state.showSettled ? 'Nie ma jeszcze oddanych długów.' : 'Brak otwartych długów.')}</div>`}
      <div><button type="button" class="link" data-action="toggle-settled">${state.showSettled ? 'Wróć do otwartych' : 'Pokaż oddane'}</button></div></div>`
  };
}

export const views = { month, bills, savings, debts };
export const TABS_WITH_MONTH = ['month', 'bills'];
