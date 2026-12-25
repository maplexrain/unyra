/**
 * 第五轮 · 用户资料改头像（api.userInfo.setAvatar）相关文案。
 *
 * 键是英文原文；本分片只在 zh 档生效，由 `src/i18n/zh/index.ts` 末尾展开（后展开覆盖先展开）。
 */
const fix5UserInfo: Record<string, string> = {
  'Avatar setting is not available in this environment.': '当前环境不可设置头像。',
  'Cannot set the avatar: there is no current user (not logged in, or user data not loaded yet).':
    '无法设置头像：当前没有用户（未登录，或用户资料尚未加载完成）。',
  'No avatar file path given. Usage: api.userInfo.setAvatar("C:/…/photo.png") or an @files/… path.':
    '未提供头像文件路径。用法：api.userInfo.setAvatar("C:/…/photo.png")，或传入 @files/… 路径。',
  'Avatar file not found or unreadable: {0}': '头像文件不存在或无法读取：{0}',
  'The avatar file is not a readable image.': '该头像文件不是可识别的图片。',
  'Only PNG, JPEG, WebP, GIF and BMP images can be set as the avatar.': '只有 PNG、JPEG、WebP、GIF、BMP 图片可以设为头像。',
  'The image is larger than the {0}-byte avatar limit; choose a smaller file.':
    '图片超过头像 {0} 字节的上限，请换一张更小的文件。',
  'Avatar could not be written to disk (no current user, or the write failed).':
    '头像写入磁盘失败（当前无用户，或写盘失败）。',
  'The profile could not be saved after the avatar was set.': '头像设置后保存用户资料失败。',
  'Avatar updated; the previous avatar file is cleaned up automatically.': '头像已更新；旧头像文件会由既有流程自动清理。',
}

export default fix5UserInfo
