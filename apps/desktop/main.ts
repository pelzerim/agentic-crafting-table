import { agentInstallation } from './agent-installation.ts';
import { findExecutable, sessionPath } from '../../packages/platform/shell.ts';
import { findCodexExecutable } from '../../packages/session-runtime/codex-executable.ts';
import * as z from 'zod/v4';
import { DesktopNotifications, announcementSchema } from './notifications.ts';
import type { DesktopAnnouncement, NotificationTarget } from './notifications.ts';
import type { WorkspaceSnapshot } from '../../packages/workspace-service/protocol.ts';
import type { RecoveryState } from '../../packages/workspace-service/lifecycle.ts';
import { isOffMap } from '../../src/graph/archive.ts';
import { browserUrl, clipboardUrls } from './browser-url.ts';
import { filePathToReveal } from './reveal-file.ts';
import { videoFilePath, videoResponse } from './video-file.ts';
import { EMBEDDED_SITES, GUEST_PREFERENCES, attachEmbeddedPage, browserUserAgent, embeddedDownload, embeddedNavigation, embeddedPermissionAllowed } from './embedded-sites.ts';
import { savePastedImage } from './pasted-images.ts';
import { pluginDiscoverySchema } from '../../src/resource-plugins/url-input.ts';
import { createKeepAwake, createWorkAwake } from './keep-awake.ts';
import { ScreenReaderWatch, assistiveTechnologyOverride, voiceOverRunning } from './assistive-technology.ts';
import { NEIGHBORHOOD_STYLE_PARAMETER, neighborhoodStylePin } from './neighborhood-style-pin.ts';
import { adventTestQuery } from './renderer/advent/advent-date-pin.ts';
import { COLOR_SCHEME_PARAMETER, WINDOW_BACKGROUND, fillWindowBackground, themeSource } from './appearance.ts';
import { settingsWriteSchema } from '../../packages/core/settings.ts';
import { providerAccountsSchema, providerRefreshSchema, providerSelectSchema } from '../../packages/core/connections.ts';
import type { Appearance, SettingsSnapshot } from '../../packages/core/settings.ts';
import { clockTime, reminderChangeSchema, reminderDoneSchema, reminderSaveSchema, reminderSnoozeSchema } from '../../packages/core/reminders.ts';
import type { ReminderDue } from '../../packages/core/reminders.ts';
import { standupRequestSchema } from '../../packages/core/standup.ts';
import { app, BrowserWindow, ipcMain, nativeImage, net, protocol, session, shell, dialog, screen, clipboard, Notification, Menu, MenuItem, nativeTheme, powerMonitor, powerSaveBlocker } from 'electron';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isPluginRequest, pluginRequestSchemas } from '../../packages/core/plugin-requests.ts';
import type { PluginBuild } from '../../packages/workspace-service/plugin-loader.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { WorkspaceConnection } from '../../packages/workspace-service/connection.ts';
import type { ConnectionEvent } from '../../packages/workspace-service/connection.ts';
import type { FrameParse } from '../../packages/workspace-service/local-rpc.ts';
import { serializeError } from '../../packages/workspace-service/protocol.ts';
import { envelopeSchema, viewSchema } from '../../packages/core/control.ts';
import { savedSessionsSchema, creationOptionsSchema } from '../../packages/session-runtime/saved-sessions.ts';
import { resourceCreateSchema } from '../../packages/core/resource-creation.ts';
import { runtimeTransportSchema } from '../../packages/core/runtime.ts';
import { skillListSchema } from '../../packages/core/skills.ts';
import { SupervisorConnection } from '../../packages/session-runtime/client.ts';
import { windowSessionRouter } from './session-router.ts';
import type { SessionSupervisor } from './session-router.ts';
import { SessionWake } from './session-wake.ts';
import { managedSessionsSchema, sessionPageSchema, manageSessionSchema, inputSchema, readSessionSchema, resizeSchema, sessionIdSchema } from '../../packages/session-runtime/protocol.ts';
import { installLifecycle } from './lifecycle.ts';
import { createQuitQuestion } from './quit-question.ts';
import { clearUpdateFailure, leaveForUpdate, readUpdateFailure, resolveLauncher, startUpdateRestart, updateBackupsPath, updateCheckout, updateInProgress } from './update-restart.ts';
import { installedByHomebrew } from '../../packages/core/updates.ts';
import type { UpdateStatus } from '../../packages/core/updates.ts';
import { closeHidesWindow, createWindowPresence } from './window-presence.ts';
import { readWindowState, resolveWindowState, trackWindowState } from './window-state.ts';
import { recordingsSchema, deleteRecordingSchema } from '../../packages/session-runtime/protocol.ts';
import { RotatingLog } from '../../packages/diagnostics/rotating-log.ts';
import { INSTALL_LINK_SCHEME, installLinkArgument, parseInstallLink } from './install-link.ts';
import { SnapshotChanges } from '../../src/graph/snapshot-change.ts';
import type { InstallLinkRequest } from './install-link.ts';

protocol.registerSchemesAsPrivileged([{ scheme: 'craft', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const origin = 'craft://app';
app.setName('Agentic Crafting Table');
const testDirectory = process.env.ACT_TEST_DATA_DIR;
// Test windows still render and accept automation input, but never take over the
// user's desktop. The opt-in is useful when watching a failing journey locally.
const backgroundTest = Boolean(testDirectory) && process.env.ACT_TEST_SHOW_WINDOW !== '1';
const colorScheme = () => nativeTheme.shouldUseDarkColors ? 'dark' as const : 'light' as const;
if (backgroundTest && process.platform === 'darwin') app.setActivationPolicy('accessory');
app.setPath('userData', testDirectory ? resolve(testDirectory) : join(app.getPath('appData'), 'agent-crafting-table'));
const spike = process.argv.includes('--renderer-spike');
const presence = createWindowPresence(backgroundTest);
// Hidden journeys cannot observe native visibility, so they read the tracked presence.
if (testDirectory) (globalThis as { actWindowPresence?: typeof presence }).actWindowPresence = presence;
/** Dock click, second instance, notification click and Window menu show the same window. */
let showWindow: () => Promise<BrowserWindow | undefined> = async () => undefined;
/** The newest install link, parsed, until the window takes it. Links can arrive before the app is ready. */
let installLink: InstallLinkRequest | null = null;
let deliverInstallLink = () => {};
function receiveInstallLink(link: string) {
  try { installLink = parseInstallLink(link); } catch (error) { installLink = { error: (error as Error).message }; }
  deliverInstallLink();
}
// Test and development runs never take over the system's act:// handler; packaged builds also declare it in Info.plist.
if (app.isPackaged && !testDirectory) app.setAsDefaultProtocolClient(INSTALL_LINK_SCHEME);
app.on('open-url', (event, link) => { event.preventDefault(); receiveInstallLink(link); });
const launchLink = installLinkArgument(process.argv);
if (launchLink) receiveInstallLink(launchLink);

function assertCaller(event: Electron.IpcMainInvokeEvent) {
  const url = new URL(event.senderFrame?.url ?? 'about:blank');
  if (event.senderFrame !== event.sender.mainFrame || url.protocol !== 'craft:' || url.host !== 'app') throw new Error('Untrusted caller');
}

async function main() {
  await app.whenReady();
  const root = join(app.getAppPath(), 'dist', 'renderer');
  // Refresh packaged builds too: macOS may retain Electron's cached bundle icon after an update.
  if (!backgroundTest) app.dock?.setIcon(join(app.getAppPath(), 'dist', 'app-icon.png'));
  protocol.handle('craft', async request => {
    const url = new URL(request.url);
    if (url.host === 'app' && url.pathname.startsWith('/plugins/')) return pluginFile(url.pathname);
    if (url.host === 'app' && url.pathname.startsWith('/video/')) return videoFile(url.pathname.slice('/video/'.length), request.headers.get('range'));
    const path = resolve(root, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`);
    if (url.host !== 'app' || !path.startsWith(root + sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(path).href);
  });
  const loadedPlugins = async () => spike ? [] : (await workspace.call<{ plugins: PluginBuild[] }>('plugins.loaded')).plugins;
  /** craft://app/plugins/<id>/<commit>/<file>: only the window entry, stylesheets and dist/ files of a
   * build the service loaded, each checked against its approved sha256 before it is served. */
  const pluginFile = async (pathname: string) => {
    const missing = new Response('Not found', { status: 404 });
    const match = /^\/plugins\/([a-z][a-z0-9.-]{0,99})\/([0-9a-f]{40}|dev)\/(.{1,400})$/.exec(pathname);
    if (!match) return missing;
    const [, id, commit, encoded] = match;
    let file: string;
    try { file = decodeURIComponent(encoded); } catch { return missing; }
    if (!file.split('/').every(part => /^(?!\.\.?$)[A-Za-z0-9._@+-]{1,200}$/.test(part))) return missing;
    const build = (await loadedPlugins().catch(() => [])).find(plugin => plugin.id === id && plugin.commit === commit);
    if (!build || !(file === build.entries.renderer || build.css.includes(file) || file.startsWith('dist/'))) return missing;
    try {
      const base = await realpath(build.root), path = await realpath(join(build.root, file));
      if (!path.startsWith(base + sep)) return missing;
      const body = await readFile(path);
      if (build.integrity && build.integrity[file] !== createHash('sha256').update(body).digest('hex')) return new Response('Plugin file does not match its approved build', { status: 403 });
      const type = ({ '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' } as Record<string, string>)[/\.[a-z0-9]+$/.exec(file)?.[0] ?? ''] ?? 'application/octet-stream';
      return new Response(body, { headers: { 'content-type': type, 'cache-control': 'no-store' } });
    } catch { return missing; }
  };
  /** craft://app/video/<resource id>: the file that video item on the map names, never a path the page sends. */
  const videoFile = async (id: string, range: string | null) => {
    try {
      const path = videoFilePath((await workspace.read()).state, decodeURIComponent(id), app.getPath('home'));
      return path ? await videoResponse(path, range) : new Response('Not found', { status: 404 });
    } catch { return new Response('Not found', { status: 404 }); }
  };
  // The app's own pages may put text on the clipboard; nothing may read it.
  const clipboardWrite = (permission: string, url: string | undefined) => permission === 'clipboard-sanitized-write' && Boolean(url?.startsWith(origin + '/'));
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(clipboardWrite(permission, details.requestingUrl ?? contents.getURL())));
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => clipboardWrite(permission, `${requestingOrigin}/`));
  const openOutside = (input: string) => {
    let target: string | undefined;
    try { target = browserUrl(input); } catch { target = undefined; }
    if (target) void shell.openExternal(target).catch(() => {});
  };
  const userAgent = browserUserAgent(app.userAgentFallback);
  for (const site of EMBEDDED_SITES) {
    const pages = session.fromPartition(site.partition);
    pages.setUserAgent(userAgent);
    pages.setPermissionRequestHandler((contents, permission, callback) => callback(embeddedPermissionAllowed(site, permission, contents.getURL())));
    pages.setPermissionCheckHandler((contents, permission) => embeddedPermissionAllowed(site, permission, contents?.getURL()));
    pages.on('will-download', (event, item) => { if (embeddedDownload(item.getURL()) === 'browser') { event.preventDefault(); openOutside(item.getURL()); } });
    const referrer = site.referrer;
    if (referrer) pages.webRequest.onBeforeSendHeaders((details, callback) => callback({
      requestHeaders: details.resourceType === 'mainFrame' && site.allows(details.url) && !details.requestHeaders.Referer ? { ...details.requestHeaders, Referer: referrer } : details.requestHeaders,
    }));
  }
  // Any page in a site's session (the item's page and its sign-in windows): sign-in popups open in a small window in
  // that session, other popups go to the browser, top-level pages stay https, and it never hosts a webview.
  app.on('web-contents-created', (_event, contents) => {
    const site = EMBEDDED_SITES.find(candidate => contents.session === session.fromPartition(candidate.partition));
    if (!site) return;
    contents.on('will-attach-webview', event => event.preventDefault());
    contents.on('select-bluetooth-device', (event, _devices, callback) => { event.preventDefault(); callback(''); });
    contents.setWindowOpenHandler(({ url }) => {
      if (site.signIn?.(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 500, height: 640, autoHideMenuBar: true, show: !backgroundTest, focusable: !backgroundTest, webPreferences: { ...GUEST_PREFERENCES, partition: site.partition } } };
      openOutside(url); return { action: 'deny' };
    });
    // A sign-in window has no address bar, so its title shows the page's host and the page cannot set it.
    contents.on('did-create-window', (window, { url }) => {
      const showHost = (address: string) => { try { window.setTitle(new URL(address).host); } catch { window.setTitle(''); } };
      window.on('page-title-updated', event => event.preventDefault()); showHost(url);
      window.webContents.on('did-navigate', (_event, address) => showHost(address));
      window.webContents.on('did-navigate-in-page', (_event, address, isMainFrame) => { if (isMainFrame) showHost(address); });
    });
    const keepHttps = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
      if (embeddedNavigation(event.url, event.isMainFrame) === 'allow') return;
      event.preventDefault(); openOutside(event.url);
    };
    contents.on('will-navigate', keepHttps); contents.on('will-redirect', keepHttps);
    // Loads the embedder starts (`src`, `loadURL`) skip will-navigate; stopping inside this event crashes, so it waits a tick.
    contents.on('did-start-navigation', ({ url, isMainFrame, isSameDocument, initiator }) => {
      if (initiator || isSameDocument || embeddedNavigation(url, isMainFrame) === 'allow') return;
      setImmediate(() => { if (!contents.isDestroyed()) contents.stop(); }); openOutside(url);
    });
  });
  ipcMain.handle('app:focused', event => { assertCaller(event); return backgroundTest || Boolean(BrowserWindow.fromWebContents(event.sender)?.isFocused()); });
  ipcMain.handle('app:info', async event => {
    assertCaller(event);
    const [checkout, updateFailure] = await Promise.all([updateCheckout(app.getPath('exe'), app.isPackaged), readUpdateFailure(app.getPath('userData'))]);
    const homebrew = app.isPackaged && !checkout && installedByHomebrew(app.getPath('exe'), process.platform, existsSync);
    return { name: 'Agentic Crafting Table', version: app.getVersion(), packaged: app.isPackaged, updateRestart: Boolean(checkout) || (Boolean(testDirectory) && process.env.ACT_TEST_UPDATE_RESTART === '1'), homebrew, updateFailure, updateBackups: updateBackupsPath(app.getPath('userData')) };
  });
  ipcMain.handle('app:badge', (event, input: unknown) => {
    assertCaller(event);
    app.setBadgeCount(Number.isInteger(input) ? Math.max(0, Math.min(9999, input as number)) : 0);
  });
  ipcMain.handle('app:open-url', async (event, input: unknown) => {
    assertCaller(event);
    await shell.openExternal(browserUrl(input));
  });
  // Bytes the page already received from a paste the person made; this reads no clipboard.
  ipcMain.handle('app:save-pasted-image', (event, bytes: unknown) => {
    assertCaller(event);
    if (!(bytes instanceof Uint8Array)) throw new Error('Unsupported pasted image');
    const image = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (image.isEmpty()) throw new Error('Unsupported pasted image');
    return savePastedImage(join(app.getPath('userData'), 'pasted-images'), image.toPNG());
  });
  ipcMain.handle('app:copy-url', async (event, input: unknown) => {
    assertCaller(event);
    await clipboard.writeText(clipboardUrls(input));
  });
  const broadcast = (channel: string, value: unknown) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.webContents.getURL().startsWith(origin + '/')) window.webContents.send(channel, value);
    }
  };
  // Terminals turn on their screen reader support while a screen reader runs.
  const pinnedAssistive = assistiveTechnologyOverride(Boolean(testDirectory), process.env.ACT_TEST_ASSISTIVE_TECH);
  const screenReader = new ScreenReaderWatch(process.platform, () => app.accessibilitySupportEnabled, voiceOverRunning, active => broadcast('app:assistive-technology', active));
  ipcMain.handle('app:assistive-technology', async event => { assertCaller(event); return pinnedAssistive ?? await screenReader.refresh(); });
  if (pinnedAssistive === undefined) {
    app.on('accessibility-support-changed', () => { void screenReader.refresh(); });
    // VoiceOver can start after another client already raised the flag, which fires no change event.
    const recheck = setInterval(() => { if (app.accessibilitySupportEnabled) void screenReader.refresh(); }, 5000);
    app.on('will-quit', () => clearInterval(recheck));
  }
  let notificationError: string | undefined, notificationTarget: NotificationTarget | null = null;
  const nativeNotices = new Map<string, Electron.Notification>();
  const notificationStatus = () => ({ supported: Notification.isSupported(), ...(notificationError ? { error: notificationError } : {}) });
  const showNotification = (notice: DesktopAnnouncement, silent = !notifications.preferences?.sound) => {
    // Ordinary hidden tests never send real OS notifications. The notification
    // journey explicitly substitutes the native delivery methods before opting in.
    if (testDirectory && process.env.ACT_TEST_NOTIFICATIONS !== '1') return;
    if (!Notification.isSupported()) { notificationError = 'Native notifications are unavailable on this system.'; return; }
    try {
      const notification = new Notification({ title: notice.title, body: notice.body, silent });
      nativeNotices.set(notice.key, notification);
      const forget = () => { if (nativeNotices.get(notice.key) === notification) nativeNotices.delete(notice.key); };
      notification.on('failed', () => { notificationError = 'macOS could not deliver the notification. Allow ACT in System Settings → Notifications and use a signed app build. In-app alerts remain available.'; forget(); });
      notification.on('show', () => { notificationError = undefined; });
      notification.on('close', forget);
      notification.on('click', () => {
        void (async () => {
          let target = notice.nodeId;
          if (target) {
            const { state } = await workspace.read();
            const node = state.nodes.find(node => node.id === target);
            if (!node || isOffMap(node, state.nodes)) target = undefined;
          }
          notificationTarget = { ...(target ? { nodeId: target } : {}) };
          await showWindow();
          broadcast('app:notification-open', null);
        })().catch(() => { notificationError = 'Could not open the notification item. Open ACT to reconnect.'; });
      });
      notification.show();
      // Keep callbacks alive for recent notifications without unbounded memory.
      if (nativeNotices.size > 100) { const key = nativeNotices.keys().next().value!; nativeNotices.get(key)?.close(); nativeNotices.delete(key); }
    } catch { notificationError = 'Native notification delivery failed. In-app alerts remain available.'; }
  };
  const notifications = new DesktopNotifications({ show: showNotification, close: key => { nativeNotices.get(key)?.close(); nativeNotices.delete(key); } }, () => Boolean(BrowserWindow.getFocusedWindow()));
  ipcMain.handle('app:announce', (event, input) => { assertCaller(event); return notifications.announcement(announcementSchema.parse(input)); });
  ipcMain.handle('app:notification-status', event => { assertCaller(event); return notificationStatus(); });
  ipcMain.handle('app:notification-test', async event => {
    assertCaller(event); notificationError = undefined;
    notifications.announcement({ key: `test:${randomUUID()}`, title: 'Agentic Crafting Table', body: 'Notifications are connected. Click to return to your table.' }, true);
    await new Promise(resolve => setTimeout(resolve, 700)); return notificationStatus();
  });
  ipcMain.handle('app:notification-target', event => { assertCaller(event); const target = notificationTarget; notificationTarget = null; return target; });
  ipcMain.handle('app:install-link', event => { assertCaller(event); const link = installLink; installLink = null; return link; });
  app.on('will-quit', () => { notifications.dispose(); for (const notice of nativeNotices.values()) notice.close(); nativeNotices.clear(); });
  const keepAwake = createKeepAwake(powerSaveBlocker), workAwake = createWorkAwake(powerSaveBlocker);
  const applyAppearance = (appearance: Appearance) => { nativeTheme.themeSource = themeSource(Boolean(testDirectory), process.env.ACT_TEST_APPEARANCE, appearance); };
  applyAppearance('system');
  nativeTheme.on('updated', () => {
    for (const window of BrowserWindow.getAllWindows()) { fillWindowBackground(window, colorScheme()); window.webContents.send('app:color-scheme', colorScheme()); }
  });
  let settingsRevision = -1;
  const applySettings = (snapshot: SettingsSnapshot) => {
    if (snapshot.revision < settingsRevision) return;
    settingsRevision = snapshot.revision; keepAwake.apply(snapshot.value.keepAwake); workAwake.setting(snapshot.value.keepAwakeWhileWorking); applyAppearance(snapshot.value.appearance); notifications.preferences = snapshot.value.notifications;
    broadcast('workspace:settings', snapshot);
  };
  app.on('will-quit', () => { keepAwake.apply(false); workAwake.release(); });
  const workspace = new WorkspaceConnection(app.getPath('userData'), process.execPath, join(app.getAppPath(), 'dist', 'workspace-service.cjs'), true);
  void workspace.setLayer('map');
  const rendererErrorSchema = z.object({ kind: z.enum(['uncaught', 'caught', 'recoverable']), message: z.string().max(2000), stack: z.string().max(8000).optional() });
  let rendererLog: RotatingLog | undefined;
  app.on('will-quit', () => rendererLog?.close());
  ipcMain.on('app:renderer-error', (event, input: unknown) => {
    const url = new URL(event.senderFrame?.url ?? 'about:blank');
    if (event.senderFrame !== event.sender.mainFrame || url.protocol !== 'craft:' || url.host !== 'app') return;
    const entry = rendererErrorSchema.safeParse(input); if (!entry.success) return;
    try {
      rendererLog ??= new RotatingLog(join(app.getPath('userData'), 'renderer.log'));
      rendererLog.write(`${new Date().toISOString()} ${entry.data.kind} ${entry.data.message}\n${entry.data.stack ? `${entry.data.stack}\n` : ''}`);
    } catch (error) { console.error('Renderer diagnostics could not be written', (error as Error).message); }
  });
  ipcMain.handle('app:open-logs', async event => {
    assertCaller(event);
    // Hidden test windows never open Finder.
    if (testDirectory) return;
    const failure = await shell.openPath(app.getPath('userData'));
    if (failure) throw new Error(failure);
  });
  ipcMain.handle('app:agent-installation', async event => {
    assertCaller(event);
    const path = await sessionPath();
    return agentInstallation(() => findExecutable('claude', path), () => findCodexExecutable(path));
  });
  ipcMain.handle('app:choose-directory', async event => {
    assertCaller(event);
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, { properties: ['openDirectory'] });
    return result.canceled ? undefined : result.filePaths[0];
  });
  ipcMain.handle('app:choose-file', async event => {
    assertCaller(event);
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, { properties: ['openFile', 'showHiddenFiles'] });
    return result.canceled ? undefined : result.filePaths[0];
  });
  ipcMain.handle('app:reveal-file', (event, input: unknown) => {
    assertCaller(event);
    const path = filePathToReveal(input, app.getPath('home'));
    // Hidden test windows never open Finder; a test reads what would have been shown.
    if (testDirectory) { ((globalThis as { actRevealedFiles?: string[] }).actRevealedFiles ??= []).push(path); return; }
    shell.showItemInFolder(path);
  });
  const runtime = new SupervisorConnection({ directory: join(app.getPath('userData'), 'runtime'), executable: process.execPath, entrypoint: join(app.getAppPath(), 'dist', 'session-supervisor.cjs'), electronRuntime: true });
  // Terminal calls go to the supervisor each session runs on; the local connection alone answers lifecycle and packaging checks.
  const sessionSupervisors = windowSessionRouter(runtime, sessionId => workspace.call<SessionSupervisor>('sessions.supervisor', { sessionId }));
  app.on('will-quit', () => sessionSupervisors.close());
  const wake = new SessionWake((method, input) => sessionSupervisors.call(method, input), sessionIds => broadcast('session:activity', sessionIds));
  sessionSupervisors.onNotification(notification => wake.notify(notification));
  sessionSupervisors.onConnect(() => { void wake.reconnected().catch(() => {}); });
  // Each renderer's watches end with it, so a closed window never keeps a subscription alive.
  const watches = new WeakMap<Electron.WebContents, Map<string, number>>();
  const watchedBy = (sender: Electron.WebContents) => {
    let counts = watches.get(sender);
    if (!counts) { counts = new Map(); watches.set(sender, counts); sender.once('destroyed', () => { for (const [sessionId, count] of counts!) for (let i = 0; i < count; i++) void wake.detach(sessionId).catch(() => {}); }); }
    return counts;
  };
  const quitQuestion = createQuitQuestion({ windows: () => BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().startsWith(origin + '/')), show: window => presence.reveal(window) });
  ipcMain.on('app:before-quit-answer', (event, answer: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame?.url.startsWith(origin + '/')) return;
    quitQuestion.answer(event.sender.id, answer);
  });
  const lifecycle = spike ? undefined : installLifecycle(workspace, runtime, closeHidesWindow(process.platform) ? window => presence.hide(window) : undefined, { app, dialog }, quitQuestion.ask);
  ipcMain.handle('session:request', async (event, request) => {
    assertCaller(event);
    try {
      let input: unknown;
      switch (request.method) {
        case 'sessions.list': input = {}; break;
        case 'sessions.read': input = readSessionSchema.parse(request.args); break;
        // Keys from the app's terminal are the person's; the workspace service's own pastes never carry this mark.
        case 'sessions.input': input = { ...inputSchema.parse(request.args), source: 'user' }; break;
        case 'sessions.resize': input = resizeSchema.parse(request.args); break;
        case 'sessions.stop': input = { ...sessionIdSchema.parse(request.args), preservePids: [(await workspace.call<{ pid: number }>('hello')).pid] }; break;
        case 'sessions.attach': { const { sessionId } = sessionIdSchema.parse(request.args), counts = watchedBy(event.sender); await wake.attach(sessionId); counts.set(sessionId, (counts.get(sessionId) ?? 0) + 1); return { result: undefined }; }
        case 'sessions.detach': {
          const { sessionId } = sessionIdSchema.parse(request.args), counts = watchedBy(event.sender), count = counts.get(sessionId) ?? 0;
          if (!count) return { result: undefined };
          if (count > 1) counts.set(sessionId, count - 1); else counts.delete(sessionId);
          await wake.detach(sessionId); return { result: undefined };
        }
        default: throw new Error('Unsupported terminal operation');
      }
      return { result: await sessionSupervisors.call(request.method, input) };
    } catch (error) { return { error: serializeError(error) }; }
  });
  workspace.on('settings', applySettings);
  workspace.on('recording-deleted', value => broadcast('workspace:recording-deleted', value));
  workspace.on('session-switched', value => broadcast('workspace:session-switched', value));
  workspace.on('reminder-due', (value: ReminderDue) => {
    notifications.reminder({ key: `reminder:${value.reminder.id}:${value.day.date}`, title: value.reminder.label, body: clockTime(value.day.dueAt) });
    broadcast('workspace:reminder-due', value);
  });
  const startupId = randomUUID();
  workspace.on('status', value => { if (value === 'connected') void workspace.call<SettingsSnapshot>('settings.read').then(applySettings).catch(() => {}); });
  workspace.on('status', value => { if (value === 'disconnected') workAwake.disconnected(); });
  const snapshotChanges = new SnapshotChanges(), wholeSnapshots = new Map<number, number>();
  ipcMain.on('workspace:whole', (event, by: unknown) => {
    if (by !== 1 && by !== -1 || event.senderFrame !== event.sender.mainFrame || !event.senderFrame?.url.startsWith(origin + '/')) return;
    const id = event.sender.id, count = Math.max(0, (wholeSnapshots.get(id) ?? 0) + by);
    // A page that loads again has no listeners left, whatever it counted before.
    if (!wholeSnapshots.has(id)) { event.sender.once('destroyed', () => wholeSnapshots.delete(id)); event.sender.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) wholeSnapshots.set(id, 0); }); }
    wholeSnapshots.set(id, count);
  });
  workspace.on('snapshot', (value: WorkspaceSnapshot, parse?: FrameParse) => {
    const started = performance.now();
    notifications.snapshot(value); workAwake.nodes(value.state.nodes, value.layers?.below.working);
    // A window follows the changes; the whole snapshot goes only to a window where something asked for it.
    broadcast('workspace:change', snapshotChanges.next(value));
    for (const window of BrowserWindow.getAllWindows()) if ((wholeSnapshots.get(window.webContents.id) ?? 0) > 0 && window.webContents.getURL().startsWith(origin + '/')) window.webContents.send('workspace:snapshot', value);
    workspace.recordSnapshotDelivery(parse, performance.now() - started);
  });
  let appLog: RotatingLog | undefined;
  app.on('will-quit', () => appLog?.close());
  workspace.on('connection-event', (event: ConnectionEvent) => {
    try {
      appLog ??= new RotatingLog(join(app.getPath('userData'), 'app.log'));
      appLog.write(`${event.at} workspace connection ${event.status}${event.reason ? `: ${event.reason}` : ''}\n`);
    } catch (error) { console.error('App diagnostics could not be written', (error as Error).message); }
  });
  ipcMain.handle('app:connection-events', event => { assertCaller(event); return workspace.connectionEvents(); });
  workspace.on('status', value => broadcast('workspace:status', value));
  workspace.on('status', value => { if (value === 'connected' && !spike) void workspace.call<RecoveryState>('lifecycle.recover', { startupId }).then(recovery => notifications.resumedAtStartup(recovery)).catch(error => broadcast('workspace:status', error.message)); });
  app.on('will-quit', () => workspace.close());
  ipcMain.handle('workspace:request', async (event, request) => {
    assertCaller(event);
    try {
      if (spike) throw new Error('The renderer fixture has no workspace service');
      const { method, args } = request;
      // The renderer cannot choose a socket, credential, admin method or actor.
      let result: unknown;
      switch (method) {
        case 'read': result = await workspace.read(); break;
        case 'settings.read': case 'directories.recent': case 'plugins': case 'capabilities': case 'lifecycle.status': case 'connections.status': case 'diagnostics.report': case 'diagnostics.health': result = await workspace.call(method); break;
        case 'subscribe': result = await workspace.setLayer(z.object({ layer: z.enum(['map', 'below']) }).strict().parse(args).layer); break;
        case 'diagnostics.cpuProfile': result = await workspace.call(method, z.object({ ms: z.number().int().min(1000).max(120_000) }).strict().parse(args)); break;
        case 'github.inbox.read': result = await workspace.call(method, z.object({ refresh: z.boolean().default(false), opened: z.boolean().default(false) }).strict().parse(args ?? {})); break;
        case 'github.inbox.show': result = await workspace.call(method, z.object({ connectionId: z.string().min(1).max(200), key: z.string().min(1).max(400), position: z.object({ x: z.number().finite(), y: z.number().finite() }) }).strict().parse(args)); break;
        case 'github.inbox.hide': result = await workspace.call(method, z.object({ key: z.string().min(1).max(400) }).strict().parse(args)); break;
        case 'github.inbox.seen': result = await workspace.call(method, z.object({ key: z.string().min(1).max(400), seen: z.boolean() }).strict().parse(args)); break;
        case 'reminders.save': result = await workspace.call(method, reminderSaveSchema.parse(args)); break;
        case 'reminders.change': result = await workspace.call(method, reminderChangeSchema.parse(args)); break;
        case 'reminders.done': result = await workspace.call(method, reminderDoneSchema.parse(args)); break;
        case 'reminders.snooze': result = await workspace.call(method, reminderSnoozeSchema.parse(args)); break;
        case 'standup.open': result = await workspace.call(method, standupRequestSchema.parse(args)); break;
        case 'standup.status': result = await workspace.call(method); break;
        case 'updates.status': case 'updates.check': result = await workspace.call<UpdateStatus>(method); void clearUpdateFailure(app.getPath('userData'), result as UpdateStatus); break;
        case 'updates.restart': {
          z.object({}).strict().parse(args ?? {});
          const checkout = await updateCheckout(app.getPath('exe'), app.isPackaged);
          if (!checkout || !lifecycle) throw new Error('This app was not installed from a checkout it can update.');
          const [{ app: subject }, launcher, settings] = await Promise.all([workspace.call<UpdateStatus>('updates.status'), resolveLauncher(), workspace.call<SettingsSnapshot>('settings.read')]);
          const backups = settings.value.updates.backupDirectory || updateBackupsPath(app.getPath('userData'));
          lifecycle.quit(() => startUpdateRestart(checkout, app.getPath('userData'), subject.latest, launcher, backups)); result = null; break;
        }
        case 'attention.history': result = await workspace.call(method, z.object({ offset: z.number().int().min(0).max(99).default(0), limit: z.number().int().min(1).max(100).default(10) }).strict().parse(args ?? {})); break;
        case 'plugins.discover': result = await workspace.call(method, pluginDiscoverySchema.parse(args)); break;
        case 'connections.refresh': result = await workspace.call(method, providerRefreshSchema.parse(args)); break;
        case 'connections.accounts': result = await workspace.call(method, providerAccountsSchema.parse(args)); break;
        case 'settings.write': case 'connections.select': {
          const saved = await workspace.call<SettingsSnapshot>(method, method === 'settings.write' ? settingsWriteSchema.parse(args) : providerSelectSchema.parse(args));
          applySettings(saved); result = saved; break;
        }
        case 'lifecycle.retry': result = await workspace.call('lifecycle.recover', { retry: true }); break;
        case 'sessions.managed': result = await workspace.call(method, managedSessionsSchema.parse(args)); break;
        case 'sessions.page': result = await workspace.call(method, sessionPageSchema.parse(args)); break;
        case 'sessions.manage': result = await workspace.call(method, manageSessionSchema.parse(args)); break;
        case 'recordings.list': result = await workspace.call(method, recordingsSchema.parse(args)); break;
        case 'recordings.delete': result = await workspace.call(method, deleteRecordingSchema.parse(args)); break;
        case 'creation.options': result = await workspace.call(method, creationOptionsSchema.parse(args)); break;
        case 'skills.list': result = await workspace.call(method, skillListSchema.parse(args)); break;
        case 'creation.sessions': result = await workspace.call(method, savedSessionsSchema.parse(args)); break;
        case 'item.create': result = await workspace.call(method, { ...resourceCreateSchema.parse(args), caller: 'window' }); break;
        case 'runtime.run': result = await workspace.call(method, { ...runtimeTransportSchema.parse(args), caller: 'window' }); break;
        case 'apply': result = await workspace.call(method, { ...envelopeSchema.parse(args), actor: { kind: 'user', id: 'desktop' } }); break;
        case 'view.read': result = await workspace.call(method, { clientId: 'desktop' }); break;
        case 'view.write': result = await workspace.call(method, { clientId: 'desktop', view: viewSchema.parse(args) }); break;
        case 'plugins.installed': result = await workspace.call(method); break;
        case 'plugins.loaded': {
          const loaded = await workspace.call<{ plugins: PluginBuild[]; unavailable: Record<string, string> }>(method), at = (plugin: PluginBuild, file: string) => `${origin}/plugins/${plugin.id}/${plugin.commit}/${file}`;
          result = { unavailable: loaded.unavailable, plugins: loaded.plugins.map(plugin => ({ id: plugin.id, name: plugin.name, version: plugin.version, commit: plugin.commit, dev: plugin.dev,
            itemTypes: plugin.contributes.itemTypes, actionTargets: Object.keys(plugin.contributes.actionContributions),
            ...(plugin.entries.renderer ? { renderer: at(plugin, plugin.entries.renderer) } : {}), css: plugin.css.map(file => at(plugin, file)) })) };
          break;
        }
        default:
          if (!isPluginRequest(method)) throw new Error('Unsupported desktop request');
          result = await workspace.call(method, pluginRequestSchemas[method].parse(args));
      }
      return { result };
    } catch (error) { return { error: serializeError(error) }; }
  });
  if (!spike) void workspace.connect().catch(error => broadcast('workspace:status', error.message));
  /** Installed plugin code is loaded once per process, so applying plugin changes restarts the
   * workspace service (sessions keep running in the supervisor) and reloads the window. */
  ipcMain.handle('app:plugins-reload', async event => {
    assertCaller(event);
    if (spike) return;
    const client = await workspace.connect(), { pid } = await client.call<{ pid: number }>('hello');
    const stopped = once(client, 'disconnected', { signal: AbortSignal.timeout(15_000) });
    await client.call('admin.shutdown'); await stopped;
    // The old service accepts no new work but still owns its socket until it exits.
    for (const deadline = Date.now() + 15_000; Date.now() < deadline;) {
      try { process.kill(pid, 0); } catch { break; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await workspace.connect();
    event.sender.reload();
  });
  const zoomTargets = new Map<number, string>();
  ipcMain.on('terminal:zoom-target', (event, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame?.url.startsWith(origin + '/')) return;
    if (id === null) zoomTargets.delete(event.sender.id);
    else if (typeof id === 'string' && id.length <= 240) zoomTargets.set(event.sender.id, id);
  });
  const openWindow = async () => {
    const placementFile = join(app.getPath('userData'), 'window-state.json');
    const placement = resolveWindowState(readWindowState(placementFile), screen.getAllDisplays(), screen.getPrimaryDisplay().id);
    const window = new BrowserWindow({
      ...placement.state.bounds, minWidth: placement.minWidth, minHeight: placement.minHeight,
      show: !backgroundTest, focusable: !backgroundTest,
      backgroundColor: WINDOW_BACKGROUND[colorScheme()], title: 'Agentic Crafting Table',
      webPreferences: { preload: join(app.getAppPath(), 'dist', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true, backgroundThrottling: !backgroundTest },
    });
    fillWindowBackground(window, colorScheme());
    // maximize() reveals a hidden window, so background tests retain normal bounds.
    if (placement.state.maximized && !backgroundTest) window.maximize();
    window.on('focus', () => window.webContents.send('app:focus', true));
    window.on('blur', () => window.webContents.send('app:focus', false));
    const resumed = () => { if (!window.isDestroyed()) window.webContents.send('app:resume'); };
    powerMonitor.on('resume', resumed); powerMonitor.on('unlock-screen', resumed);
    window.on('closed', () => { powerMonitor.off('resume', resumed); powerMonitor.off('unlock-screen', resumed); });
    trackWindowState(window, placementFile, placement.state, () => screen.getAllDisplays());
    lifecycle?.attach(window);
    window.webContents.on('before-input-event', (event, input) => {
      if (!zoomTargets.has(window.webContents.id) || input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
      const direction = ['+', '=', 'Add'].includes(input.key) ? 1 : ['-', '_', 'Subtract'].includes(input.key) ? -1 : input.key === '0' ? 0 : undefined;
      if (direction !== undefined) { event.preventDefault(); window.webContents.send('terminal:zoom', direction); }
    });
    const contentsId = window.webContents.id;
    window.webContents.on('destroyed', () => zoomTargets.delete(contentsId));
    window.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-attach-webview', (event, preferences, params) => { if (!attachEmbeddedPage(preferences, params)) event.preventDefault(); });
    const query = new URLSearchParams(spike ? { spike: '1' } : {}), pinnedStyle = neighborhoodStylePin(Boolean(testDirectory), process.env.ACT_TEST_NEIGHBORHOOD_STYLE);
    if (pinnedStyle) query.set(NEIGHBORHOOD_STYLE_PARAMETER, pinnedStyle);
    for (const [name, value] of adventTestQuery(Boolean(testDirectory), process.env)) query.set(name, value);
    query.set(COLOR_SCHEME_PARAMETER, colorScheme());
    await window.loadURL(`${origin}/index.html${query.size ? `?${query}` : ''}`);
    return window;
  };
  await openWindow();
  showWindow = async () => {
    let window = BrowserWindow.getAllWindows()[0];
    if (!window && !backgroundTest) window = await openWindow();
    if (window) presence.reveal(window);
    return window;
  };
  app.on('activate', () => { void showWindow(); });
  deliverInstallLink = () => { if (installLink) void showWindow().then(() => broadcast('app:install-link-open', null)); };
  deliverInstallLink();
  const windowMenu = Menu.getApplicationMenu()?.items.find(item => item.role?.toLowerCase() === 'windowmenu')?.submenu;
  if (windowMenu) {
    windowMenu.append(new MenuItem({ type: 'separator' }));
    windowMenu.append(new MenuItem({ id: 'show-main-window', label: 'Agentic Crafting Table', click: () => { void showWindow(); } }));
    Menu.setApplicationMenu(Menu.getApplicationMenu());
  }
  const report = process.argv.find(arg => arg.startsWith('--smoke-report='))?.slice('--smoke-report='.length);
  if (report) {
    const child = await promisify(execFile)(process.execPath, [join(app.getAppPath(), 'dist', 'pty-probe.cjs')], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 15_000,
    });
    const probe = JSON.parse(child.stdout);
    const snapshot = await workspace.call('read');
    const savedSessions = await workspace.call('creation.sessions', { pluginId: 'agent.session' });
    const requestId = randomUUID();
    const terminal = await workspace.call<{ session: { id: string; state: string } }>('item.create', {
      requestId, nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: 0, pluginId: 'terminal.session',
      title: 'Packaged terminal check', position: { x: 0, y: 0 }, data: { cwd: app.getPath('userData') },
    });
    if (terminal.session.state !== 'running') throw new Error('Packaged terminal did not start');
    await runtime.call('sessions.resize', { sessionId: requestId, cols: 76, rows: 29 });
    await runtime.call('sessions.input', { sessionId: requestId, data: `${process.platform === 'win32' ? "Write-Output 'PACKAGED_TERMINAL_OK'" : "printf 'PACKAGED_TERMINAL_OK\\n'"}\r` });
    let nativeTerminal: import('../../packages/session-runtime/protocol.ts').SessionSnapshot | undefined;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      nativeTerminal = await runtime.call('sessions.read', { sessionId: requestId });
      if (nativeTerminal!.chunks.map(chunk => chunk.data).join('').includes('PACKAGED_TERMINAL_OK')) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!nativeTerminal?.chunks.map(chunk => chunk.data).join('').includes('PACKAGED_TERMINAL_OK')) throw new Error('Packaged terminal input failed');
    const window = BrowserWindow.getAllWindows()[0];
    await writeFile(report, JSON.stringify({ packaged: app.isPackaged, versions: process.versions, ...probe, workspace: snapshot, savedSessions,
      window: { bounds: window.getNormalBounds(), visible: window.isVisible(), focused: window.isFocused(), focusable: window.isFocusable(), dockVisible: app.dock?.isVisible() },
      nativeTerminal: { state: nativeTerminal.session.state, cols: nativeTerminal.session.cols, rows: nativeTerminal.session.rows } }));
    await workspace.connect(); workspace.close();
    // Explicit smoke cleanup uses the same services without opening a confirmation dialog.
    const { connectWorkspace } = await import('../../packages/workspace-service/client.ts');
    const cleanup = await connectWorkspace(app.getPath('userData'));
    const workspaceStopped = once(cleanup, 'disconnected'); await cleanup.call('admin.shutdown'); await workspaceStopped; cleanup.close();
    const runtimeClient = await runtime.connect(), runtimeStopped = once(runtimeClient, 'disconnected');
    await runtimeClient.call('admin.shutdown'); await runtimeStopped; runtime.close();
    lifecycle?.allowExit(); app.quit();
  }
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
if (app.requestSingleInstanceLock()) {
  const update = updateInProgress(app.getPath('exe'), app.isPackaged);
  if (update) void leaveForUpdate(update);
  else {
    app.on('second-instance', (_event, argv = []) => {
      const link = installLinkArgument(argv);
      if (link) receiveInstallLink(link); else void showWindow();
    });
    main().catch(error => { console.error(error); app.exit(1); });
  }
} else app.quit();
