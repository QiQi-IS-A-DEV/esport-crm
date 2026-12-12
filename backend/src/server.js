'use strict';

const http = require('node:http');
const { PORT, CRM_INTERNAL_URL } = require('./config/env');
const { initPortalSchema } = require('./db/schema');
const { routeRequest } = require('./router');
const { proxyWebSocketUpgrade } = require('./proxy/twentyProxy');

const server = http.createServer(routeRequest);
server.on('upgrade', proxyWebSocketUpgrade);

initPortalSchema()
  .then(() => {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Unified eSports CRM Gateway listening on port ${PORT} -> Twenty: ${CRM_INTERNAL_URL}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize portal DB schema:', err);
    process.exit(1);
  });
