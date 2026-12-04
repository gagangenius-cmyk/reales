import { Ctx, step, tenantFk } from "./_helpers";

/**
 * webhook_deliveries.endpoint_id had no foreign key, so nothing in the database stopped a delivery row pointing at another tenant's endpoint.
 * Rows that would violate the new (tenant_id, endpoint_id) -> webhook_endpoints (tenant_id, id) key are delivery logs for endpoints that no longer exist
 * (or never matched); they are removed first so the constraint can be added.
 */
export async function up({ sequelize }: Ctx) {
  await sequelize.query(
    `DELETE d FROM webhook_deliveries d LEFT JOIN webhook_endpoints e ON e.id = d.endpoint_id AND e.tenant_id = d.tenant_id WHERE e.id IS NULL`,
  );
  await step(() => tenantFk(sequelize, "webhook_deliveries", "endpoint_id", "webhook_endpoints", "CASCADE"));
}
export async function down({ sequelize }: Ctx) {
  await sequelize.query("ALTER TABLE `webhook_deliveries` DROP FOREIGN KEY `fk_webhook_deliveries_endpoint_id`");
}
