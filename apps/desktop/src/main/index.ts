/**
 * Entry point of the Electron main process.
 *
 * Responsibilities: create the window, apply security settings, and register
 * the IPC handlers that the UI calls. Git work lives in @trellis/git and the
 * handlers in ./ipc, so keep this file about app/window lifecycle only.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, shell, nativeTheme, powerMonitor } from 'electron'
import { registerIpcHandlers, type IpcServices } from './ipc/handlers'
import { SettingsStore } from './services/settings-store'
import { keepLogReaders } from './services/log-cache'

// Tests (and anyone who wants a separate profile) can point Trellis at a
// different data folder so they don't touch the real settings.
if (process.env.TRELLIS_USER_DATA_DIR) {
  app.setPath('userData', process.env.TRELLIS_USER_DATA_DIR)
}

/**
 * The app icon as a PNG. Installers get their icons from build/icon.png at
 * packaging time, but a window still needs telling which icon to show when
 * running from source (otherwise it's Electron's default) and on Linux. The
 * packaged app carries a copy in its resources folder (electron-builder.yml).
 */
function appIconPath(): string | undefined {
  const path = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(app.getAppPath(), 'build', 'icon.png')
  return existsSync(path) ? path : undefined
}

/**
 * Keep background work in step with whether anyone can see the window:
 * refreshes slow down while another app is in front and stop while the
 * window is minimised or hidden (see services/refresh-scheduler.ts).
 * Checking the window's state on every event, rather than mapping each
 * event to a state, keeps this right whatever order the OS sends them in.
 */
function trackActivity(window: BrowserWindow, services: IpcServices): void {
  const update = () => {
    if (window.isDestroyed() || window.isMinimized() || !window.isVisible()) {
      services.setActivity('hidden')
    } else {
      services.setActivity(window.isFocused() ? 'active' : 'background')
    }
  }
  window.on('minimize', update)
  window.on('restore', update)
  window.on('hide', update)
  window.on('show', update)
  window.on('focus', update)
  window.on('blur', update)
  // On macOS the app keeps running with no window: nothing to show, so pause.
  window.on('closed', () => services.setActivity('hidden'))
}

/**
 * How long a window may take to close (or the app to quit) before it's
 * forced to. Normally closing takes milliseconds; it only waits this long
 * when the UI is stuck and can't answer "may I close?", which used to leave
 * a window that wouldn't close at all.
 */
const FORCE_CLOSE_MS = 5000

/** Forces the app to quit if quitting hangs (see FORCE_CLOSE_MS). */
let forceQuitTimer: NodeJS.Timeout | undefined

/**
 * Close `window` even if its UI is stuck. Returns a function that calls
 * the forced close off, for when the user chooses to keep the window open
 * (the "unsaved edits" question).
 */
function closeEvenIfStuck(window: BrowserWindow, services: IpcServices): () => void {
  let timer: NodeJS.Timeout | undefined
  window.on('close', () => {
    timer ??= setTimeout(() => {
      timer = undefined
      if (window.isDestroyed()) return
      services.log(`The window didn't close within ${FORCE_CLOSE_MS / 1000} s; closing it anyway.`)
      window.destroy()
    }, FORCE_CLOSE_MS)
  })
  return () => {
    clearTimeout(timer)
    timer = undefined
  }
}

function createWindow(services: IpcServices): BrowserWindow {
  const icon = appIconPath()
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    title: 'Trellis',
    show: false, // shown once the page has rendered, to avoid a white flash
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0a0a0a' : '#ffffff',
    autoHideMenuBar: true,
    // Window and taskbar icon on Windows and Linux (macOS uses the dock icon).
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      // Security: the UI is treated like an untrusted web page.
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })

  window.once('ready-to-show', () => window.show())
  trackActivity(window, services)
  const keepOpen = closeEvenIfStuck(window, services)

  // The UI blocks closing while there are unsaved edits in the Files view
  // (a "beforeunload" handler, features/files/drafts.ts). Electron then
  // asks us what to do, rather than showing its own dialog.
  window.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      buttons: ['Close without saving', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: 'You have unsaved edits',
      detail: 'Some files you edited in the Files view haven’t been saved. Close anyway?',
    })
    // preventDefault here means "ignore the UI's objection and close".
    if (choice === 0) {
      event.preventDefault()
    } else {
      // The user is staying: don't force the window closed or the app to quit.
      keepOpen()
      clearTimeout(forceQuitTimer)
      forceQuitTimer = undefined
    }
  })

  // Open web links in the user's browser, never inside the app window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  // In development electron-vite serves the UI with hot reload.
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }
  return window
}

// Only allow one copy of Trellis; a second launch focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (window) {
      if (window.isMinimized()) window.restore()
      window.focus()
    }
  })

  void app.whenReady().then(async () => {
    app.setAppUserModelId('dev.trellis.app') // Windows taskbar grouping
    // macOS: the packaged app's dock icon comes from its .icns; running from
    // source, set it here so it isn't Electron's.
    const icon = appIconPath()
    if (process.platform === 'darwin' && !app.isPackaged && icon) app.dock?.setIcon(icon)
    const services = await registerIpcHandlers(new SettingsStore(app.getPath('userData')))
    app.on('will-quit', () => {
      services.dispose()
      keepLogReaders([]) // stop any running git log processes
    })
    createWindow(services)

    // Pause background work while the computer sleeps (see activity-tracker.ts).
    powerMonitor.on('suspend', () => services.suspend())
    powerMonitor.on('resume', () => services.resume())

    // If quitting hangs (a stuck window, or something that never finishes
    // stopping), quit anyway rather than leave Trellis running.
    app.on('before-quit', () => {
      forceQuitTimer ??= setTimeout(() => {
        services.log(`Trellis didn't quit within ${FORCE_CLOSE_MS / 1000} s; forcing it to.`)
        app.exit(0)
      }, FORCE_CLOSE_MS)
    })

    // macOS: re-create a window when the dock icon is clicked.
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(services)
    })
  })

  // Quit when all windows close, except on macOS where apps stay in the dock.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
