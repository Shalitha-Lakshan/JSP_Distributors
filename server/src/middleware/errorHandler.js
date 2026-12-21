module.exports = (err, req, res, _next) => {
  if (!err) {
    return res.status(500).json({ message: "Server error" });
  }

  // Invalid MongoDB ObjectId or type cast
  if (err.name === "CastError") {
    return res.status(400).json({
      message: `Invalid ${err.path || "identifier"} format.`
    });
  }

  // Mongoose schema validation error
  if (err.name === "ValidationError") {
    const firstMsg = Object.values(err.errors || {})[0]?.message || err.message;
    return res.status(400).json({
      message: firstMsg || "Validation failed."
    });
  }

  // Duplicate key error
  if (err.code === 11000) {
    const dupField = Object.keys(err.keyPattern || {})[0] || "field";
    return res.status(409).json({
      message: `Duplicate value for ${dupField}. Please retry.`
    });
  }

  // Malformed JSON body
  if (err.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400)) {
    return res.status(400).json({ message: "Invalid JSON request body." });
  }

  const status = err.status || err.statusCode || 500;
  if (status >= 500) {
    console.error(
      `[Server Error ${status}] ${req?.method || "REQ"} ${req?.originalUrl || req?.url || ""}:`,
      err.stack || err.message || err
    );
  }

  const message =
    status >= 500 && process.env.NODE_ENV === "production"
      ? "Internal server error"
      : err.message || "Server error";

  return res.status(status).json({ message });
};
