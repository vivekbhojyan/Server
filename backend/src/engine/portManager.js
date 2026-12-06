const net = require('net');
const config = require('../config');
const store = require('../db/store');

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function allocatePort(preferredPort = null, excludeProjectId = null) {
  const usedPorts = new Set(
    store
      .listAllProjects()
      .filter((p) => p.id !== excludeProjectId && p.port)
      .map((p) => Number(p.port))
  );

  if (
    preferredPort &&
    preferredPort >= config.portRangeStart &&
    preferredPort <= config.portRangeEnd &&
    !usedPorts.has(preferredPort)
  ) {
    if (await isPortFree(preferredPort)) {
      return preferredPort;
    }
  }

  for (let port = config.portRangeStart; port <= config.portRangeEnd; port++) {
    if (usedPorts.has(port)) continue;
    if (await isPortFree(port)) {
      return port;
    }
  }

  throw new Error(`No available ports in range ${config.portRangeStart}-${config.portRangeEnd}.`);
}

module.exports = {
  isPortFree,
  allocatePort,
};
