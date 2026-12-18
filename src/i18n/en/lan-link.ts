/** English strings for LAN link pairing UI (device search, 4-digit verification, paired devices). */
const dict: Record<string, string> = {
  '局域网互联': 'LAN interconnect',
  '扫码传输': 'QR transfer',
  '设备配对': 'Device pairing',
  '附近暴露的设备': 'Nearby exposed devices',
  '搜索设备': 'Search devices',
  '配对服务未启动：{0}': 'Pairing service not started: {0}',
  '正在获取局域网地址...': 'Getting LAN address...',
  '复制地址': 'Copy address',
  '已复制配对服务地址': 'Pairing service address copied',
  '请在手机端输入验证码': 'Enter the code on your phone',
  '为 {0} 配对，剩余 {1} 秒': 'Pairing with {0}, {1}s left',
  '取消配对': 'Cancel pairing',
  '暂未发现暴露的设备': 'No exposed devices found yet',
  '请先在手机上打开 Unyra，并确保手机与电脑连接同一 Wi-Fi':
    'Open Unyra on your phone and make sure it is on the same Wi-Fi as your computer',
  '已配对': 'Paired',
  '解除配对': 'Unpair',
  '重新配对': 'Pair again',
  '发起连接': 'Connect',
  '发起连接失败': 'Failed to start connection',
  '配对成功后手机会获得登录令牌，之后所有请求都需要令牌鉴权':
    'After pairing, the phone receives a login token; all subsequent requests require token auth',
  '手机扫码快速连接': 'Scan to connect quickly',
  '打开手机端 Unyra 首页右上角的扫码入口':
    'Open the scan entry at the top-right of the Unyra mobile home screen',
  '二维码一次性有效，扫码成功后会自动刷新':
    'The QR code is single-use and refreshes automatically after a successful scan',
}

export default dict