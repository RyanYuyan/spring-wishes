# 20261228 分享链接与缓存阁主视角隔离

## 可验证行为

1. 本机 `spring-wishes.room.owner.v1` 已缓存某储藏阁 key 的阁主凭证时，直接打开纯分享链接 `vault.html#r=<32位key>`：
   - `room_read` 请求不带 `p_owner_key`（传 `null`），服务端按无凭证返回 `owner:false`；
   - 访客蒙皮格子展示，「🔗 分享储藏阁」与「阁主设置」隐藏，「🏮创建我的储藏阁」显示；
   - 地址栏保持 `#r=<key>`，不会被补成 `&o=1`。
2. 同缓存状态下打开 `vault.html#r=<key>&f=<分享码>`：同样只走好友视角，`p_owner_key` 为 `null`。
3. 同缓存状态下打开阁主专属链接 `vault.html#r=<key>&k=<ownerKey>&o=1`：经 `room_owner_recover` 服务端核验通过后进入阁主视角。
4. 返回主页（未主动离开）后点击「🏮我的祝福储藏阁」：走 `vaultUrl(key, true)` 显式带 `k=&o=1`，仍直接进入阁主视角。
5. 主动「离开当前储藏阁」滑块登出：清 `spring-wishes.room.last.v1`；`spring-wishes.room.owner.v1` 是否清除沿用现有逻辑不变。

## 边界

- `ownerSecret` 初始化只在显式阁主路由（`parseOwnerHash` 有合法 `k`）且无 `ownerRoute` 时读取本机缓存；`#r=` 或 `#r=...&f=` 一律不读缓存凭证。
- 显式阁主路由的 `k` 仍必须由服务端 `room_owner_recover` 验证；验证失败不加载储藏阁，也不因本机缓存冒充阁主。
- `loadVault()` 仍以服务端 `data.owner` 为权威；无凭证时 `data.owner` 必为 `false`。
- 旧/坏 `STORE_KEYS.last` 自动恢复仍只接受 32 位 key；储藏阁分享码不作为 32 位 key 的阁主凭证。

## 未实现项

- 本机 `STORE_KEYS.owner` 缓存不因打开好友分享链接而清除（沿用现有逻辑，供首页「🏮我的祝福储藏阁」入口使用）。
- 未改变好友分享链接的 `&f=` 参数语义；该参数仍只用于定位储藏阁。
