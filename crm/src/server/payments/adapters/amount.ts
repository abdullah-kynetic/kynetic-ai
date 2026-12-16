import { PaymentValidationError, type CurrencyCode } from "./types";

/** SPEC-3-03-A8: integer minor units, positive, USD only. */
export function assertAmount(
  amountMinor: number,
  currency: string,
): asserts currency is CurrencyCode {
  if (!Number.isSafeInteger(amountMinor))
    throw new PaymentValidationError("Amount must be a whole number of cents.");
  if (amountMinor <= 0)
    throw new PaymentValidationError("Amount must be greater than zero.");
  if (currency !== "USD")
    throw new PaymentValidationError("Only USD is supported.");
}
