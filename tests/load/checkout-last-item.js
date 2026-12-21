// Corrida pelo último item (feature confirmacao, AC-181): 200 compradores pedem, ao mesmo tempo,
// a única unidade de uma variante. Passa se exatamente 1 recebe 201 e todos os outros 409.
// Como preparar e rodar: tests/load/README.md.
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const API = __ENV.API_URL || 'http://localhost:3333';
// Um comprador por usuário virtual: { "token": "<sessão do Clerk>", "addressId": "<uuid>" }.
const buyers = JSON.parse(open(__ENV.BUYERS_FILE || './buyers.json'));

const created = new Counter('pedidos_criados');
const soldOut = new Counter('sem_estoque');

export const options = {
  scenarios: {
    corrida: { executor: 'per-vu-iterations', vus: 200, iterations: 1, maxDuration: '1m' },
  },
  thresholds: {
    pedidos_criados: ['count==1'],
    checks: ['rate==1'],
  },
};

export default function () {
  const buyer = buyers[(__VU - 1) % buyers.length];
  const res = http.post(`${API}/v1/checkout`, JSON.stringify({ addressId: buyer.addressId }), {
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${buyer.token}`,
      'idempotency-key': `k6-${__VU}-${Date.now()}`,
    },
  });
  if (res.status === 201) created.add(1);
  if (res.status === 409) soldOut.add(1);
  check(res, {
    '201 ou 409 OUT_OF_STOCK': (r) => r.status === 201 || (r.status === 409 && r.json('code') === 'OUT_OF_STOCK'),
  });
}
