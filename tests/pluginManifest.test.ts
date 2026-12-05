import { describe, expect, it } from 'vitest'
import { parseManifest } from '../shared/pluginManifest'

/**
 * 回归：v4 的 page / speech 曾经在渲染层合法、却被主进程 manifest 白名单丢掉，
 * 插件一加载就报「没有声明权限 page」。这里直接盯住清洗结果。
 */
describe('插件 manifest 清洗', () => {
  it('保留 page / speech / network 这些已知权限', () => {
    expect(parseManifest({ permissions: ['page', 'speech', 'network'] }).permissions).toEqual(['page', 'speech', 'network'])
  })

  it('丢掉未知权限并去重，保持声明顺序', () => {
    expect(parseManifest({ permissions: ['page', 'wat', 'page', 'speech'] }).permissions).toEqual(['page', 'speech'])
  })

  it('权限不是数组时不写这个字段', () => {
    expect(parseManifest({ permissions: 'page' })).not.toHaveProperty('permissions')
  })

  it('字符串字段 trim 后保留，空串丢掉', () => {
    expect(parseManifest({ name: '  单词本  ', version: '   ', apiVersion: '4' })).toEqual({
      name: '单词本',
      apiVersion: '4',
    })
  })

  it('非对象输入返回空 manifest', () => {
    expect(parseManifest(null)).toEqual({})
    expect(parseManifest([])).toEqual({})
    expect(parseManifest('x')).toEqual({})
  })
})
