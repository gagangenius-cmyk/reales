import { DataTypes } from "sequelize";
import { Ctx, str } from "./_helpers";

/**
 * UAE tax invoices: the customer's VAT TRN (shown on the invoice when the customer is VAT-registered) and, for an invoice in a currency other
 * than AED, the exchange rate used to state the VAT in AED. Both optional so existing rows are untouched.
 */
export async function up({ context: qi }: Ctx) {
  await qi.addColumn("contacts", "vat_trn", str(15, true));
  await qi.addColumn("invoices", "fx_rate_to_aed", { type: DataTypes.DECIMAL(18, 6), allowNull: true });
}
export async function down({ context: qi }: Ctx) {
  await qi.removeColumn("invoices", "fx_rate_to_aed");
  await qi.removeColumn("contacts", "vat_trn");
}
