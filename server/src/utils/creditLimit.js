const Customer = require("../models/Customer");

const round2 = (val) => Math.round(Number(val || 0) * 100) / 100;

/**
 * Enforces Customer.creditLimit when creditLimit > 0 and dueAmount > 0.
 * Rejects with HTTP 400 and available credit details if outstandingBalance + dueAmount > creditLimit.
 */
const assertCustomerCreditLimit = async (customerOrId, dueAmount) => {
  if (!customerOrId) {
    return;
  }

  const requestedCredit = round2(dueAmount || 0);
  if (requestedCredit <= 0) {
    return;
  }

  const customerDoc =
    typeof customerOrId === "object" && customerOrId.creditLimit !== undefined
      ? customerOrId
      : await Customer.findById(customerOrId);

  if (!customerDoc) {
    return;
  }

  const creditLimit = round2(customerDoc.creditLimit || 0);
  if (creditLimit <= 0) {
    return;
  }

  const outstandingBalance = round2(customerDoc.outstandingBalance || 0);
  const availableCredit = Math.max(0, round2(creditLimit - outstandingBalance));
  const projectedBalance = round2(outstandingBalance + requestedCredit);

  if (projectedBalance > creditLimit) {
    const err = new Error(
      `Credit limit exceeded for ${customerDoc.name}. Available credit: Rs. ${availableCredit.toFixed(
        2
      )} (Credit limit: Rs. ${creditLimit.toFixed(
        2
      )}, Current outstanding: Rs. ${outstandingBalance.toFixed(
        2
      )}, Requested credit: Rs. ${requestedCredit.toFixed(2)}).`
    );
    err.status = 400;
    err.statusCode = 400;
    err.creditLimit = creditLimit;
    err.outstandingBalance = outstandingBalance;
    err.availableCredit = availableCredit;
    err.requestedCredit = requestedCredit;
    throw err;
  }
};

module.exports = { assertCustomerCreditLimit };

