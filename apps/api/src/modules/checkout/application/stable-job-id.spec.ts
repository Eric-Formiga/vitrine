import { describe, expect, it } from 'vitest';

import { stableJobId } from './confirm-payment.use-case.js';

describe('id do job de estorno', () => {
  it('AC-175: a mesma cobrança dá sempre o mesmo id (um job só), num UUID válido @spec:AC-175', () => {
    const id = stableJobId('refund:pay_123');
    expect(id).toBe(stableJobId('refund:pay_123'));
    expect(id).not.toBe(stableJobId('refund:pay_124'));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
