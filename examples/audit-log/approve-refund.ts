import { createAuditLog, type AuditKey } from '@shipstack-ai/audit-log';
import { postgresStore } from '@shipstack-ai/audit-log/postgres';
import type { Pool } from 'pg';

type Approval = { tenantId: string; refundId: string; userId: string };

export async function approveRefund(pool: Pool, keys: AuditKey[], a: Approval) {
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    await tx.query(
      `UPDATE refunds SET status = 'approved', approved_by = $3
       WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, a.refundId, a.userId],
    );

    // The same client, so the entry commits or rolls back with the refund.
    const audit = createAuditLog({ store: postgresStore({ client: tx }), keys });
    await audit.record({
      tenantId: a.tenantId,
      type: 'invoices.refund.approved',
      actor: { type: 'user', id: a.userId },
      subject: { type: 'refund', id: a.refundId },
    });

    await tx.query('COMMIT');
  } catch (err) {
    await tx.query('ROLLBACK');
    throw err;
  } finally {
    tx.release();
  }
}
