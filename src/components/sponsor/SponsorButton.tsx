/**
 * 顶栏的赞助入口，以及悬停展开的「致谢」浮层。
 *
 * 浮层两栏：
 * - 左栏是**心意**：一句克制的说明、一枚被暖光托着的赞赏码、留名提示，以及进名单页的入口；
 * - 右栏是**致谢**：每位赞助者一行，名字给足宽度不截断，首位与最新各挂一枚小徽记，
 *   默认按日期降序（最近的在最上面），可一键切到「最早在前」。
 *
 * 视觉与动效全部在 styles/sponsor.css 的 `.sponsor-*` 里，这个文件只管数据与结构。
 */

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { ArrowUpDown, Calendar, ExternalLink, Heart, RotateCw, Sparkles } from 'lucide-react'
import { useHoverMenu } from '../../lib/hoverMenu'
import { t } from '../../i18n'
import {
  fetchLatestSponsorsMarkdown,
  getInitialSponsorsMarkdown,
  openSponsorsTab,
  parseSponsorsMarkdown,
  type SponsorItem,
} from '../../lib/sponsorDoc'
import sponsorQr from '../../assets/sponsor-qrcode.png'

/** 指针离开后延后关：按钮与浮层间有缝，避免半路断掉 */
const HOVER_CLOSE_MS = 120
/** 退场动画时长 */
const MENU_EXIT_MS = 160

/** 名字的第一个字（按码点切，emoji 与生僻字不会被劈成两半） */
function initialOf(name: string): string {
  const trimmed = name.trim()
  return trimmed ? Array.from(trimmed)[0] : '♥'
}

export default function SponsorButton() {
  const { open, setOpen, mounted, wrapProps, buttonProps, panelProps } = useHoverMenu({
    closeMs: HOVER_CLOSE_MS,
    exitMs: MENU_EXIT_MS,
    buttonOpens: true,
  })

  // 赞助者名单 Markdown 文本（优先本地缓存秒开，并动态与 GitHub 仓库保持同步）
  const [sponsorsMd, setSponsorsMd] = useState<string>(() => getInitialSponsorsMarkdown())
  // 排序模式：默认 'desc' 降序（最新赞助在最上面）
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc')
  const [syncing, setSyncing] = useState(false)

  const syncFromGitHub = useCallback(() => {
    setSyncing(true)
    void fetchLatestSponsorsMarkdown().then((res) => {
      setSyncing(false)
      if (res.ok && res.content) {
        setSponsorsMd(res.content)
      }
    })
  }, [])

  // 展开浮层时自动从 GitHub 仓库拉取最新名单
  useEffect(() => {
    if (!mounted) return
    syncFromGitHub()
  }, [mounted, syncFromGitHub])

  // 解析名单为结构化列表
  const items = useMemo(() => parseSponsorsMarkdown(sponsorsMd), [sponsorsMd])

  // 最近一次赞助的日期 + 首位赞助者（名单里最早的那一位，单独给一枚「首位」徽记）
  const { latestDate, earliest } = useMemo(() => {
    let latest = ''
    let first: SponsorItem | null = null
    for (const item of items) {
      if (!item.date) continue
      if (item.date > latest) latest = item.date
      if (!first || item.date < first.date) first = item
    }
    return { latestDate: latest, earliest: first }
  }, [items])

  // 根据当前排序状态组织展示列表
  const sortedItems = useMemo(() => {
    const list = [...items]
    list.sort((a, b) => {
      if (!a.date && !b.date) return 0
      if (!a.date) return 1
      if (!b.date) return -1
      return sortOrder === 'desc' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)
    })
    return list
  }, [items, sortOrder])

  return (
    <div className="no-drag relative shrink-0" {...wrapProps}>
      <button
        type="button"
        title={t('赞助支持')}
        {...buttonProps}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-open={open ? 'true' : 'false'}
        className="sponsor-trigger group relative flex h-7 items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-[12px] font-medium transition-all duration-150"
      >
        <Heart size={14} className="sponsor-heart" />
        <span className="hidden font-medium sm:inline">{t('赞助')}</span>
      </button>

      {mounted && (
        <div className="absolute right-0 top-full z-30 pt-1.5">
          <div
            role="dialog"
            aria-label={t('赞助支持')}
            className={`sponsor-pop ${panelProps.className}`}
          >
            <div className="sponsor-pop__grid">
              {/* 左栏：心意 */}
              <section className="sponsor-pop__give">
                <header className="sponsor-pop__head">
                  <span className="sponsor-pop__seal" aria-hidden="true">
                    <Heart size={16} />
                  </span>
                  <div>
                    <h3 className="sponsor-pop__title">{t('支持「归一 unyra」')}</h3>
                    <p className="sponsor-pop__sub">{t('独立开发 · 一份长期打磨的心意')}</p>
                  </div>
                </header>

                <p className="sponsor-pop__letter">
                  {t(
                    '如果你觉得「归一」对你的学习和思考有所帮助，欢迎赞助支持后续的功能研发与维护。',
                  )}
                </p>

                {/* 赞赏码：背后一圈缓慢流转的暖光 */}
                <div className="sponsor-pop__qr">
                  <span className="sponsor-pop__qr-halo" aria-hidden="true" />
                  <span className="sponsor-pop__qr-glint" aria-hidden="true" />
                  <div className="sponsor-pop__qr-frame">
                    <img src={sponsorQr} alt={t('Maxwell 的赞赏码')} loading="eager" />
                  </div>
                  <span className="sponsor-pop__qr-cap">{t('微信扫一扫 · 赞助支持 ☕')}</span>
                </div>

                <p className="sponsor-pop__hint">
                  {t('赞赏时可备注想留在致谢名单上的称呼或联系方式')}
                </p>

                <button
                  type="button"
                  className="sponsor-pop__more"
                  title={t('在应用内打开赞助者名单文件')}
                  onClick={() => {
                    setOpen(false)
                    openSponsorsTab()
                  }}
                >
                  <span className="sponsor-pop__more-main">
                    <Heart size={12} className="sponsor-pop__more-heart" />
                    <span>{t('查看赞助者名单与致谢记录')}</span>
                  </span>
                  <span className="sponsor-pop__more-go" aria-hidden="true">
                    <ExternalLink size={11} />
                  </span>
                </button>
              </section>

              {/* 右栏：致谢 */}
              <section className="sponsor-pop__honor">
                <header className="sponsor-pop__honor-head">
                  <div className="sponsor-pop__honor-title">
                    <span className="sponsor-pop__honor-icon" aria-hidden="true">
                      <Sparkles size={13} />
                    </span>
                    <h3>{t('赞助名单')}</h3>
                    <span className="sponsor-pop__count">{sortedItems.length}</span>
                  </div>

                  <div className="sponsor-pop__tools">
                    <button
                      type="button"
                      className="sponsor-pop__tool"
                      onClick={syncFromGitHub}
                      disabled={syncing}
                      title={t('从 GitHub 仓库重新获取最新赞助者名单')}
                    >
                      <RotateCw size={11} className={syncing ? 'sponsor-spin' : undefined} />
                      <span>{syncing ? t('同步中...') : t('刷新')}</span>
                    </button>

                    <button
                      type="button"
                      className="sponsor-pop__tool"
                      onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                      title={
                        sortOrder === 'desc'
                          ? t('当前：按日期降序（最新在上），点击切换升序')
                          : t('当前：按日期升序（最早在上），点击切换降序')
                      }
                    >
                      <ArrowUpDown size={11} />
                      <span>{sortOrder === 'desc' ? t('最新在前') : t('最早在前')}</span>
                    </button>
                  </div>
                </header>

                {/* 最近一次赞助的日期（名单是活的：同步下来就变） */}
                <div className="sponsor-pop__latest">
                  <span className="sponsor-pop__latest-label">
                    <span className="sponsor-pop__live" aria-hidden="true" />
                    <Calendar size={12} />
                    <span>{t('最近赞助日期')}</span>
                  </span>
                  <span className="sponsor-pop__latest-date">{latestDate || '—'}</span>
                </div>

                {/* 名单：逐行浮现 */}
                <div className="sponsor-pop__list">
                  {sortedItems.length === 0 ? (
                    <div className="sponsor-pop__empty">
                      <Heart size={20} />
                      <span>
                        {syncing ? t('正在从 GitHub 同步最新名单...') : t('暂无赞助记录')}
                      </span>
                    </div>
                  ) : (
                    sortedItems.map((item, idx) => (
                      <div
                        key={`${item.name}-${item.date}-${idx}`}
                        className="sponsor-row"
                        style={{ '--i': idx } as CSSProperties}
                      >
                        <span className="sponsor-row__avatar" aria-hidden="true">
                          {initialOf(item.name)}
                        </span>
                        <span className="sponsor-row__name" title={item.name}>
                          {item.name}
                        </span>
                        {item === earliest && (
                          <span className="sponsor-row__chip sponsor-row__chip--first">
                            {t('首位')}
                          </span>
                        )}
                        {item.date !== '' && item.date === latestDate && (
                          <span className="sponsor-row__chip sponsor-row__chip--new">
                            {t('最新')}
                          </span>
                        )}
                        <span className="sponsor-row__beat" aria-hidden="true">
                          <Heart size={11} />
                        </span>
                        <span className="sponsor-row__date">{item.date}</span>
                      </div>
                    ))
                  )}
                </div>

                <footer className="sponsor-pop__foot">
                  <span>{t('源自 GitHub 官方仓库')}</span>
                  <span>{t('持续同步更新中')}</span>
                </footer>
              </section>
            </div>

            <footer className="sponsor-pop__sign">
              <span>{t('感谢相遇，愿好运常伴！')}</span>
              <span className="sponsor-pop__sign-by">Made with ❤️ by Maxwell</span>
            </footer>
          </div>
        </div>
      )}
    </div>
  )
}
