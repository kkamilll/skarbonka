import { state } from './state.js';
import { $ } from './ui.js';
import { request } from './transport.js';

export function showLock() {
  const { authenticated, hasPassword, lockedRemoteWithoutPassword: remote } = state.auth;
  $('#lock').hidden = authenticated;
  $('#lock-remote').hidden = !remote;
  $('#lock-fields').hidden = Boolean(remote);
  $('#logout').hidden = !hasPassword;
  if (!authenticated) document.querySelectorAll('dialog[open]').forEach(d => d.close());
}

export async function api(url, method = 'GET', body) {
  let res;
  try {
    res = await request(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Skarbonka' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (err) {
    if (state.auth.inBrowser) throw err;
    throw new Error('Brak połączenia. Sprawdź, czy aplikacja jest uruchomiona w terminalu.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.requiresAuth) {
      state.auth = { ...state.auth, authenticated: false, lockedRemoteWithoutPassword: data.lockedRemoteWithoutPassword };
      showLock();
    }
    throw new Error(data.error || `Błąd serwera (${res.status})`);
  }
  return data;
}

export async function loadData() {
  const [data, debts, people] = await Promise.all([api('/api/all-data'), api('/api/debts'), api('/api/people')]);
  Object.assign(state, data, { debts, people });
}
