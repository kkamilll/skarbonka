// Sample data for the ?demo address. It disappears when the page is reloaded.
export async function addDemoData(call) {
  const now = new Date();
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysAgo = n => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  const day = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).getDate();
  const post = (path, body) => call('POST', path, body);

  await post('/api/settings', { savings_goal: 600, living_budget: 1800, category_limits: { Food: 700, Car: 300, Clothes: 200 } });
  const fixed = [['Rent', 1450, 'Home and bills', 2], ['Electricity', 160, 'Home and bills', 6], ['Phone', 45, 'Internet and phone', -3], ['Netflix', 49, 'Subscriptions', -5, 1]];
  for (const [name, amount, category, offset, autopay = 0] of fixed) {
    const month = iso(now).slice(0, 7);
    await post('/api/bills', { name, amount, category, frequency: 'monthly', due_day: day(offset), autopay, paid_months: offset < 0 && !autopay ? [month] : [] });
  }
  await post('/api/bills', { kind: 'income', name: 'Salary', amount: 5200, frequency: 'monthly', due_day: 10 });
  await post('/api/bills', { name: 'Car insurance', amount: 1200, category: 'Car', frequency: 'yearly', due_day: 15, due_month: ((now.getMonth() + 3) % 12) + 1 });

  const expenses = [['Shoes', 219, 'Clothes', 6], ['Lidl', 142.35, 'Food', 5], ['Fuel', 210, 'Car', 4], ['Pharmacy', 38.5, 'Health', 3], ['Cinema', 64, 'Entertainment', 2], ['Groceries', 96.8, 'Food', 1]];
  for (const [name, amount, category, ago] of expenses) {
    await post('/api/bills', { name, amount, category, frequency: 'once', due_date: daysAgo(ago) });
  }
  await post('/api/goals', { name: 'Holiday', target_amount: 4000, current_amount: 1300, target_date: iso(new Date(now.getFullYear(), now.getMonth() + 7, 1)) });
  await post('/api/transactions', { type: 'deposit', amount: 900 });
  // The balance has to be set after the deposit above, otherwise it would be counted twice.
  await new Promise(resolve => setTimeout(resolve, 20));
  await post('/api/account', { balance: 4312.4 });
  await post('/api/bills', { name: 'Bakery', amount: 18.6, category: 'Food', frequency: 'once', due_date: iso(now) });
  await post('/api/debts/split', { payer_name: 'Me', total_amount: 120, title: 'Pizza', people: 'Alice, Ben', include_payer: true, category: 'Food' });
}
