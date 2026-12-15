/**
 * App identity: the AppUserModelID. Windows uses it to identify which app owns taskbar grouping,
 * notifications, and pinned items; **the icon is also taken from the shortcut carrying this AUMID**
 * (not from the window icon).
 *
 * Why this lives in its own file instead of the string in main.ts: it must match the appId in
 * electron-builder.yml verbatim — the Start Menu shortcut created by the installer carries that
 * appId. A mismatch raises no error; the running window and shortcut simply fail to match, so
 * Windows falls back to the icon bundled in the exe, which from a source run looks like the Electron
 * atom. tests/appIdentity.test.ts pins this consistency.
 */
export const APP_ID = 'com.unyra.guiyi'

/**
 * The AUMID actually used at runtime: **source runs get a separate one** (suffix .dev), so they do
 * not impersonate the installed build's identity.
 *
 * Why the split is necessary (hit for real in 2026-10):
 * The source-run exe is electron.exe from node_modules. When the user pins the dev build to the
 * taskbar / Start Menu, Windows writes a shortcut targeting electron.exe with the exe's bundled
 * icon (Electron atom), while copying the AUMID from that window — i.e. the installed build's
 * identity. From then on, **the installed build's taskbar icon also becomes the Electron atom**:
 * Windows looks up the shortcut by AUMID and takes its icon, and the window's own icon no longer
 * counts (observed: the same window icon shows the atom when the AUMID collides with that shortcut,
 * and renders normally with an unregistered AUMID). With a .dev suffix on the dev build, the worst
 * case is only the dev build itself being dirtied.
 */
export const appUserModelId = (packaged: boolean): string => (packaged ? APP_ID : APP_ID + '.dev')
