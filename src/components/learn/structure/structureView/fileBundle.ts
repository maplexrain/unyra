/** 多文件合并卡的文件列表尺寸：派生高度与渲染行高必须用同一份常量。 */
export const FILE_BUNDLE_PAGE_SIZE = 10
export const FILE_BUNDLE_ROW = 20
export const FILE_BUNDLE_HEADER = 20
export const FILE_BUNDLE_PAGER = 18
export const FILE_BUNDLE_MAX_ROWS = 10

export function fileBundleHeight(count: number): number {
  if (count <= 0) return 0
  const shown = Math.min(FILE_BUNDLE_MAX_ROWS, count)
  return FILE_BUNDLE_HEADER + shown * FILE_BUNDLE_ROW + (count > FILE_BUNDLE_MAX_ROWS ? FILE_BUNDLE_PAGER : 0)
}
