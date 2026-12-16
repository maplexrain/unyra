import { describe, expect, it } from 'vitest'
import { parseManifest } from '../shared/pluginManifest'

/**
 * Regression: v4 page / speech permissions were once valid at the render layer but
 * dropped by the main-process manifest whitelist, so loading a plugin reported
 * "permission page not declared". This pins the sanitized result directly.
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
