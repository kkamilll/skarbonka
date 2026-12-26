// Przykładowe dane dla adresu z ?demo. Znikają po odświeżeniu strony.
export async function addDemoData(call) {
  const now = new Date();
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysAgo = n => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  const day = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).getDate();
  const post = (path, body) => call('POST', path, body);

  await post('/api/settings', { savings_goal: 600, living_budget: 1800 });
  const fixed = [['Czynsz', 1450, 'Dom i rachunki', 2], ['Prąd', 160, 'Dom i rachunki', 6], ['Telefon', 45, 'Internet i telefon', -3], ['Netflix', 49, 'Subskrypcje', -5, 1]];
  for (const [name, amount, category, offset, autopay = 0] of fixed) {
    const month = iso(now).slice(0, 7);
    await post('/api/bills', { name, amount, category, frequency: 'monthly', due_day: day(offset), autopay, paid_months: offset < 0 && !autopay ? [month] : [] });
  }
  await post('/api/bills', { kind: 'income', name: 'Wypłata', amount: 5200, frequency: 'monthly', due_day: 10 });
  await post('/api/bills', { name: 'Ubezpieczenie auta', amount: 1200, category: 'Auto', frequency: 'yearly', due_day: 15, due_month: ((now.getMonth() + 3) % 12) + 1 });

  const expenses = [['Buty', 219, 'Ubrania', 6], ['Lidl', 142.35, 'Jedzenie', 5], ['Orlen', 210, 'Auto', 4], ['Apteka', 38.5, 'Zdrowie', 3], ['Kino', 64, 'Rozrywka', 2], ['Biedronka', 96.8, 'Jedzenie', 1]];
  for (const [name, amount, category, ago] of expenses) {
    await post('/api/bills', { name, amount, category, frequency: 'once', due_date: daysAgo(ago) });
  }
  await post('/api/goals', { name: 'Wakacje', target_amount: 4000, current_amount: 1300, target_date: iso(new Date(now.getFullYear(), now.getMonth() + 7, 1)) });
  await post('/api/transactions', { type: 'deposit', amount: 900 });
  // Stan konta musi być późniejszy niż wpłata wyżej, inaczej policzyłaby się drugi raz.
  await new Promise(resolve => setTimeout(resolve, 20));
  await post('/api/account', { balance: 4312.4 });
  await post('/api/bills', { name: 'Piekarnia', amount: 18.6, category: 'Jedzenie', frequency: 'once', due_date: iso(now) });
  await post('/api/debts/split', { payer_name: 'Ja', total_amount: 120, title: 'Pizza', people: 'Ola, Marek', include_payer: true, category: 'Jedzenie' });
}
