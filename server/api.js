// Wspólne API dla serwera lokalnego i wersji działającej w przeglądarce.
const { HttpError } = require('./utils');
const { handleSystemRoutes } = require('./routes/system');
const { handleBillRoutes } = require('./routes/bills');
const { handlePiggyRoutes } = require('./routes/piggy');
const { handleDebtRoutes } = require('./routes/debts');

const handlers = [handleSystemRoutes, handleBillRoutes, handlePiggyRoutes, handleDebtRoutes];

async function handleApi(req, res, pathname, helpers) {
  for (const handle of handlers) {
    if ((await handle(req, res, pathname, helpers)) !== false) return;
  }
  helpers.sendJson(res, 404, { error: 'Nie znaleziono endpointu API.' });
}

module.exports = { handleApi, HttpError };
