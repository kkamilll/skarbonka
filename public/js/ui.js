import { parseDate, daysUntil } from './state.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function money(amount, currency = 'PLN') {
  const text = Math.abs(Number(amount) || 0).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
  return `${amount < -0.004 ? '−' : ''}${text}\u00a0${currency === 'PLN' ? 'zł' : currency}`;
}

export const esc = str => String(str ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export function plural(n, one, few, many) {
  if (n === 1) return `${n} ${one}`;
  const d = n % 10;
  return `${n} ${d >= 2 && d <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? few : many}`;
}

export const days = n => plural(n, 'dzień', 'dni', 'dni');
export const shortDate = key => parseDate(key).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' });

export function dueText(key) {
  const d = daysUntil(key);
  if (d < 0) return `${shortDate(key)}, ${days(-d)} po terminie`;
  return `${shortDate(key)}, ${d === 0 ? 'dzisiaj' : d === 1 ? 'jutro' : `za ${days(d)}`}`;
}

export function toast(text, error = false) {
  const el = document.createElement('p');
  el.textContent = text;
  if (error) el.className = 'error';
  const box = $('#toasts');
  // Okno <dialog> leży nad całą stroną, więc komunikat musi być w środku.
  ($('dialog[open]') || document.body).append(box);
  box.replaceChildren(el);
  setTimeout(() => el.remove(), 3500);
}

export function row({ name, open, note = '', bad = false, amount, actions = '', off = false }) {
  const title = open ? `<button type="button" class="name" ${open}>${esc(name)}</button>` : `<span class="name">${esc(name)}</span>`;
  return `<div class="row ${off ? 'off' : ''}"><div class="what">${title}${note ? `<small class="${bad ? 'bad' : ''}">${esc(note)}</small>` : ''}</div>
    <span class="sum">${amount}</span>${actions ? `<div class="do">${actions}</div>` : ''}</div>`;
}

export const button = (text, action, data = {}, cls = '') =>
  `<button type="button" class="btn small ${cls}" data-action="${action}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${text}</button>`;

export const block = (title, body, side = '') =>
  `<section class="block"><header><h2>${title}</h2>${side}</header><div class="sheet">${body}</div></section>`;

export const bar = pct => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;

// Otwiera okno z formularzem i wpisuje wartości po nazwach pól.
export function openForm(id, title, values = {}) {
  const dialog = $(`#d-${id}`);
  const form = $('form', dialog);
  form.reset();
  if (title) $('h2', dialog).textContent = title;
  for (const el of form.elements) {
    if (!el.name) continue;
    const v = values[el.name];
    if (el.type === 'checkbox') el.checked = Boolean(v);
    else if (el.type === 'radio') el.checked = el.value === v;
    else {
      // Stara kategoria spoza listy: dopisz ją, żeby zapis jej nie zmienił.
      if (el.tagName === 'SELECT' && v && ![...el.options].some(o => o.value === String(v))) el.add(new Option(v, v));
      el.value = v ?? '';
    }
  }
  $$('.danger', form).forEach(b => { b.hidden = !values.id; });
  $$('details', form).forEach(d => { d.open = false; });
  if (!dialog.open) dialog.showModal();
  return form;
}

export const closeForm = () => $$('dialog[open]').pop()?.close();

let onConfirm = null;
export function confirmBox(title, text, ok, fn) {
  onConfirm = fn;
  openForm('confirm', title);
  $('#confirm-text').textContent = text;
  $('#confirm-ok').textContent = ok;
}
export const runConfirm = () => onConfirm?.();

export function setTheme(value) {
  localStorage.setItem('skarbonka_wyglad', value);
  applyTheme();
}
export const getTheme = () => localStorage.getItem('skarbonka_wyglad') || 'auto';
export function applyTheme() {
  const t = getTheme();
  document.documentElement.dataset.theme = t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
}

export function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
