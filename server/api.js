// API shared by the local server and the version running in the browser.
const { HttpError } = require('./utils');
const { translateOldData } = require('./db');
const { handleSystemRoutes } = require('./routes/system');
const { handleBillRoutes } = require('./routes/bills');
const { handlePiggyRoutes } = require('./routes/piggy');
const { handleDebtRoutes } = require('./routes/debts');

const handlers = [handleSystemRoutes, handleBillRoutes, handlePiggyRoutes, handleDebtRoutes];

async function handleApi(req, res, pathname, helpers) {
  for (const handle of handlers) {
    if ((await handle(req, res, pathname, helpers)) !== false) return;
  }
  helpers.sendJson(res, 404, { error: 'API endpoint not found.' });
}

module.exports = { handleApi, HttpError, translateOldData };
