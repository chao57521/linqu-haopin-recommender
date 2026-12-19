# 临朐好品推荐官

一套可自托管的特产电商独立站，包含前台商城、后台管理、商品上架、订单、支付和物流。项目开箱预置“临朐山楂条”“临朐板栗仁”两款商品，既能在演示支付模式下立即验收，也能在配置商户参数后切换真实微信支付或支付宝。

## 已实现能力

- 前台商城：电商化首页（分类筛选、搜索、排序、满额包邮进度）、**独立商品详情页（二级页面）**、侧滑购物车抽屉、**独立结算页**、统一支付弹层、订单查询与订单详情页。
- 结算与收货地址：收货地址簿（新增/编辑/删除/标签/默认地址）、**智能粘贴识别**整段收货信息、省市区三级联动选择（内置全国 34 省 374 市 3116 区县），选中地址后按地区自动试算运费，支持运费模板选择、支付方式卡片、订单摘要与移动端底部提交栏。
- 商品图库：每件商品支持**最多 5 张主图 + 1 个视频**，详情页提供缩略图画廊、切换与视频播放；后台可视化上传与管理，封面自动取第 1 张主图。
- 后台管理：登录、经营概览、商品增删改查与上/下架、订单列表、发货录入、订单详情，以及物流追踪、地址库、运费模板、物流公司、支付回调五个设置页。
- 富文本详情：后台可视化编辑器支持标题、加粗、列表、引用、链接与插图；服务端白名单过滤，防止脚本注入。
- 商品预置：首次启动自动写入两款临朐特产，包含价格、库存、产地、卖点标签和本地插画。
- 订单链路：下单锁定库存、按运费模板实时试算运费、30 分钟未支付自动取消并归还库存。
- 支付：
  - 微信收款码（默认）：内置个人收款码图片，用户扫码付款后声明已付款，商家在后台核销确认，订单才生效。无需商户号即可使用，适合个人/小店起步。
  - 微信支付 V3 Native 扫码下单（自动设置订单有效期），回调验签、AES-256-GCM 解密与商户号/AppID/金额校验。
  - 支付宝电脑网站支付 / 手机网站支付（按浏览器自动选择，可用 `ALIPAY_PRODUCT` 固定），RSA2 签名与异步通知验签。
  - 回调处理增加**金额校验、幂等去重与完整日志**（`payment_callbacks`），后台「支付回调」页可查验签结果与处理结论。
  - `PAYMENT_MODE=auto/demo/live` 三种模式，未配置商户参数时自动进入演示支付。
- 物流：后台录入/修改快递公司、运单号、物流状态与备注，手动录入轨迹；配置密钥后可查实时轨迹并支持**快递100 + 快递鸟双通道自动切换**、**运单号自动识别快递公司**；客户可确认收货，订单流转至已完成。
- 运费设置：运费模板支持固定运费 / 全国包邮 / 按重量 / 按件数计费，满额包邮、偏远地区加价规则；商品可单独指定模板，结算页按收货省份实时试算。
- 地址库：统一管理发货 / 退货 / 收发共用地址，支持默认地址。
- 数据持久化：SQLite 单文件数据库，通过 sql.js（纯 WASM）读写，无需原生编译，适合单机、VPS、Docker 与带持久卷的 PaaS。
- 云服务同步：接入 WorkBuddy 云数据库（PostgreSQL），商品、订单、物流、设置变更后自动镜像到 `shop_products` / `shop_orders` / `shop_config`；本地库为空（重新部署、容器重建）时启动自动从云端恢复。后台「经营概览」可查看同步状态并手动触发同步。
- 分享链接透传：发布站点通过 `?sharecode=xxx` 访问，站内所有二级页面跳转（商品详情、订单、后台）会自动携带 `sharecode`，避免「链接不完整」无法打开。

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
| `auto` | 默认。配置了真实渠道参数则走真实支付；未配置时结算页仅保留「微信收款码」（个人码），不会回退演示支付。 |
| `demo` | 演示支付模式，仅用于本地验收（`scripts/verify.js` 使用），此时才允许演示支付接口。 |
| `live` | 强制真实支付；未配置的渠道下单会返回明确错误，禁止演示支付接口。 |

正式收款需要：已认证商户号、备案域名、HTTPS、可公网访问的回调地址，以及商户私钥/平台证书。回调地址必须与商户后台配置一致。

### 配置方式

**推荐：用配置向导。** 双击项目根目录的 `配置支付.command`（或执行 `npm run pay:setup`），按屏幕提示逐项粘贴 / 选择文件即可。向导会说明每一项在支付宝、微信后台的哪里找，校验格式，生成 `server/payment-config.js`（`chmod 600`，已在 `.gitignore` 中），写入后可随时重新运行补全，已填项直接回车保持不变；每次运行结束会自动做一遍配置完整性、密钥可用性与签名自检（也可单独执行 `node scripts/pay-setup.js --check`）。

也可以手动配置（环境变量 / `.env` 优先于本地配置文件）：

- **自托管**：复制 `.env.example` 为 `.env` 填写参数。
- **托管部署 / 不想把密钥放进环境变量**：复制 `server/payment-config.example.js` 为 `server/payment-config.js` 填写同样的键值。`payment-config.js`、`*.pem`、`*.key` 已加入 `.gitignore`，不会提交到 GitHub；服务启动时由 `server/payment-env.js` 读入。

正式收款建议把 `PAYMENT_MODE` 设为 `live`：禁止演示支付接口，某个渠道未配置完整时会返回明确的错误提示；结算页会根据 `/api/pay/methods` 只展示已配置的真实渠道并默认选中（例如只配置微信支付时只显示微信支付），未配置真实渠道时仅保留「微信收款码」。演示支付只在 `PAYMENT_MODE=demo` 下可用，不再随 `auto` 模式开放。

> 托管站点（`*.app.workbuddy.host` 带 `sharecode` 访问的网关）要求所有请求携带分享码，微信/支付宝服务器的回调不会带 cookie，因此必须把 `APP_SHARE_CODE` 设为站点的分享码（或在 `*_NOTIFY_URL` 里直接写好 `?sharecode=...`），否则回调会被网关 403 拦截，付款后订单不会自动变为已支付。  
> 微信与支付宝后台都不需要单独「配置回调地址」，回调 URL 随下单请求传给平台；请确保 `APP_BASE_URL` 为公网可访问的 https 域名。

### 微信支付 V3（Native 扫码）

需要：已开通 **Native 支付** 的微信支付商户号，以及与商户号绑定的 AppID（公众号 / 小程序 / 开放平台均可）；在商户平台「账户中心 → API 安全」获取 APIv3 密钥、申请商户 API 证书（`apiclient_key.pem` 与证书序列号），并下载「微信支付公钥」（`pub_key.pem`，新商户默认公钥模式；老商户也可改用平台证书）。

```text
WECHAT_APP_ID=wx...
WECHAT_MCH_ID=商户号
WECHAT_MCH_SERIAL_NO=商户 API 证书序列号
WECHAT_MCH_PRIVATE_KEY_PATH=apiclient_key.pem 的路径
WECHAT_PAY_APIV3_KEY=APIv3 密钥（32 位）
WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH=pub_key.pem 的路径（平台证书模式用 WECHAT_PAY_PLATFORM_CERT_PATH）
WECHAT_PAY_NOTIFY_URL=可留空，自动取 https://APP_BASE_URL/api/pay/wechat/notify?sharecode=...
```

私钥与微信支付公钥也支持直接写入 `WECHAT_MCH_PRIVATE_KEY`、`WECHAT_PAY_PLATFORM_PUBLIC_KEY`，换行写成 `\n`；路径可写绝对路径或相对项目根目录。下单会自动带上订单 30 分钟有效期的 `time_expire`；回调验签、AES-256-GCM 解密、商户号/AppID 与金额校验均已实现。

### 支付宝

需要：支付宝开放平台「网页/移动应用」的 APPID，在应用设置中配置 **RSA2 密钥** 得到应用私钥，并换取 **支付宝公钥**（不是应用公钥）；应用需绑定已签约的 **电脑网站支付** 和/或 **手机网站支付** 产品。下单接口的 `notify_url`、`return_url` 随请求传入，无需在后台单独配置。

```text
ALIPAY_APP_ID=2021...
ALIPAY_PRIVATE_KEY_PATH=应用私钥.pem 的路径（PKCS#8 或 PKCS#1 均可）
ALIPAY_PUBLIC_KEY_PATH=支付宝公钥.pem 的路径
ALIPAY_PRODUCT=auto        # auto 按浏览器自动选择；page 电脑网站支付；wap 手机网站支付
ALIPAY_NOTIFY_URL=可留空，自动取 https://APP_BASE_URL/api/pay/alipay/notify?sharecode=...
ALIPAY_RETURN_URL=可留空，自动取 https://APP_BASE_URL/order.html，回跳时追加 orderNo/phone/paid/sharecode
```

- 电脑端使用 `alipay.trade.page.pay`（`FAST_INSTANT_TRADE_PAY`），手机端使用 `alipay.trade.wap.pay`（`QUICK_WAP_WAY`）；如果只签约了其中一种，请把 `ALIPAY_PRODUCT` 固定为 `page` 或 `wap`。
- 支付宝付款完成后同步跳回订单详情页；由于异步通知可能晚几秒到达，订单页会显示「正在确认支付结果」并自动轮询刷新，直到状态变为已支付。
- 微信内置浏览器不支持跳转支付宝，手机端建议在系统浏览器中完成支付宝付款。

## 商品详情页（二级页面）

商城首页点击商品「详情」进入 `/product.html?slug=xxx`，为独立二级页面：

- 左侧图库：最多 5 张主图缩略图可点击切换，含 1 个视频时以播放器和带播放角标的缩略图展示；无视频时只显示图片。
- 右侧信息：卖点标签、价格与划线价、产地/净含量/分类/库存、数量选择、加入购物车与立即购买。
- 下方富文本图文详情，与后台编辑器内容一致。
- 结算时按收货省份实时试算运费，可选择运费模板。

后台「商品管理」编辑框内可上传主图与视频：主图最多 5 张、视频最多 1 个，均做文件头校验（图片 JPG/PNG/WebP/GIF ≤5MB，视频 MP4/WebM/MOV ≤50MB），超量自动截断。

## 结算页与收货地址（二级页面）

购物车「去结算」或商品详情「立即购买」进入 `/checkout.html`，按常见电商结算流程组织：

- **收货地址簿**：地址保存在浏览器本地（`localStorage`），首次下单自动展开新增表单；支持新增、编辑、删除、标签（家/公司/学校）与设为默认地址，切换地址会重新试算运费。
- **智能填写**：粘贴「收货人 + 手机号 + 省市区 + 详细地址」整段文字，一键识别并回填表单（如 `张三 13800138000 山东省潍坊市临朐县城关街道民主路 88 号`），支持省略城市名、直辖市与姓名写在末尾等常见写法。
- **省市区三级联动**：`regions.js` 内置全国行政区划数据，省份 / 城市 / 区县逐级联动。
- **配送与运费**：选定地址后调用 `/api/shipping/quote` 按省份与商品实时试算，可切换后台配置的运费模板，满额包邮自动生效。
- **商品清单与备注**：可调整数量或移除商品，填写订单备注；提交后使用实际运费模板快照下单。
- **支付方式与支付弹层**：微信收款码、微信支付、支付宝卡片选择；下单后弹出统一支付层（`pay.js`），按支付方式展示收款码 / 扫码支付 / 支付宝跳转 / 演示支付，含 30 分钟倒计时、支付状态轮询与支付成功动画。
- **订单详情页**：`/order.html?orderNo=...&phone=...` 展示状态进度、物流轨迹时间线、金额明细，支持继续支付、查看收款码、刷新物流与确认收货。

## 运费与地址设置

后台侧边栏：

- **地址库**：新增/编辑发货、退货、收发共用地址，可设默认地址。
- **运费模板**：计费方式支持固定运费 / 全国包邮 / 按重量 / 按件数；可设首重费用与单位、续重费用与单位、满额包邮门槛，并为偏远省份配置加价。新建模板可设为默认。
- **物流公司**：启用/停用快递公司、调整排序，直接影响发货页下拉框与前台展示。
- 商品编辑时可指定运费模板；未指定则用默认模板。结算页与下单使用同一套计算逻辑，订单会保存运费模板快照。

## 物流配置

后台侧边栏「物流追踪」集中展示全部已发货订单，支持：

- **发货 / 修改物流**：录入或更正快递公司、运单号、物流状态（已发货/运输中/已签收/派送异常）与备注；修改时自动预填原信息。已发货订单可反复修改。
- **录入轨迹**：手动添加物流动态节点，客户在订单页可见，无需第三方密钥。
- **确认收货**：已发货订单可标记完成，物流状态自动变为「已签收」。

订单状态机：`pending_payment → paid → shipped → completed`，另有 `awaiting_confirmation`（待核销）、`cancelled`。每一次发货、修改、核销、确认收货都会写入 `order_operate_history` 操作记录，在订单详情中可查。

如需自动轨迹，在 `.env` 中配置（可只配一个通道，也可两个都配互为备用）：

```text
# 快递100 实时查询
KUAIDI100_CUSTOMER=快递100 customer
KUAIDI100_KEY=快递100 key
# 快递鸟即时查询（备用通道）
KUAIDINIAO_EBILL=快递鸟 EBusinessID
KUAIDINIAO_APPKEY=快递鸟 AppKey
# 运单号自动识别快递公司
KUAIDI100_AUTO=1
```

前台订单页点击“刷新物流轨迹”会按配置顺序尝试实时查询通道，并把结果缓存到数据库；后台「物流追踪」页可点「实时查询」核验密钥与轨迹，发货表单可点「识别快递」自动填充快递公司；未配置密钥时展示后台手动录入的轨迹。客户在订单页可对已发货订单点「确认收货」。

## 验收脚本

服务启动后执行：

```bash
npm run verify
```

脚本会验证：商品图库、运费试算、地址库、运费模板、物流公司、支付回调日志、下单与运费落库、演示支付、发货/改物流/录入轨迹、物流查询，并自动清理测试数据。`verify.js` 使用演示支付，请以 `PAYMENT_MODE=demo` 启动服务后再执行（`PAYMENT_MODE=demo npm start`）。可用 `BASE_URL` 指定测试地址。

## 目录结构

```text
server/
  db.js              SQLite 建表、迁移与商品/管理员/运费模板/物流公司初始化
  sqlite-compat.js   sql.js 兼容层，模拟同步数据库 API
  upload.js          图片/视频上传、类型/大小/文件头校验与存储
  sanitize.js        富文本白名单过滤，兼容老纯文本数据
  orders.js          商品、图库、订单、库存、支付状态、发货逻辑
  shipping.js        运费模板计算（固定/按重/按件/满额包邮/地区加价）与试算
  settings.js        地址库、运费模板、物流公司、支付回调日志管理
  auth.js            后台 JWT Cookie 鉴权
  logistics.js       快递100 + 快递鸟查询适配器、运单号自动识别
  payments/
    wechat.js        微信支付 V3 下单、回调验签与解密
    alipay.js        支付宝 RSA2 下单与回调验签
    index.js         支付模式路由与回调解析
  routes/api.js      前后端 API
public/
  index.html/app.js        电商化商城首页（筛选/搜索/排序）、购物车抽屉与订单查询
  product.html/product.js  商品详情二级页面（5 图 + 1 视频画廊）
  checkout.html/checkout.js 独立结算页：地址簿、智能识别、省市区联动、运费试算与提交订单
  order.html/order.js      订单详情、状态进度、物流轨迹与确认收货
  pay.js                   统一支付弹层（收款码/微信扫码/支付宝/演示支付、倒计时与轮询）
  regions.js               全国省市区三级行政区划数据
  shop.css                 前台商城样式（后台仍使用 styles.css）
  sharecode.js             分享码透传（fetch / 链接 / 动态媒体）
  admin.html/admin.js      后台管理（含地址库/运费模板/物流公司/支付回调）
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
| POST | `/api/shipping/quote` | 运费试算（按购物车与省份） |
| POST | `/api/admin/upload/video` | 后台上传商品视频（multipart 字段 `video`） |
| GET/POST/PUT/DELETE | `/api/admin/addresses` | 地址库管理 |
| GET/POST/PUT/DELETE | `/api/admin/shipping/templates` | 运费模板管理（含地区规则） |
| GET/POST | `/api/admin/logistics/companies` | 物流公司列表/新增 |
| PUT | `/api/admin/logistics/companies/:id/toggle` | 启用/停用物流公司 |
| POST | `/api/admin/logistics/query` | 后台手动触发实时物流查询 |
| POST | `/api/logistics/detect` | 根据运单号自动识别快递公司 |
| GET | `/api/admin/payments/callbacks` | 支付回调日志与支付通道配置 |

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

## 云服务接入（云数据库）

应用已开通 WorkBuddy 云服务，云数据库中有三张表用于持久化业务数据：

| 云端表 | 内容 |
| --- | --- |
| `shop_products` | 商品主数据、最多 5 张主图与 1 个视频的图库快照、标签、运费模板、上下架状态 |
| `shop_orders` | 订单主信息、商品明细、物流单与轨迹、操作历史（均以 JSONB 存储） |
| `shop_config` | 地址库、运费模板（含区域加价）、物流公司配置 |

工作机制：

- **实时层**：本地 SQLite（`data/shop.db`）继续承载下单扣库存、支付、发货等同步事务逻辑。
- **自动同步**：任意写接口成功后（以及启动时），`server/cloud.js` 通过官方 `@tencent-ai/workbuddy-cloud-sdk` 把全量快照 upsert 到云数据库，并清理云端已删除的商品/订单；写入防抖 600ms、串行执行。
- **启动恢复**：若本地库为空（例如容器重建或磁盘丢失），启动时先从云数据库恢复商品、图库、订单及物流轨迹，再执行默认 seed。
- **开关与配置**：云服务 `publicConfig` 位于 `server/cloud-config.js`（仅服务端使用，不下发浏览器）；可用环境变量 `CLOUD_SYNC=off` 关闭，或用 `CLOUD_ENDPOINT` / `CLOUD_PUBLISHABLE_KEY` 覆盖。
- **后台入口**：后台「经营概览」显示云同步状态与最近同步时间，可点「立即同步到云端」；对应接口 `GET /api/admin/cloud/status`、`POST /api/admin/cloud/sync`。

> 说明：云存储（Storage）要求登录用户会话且不提供公开文件 URL，商品图片/视频仍由本地 `/uploads` 提供公开访问，未接入云存储。
