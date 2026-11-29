import test from 'node:test';
import assert from 'node:assert/strict';

const handlers = [];
const calls = [];
const paymentId = '123e4567-e89b-12d3-a456-426614174000';
let payment = {
  id: paymentId, status: 'succeeded', paid: true,
  amount: { value: '290.00', currency: 'RUB' },
  metadata: { user_id: 'user-1', product: 'tochka_pro_month' }
};

globalThis.Deno = {
  env: { get: key => ({
    SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'server-key',
    YOOKASSA_SHOP_ID: 'test-shop', YOOKASSA_SECRET_KEY: 'test-secret'
  })[key] },
  serve: handler => handlers.push(handler)
};
globalThis.fetch = async (url, options = {}) => {
  calls.push({ url: String(url), options });
  if (String(url).endsWith('/auth/v1/user')) return Response.json({ id: 'user-1', email: 'a@example.com' });
  if (String(url).endsWith('/v3/payments') && options.method === 'POST')
    return Response.json({ id: paymentId, status: 'pending', confirmation: { confirmation_url: 'https://yoomoney.ru/pay' } });
  if (String(url).endsWith('/v3/payments/' + paymentId)) return Response.json(payment);
  if (String(url).includes('/rpc/tochka_payment_succeeded')) return Response.json('2027-01-01');
  return new Response(null, { status: 204 });
};

await import('../supabase/functions/pay/index.ts');
await import('../supabase/functions/yookassa-webhook/index.ts');
const [pay, webhook] = handlers;

test('payment creation requires POST and a signed-in user', async () => {
  assert.equal((await pay(new Request('https://app.example/pay'))).status, 405);
  assert.equal((await pay(new Request('https://app.example/pay', { method: 'POST' }))).status, 401);
});

test('payment creation stores an idempotent row without exposing email to YooKassa description', async () => {
  calls.length = 0;
  const res = await pay(new Request('https://app.example/pay', { method: 'POST', headers: { Authorization: 'Bearer user-token' } }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).url, 'https://yoomoney.ru/pay');
  const request = calls.find(call => call.url.endsWith('/v3/payments'));
  const body = JSON.parse(request.options.body);
  assert.equal(body.metadata.product, 'tochka_pro_month');
  assert.equal(body.amount.value, '290.00');
  assert.ok(!body.description.includes('@'));
  assert.ok(calls.some(call => call.url.includes('/payments?on_conflict=id') && call.options.headers.Prefer.includes('ignore-duplicates')));
});

test('webhook ignores malformed messages and a wrong amount', async () => {
  calls.length = 0;
  await webhook(new Request('https://app.example/webhook', { method: 'POST', body: JSON.stringify({ event: 'payment.succeeded', object: { id: paymentId } }) }));
  assert.equal(calls.length, 0);

  payment = { ...payment, amount: { value: '29.00', currency: 'RUB' } };
  await webhook(new Request('https://app.example/webhook', { method: 'POST', body: JSON.stringify({ type: 'notification', event: 'payment.succeeded', object: { id: paymentId } }) }));
  assert.equal(calls.filter(call => call.url.includes('/rpc/tochka_payment_succeeded')).length, 0);
});

test('verified successful payment reaches the subscription RPC', async () => {
  payment = { ...payment, amount: { value: '290.00', currency: 'RUB' } };
  calls.length = 0;
  const res = await webhook(new Request('https://app.example/webhook', { method: 'POST', body: JSON.stringify({ type: 'notification', event: 'payment.succeeded', object: { id: paymentId } }) }));
  assert.equal(res.status, 200);
  assert.equal(calls.filter(call => call.url.includes('/rpc/tochka_payment_succeeded')).length, 1);
});
