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
  title: 'Data storage directory',
  description: 'Physical root directory for profile, docs, chats and learning graphs; empty restores the default directory.',
  fields: [
    {
      key: 'root',
      type: 'string',
      label: 'Storage directory',
      description: 'Absolute path of the data root; empty restores the default directory (the app reloads from the new directory; old data is kept)',
    },
  ],
  get: () => ({ root: storageRoot() ?? '' }),
  set: async (patch) => {
    if (typeof patch.root !== 'string') return { ok: false, error: 'root must be a string path' }
    const res = await switchRoot(patch.root.trim() || undefined)
    if (!res.ok) return { ok: false, error: res.error ?? 'Switch failed' }
    return { ok: true }
  },
  form: StorageRootForm,
})