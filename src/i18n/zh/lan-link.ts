/**
 * 中文词典分片（lan-link.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
const dict: Record<string, string> = {
  'LAN interconnect': '局域网互联',
  'Service off': '服务未开启',
  'Connected devices: {0}': '已连接 {0} 台设备',
  'Scan QR code to pair a phone and transfer files': '扫码连接手机，传输文件',
  'QR transfer': '扫码传输',
  'Device pairing': '设备配对',
  'Nearby exposed devices': '附近暴露的设备',
  'Search devices': '搜索设备',
  'Pairing service not started: {0}': '配对服务未启动：{0}',
  'Getting LAN address...': '正在获取局域网地址...',
  'Copy address': '复制地址',
  'Pairing service address copied': '已复制配对服务地址',
  'Enter the code on your phone': '请在手机端输入验证码',
  'Pairing with {0}, {1}s left': '为 {0} 配对，剩余 {1} 秒',
  'Cancel pairing': '取消配对',
  'No exposed devices found yet': '暂未发现暴露的设备',
  'Open Unyra on your phone and make sure it is on the same Wi-Fi as your computer': '请先在手机上打开 Unyra，并确保手机与电脑连接同一 Wi-Fi',
  'Paired': '已配对',
  'Unpair': '解除配对',
  'Pair again': '重新配对',
  'Connect': '发起连接',
  'Failed to start connection': '发起连接失败',
  'After pairing, the phone receives a login token; all subsequent requests require token auth': '配对成功后手机会获得登录令牌，之后所有请求都需要令牌鉴权',
  'Scan to connect quickly': '手机扫码快速连接',
  'Open the scan entry at the top-right of the Unyra mobile home screen': '打开手机端 Unyra 首页右上角的扫码入口',
  'The QR code is single-use and refreshes automatically after a successful scan': '二维码一次性有效，扫码成功后会自动刷新',
}

export default dict