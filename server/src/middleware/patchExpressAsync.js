// Patches Express 4 router Layer so rejected Promises from async route handlers
// and middleware are forwarded to Express errorHandler instead of crashing Node.
const Layer = require("express/lib/router/layer");

if (!Layer.prototype.__asyncPatched) {
  const originalHandleRequest = Layer.prototype.handle_request;

  Layer.prototype.handle_request = function handleRequest(req, res, next) {
    const fn = this.handle;
    if (fn.length > 3) {
      return next();
    }
    try {
      const result = fn(req, res, next);
      if (result && typeof result.then === "function") {
        result.catch((err) => next(err));
      }
    } catch (err) {
      next(err);
    }
    return undefined;
  };

  Layer.prototype.__asyncPatched = true;
}

