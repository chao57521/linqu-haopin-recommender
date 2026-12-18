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
  // 1. 商品预置与图库
  const productsResult = await request('/api/products');
  assert(productsResult.response.ok, '商品列表接口不可用');
  const names = productsResult.data.products.map((product) => product.name);
  assert(names.includes('临朐山楂条'), '缺少预置商品：临朐山楂条');
  assert(names.includes('临朐板栗仁'), '缺少预置商品：临朐板栗仁');
  const product = productsResult.data.products.find((item) => item.name === '临朐山楂条');
  assert(Array.isArray(product.media) && product.media.length >= 1, '商品图库未初始化');

  // 2. 后台登录
  const login = await request('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' })
  });
  assert(login.response.ok, `后台登录失败：${login.data.error || ''}`);
  const cookie = (login.response.headers.get('set-cookie') || '').split(';')[0];
  const adminHeaders = { Cookie: cookie };

  // 3. 运费试算
  const quote = await request('/api/shipping/quote', {
    method: 'POST',
    body: JSON.stringify({ items: [{ productId: product.id, quantity: 1 }], province: '山东省' })
  });
  assert(quote.response.ok && quote.data.templates.length >= 1, '运费试算失败');

  // 4. 地址库 CRUD
  const addr = await request('/api/admin/addresses', {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ receiver: '验收收货人', phone: '13800138000', detail: '验收路 1 号', usage: 'shipping', is_default: true })
  });
  assert(addr.response.ok, `新增地址失败：${addr.data.error || ''}`);
  const addrList = await request('/api/admin/addresses', { headers: adminHeaders });
  assert(addrList.data.addresses.some((a) => a.receiver === '验收收货人'), '地址库未写入');

  // 5. 运费模板列表
  const tplList = await request('/api/admin/shipping/templates', { headers: adminHeaders });
  assert(tplList.data.templates.length >= 1, '运费模板未初始化');

  // 6. 物流公司列表
  const carrierList = await request('/api/admin/logistics/companies', { headers: adminHeaders });
  assert(carrierList.data.companies.length >= 1, '物流公司未初始化');

  // 7. 支付回调日志接口
  const callbacks = await request('/api/admin/payments/callbacks', { headers: adminHeaders });
  assert(callbacks.response.ok, '支付回调日志接口不可用');

  // 8. 下单（含运费模板快照）
  const orderResult = await request('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      customer_name: '验收用户', phone: '13800138000', province: '山东省',
      city: '潍坊市', district: '临朐县', address: '验收地址 1 号',
      payment_method: 'demo', items: [{ productId: product.id, quantity: 1 }]
    })
  });
  assert(orderResult.response.ok, `下单失败：${orderResult.data.error || ''}`);
  const order = orderResult.data.order;
  assert(order.shipping_template_name, '订单未记录运费模板快照');

  // 9. 演示支付
  const payResult = await request('/api/pay/demo/confirm', {
    method: 'POST',
    body: JSON.stringify({ orderNo: order.order_no, phone: '13800138000' })
  });
  assert(payResult.response.ok, `演示支付失败：${payResult.data.error || ''}`);
  const detail = await request(`/api/orders/${order.order_no}?phone=13800138000`);
  assert(detail.data.order.payment_status === 'paid', '支付后订单状态未更新');

  // 10. 发货 + 修改物流 + 录入轨迹
  const ship = await request(`/api/admin/orders/${order.order_no}/ship`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ company: 'shunfeng', trackingNo: 'SF1234567890', note: '验收发货', logisticsStatus: 'shipped' })
  });
  assert(ship.response.ok, `发货失败：${ship.data.error || ''}`);
  const update = await request(`/api/admin/orders/${order.order_no}/logistics`, {
    method: 'PUT', headers: adminHeaders,
    body: JSON.stringify({ company: 'zhongtong', trackingNo: 'ZT9876543210', logisticsStatus: 'in_transit' })
  });
  assert(update.response.ok && update.data.order.shipment.company === 'zhongtong', '修改物流失败');
  const trace = await request(`/api/admin/orders/${order.order_no}/traces`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ context: '快件已到达潍坊集散点' })
  });
  assert(trace.response.ok, '录入轨迹失败');

  // 11. 物流查询接口（未配置密钥时返回降级数据）
  const track = await request(`/api/logistics/${order.order_no}?phone=13800138000`);
  assert(track.response.ok && Array.isArray(track.data.data), '物流查询接口不可用');

  // 12. 清理测试数据：删除订单与地址
  await request(`/api/admin/orders/${order.order_no}`, { method: 'DELETE', headers: adminHeaders });
  if (addr.data.address && addr.data.address.id) {
    await request(`/api/admin/addresses/${addr.data.address.id}`, { method: 'DELETE', headers: adminHeaders });
  }

  console.log('验收通过：商品图库、运费试算/落库、地址库、运费模板、物流公司、支付回调日志、下单支付、发货改物流轨迹、物流查询均正常。');
}

main().catch((error) => {
  console.error(`验收失败：${error.message}`);
  process.exit(1);
});
