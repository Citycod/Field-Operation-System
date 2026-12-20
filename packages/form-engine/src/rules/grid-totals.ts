import Decimal from 'decimal.js';
import type { DetailsTabDefinition } from '../schema/tabs';

/** Display-only totals over already calculated row values. Never substitutes for server validation. */
export function calculateGridTotals(
  tab: DetailsTabDefinition,
  rows: readonly { values: Record<string, unknown> }[],
  fields: Record<string, unknown>,
): { subtotal: string; tax?: string; grandTotal: string } | { error: string } {
  const config = tab.configuration.totals;
  if (!config) return { error: 'Totals are not configured.' };
  const read = (key: string, label: string): Decimal => {
    const value = fields[key];
    if (value === null || value === undefined || value === '') throw new Error(`${label} is missing.`);
    const decimal = new Decimal(String(value));
    if (!decimal.isFinite()) throw new Error(`${label} is invalid.`);
    return decimal;
  };
  try {
    // Form-level calculated fields are evaluated by the shared engine. The
    // renderer only formats those results; it never accepts browser totals.
    const subtotal = read(config.subtotalFieldKey, 'Sub total');
    const tax = config.taxFieldKey ? read(config.taxFieldKey, 'Tax total') : undefined;
    const grand = read(config.grandTotalFieldKey, 'Grand total');
    if (rows.length === 0) return { error: 'Add an item before totals are available.' };
    return { subtotal: subtotal.toString(), ...(tax ? { tax: tax.toString() } : {}), grandTotal: grand.toString() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Totals could not be calculated.' };
  }
}
