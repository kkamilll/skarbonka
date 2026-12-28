import { parseDate, daysUntil } from './state.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function money(amount, currency = 'PLN') {
  const text = Math.abs(Number(amount) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
  return `${amount < -0.004 ? '−' : ''}${text}\u00a0${currency === 'PLN' ? 'zł' : currency}`;
}

export const esc = str => String(str ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const days = n => plural(n, 'day', 'days');
export const shortDate = key => parseDate(key).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

export function dueText(key) {
  const d = daysUntil(key);
  if (d < 0) return `${shortDate(key)}, ${days(-d)} overdue`;
  return `${shortDate(key)}, ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${days(d)}`}`;
}

export function toast(text, error = false) {
  const el = document.createElement('p');
  el.textContent = text;
  if (error) el.className = 'error';
  const box = $('#toasts');
  // An open <dialog> covers the whole page, so the message has to go inside it.
  ($('dialog[open]') || document.body).append(box);
  box.replaceChildren(el);
  setTimeout(() => el.remove(), 3500);
}

// Line icons for categories and account movements.
const ICONS = {
  'Food': 'M7 3v6a2 2 0 0 0 4 0V3M9 11v10M17 21V3c-2 2-3 5-3 10h3',
  'Shopping': 'M5 8h14l1 13H4zM9 8V6a3 3 0 0 1 6 0v2',
  'Home and bills': 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6',
  'Internet and phone': 'M7 3h10v18H7zM11 18h2',
  'Subscriptions': 'M4 11a8 8 0 0 1 14-4l2 2M20 4v5h-5M20 13a8 8 0 0 1-14 4l-2-2M4 20v-5h5',
  'Car': 'M4 17v-5l2-6h12l2 6v5zM4 12h16M7 17v2M17 17v2',
  'Health': 'M12 20s-8-5-8-11a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z',
  'Clothes': 'M8 4L3 7l2 4 2-1v10h10V10l2 1 2-4-5-3a4 4 0 0 1-8 0z',
  'Entertainment': 'M4 5h16v14H4zM10 9v6l5-3z',
  'Loans and insurance': 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  'Other': 'M6 12h.01M12 12h.01M18 12h.01',
  income: 'M12 5v14M6 13l6 6 6-6',
  fixed: 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4',
  savings: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9v6M9 12h6',
  debt: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-4 3-6 6-6s6 2 6 6M16 5a3 3 0 0 1 0 6M18 14c2 1 3 3 3 6'
};
export const icon = name => `<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${ICONS[name] || ICONS.Other}"/></svg></span>`;

export function row({ image = '', name, open, note = '', bad = false, amount, actions = '', off = false }) {
  const title = open ? `<button type="button" class="name" ${open}>${esc(name)}</button>` : `<span class="name">${esc(name)}</span>`;
  return `<div class="row ${off ? 'off' : ''}">${image}<div class="what">${title}${note ? `<small class="${bad ? 'bad' : ''}">${esc(note)}</small>` : ''}</div>
    <span class="sum">${amount}</span>${actions ? `<div class="do">${actions}</div>` : ''}</div>`;
}

export const button = (text, action, data = {}, cls = '') =>
  `<button type="button" class="btn small ${cls}" data-action="${action}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${text}</button>`;

export const block = (title, body, side = '') =>
  `<section class="block"><header><h2>${title}</h2>${side}</header><div class="sheet">${body}</div></section>`;

export const bar = (pct, over = false) => `<div class="bar ${over ? 'over' : ''}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;

// Opens a form dialog and fills in values by field name.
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
      // Old category that is no longer listed: add it so saving doesn't change it.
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
