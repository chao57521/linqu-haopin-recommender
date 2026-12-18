# 临朐好品推荐官

一套可自托管的特产电商独立站，包含前台商城、后台管理、商品上架、订单、支付和物流。项目开箱预置“临朐山楂条”“临朐板栗仁”两款商品，既能在演示支付模式下立即验收，也能在配置商户参数后切换真实微信支付或支付宝。

## 已实现能力

- 前台商城：首页、商品列表、商品详情、购物车、结算、订单查询、订单详情。
- 后台管理：登录、经营概览、商品增删改查与上/下架、订单列表、发货录入、订单详情、独立的「物流管理」页（修改物流、录入轨迹、确认收货、操作留痕）。
- 商品图片上传：后台选择本地图片直接上传，自动生成 URL 并预览主图；详情正文也可插图。
- 富文本详情：后台可视化编辑器支持标题、加粗、列表、引用、链接与插图；服务端白名单过滤，防止脚本注入。
- 商品预置：首次启动自动写入两款临朐特产，包含价格、库存、产地、卖点标签和本地插画。
- 订单链路：下单锁定库存、8 元运费满 99 元包邮、30 分钟未支付自动取消并归还库存。
- 支付：
  - 微信收款码（默认）：内置个人收款码图片，用户扫码付款后声明已付款，商家在后台核销确认，订单才生效。无需商户号即可使用，适合个人/小店起步。
  - 微信支付 V3 Native 扫码下单，回调验签与 AES-256-GCM 解密。
  - 支付宝手机网站支付，RSA2 签名与异步通知验签。
  - `PAYMENT_MODE=auto/demo/live` 三种模式，未配置商户参数时自动进入演示支付。
- 物流：后台录入/修改快递公司、运单号、物流状态与备注，手动录入轨迹；配置快递100 密钥后前台可查实时轨迹；客户可确认收货，订单流转至已完成。
- 数据持久化：SQLite 单文件数据库，通过 sql.js（纯 WASM）读写，无需原生编译，适合单机、VPS、Docker 与带持久卷的 PaaS。

## 独立站技能依据

本项目在独立站方法论上参考了 GitHub 上已跑通并通过 CI 门禁的 `afadtc/afa-dtc-skills`（v2.7.7，WorkBuddy 可直接导入）。参考点包括：

- `afa-product`：产品卖点、产地与定价结构化表达。
- `afa-convert`：商品详情页、结账流程的转化原则。
- `afa-payments`：支付组合与风控、回调幂等和状态可追溯。
- `afa-ops`：履约、库存与发货流程。

该技能提供策略与运营方法，不提供交易系统源码；本仓库负责把上述原则落到可运行的电商系统。技能仓库：<https://github.com/afadtc/afa-dtc-skills>

## 快速开始

环境要求：Node.js 18+。

```bash
cd linqu-haopin
cp .env.example .env
npm install
npm start
```

打开：

- 商城：<http://localhost:3000>
- 后台：<http://localhost:3000/admin>
- 默认后台账号：`admin` / `Admin@123456`（上线前请修改 `.env`）

首次启动会自动初始化 SQLite 数据库并上架两款商品。也可单独执行：

```bash
npm run seed
```

## Docker 部署

```bash
cp .env.example .env
# 修改 .env 中的域名、密钥和管理员密码
docker compose up -d --build
```

数据保存在宿主机 `./data/shop.db`，容器重建不会丢失。备份时复制 `data/` 目录即可。

## 支付配置

### 微信收款码（个人码，默认可用）

首页结算默认选中「微信收款码」。流程：

1. 用户下单，订单状态为 `pending_payment`，库存锁定 30 分钟。
2. 支付窗口展示收款码图片、订单金额和订单号；用户用微信扫码付款。
3. 用户点击「我已完成付款」，订单进入 `awaiting_confirmation`（待核销），此时**未确认收款**。
4. 商家在微信中确认收到款项后，到后台「订单与发货」点击「确认收款」，订单转为 `paid`（已支付）。
5. 之后照常发货、填写运单号。

个人收款码没有支付回调接口，所以收款确认必须由商家人工核销，这一步不能省略。待核销订单不会被 30 分钟超时任务取消。如需自动到账确认，请改用下方微信支付商户通道。

收款码图片位于 `public/images/wechat-qr-code.jpg`，更换收款码直接替换该文件即可。

### 运行模式

| PAYMENT_MODE | 行为 |
| --- | --- |
| `auto` | 默认。检测到任一渠道参数则走真实支付，否则演示支付。 |
| `demo` | 强制演示支付，适合验收业务流程。 |
| `live` | 强制真实支付；参数缺失时下单会报错，禁止演示支付接口。 |

正式收款需要：已认证商户号、备案域名、HTTPS、可公网访问的回调地址，以及商户私钥/平台证书。回调地址必须与商户后台配置一致。

### 微信支付 V3（Native 扫码）

在 `.env` 中配置：

```text
WECHAT_APP_ID=wx...
WECHAT_MCH_ID=...
WECHAT_MCH_SERIAL_NO=商户证书序列号
WECHAT_MCH_PRIVATE_KEY_PATH=/绝对路径/apiclient_key.pem
WECHAT_PAY_APIV3_KEY=APIv3密钥
WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH=/绝对路径/wechatpay_platform_cert.pem
WECHAT_PAY_NOTIFY_URL=https://你的域名/api/pay/wechat/notify
```

私钥与平台证书也支持直接写入 `WECHAT_MCH_PRIVATE_KEY`、`WECHAT_PAY_PLATFORM_PUBLIC_KEY`，换行请使用 `\n`。回调验签、解密与支付状态更新已经实现。

### 支付宝（手机网站支付）

在 `.env` 中配置：

```text
ALIPAY_APP_ID=...
ALIPAY_PRIVATE_KEY_PATH=/绝对路径/app_private_key.pem
ALIPAY_PUBLIC_KEY_PATH=/绝对路径/alipay_public_key.pem
ALIPAY_NOTIFY_URL=https://你的域名/api/pay/alipay/notify
ALIPAY_RETURN_URL=https://你的域名/order.html
```

应用私钥与支付宝公钥同样支持直接写入 `ALIPAY_PRIVATE_KEY`、`ALIPAY_PUBLIC_KEY`。接口使用 RSA2 签名，异步通知验签后更新订单。

## 物流配置

后台侧边栏「物流管理」集中展示全部已发货订单，支持：

- **发货 / 修改物流**：录入或更正快递公司、运单号、物流状态（已发货/运输中/已签收/派送异常）与备注；修改时自动预填原信息。已发货订单可反复修改。
- **录入轨迹**：手动添加物流动态节点，客户在订单页可见，无需第三方密钥。
- **确认收货**：已发货订单可标记完成，物流状态自动变为「已签收」。

订单状态机：`pending_payment → paid → shipped → completed`，另有 `awaiting_confirmation`（待核销）、`cancelled`。每一次发货、修改、核销、确认收货都会写入 `order_operate_history` 操作记录，在订单详情中可查。

如需自动轨迹，在 `.env` 中配置：

```text
KUAIDI100_CUSTOMER=快递100 customer
KUAIDI100_KEY=快递100 key
```

前台订单页点击“刷新物流轨迹”会调用快递100 实时查询接口，并把结果缓存到数据库；未配置密钥时展示后台手动录入的轨迹。客户在订单页可对已发货订单点「确认收货」。

## 验收脚本

服务启动后执行：

```bash
npm run verify
```

脚本会验证两款预置商品、创建测试订单、完成演示支付、回查订单支付状态。若 `PAYMENT_MODE=live`，请先切回 `auto` 再执行验收。

## 目录结构

```text
server/
  db.js              SQLite 建表与商品/管理员初始化
  sqlite-compat.js   sql.js 兼容层，模拟同步数据库 API
  upload.js          图片上传、类型/大小/文件头校验与存储
  sanitize.js        富文本白名单过滤，兼容老纯文本数据
  orders.js          商品、订单、库存、支付状态、发货逻辑
  auth.js            后台 JWT Cookie 鉴权
  logistics.js       快递100 查询适配器
  payments/
    wechat.js        微信支付 V3 下单、回调验签与解密
    alipay.js        支付宝 RSA2 下单与回调验签
    index.js         支付模式路由
  routes/api.js      前后端 API
public/               商城、后台、订单页、物流页与本地插画
scripts/verify.js     端到端验收脚本
```

## 主要 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/products` | 在售商品 |
| POST | `/api/orders` | 创建订单 |
| GET | `/api/orders/:orderNo?phone=` | 查询订单（含物流状态、轨迹、操作记录） |
| POST | `/api/orders/:orderNo/receive` | 用户凭手机号确认收货 |
| POST | `/api/pay/create` | 发起支付 |
| POST | `/api/pay/demo/confirm` | 演示支付确认 |
| POST | `/api/pay/qr/claim` | 收款码用户声明已付款 |
| POST | `/api/admin/orders/:orderNo/confirm` | 后台核销收款 |
| DELETE | `/api/admin/orders/:orderNo` | 后台删除订单 |
| POST | `/api/pay/wechat/notify` | 微信支付回调 |
| POST | `/api/pay/alipay/notify` | 支付宝回调 |
| GET | `/api/logistics/:orderNo?phone=` | 物流轨迹（API + 手动录入合并） |
| GET | `/api/logistics/companies` | 快递公司列表 |
| POST | `/api/admin/login` | 后台登录 |
| POST | `/api/admin/upload` | 后台上传图片（需登录，multipart 字段 `image`） |
| GET/POST/PUT/DELETE | `/api/admin/products` | 商品管理 |
| GET | `/api/admin/orders` | 订单列表 |
| POST | `/api/admin/orders/:orderNo/ship` | 发货录入（支持物流状态与备注） |
| PUT | `/api/admin/orders/:orderNo/logistics` | 修改物流（公司/单号/状态/备注） |
| POST | `/api/admin/orders/:orderNo/traces` | 录入物流轨迹节点 |
| POST | `/api/admin/orders/:orderNo/receive` | 后台确认收货 |

## 上线前检查清单

1. 修改 `ADMIN_USERNAME`、`ADMIN_PASSWORD`、`JWT_SECRET`。
2. 设置 `APP_BASE_URL` 为正式 HTTPS 域名。
3. 配置至少一个真实支付渠道，并确认回调地址与商户后台一致。
4. 将 `PAYMENT_MODE` 设为 `auto` 或 `live`。
5. 为 `/data` 与 `/public/uploads` 配置持久卷与定期备份（商品主图与详情图片存于此处）。
6. 在后台把演示订单标记为已完成或忽略，真实订单开始发货。

## 说明

- 预置商品使用本地 SVG 插画；正式商品图可在后台直接上传（JPG/PNG/WebP/GIF，单张不超过 5MB），存储于 `public/uploads/`，也可手动填写外部图片 URL。
- 微信支付与支付宝的商户资质、证书、密钥需由站点所有者自行申请和配置。
- 订单查询使用订单号加下单手机号校验，避免订单信息裸奔。
