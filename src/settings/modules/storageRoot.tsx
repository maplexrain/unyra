/**
 * Built-in setting module: data storage root directory (Settings → Storage).
 * Form reuses the real StoragePanel settings UI; switching reloads the app data scope.
 */
import { storageRoot } from '../../lib/storage'
import { switchRoot } from '../../lib/boot'
import { StoragePanel } from '../../components/settings/StoragePanel'
import { registerSettingModule } from '../registry'
import { noopToast } from './appearanceShared'

function StorageRootForm() {
  return <StoragePanel onRootChanged={switchRoot} onToast={noopToast} />
}

registerSettingModule({
  id: 'storage.root',
  title: '数据存储目录',
  description: '个人画像、文档笔记、对话记录与学习图谱所在的物理存储根目录；留空表示恢复默认目录。',
  fields: [
    {
      key: 'root',
      type: 'string',
      label: '存储目录',
      description: '数据根目录的绝对路径；空字符串表示恢复默认目录（切换后应用会按新目录重新加载，旧目录数据不会被删除）',
    },
  ],
  get: () => ({ root: storageRoot() ?? '' }),
  set: async (patch) => {
    if (typeof patch.root !== 'string') return { ok: false, error: 'root 必须是字符串路径' }
    const res = await switchRoot(patch.root.trim() || undefined)
    if (!res.ok) return { ok: false, error: res.error ?? '切换失败' }
    return { ok: true }
  },
  form: StorageRootForm,
})