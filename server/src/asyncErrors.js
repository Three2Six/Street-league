// Express 4 doesn't catch errors thrown inside async route handlers. When the database is out
// (for example when Neon's free hours run out), every such error became an unhandled promise
// rejection, and Node shut the whole server down ("Exited with status 1" on Render, which then
// shows visitors a 502). This wraps every route handler so those errors go to the error
// handler in index.js instead, and the server stays up.
//
// It has to be imported before any route file, so that the routes it wraps are defined after it.
import express from 'express';

const METHODS = ['all', 'get', 'post', 'put', 'patch', 'delete', 'options', 'head'];

function wrap(fn) {
  if (typeof fn !== 'function' || fn.length === 4) return fn; // leave error handlers alone
  return function wrapped(req, res, next) {
    try {
      const result = fn.call(this, req, res, next);
      if (result && typeof result.catch === 'function') result.catch(next);
      return result;
    } catch (err) {
      return next(err);
    }
  };
}

for (const method of METHODS) {
  const original = express.Route.prototype[method];
  if (typeof original !== 'function') continue;
  express.Route.prototype[method] = function patched(...handlers) {
    return original.apply(this, handlers.flat(Infinity).map(wrap));
  };
}

// Last line of defence for anything outside a route (WebSocket handlers, timers): log it and
// keep the server running rather than letting one failed query take the app offline.
process.on('unhandledRejection', (err) => {
  console.error('Unhandled promise rejection (server kept running):', err?.message || err);
});
