export const CATEGORIES = ['Food', 'Shopping', 'Home and bills', 'Internet and phone', 'Subscriptions', 'Car', 'Health', 'Clothes', 'Entertainment', 'Loans and insurance', 'Other'];
export const CURRENCIES = ['PLN', 'EUR', 'USD', 'GBP', 'CHF', 'CZK', 'NOK'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = n => String(n).padStart(2, '0');
export const monthKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export const dateKey = (d = new Date()) => `${monthKey(d)}-${pad(d.getDate())}`;
export const shiftMonth = (key, by) => {
  const [y, m] = key.split('-').map(Number);
  return monthKey(new Date(y, m - 1 + by, 1));
};
export const parseDate = key => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d || 1);
};
export const monthLabel = key => `${MONTHS[parseDate(key).getMonth()]} ${key.slice(0, 4)}`;
export const daysUntil = key => Math.round((parseDate(key) - parseDate(dateKey())) / 86400000);
export const sum = (items, pick = x => x.amount) => Math.round(items.reduce((s, x) => s + Number(pick(x)), 0) * 100) / 100;
export const isMe = name => ['ja', 'me'].includes(String(name || '').toLowerCase());

export const state = {
  tab: 'month',
  month: monthKey(),
  auth: {},
  bills: [], transactions: [], goals: [], debts: [], people: [],
  account: { balance: null, events: [] },
  settings: { living_budget: 0, savings_goal: 0, category_limits: {} },
  showSettled: false
};

function paidPeriods(bill) {
  try { return JSON.parse(bill.paid_months || '[]'); } catch { return []; }
}

// One payment = a bill in a specific period, with its due date and whether it is settled.
function toPayment(bill, month) {
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const date = bill.frequency === 'once' ? bill.due_date : `${month}-${pad(Math.min(bill.due_day, lastDay))}`;
  const period = bill.frequency === 'yearly' ? String(y) : month;
  const auto = Boolean(bill.autopay);
  return { bill, date, period, auto, amount: bill.amount, paid: paidPeriods(bill).includes(period) || (auto && daysUntil(date) <= 0) };
}

const byDate = (a, b) => a.date.localeCompare(b.date);
const isIncome = b => b.kind === 'income';
const active = b => b.active !== 0;
// A bill is hidden in months before it was added, unless it was paid then.
const existedIn = (b, month) => monthKey(new Date(b.created_at)) <= month || paidPeriods(b).includes(month);

export const monthlyPayments = month => state.bills
  .filter(b => b.frequency === 'monthly' && !isIncome(b) && active(b) && existedIn(b, month)).map(b => toPayment(b, month)).sort(byDate);
export const yearlyBills = () => state.bills
  .filter(b => b.frequency === 'yearly').sort((a, b) => a.due_month - b.due_month || a.due_day - b.due_day);
export const yearlyPayments = month => yearlyBills()
  .filter(b => active(b) && b.due_month === Number(month.slice(5)) && existedIn(b, month)).map(b => toPayment(b, month));
export const yearlyPayment = (bill, year) => toPayment(bill, `${year}-${pad(bill.due_month)}`);
export const expensesIn = month => state.bills
  .filter(b => b.frequency === 'once' && !isIncome(b) && b.due_date.startsWith(month)).map(b => toPayment(b, month));
export const monthlyIncomes = month => state.bills
  .filter(b => isIncome(b) && b.frequency === 'monthly' && existedIn(b, month)).map(b => toPayment(b, month)).sort(byDate);
export const extraIncomes = month => state.bills
  .filter(b => isIncome(b) && b.frequency === 'once' && b.due_date.startsWith(month)).map(b => toPayment(b, month));
// Was the due date already past when the entry was added? Then treat it as settled.
export function passedPeriod(bill) {
  const month = bill.frequency === 'yearly' ? `${new Date().getFullYear()}-${pad(bill.due_month)}` : monthKey();
  const p = toPayment(bill, month);
  return daysUntil(p.date) < 0 ? p.period : null;
}

// Bills due in the first days of next month, so they don't come as a surprise.
export const upcomingPayments = () => monthlyPayments(shiftMonth(monthKey(), 1)).filter(p => !p.paid && daysUntil(p.date) <= 14);

// How many payments are overdue or due within 3 days.
export const urgentCount = () => [...monthlyPayments(monthKey()), ...yearlyPayments(monthKey()), ...upcomingPayments()]
  .filter(p => !p.paid && !p.auto && daysUntil(p.date) <= 3).length;

export function plan(month) {
  const income = sum([...monthlyIncomes(month), ...extraIncomes(month)]);
  const { living_budget: living, savings_goal: savings } = state.settings;
  const fixed = sum(monthlyPayments(month));
  const reserve = Math.round(sum(yearlyBills().filter(active)) / 12 * 100) / 100;
  const spent = sum(expensesIn(month));
  return { income, living, savings, fixed, reserve, spent, left: living - spent, free: income - fixed - reserve - savings - living };
}

// Spending per category with its limit. Categories with a limit come first, the fullest on top.
export function categorySpending(month) {
  const limits = state.settings.category_limits || {};
  const spent = Map.groupBy(expensesIn(month), p => p.bill.category);
  return [...new Set([...Object.keys(limits), ...spent.keys()])]
    .map(name => {
      const amount = sum(spent.get(name) || []);
      const limit = limits[name] || 0;
      return { name, amount, limit, left: Math.round((limit - amount) * 100) / 100 };
    })
    .sort((a, b) => Boolean(b.limit) - Boolean(a.limit) || (a.limit ? b.amount / b.limit - a.amount / a.limit : b.amount - a.amount));
}

export const isGoalMoney = t => Boolean(t.goal_id) || t.category === 'Goal';
const signed = t => (t.type === 'deposit' ? t.amount : -t.amount);
export const freeSavings = () => sum(state.transactions.filter(t => !isGoalMoney(t)), signed);
export const totalSavings = () => freeSavings() + sum(state.goals, g => g.current_amount);
export const savedIn = month => sum(
  state.transactions.filter(t => t.category !== 'Transfer' && monthKey(new Date(t.timestamp)) === month), signed);

// Balance from my point of view, separately for each currency: { PLN: 50, EUR: -10 }
export function debtTotals(debts) {
  const out = {};
  for (const d of debts) {
    if (d.status === 'SETTLED' || (!isMe(d.creditor_name) && !isMe(d.debtor_name))) continue;
    out[d.currency] = Math.round(((out[d.currency] || 0) + (isMe(d.creditor_name) ? 1 : -1) * d.remaining_amount) * 100) / 100;
  }
  return out;
}
