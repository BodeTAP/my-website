// No 0/O/1/I so numbers can be read out loud; 32 symbols keeps `byte % 32` unbiased.
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/**
 * Invoice number with a random suffix, e.g. `INV-202612-7KQ2MX9D`.
 * /bayar/[invoiceNo] is public, so the number doubles as the access key:
 * never derive it from a counter or a timestamp. Safe in browser and server.
 */
export function createInvoiceNo(prefix: string, now = new Date()): string {
  const month = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`;
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
  const suffix = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `${prefix}-${month}-${suffix}`;
}
