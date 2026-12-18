'use strict';

const baseUrl = process.env.BASE_URL || 'http://localhost:3000';

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const productsResult = await request('/api/products');
  assert(productsResult.response.ok, '商品列表接口不可用');
  const names = productsResult.data.products.map((product) => product.name);
  assert(names.includes('临朐山楂条'), '缺少预置商品：临朐山楂条');
  assert(names.includes('临朐板栗仁'), '缺少预置商品：临朐板栗仁');

  const product = productsResult.data.products.find((item) => item.name === '临朐山楂条');
  const orderResult = await request('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      customer_name: '验收用户',
      phone: '13800138000',
      province: '山东省',
      city: '潍坊市',
      district: '临朐县',
      address: '验收地址 1 号',
      payment_method: 'demo',
      items: [{ productId: product.id, quantity: 1 }]
    })
  });
  assert(orderResult.response.ok, `下单失败：${orderResult.data.error || ''}`);
  const order = orderResult.data.order;

  const payResult = await request('/api/pay/demo/confirm', {
    method: 'POST',
    body: JSON.stringify({ orderNo: order.order_no, phone: '13800138000' })
  });
  assert(payResult.response.ok, `演示支付失败：${payResult.data.error || ''}`);

  const detail = await request(`/api/orders/${order.order_no}?phone=13800138000`);
  assert(detail.data.order.payment_status === 'paid', '支付后订单状态未更新');

  console.log('验收通过：商品预置、下单、支付回调状态、订单查询均正常。');
  console.log(`测试订单：${order.order_no}`);
}

main().catch((error) => {
  console.error(`验收失败：${error.message}`);
  process.exit(1);
});
