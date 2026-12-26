// Production smoke-test preload. Record only the number of attempted network connections.
const fs = require('node:fs');
const net = require('node:net');
const audit = process.env.TEST_NETWORK_AUDIT;
if (process.env.MOCK_ENGINES !== '1' || !audit) throw Error('Isolated demo test required');
fs.writeFileSync(audit, 'active\n', {flag: 'wx'});
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === 'object' ? first?.host : typeof args[1] === 'string' ? args[1] : undefined;
  if (host && !['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(host)) {
    fs.appendFileSync(audit, 'blocked\n');
    throw Error('Non-local network connection in demo test');
  }
  return connect.apply(this, args);
};
