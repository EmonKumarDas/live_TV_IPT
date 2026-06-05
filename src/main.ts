import type Hls from 'hls.js'
import type { HlsConfig } from 'hls.js'
import './style.css'

type Source = {
  id: number
  name: string
  url?: string
  updatedAt?: string
  hasUrl?: boolean
}

type Channel = {
  id?: string
  key: string
  sourceId: number | null
  sourceName?: string
  eventChannelId?: number
  upcomingChannelId?: number
  playbackType?: 'hls' | 'native'
  name: string
  logo?: string
  groupTitle?: string
  streamUrl?: string
  directStreamUrl?: string
  position?: number
}

type EventItem = {
  id: number
  name: string
  imageUrl: string
  sortOrder: number
  channels: Channel[]
}

type SiteSettings = {
  siteName: string
  siteTagline: string
  logoUrl: string
  showAllChannels: boolean
  mobileApkUrl: string
  mobileApkName: string
  tvApkUrl: string
  tvApkName: string
}

type PlaybackQualityLevel = {
  index: number
  label: string
  height: number
}

const app = document.querySelector<HTMLDivElement>('#app')!

const state = {
  view: 'home',
  adminSection: 'events',
  isAdminPage: location.pathname === '/admin',
  isAuthenticated: false,
  sources: [] as Source[],
  events: [] as EventItem[],
  homeChannels: [] as Channel[],
  settings: {
    siteName: 'LiveTV',
    siteTagline: 'M3U streaming desk',
    logoUrl: '',
    showAllChannels: true,
    mobileApkUrl: '',
    mobileApkName: '',
    tvApkUrl: '',
    tvApkName: '',
  } as SiteSettings,
  activeSourceId: 0,
  channels: [] as Channel[],
  channelTotal: 0,
  channelOffset: 0,
  channelQuery: '',
  loadingChannels: false,
  selectedChannels: [] as Channel[],
  searchResults: [] as Channel[],
  searchLoading: false,
  searchError: '',
  searchRequestId: 0,
  eventDraft: { id: 0, name: '', sortOrder: '0', search: '', imageUrl: '' },
  eventChannelAdd: { eventId: '', search: '', position: '1', selected: null as Channel | null },
  eventChannelAddResults: [] as Channel[],
  eventChannelAddLoading: false,
  eventChannelAddError: '',
  eventChannelAddRequestId: 0,
  hls: null as Hls | null,
  currentChannel: null as Channel | null,
  currentKeepQueue: false,
  videoCleanup: null as (() => void) | null,
  playbackToken: 0,
  playQueue: [] as Channel[],
  playIndex: 0,
  switchTimer: 0,
  qualityLevels: [] as PlaybackQualityLevel[],
  activeQualityIndex: -1,
}

const maxHlsRetries = 3
let hlsModulePromise: Promise<typeof import('hls.js')> | null = null
const hlsConfig: Partial<HlsConfig> = {
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  lowLatencyMode: false,
  liveSyncDurationCount: 6,
  liveMaxLatencyDurationCount: 12,
  liveDurationInfinity: false,
  liveBackBufferLength: 60,
  maxBufferHole: 0.5,
  nudgeMaxRetry: 5,
  nudgeOffset: 0.1,
  manifestLoadingTimeOut: 20000,
  levelLoadingTimeOut: 20000,
  fragLoadingTimeOut: 20000,
  startLevel: -1,
  xhrSetup(xhr) {
    xhr.withCredentials = false
  },
}

function loadHlsModule() {
  hlsModulePromise ??= import('hls.js')
  return hlsModulePromise
}

const api = {
  async get<T>(url: string): Promise<T> {
    const response = await fetch(url)
    if (!response.ok) throw new Error(await readError(response))
    return response.json()
  },
  async send<T>(url: string, method: string, body?: unknown): Promise<T> {
    const response = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) throw new Error(await readError(response))
    if (response.status === 204) return undefined as T
    return response.json()
  },
  async sendForm<T>(url: string, method: string, body: FormData): Promise<T> {
    const response = await fetch(url, { method, body })
    if (!response.ok) throw new Error(await readError(response))
    if (response.status === 204) return undefined as T
    return response.json()
  },
}

async function readError(response: Response) {
  try {
    const data = await response.json()
    return data.error || response.statusText
  } catch {
    return response.statusText
  }
}

function icon(name: string) {
  const icons: Record<string, string> = {
    home: 'M3 10.8 12 3l9 7.8V21a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
    tv: 'M4 5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm5 17h6',
    settings: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0-6v3m0 14v3M4.2 4.2l2.1 2.1m11.4 11.4 2.1 2.1M2 12h3m14 0h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
    play: 'M8 5v14l11-7z',
    phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm3 17h2',
    download: 'M12 3v12m0 0 5-5m-5 5-5-5M5 21h14',
    plus: 'M12 5v14M5 12h14',
    search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm5 12 4 4',
    trash: 'M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3',
    save: 'M5 3h12l2 2v16H5zM8 3v7h8V3M8 21v-7h8v7',
  }
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}" /></svg>`
}

function render() {
  app.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <a class="brand" href="/" aria-label="LiveTV Home">
          <span class="brand-mark">${state.settings.logoUrl ? `<img src="${escapeHtml(state.settings.logoUrl)}" alt="" />` : icon('tv')}</span>
          <span><strong>${escapeHtml(state.settings.siteName)}</strong><small>${escapeHtml(state.settings.siteTagline)}</small></span>
        </a>
        <nav class="nav">
          ${!state.isAdminPage ? navItem('home', 'Upcoming', 'home') : ''}
          ${!state.isAdminPage && state.settings.showAllChannels ? navItem('channels', 'All Channel', 'tv') : ''}
        </nav>
      </aside>
      <main class="main">
        ${state.isAdminPage && !state.isAuthenticated ? renderLogin() : ''}
        ${state.isAdminPage && state.isAuthenticated ? renderAdmin() : ''}
        ${!state.isAdminPage && state.view === 'home' ? renderHome() : ''}
        ${!state.isAdminPage && state.view === 'channels' && state.settings.showAllChannels ? renderChannels() : ''}
      </main>
    </div>
    <div id="toast" class="toast" role="status"></div>
    <dialog id="playerDialog" class="player-dialog">
      <div class="player-head">
        <div>
          <strong id="playerTitle">Live channel</strong>
          <span id="playerMeta"></span>
        </div>
        <button class="icon-button" id="closePlayer" title="Close player">${icon('plus')}</button>
      </div>
      <div id="serverSwitcher" class="server-switcher"></div>
      <div class="player-video-wrap">
        <video id="videoPlayer" controls autoplay playsinline crossorigin="anonymous"></video>
        <div id="playerSpinner" class="player-spinner" hidden aria-live="polite" aria-label="Loading stream"><span></span></div>
        <button id="reloadPlayer" class="secondary reload-player" type="button" hidden>Reload</button>
      </div>
      <div class="player-control-row">
        <button class="secondary" id="playerPlayControl" type="button">${icon('play')} Play</button>
        <button class="secondary" id="playerReloadControl" type="button">${icon('download')} Reload</button>
        <button class="secondary" id="playerNextControl" type="button">${icon('play')} Next</button>
        <button class="secondary" id="playerMuteControl" type="button">Mute</button>
        <button class="secondary" id="playerFullscreenControl" type="button">Fullscreen</button>
      </div>
      <label class="player-quality-control">
        <span>Resolution</span>
        <select id="qualitySelect" ${state.qualityLevels.length ? '' : 'disabled'}>
          <option value="-1">Auto</option>
          ${state.qualityLevels.map((level) => `<option value="${level.index}" ${level.index === state.activeQualityIndex ? 'selected' : ''}>${escapeHtml(level.label)}</option>`).join('')}
        </select>
      </label>
    </dialog>
  `
  bindCommon()
  if (!state.isAdminPage && state.view === 'channels') bindChannels()
  if (state.isAdminPage && !state.isAuthenticated) bindLogin()
  if (state.isAdminPage && state.isAuthenticated) bindAdmin()
}

function navItem(view: string, label: string, iconName: string) {
  return `<a class="nav-item ${state.view === view ? 'active' : ''}" href="#${view}">${icon(iconName)}<span>${label}</span></a>`
}

function renderLogin() {
  return `
    <section class="login-panel">
      <div>
        <p class="eyebrow">Protected</p>
        <h1>Admin Login</h1>
      </div>
      <form id="loginForm" class="stack-form">
        <input name="username" placeholder="Username" autocomplete="username" required />
        <input name="password" type="password" placeholder="Password" autocomplete="current-password" required />
        <button class="primary" type="submit">${icon('settings')} Login</button>
      </form>
    </section>
  `
}

function renderHome() {
  const totalUpcoming = state.events.length + state.homeChannels.length
  return `
    <section class="section-head">
      <div>
        <p class="eyebrow">Schedule</p>
        <h2>Upcoming Event</h2>
      </div>
      <span class="metric">${totalUpcoming} listed</span>
    </section>
    ${renderDownloadPanel()}
    <div class="poster-grid">
      ${totalUpcoming ? `${state.homeChannels.map(renderUpcomingChannelTile).join('')}${state.events.map(renderPoster).join('')}` : renderEmpty('No upcoming events yet.', 'Admin can create events from /admin.')}
    </div>
  `
}

function renderDownloadPanel() {
  const downloads = [
    state.settings.mobileApkUrl ? `<a class="download-button" href="/api/download/mobile-apk">${icon('phone')} Mobile APK</a>` : '',
    state.settings.tvApkUrl ? `<a class="download-button" href="/api/download/tv-apk">${icon('download')} Android TV APK</a>` : '',
  ].filter(Boolean)
  if (!downloads.length) return ''
  return `
    <section class="download-panel">
      <div><p class="eyebrow">Apps</p><h2>Download APK</h2></div>
      <div class="download-actions">${downloads.join('')}</div>
    </section>
  `
}

function renderPoster(event: EventItem) {
  return `
    <button class="poster-tile" data-play-event="${event.id}">
      <img src="${escapeHtml(event.imageUrl)}" alt="${escapeHtml(event.name)}" loading="lazy" onerror="this.closest('.poster-tile')?.classList.add('missing-poster'); this.remove()" />
      <span>${escapeHtml(event.name)}</span>
    </button>
  `
}

function renderUpcomingChannelTile(channel: Channel) {
  return `
    <button class="poster-tile channel-poster-tile" data-play='${jsonAttr(channel)}'>
      <span class="poster-channel-logo">${channel.logo ? `<img src="${escapeHtml(channel.logo)}" alt="${escapeHtml(channel.name)}" loading="lazy" onerror="this.closest('.poster-channel-logo')?.classList.add('missing-logo'); this.remove()" />` : icon('tv')}</span>
      <span>${escapeHtml(channel.name)}</span>
      <small>${escapeHtml(channel.groupTitle || channel.sourceName || 'Live Channel')}</small>
    </button>
  `
}

function renderChannels() {
  return `
    <section class="section-head">
      <div>
        <p class="eyebrow">Source library</p>
        <h1>All Channel</h1>
      </div>
      <label class="search-box">${icon('search')}<input id="channelSearch" value="${escapeHtml(state.channelQuery)}" placeholder="Search channel" /></label>
    </section>
    <div class="source-tabs">
      ${state.sources.map((source, index) => `<button class="${source.id === state.activeSourceId ? 'active' : ''}" data-source-id="${source.id}">${escapeHtml(source.name || `Link ${index + 1}`)}</button>`).join('')}
    </div>
    <div class="channel-grid">
      ${state.channels.map(renderChannelCard).join('')}
      ${state.loadingChannels ? Array.from({ length: 4 }, () => '<div class="skeleton"></div>').join('') : ''}
      ${!state.loadingChannels && !state.channels.length ? renderEmpty('No channels found.', 'Try another source or search term.') : ''}
    </div>
    <div class="load-row">
      <button class="secondary" id="loadMore" ${state.channels.length >= state.channelTotal ? 'disabled' : ''}>Load 10 more</button>
      <span>${state.channels.length} of ${state.channelTotal}</span>
    </div>
  `
}

function renderChannelCard(channel: Channel) {
  return `
    <article class="channel-card">
      <div class="logo-box">${channel.logo ? `<img src="${escapeHtml(channel.logo)}" alt="" loading="lazy" />` : icon('tv')}</div>
      <div>
        <h3>${escapeHtml(channel.name)}</h3>
        <p>${escapeHtml(channel.groupTitle || 'Live TV')}</p>
      </div>
      <button class="icon-button play-button" data-play='${jsonAttr(channel)}' title="Play channel">${icon('play')}</button>
    </article>
  `
}

function renderAdmin() {
  const section = state.adminSection
  return `
    <section class="section-head">
      <div>
        <p class="eyebrow">Control room</p>
        <h1>Admin Panel</h1>
      </div>
      <button class="secondary" id="logoutButton">Logout</button>
    </section>
    <nav class="admin-tabs" aria-label="Admin sections">
      ${adminTab('events', 'Upcoming Event', 'home')}
      ${adminTab('add-channel', 'Add Channel', 'plus')}
      ${adminTab('sources', 'M3U Links', 'tv')}
      ${adminTab('settings', 'Website', 'settings')}
    </nav>
    <div class="admin-section">
      ${section === 'events' ? renderAdminEventsSection() : ''}
      ${section === 'add-channel' ? renderAdminAddChannelSection() : ''}
      ${section === 'sources' ? renderAdminSourcesSection() : ''}
      ${section === 'settings' ? renderAdminSettingsSection() : ''}
    </div>
  `
}

function adminTab(section: string, label: string, iconName: string) {
  return `
    <button class="admin-tab ${state.adminSection === section ? 'active' : ''}" type="button" data-admin-section="${section}">
      ${icon(iconName)}
      <span>${label}</span>
    </button>
  `
}

function renderAdminSettingsSection() {
  return `
    <section class="panel">
      <h2>Website Settings</h2>
      <form id="settingsForm" class="stack-form">
        <input name="siteName" value="${escapeHtml(state.settings.siteName)}" placeholder="Website name" required />
        <input name="siteTagline" value="${escapeHtml(state.settings.siteTagline)}" placeholder="Short tagline" />
        <label class="file-field">
          <span>Upload website logo</span>
          <input name="logo" type="file" accept="image/*" />
        </label>
        ${state.settings.logoUrl ? `<img class="logo-preview" src="${escapeHtml(state.settings.logoUrl)}" alt="" />` : ''}
        <label class="toggle-field">
          <input name="showAllChannels" type="checkbox" ${state.settings.showAllChannels ? 'checked' : ''} />
          <span>Show All Channel option to users</span>
        </label>
        <label class="file-field">
          <span>Upload mobile APK${state.settings.mobileApkUrl ? ` (${escapeHtml(state.settings.mobileApkName || 'uploaded')})` : ''}</span>
          <input name="mobileApk" type="file" accept=".apk,application/vnd.android.package-archive" />
        </label>
        ${state.settings.mobileApkUrl ? `<a class="current-download" href="/api/download/mobile-apk">${icon('phone')} Current mobile APK</a>` : ''}
        <label class="file-field">
          <span>Upload Android TV APK${state.settings.tvApkUrl ? ` (${escapeHtml(state.settings.tvApkName || 'uploaded')})` : ''}</span>
          <input name="tvApk" type="file" accept=".apk,application/vnd.android.package-archive" />
        </label>
        ${state.settings.tvApkUrl ? `<a class="current-download" href="/api/download/tv-apk">${icon('download')} Current Android TV APK</a>` : ''}
        <button class="primary" type="submit">${icon('save')} Save website</button>
      </form>
    </section>
  `
}

function renderAdminSourcesSection() {
  return `
    <div class="admin-grid admin-grid-sources">
      <section class="panel">
        <h2>Add M3U Link</h2>
        <form id="sourceForm" class="stack-form">
          <input name="name" placeholder="Link name, e.g. Link 3" required />
          <input name="url" placeholder="https://example.com/playlist.m3u" required />
          <button class="primary" type="submit">${icon('plus')} Add M3U link</button>
        </form>
      </section>
      <section class="panel">
        <h2>Add Xtream Server</h2>
        <form id="xtreamServerForm" class="stack-form">
          <textarea name="serverText" id="xtreamServerText" rows="5" placeholder="Server name&#10;Host: http://bosstv.click:8080&#10;Username: 87654321&#10;Password: 12345678"></textarea>
          <input name="name" id="xtreamName" placeholder="Server name, e.g. BD IN PAK" required />
          <input name="host" id="xtreamHost" placeholder="Host, e.g. http://bosstv.click:8080" required />
          <input name="username" id="xtreamUsername" placeholder="Username" required />
          <input name="password" id="xtreamPassword" placeholder="Password" required />
          <select name="output" aria-label="Stream output">
            <option value="ts">TS output</option>
            <option value="m3u8">HLS output</option>
          </select>
          <button class="primary" type="submit">${icon('plus')} Add server</button>
        </form>
      </section>
    </div>
    <section class="panel">
      <h2>Saved Sources</h2>
      <div class="source-list">
        ${state.sources.length ? state.sources.map(renderSourceEditor).join('') : '<p class="muted">No sources added yet.</p>'}
      </div>
    </section>
  `
}

function renderAdminEventsSection() {
  return `
    <div class="admin-grid admin-grid-events">
      <section class="panel">
        <h2>Upcoming Event</h2>
        <form id="eventForm" class="stack-form">
          <input name="name" value="${escapeHtml(state.eventDraft.name)}" placeholder="Event name" required />
          <input name="sortOrder" value="${escapeHtml(state.eventDraft.sortOrder)}" type="number" min="0" step="1" placeholder="Index position" />
          <label class="file-field">
            <span>${state.eventDraft.id ? 'Upload new poster image' : 'Upload poster image'}</span>
            <input name="image" type="file" accept="image/*" ${state.eventDraft.id ? '' : 'required'} />
          </label>
          ${state.eventDraft.imageUrl ? `<img class="poster-preview" src="${escapeHtml(state.eventDraft.imageUrl)}" alt="" />` : ''}
          <label class="search-box event-search">${icon('search')}<input id="adminChannelSearch" value="${escapeHtml(state.eventDraft.search)}" placeholder="Search channel to add" /></label>
          <div id="searchResults" class="search-results">
            ${renderSearchResults()}
          </div>
          <div class="direct-channel-box">
            <strong>Direct stream link</strong>
            <input id="directChannelName" placeholder="Channel name" />
            <input id="directChannelLogo" placeholder="Logo URL" />
            <input id="directChannelUrl" placeholder="http://103.99.249.139/starjalsha/index.m3u8" />
            <button class="secondary" type="button" id="addDirectChannel">${icon('plus')} Add direct channel</button>
          </div>
          <div class="selected-list">
            ${renderSelectedChannelsTable()}
          </div>
          <div class="form-actions">
            <button class="primary" type="submit">${icon('save')} ${state.eventDraft.id ? 'Update event' : 'Save event'}</button>
            ${state.eventDraft.id ? `<button class="secondary" type="button" id="cancelEdit">Cancel edit</button>` : ''}
          </div>
        </form>
      </section>
      <section class="panel event-admin-list">
        <h2>Saved Events</h2>
        ${state.events.length ? state.events.map(renderAdminEventRow).join('') : '<p class="muted">No saved events.</p>'}
      </section>
    </div>
  `
}

function renderAdminAddChannelSection() {
  return `
    <div class="admin-grid admin-grid-events">
      <section class="panel">
        <div class="event-channel-add-head">
          <div>
            <h2>Add Channel</h2>
            <p>Add a channel directly to the public Upcoming page.</p>
          </div>
        </div>
        ${renderEventChannelAddForm()}
      </section>
      <section class="panel">
        <h2>Upcoming Page Channels</h2>
        <div class="upcoming-admin-list">
          ${state.homeChannels.length ? state.homeChannels.map(renderUpcomingChannelEditor).join('') : '<p class="muted">No channels added yet.</p>'}
        </div>
      </section>
    </div>
  `
}

function renderAdminEventRow(event: EventItem) {
  return `
    <div class="admin-event">
      <img src="${escapeHtml(event.imageUrl)}" alt="" />
      <div class="admin-event-main">
        <strong>${escapeHtml(event.name)}</strong>
        <span>Position ${event.sortOrder || 0} | ${event.channels.length} channel${event.channels.length === 1 ? '' : 's'}</span>
        ${renderAdminEventChannels(event)}
      </div>
      <button class="icon-button" data-edit-event="${event.id}" title="Edit event">${icon('settings')}</button>
      <button class="icon-button danger" data-delete-event="${event.id}" title="Delete event">${icon('trash')}</button>
    </div>
  `
}

function renderEventChannelAddForm() {
  return `
    <form id="eventChannelAddForm" class="stack-form">
      <label class="search-box event-search">${icon('search')}<input id="eventChannelAddSearch" value="${escapeHtml(state.eventChannelAdd.search)}" placeholder="Search channel from existing server" /></label>
      <div id="eventChannelAddResults" class="search-results">
        ${renderEventChannelAddResults()}
      </div>
      <input name="position" value="${escapeHtml(state.eventChannelAdd.position)}" type="number" min="1" step="1" placeholder="Position number in event page" required />
      <div id="eventChannelAddSelected">
        ${renderEventChannelAddSelected()}
      </div>
      <button class="primary" type="submit" ${state.eventChannelAdd.selected ? '' : 'disabled'}>${icon('plus')} Add channel to Upcoming</button>
    </form>
  `
}

function renderUpcomingChannelEditor(channel: Channel) {
  const id = channel.upcomingChannelId || 0
  const logo = channel.logo
    ? `<img src="${escapeHtml(channel.logo)}" alt="" onerror="this.remove();" />`
    : icon('tv')
  return `
    <form class="upcoming-channel-editor" data-upcoming-channel-form="${id}">
      <div class="admin-table-logo">${logo}</div>
      <input name="name" value="${escapeHtml(channel.name)}" placeholder="Channel name" required />
      <input name="logo" value="${escapeHtml(channel.logo || '')}" placeholder="Logo URL" />
      <input name="groupTitle" value="${escapeHtml(channel.groupTitle || '')}" placeholder="Group" />
      <input name="position" value="${escapeHtml(String(channel.position || 1))}" type="number" min="1" step="1" title="Position" />
      <button class="icon-button" title="Update channel">${icon('save')}</button>
      <button class="icon-button danger" type="button" data-delete-upcoming-channel="${id}" title="Delete channel">${icon('trash')}</button>
    </form>
  `
}

function renderAdminEventChannels(event: EventItem) {
  if (!event.channels.length) return '<div class="admin-event-channels muted">No channels added.</div>'
  return `
    <div class="admin-event-channels">
      ${event.channels.map((channel, index) => {
        const position = channel.position ?? index + 1
        const logo = channel.logo
          ? `<img src="${escapeHtml(channel.logo)}" alt="" onerror="this.remove();" />`
          : icon('tv')
        return `
          <span class="admin-event-channel">
            <span class="admin-event-channel-logo">${logo}</span>
            <span>${position}. ${escapeHtml(channel.name)}</span>
          </span>
        `
      }).join('')}
    </div>
  `
}

function renderSourceEditor(source: Source) {
  return `
    <form class="source-editor" data-source-form="${source.id}">
      <input name="name" value="${escapeHtml(source.name)}" required />
      <input name="url" value="${escapeHtml(source.url || '')}" placeholder="https://example.com/playlist.m3u" required />
      <button class="icon-button" title="Update source">${icon('save')}</button>
      <button class="icon-button danger" type="button" data-delete-source="${source.id}" title="Delete source">${icon('trash')}</button>
    </form>
  `
}

function renderSearchResult(channel: Channel) {
  const logoHtml = channel.logo
    ? `<span class="search-result-logo"><img src="${escapeHtml(channel.logo)}" alt="" onerror="this.remove();" /></span>`
    : `<span class="search-result-logo">${icon('tv')}</span>`
  return `
    <div class="search-result-row">
      <button class="add-channel-btn" type="button" data-add-channel='${jsonAttr(channel)}'>${logoHtml}<span><strong>${escapeHtml(channel.name)}</strong><small>${escapeHtml(channel.sourceName || '')}</small></span></button>
      <button class="icon-button play-button" type="button" data-preview-channel='${jsonAttr(channel)}' title="Preview channel">${icon('play')}</button>
    </div>
  `
}

function renderSearchResults() {
  if (state.searchLoading) return '<p class="muted search-message">Searching channels...</p>'
  if (state.searchError) return `<p class="muted search-message">${escapeHtml(state.searchError)}</p>`
  if (state.eventDraft.search.length >= 2 && !state.searchResults.length) {
    return '<p class="muted search-message">No matching channels found.</p>'
  }
  return state.searchResults.map(renderSearchResult).join('')
}

function renderEventChannelAddResult(channel: Channel) {
  const logoHtml = channel.logo
    ? `<span class="search-result-logo"><img src="${escapeHtml(channel.logo)}" alt="" onerror="this.remove();" /></span>`
    : `<span class="search-result-logo">${icon('tv')}</span>`
  return `
    <div class="search-result-row">
      <button class="add-channel-btn" type="button" data-select-event-channel='${jsonAttr(channel)}'>${logoHtml}<span><strong>${escapeHtml(channel.name)}</strong><small>${escapeHtml(channel.sourceName || '')}</small></span></button>
      <button class="icon-button play-button" type="button" data-preview-event-add-channel='${jsonAttr(channel)}' title="Preview channel">${icon('play')}</button>
    </div>
  `
}

function renderEventChannelAddResults() {
  if (state.eventChannelAddLoading) return '<p class="muted search-message">Searching channels...</p>'
  if (state.eventChannelAddError) return `<p class="muted search-message">${escapeHtml(state.eventChannelAddError)}</p>`
  if (state.eventChannelAdd.search.length >= 2 && !state.eventChannelAddResults.length) {
    return '<p class="muted search-message">No matching channels found.</p>'
  }
  return state.eventChannelAddResults.map(renderEventChannelAddResult).join('')
}

function renderEventChannelAddSelected() {
  const channel = state.eventChannelAdd.selected
  if (!channel) return '<p class="muted">Search and select a channel first.</p>'
  const logoHtml = channel.logo
    ? `<img src="${escapeHtml(channel.logo)}" alt="" onerror="this.remove();" />`
    : icon('tv')
  return `
    <div class="event-channel-add-selected">
      <div class="admin-table-logo">${logoHtml}</div>
      <div>
        <strong>${escapeHtml(channel.name)}</strong>
        <span>${escapeHtml(channel.groupTitle || channel.sourceName || 'Live TV')}</span>
      </div>
      <button class="icon-button danger" type="button" id="clearEventChannelAdd" title="Clear selected channel">${icon('trash')}</button>
    </div>
  `
}

function renderSelectedChannelsTable() {
  if (state.selectedChannels.length === 0) {
    return '<p class="muted">No channel selected yet.</p>'
  }

  state.selectedChannels.forEach((channel, idx) => {
    if (channel.position === undefined) {
      channel.position = idx + 1
    }
  })

  state.selectedChannels.sort((a, b) => (a.position || 0) - (b.position || 0))

  const rows = state.selectedChannels.map((channel) => {
    const id = selectedChannelId(channel)
    const logoHtml = channel.logo
      ? `<img src="${escapeHtml(channel.logo)}" alt="" onerror="this.remove();" />`
      : icon('tv')
    const sourceName = channel.sourceName || (channel.sourceId == null ? 'Direct Link' : `Source #${channel.sourceId}`)
    const position = channel.position || 0

    return `
      <tr data-channel-id="${escapeHtml(id)}">
        <td>
          <div class="admin-table-logo">
            ${logoHtml}
          </div>
        </td>
        <td>
          <strong style="color: #fff;">${escapeHtml(channel.name)}</strong>
          <div style="font-size: 11px; color: var(--muted); margin-top: 2px;">${escapeHtml(sourceName)}</div>
        </td>
        <td>
          <input type="number" class="admin-pos-badge" min="1" step="1" value="${position}" data-channel-pos-id="${escapeHtml(id)}" />
        </td>
        <td>
          <button class="icon-button danger remove-selected-btn" type="button" data-remove-selected="${escapeHtml(id)}" title="Remove channel">
            ${icon('trash')}
          </button>
        </td>
      </tr>
    `
  }).join('')

  return `
    <div class="admin-selected-table-container">
      <table class="admin-selected-table">
        <thead>
          <tr>
            <th style="width: 50px;">Logo</th>
            <th>Name & Source</th>
            <th style="width: 80px;">Position</th>
            <th style="width: 50px;">Action</th>
          </tr>
        </thead>
        <tbody>
          ${rows}
        </tbody>
      </table>
    </div>
  `
}

function selectedChannelId(channel: Channel) {
  return channel.directStreamUrl ? `direct-${channel.key}` : `${channel.sourceId}-${channel.key}`
}

function fillXtreamFormFromText(text: string) {
  const read = (label: string) => {
    const match = text.match(new RegExp(`${label}\\s*:\\s*(.+)`, 'i'))
    return match?.[1]?.trim() || ''
  }
  const name = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !/^(host|username|password)\s*:/i.test(line))

  const fields = [
    ['#xtreamName', name || ''],
    ['#xtreamHost', read('Host')],
    ['#xtreamUsername', read('Username')],
    ['#xtreamPassword', read('Password')],
  ] as const

  fields.forEach(([selector, value]) => {
    const input = document.querySelector<HTMLInputElement>(selector)
    if (input && value && !input.value) input.value = value
  })
}

function renderEmpty(title: string, detail: string) {
  return `<div class="empty-state"><strong>${title}</strong><span>${detail}</span></div>`
}

function bindCommon() {
  document.querySelectorAll<HTMLAnchorElement>('[href^="#"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      const next = link.hash.replace('#', '') || 'home'
      if (['home', 'channels'].includes(next)) {
        event.preventDefault()
        setView(next)
      }
    })
  })
  document.querySelectorAll<HTMLElement>('[data-play]').forEach((button) => {
    button.addEventListener('click', () => playChannel(JSON.parse(button.dataset.play || '{}')))
  })
  document.querySelectorAll<HTMLElement>('[data-play-event]').forEach((button) => {
    button.addEventListener('click', () => {
      const event = state.events.find((item) => item.id === Number(button.dataset.playEvent))
      if (event) playEvent(event)
    })
  })
  document.querySelector<HTMLButtonElement>('#closePlayer')?.addEventListener('click', () => closePlayer())
  document.querySelector<HTMLButtonElement>('#reloadPlayer')?.addEventListener('click', () => {
    if (state.currentChannel) playChannel(state.currentChannel, state.currentKeepQueue)
  })
  document.querySelector<HTMLButtonElement>('#playerReloadControl')?.addEventListener('click', () => {
    if (state.currentChannel) playChannel(state.currentChannel, state.currentKeepQueue)
  })
  document.querySelector<HTMLButtonElement>('#playerPlayControl')?.addEventListener('click', togglePlayerPlay)
  document.querySelector<HTMLButtonElement>('#playerNextControl')?.addEventListener('click', playNextEventChannel)
  document.querySelector<HTMLButtonElement>('#playerMuteControl')?.addEventListener('click', togglePlayerMute)
  document.querySelector<HTMLButtonElement>('#playerFullscreenControl')?.addEventListener('click', requestPlayerFullscreen)
  document.querySelector<HTMLSelectElement>('#qualitySelect')?.addEventListener('change', (event) => {
    const value = Number((event.target as HTMLSelectElement).value)
    state.activeQualityIndex = value
    if (state.hls) state.hls.currentLevel = value
  })
}

function bindLogin() {
  document.querySelector<HTMLFormElement>('#loginForm')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    await runAction(async () => {
      const result = await api.send<{ authenticated: boolean }>('/api/auth/login', 'POST', {
        username: form.get('username'),
        password: form.get('password'),
      })
      state.isAuthenticated = result.authenticated
      await refresh()
      showToast('Logged in.')
    })
  })
}

function bindChannels() {
  document.querySelectorAll<HTMLButtonElement>('[data-source-id]').forEach((button) => {
    button.addEventListener('click', async () => {
      state.activeSourceId = Number(button.dataset.sourceId)
      state.channelOffset = 0
      state.channels = []
      render()
      await loadChannels()
    })
  })
  document.querySelector<HTMLButtonElement>('#loadMore')?.addEventListener('click', loadChannels)
  document.querySelector<HTMLInputElement>('#channelSearch')?.addEventListener('input', debounce(async (event) => {
    state.channelQuery = (event.target as HTMLInputElement).value
    state.channelOffset = 0
    state.channels = []
    render()
    await loadChannels()
  }, 350))
}

function bindAdmin() {
  document.querySelectorAll<HTMLButtonElement>('[data-admin-section]').forEach((button) => {
    button.addEventListener('click', () => {
      state.adminSection = button.dataset.adminSection || 'events'
      render()
    })
  })

  document.querySelector<HTMLFormElement>('#settingsForm')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    await runAction(async () => {
      state.settings = await api.sendForm<SiteSettings>('/api/settings', 'PUT', form)
      render()
      showToast('Website settings saved.')
    })
  })

  document.querySelector<HTMLButtonElement>('#logoutButton')?.addEventListener('click', async () => {
    await runAction(async () => {
      await api.send('/api/auth/logout', 'POST')
      state.isAuthenticated = false
      render()
      showToast('Logged out.')
    })
  })

  document.querySelector<HTMLFormElement>('#sourceForm')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    await runAction(async () => {
      await api.send('/api/sources', 'POST', { name: form.get('name'), url: form.get('url') })
      await refresh()
      showToast('M3U link added.')
    })
  })

  const xtreamText = document.querySelector<HTMLTextAreaElement>('#xtreamServerText')
  xtreamText?.addEventListener('input', () => fillXtreamFormFromText(xtreamText.value))

  document.querySelector<HTMLFormElement>('#xtreamServerForm')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    await runAction(async () => {
      await api.send('/api/sources/xtream', 'POST', {
        serverText: form.get('serverText'),
        name: form.get('name'),
        host: form.get('host'),
        username: form.get('username'),
        password: form.get('password'),
        output: form.get('output'),
      })
      await refresh()
      showToast('Xtream server added.')
    })
  })

  document.querySelectorAll<HTMLFormElement>('[data-source-form]').forEach((formEl) => {
    formEl.addEventListener('submit', async (event) => {
      event.preventDefault()
      const id = formEl.dataset.sourceForm
      const form = new FormData(formEl)
      await runAction(async () => {
        await api.send(`/api/sources/${id}`, 'PUT', { name: form.get('name'), url: form.get('url') })
        await refresh()
        showToast('M3U link updated.')
      })
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-delete-source]').forEach((button) => {
    button.addEventListener('click', async () => {
      await runAction(async () => {
        await api.send(`/api/sources/${button.dataset.deleteSource}`, 'DELETE')
        await refresh()
        showToast('M3U link removed.')
      })
    })
  })

  document.querySelector<HTMLInputElement>('#adminChannelSearch')?.addEventListener('input', debounce(async (event) => {
    const q = (event.target as HTMLInputElement).value.trim()
    const requestId = ++state.searchRequestId
    state.eventDraft.search = q
    state.searchError = ''
    if (q.length < 2) {
      state.searchLoading = false
      state.searchResults = []
      renderSearchResultsOnly()
      return
    }

    state.searchLoading = true
    state.searchResults = []
    renderSearchResultsOnly()
    try {
      const results = await api.get<Channel[]>(`/api/channels/search?q=${encodeURIComponent(q)}&limit=20`)
      if (requestId !== state.searchRequestId) return
      state.searchResults = results
    } catch (error) {
      if (requestId !== state.searchRequestId) return
      state.searchResults = []
      state.searchError = error instanceof Error ? error.message : 'Unable to search channels.'
    } finally {
      if (requestId === state.searchRequestId) {
        state.searchLoading = false
        renderSearchResultsOnly()
      }
    }
  }, 300))

  document.querySelector<HTMLInputElement>('#eventChannelAddForm input[name="position"]')?.addEventListener('input', (event) => {
    state.eventChannelAdd.position = (event.target as HTMLInputElement).value
  })

  document.querySelector<HTMLInputElement>('#eventChannelAddSearch')?.addEventListener('input', debounce(async (event) => {
    const q = (event.target as HTMLInputElement).value.trim()
    const requestId = ++state.eventChannelAddRequestId
    state.eventChannelAdd.search = q
    state.eventChannelAddError = ''
    state.eventChannelAdd.selected = null
    renderEventChannelAddSelectedOnly()
    if (q.length < 2) {
      state.eventChannelAddLoading = false
      state.eventChannelAddResults = []
      renderEventChannelAddResultsOnly()
      return
    }

    state.eventChannelAddLoading = true
    state.eventChannelAddResults = []
    renderEventChannelAddResultsOnly()
    try {
      const results = await api.get<Channel[]>(`/api/channels/search?q=${encodeURIComponent(q)}&limit=20`)
      if (requestId !== state.eventChannelAddRequestId) return
      state.eventChannelAddResults = results
    } catch (error) {
      if (requestId !== state.eventChannelAddRequestId) return
      state.eventChannelAddResults = []
      state.eventChannelAddError = error instanceof Error ? error.message : 'Unable to search channels.'
    } finally {
      if (requestId === state.eventChannelAddRequestId) {
        state.eventChannelAddLoading = false
        renderEventChannelAddResultsOnly()
      }
    }
  }, 300))

  document.querySelectorAll<HTMLInputElement>('#eventForm input[name="name"], #eventForm input[name="sortOrder"]').forEach((input) => {
    input.addEventListener('input', () => {
      state.eventDraft[input.name as 'name' | 'sortOrder'] = input.value
    })
  })

  document.querySelector<HTMLButtonElement>('#addDirectChannel')?.addEventListener('click', () => {
    const nameInput = document.querySelector<HTMLInputElement>('#directChannelName')
    const logoInput = document.querySelector<HTMLInputElement>('#directChannelLogo')
    const urlInput = document.querySelector<HTMLInputElement>('#directChannelUrl')
    const name = nameInput?.value.trim() || ''
    const logo = logoInput?.value.trim() || ''
    const directStreamUrl = urlInput?.value.trim() || ''
    if (!name || !directStreamUrl) {
      showToast('Direct channel name and URL are required.')
      return
    }
    const maxPos = state.selectedChannels.reduce((max, c) => Math.max(max, c.position || 0), 0)
    const channel: Channel = {
      key: `direct-${Date.now()}`,
      sourceId: null,
      sourceName: 'Direct Link',
      playbackType: /\.m3u8(?:$|[?#])/i.test(directStreamUrl) ? 'hls' : 'native',
      name,
      logo,
      groupTitle: 'Direct Link',
      directStreamUrl,
      position: maxPos + 1,
    }
    state.selectedChannels.push(channel)
    renderSelectedChannelsOnly()
    if (nameInput) nameInput.value = ''
    if (logoInput) logoInput.value = ''
    if (urlInput) urlInput.value = ''
  })

  bindSearchResultActions(document)
  bindSelectedChannelActions(document)
  bindEventChannelAddActions(document)

  document.querySelector<HTMLFormElement>('#eventForm')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    await runAction(async () => {
      state.selectedChannels.sort((a, b) => (a.position || 0) - (b.position || 0))
      form.set('channels', JSON.stringify(state.selectedChannels))
      const id = state.eventDraft.id
      await api.sendForm(`/api/events${id ? `/${id}` : ''}`, id ? 'PUT' : 'POST', form)
      state.selectedChannels = []
      state.searchResults = []
      state.searchLoading = false
      state.searchError = ''
      state.eventDraft = { id: 0, name: '', sortOrder: '0', search: '', imageUrl: '' }
      await refresh()
      showToast(id ? 'Event updated.' : 'Event saved.')
    })
  })

  document.querySelector<HTMLFormElement>('#eventChannelAddForm')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const position = Math.max(1, Number(form.get('position') || state.eventChannelAdd.position || 1))
    const selected = state.eventChannelAdd.selected
    if (!selected) {
      showToast('Search and select a channel first.')
      return
    }
    await runAction(async () => {
      await api.send('/api/upcoming-channels', 'POST', { channel: selected, position })
      state.eventChannelAdd = { eventId: '', search: '', position: String(position + 1), selected: null }
      state.eventChannelAddResults = []
      state.eventChannelAddLoading = false
      state.eventChannelAddError = ''
      state.adminSection = 'add-channel'
      await refresh()
      showToast('Channel added to Upcoming.')
    })
  })

  document.querySelectorAll<HTMLFormElement>('[data-upcoming-channel-form]').forEach((formEl) => {
    formEl.addEventListener('submit', async (event) => {
      event.preventDefault()
      const id = formEl.dataset.upcomingChannelForm
      const form = new FormData(formEl)
      await runAction(async () => {
        await api.send(`/api/upcoming-channels/${id}`, 'PUT', {
          name: form.get('name'),
          logo: form.get('logo'),
          groupTitle: form.get('groupTitle'),
          position: form.get('position'),
        })
        await refresh()
        showToast('Upcoming channel updated.')
      })
    })
  })

  document.querySelector<HTMLButtonElement>('#cancelEdit')?.addEventListener('click', () => {
    state.selectedChannels = []
    state.searchResults = []
    state.searchLoading = false
    state.searchError = ''
    state.eventDraft = { id: 0, name: '', sortOrder: '0', search: '', imageUrl: '' }
    render()
  })

  document.querySelectorAll<HTMLButtonElement>('[data-edit-event]').forEach((button) => {
    button.addEventListener('click', () => {
      const event = state.events.find((item) => item.id === Number(button.dataset.editEvent))
      if (!event) return
      state.eventDraft = {
        id: event.id,
        name: event.name,
        sortOrder: String(event.sortOrder || 0),
        search: '',
        imageUrl: event.imageUrl,
      }
      state.selectedChannels = event.channels.map((ch, idx) => ({
        ...ch,
        position: ch.position ?? idx + 1,
      }))
      state.searchResults = []
      state.searchLoading = false
      state.searchError = ''
      state.adminSection = 'events'
      render()
      document.querySelector('#eventForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-delete-event]').forEach((button) => {
    button.addEventListener('click', async () => {
      await runAction(async () => {
        await api.send(`/api/events/${button.dataset.deleteEvent}`, 'DELETE')
        await refresh()
        showToast('Event removed.')
      })
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-delete-upcoming-channel]').forEach((button) => {
    button.addEventListener('click', async () => {
      await runAction(async () => {
        await api.send(`/api/upcoming-channels/${button.dataset.deleteUpcomingChannel}`, 'DELETE')
        await refresh()
        showToast('Upcoming channel removed.')
      })
    })
  })
}

function bindSearchResultActions(root: ParentNode) {
  root.querySelectorAll<HTMLButtonElement>('[data-add-channel]').forEach((button) => {
    button.addEventListener('click', () => {
      const channel = JSON.parse(button.dataset.addChannel || '{}') as Channel
      const id = selectedChannelId(channel)
      if (!state.selectedChannels.some((item) => selectedChannelId(item) === id)) {
        const maxPos = state.selectedChannels.reduce((max, c) => Math.max(max, c.position || 0), 0)
        channel.position = maxPos + 1
        state.selectedChannels.push(channel)
      }
      state.searchResults = []
      state.searchLoading = false
      state.searchError = ''
      state.eventDraft.search = ''
      renderSelectedChannelsOnly()
      renderSearchResultsOnly()
      const input = document.querySelector<HTMLInputElement>('#adminChannelSearch')
      if (input) input.value = ''
    })
  })
  root.querySelectorAll<HTMLButtonElement>('[data-preview-channel]').forEach((button) => {
    button.addEventListener('click', () => {
      const channel = JSON.parse(button.dataset.previewChannel || '{}') as Channel
      playChannel(channel)
    })
  })
}

function bindEventChannelAddActions(root: ParentNode) {
  root.querySelectorAll<HTMLButtonElement>('[data-select-event-channel]').forEach((button) => {
    button.addEventListener('click', () => {
      const channel = JSON.parse(button.dataset.selectEventChannel || '{}') as Channel
      state.eventChannelAdd.selected = channel
      state.eventChannelAdd.search = channel.name
      state.eventChannelAddResults = []
      state.eventChannelAddLoading = false
      state.eventChannelAddError = ''
      const input = document.querySelector<HTMLInputElement>('#eventChannelAddSearch')
      if (input) input.value = channel.name
      renderEventChannelAddResultsOnly()
      renderEventChannelAddSelectedOnly()
    })
  })

  root.querySelectorAll<HTMLButtonElement>('[data-preview-event-add-channel]').forEach((button) => {
    button.addEventListener('click', () => {
      const channel = JSON.parse(button.dataset.previewEventAddChannel || '{}') as Channel
      playChannel(channel)
    })
  })

  root.querySelector<HTMLButtonElement>('#clearEventChannelAdd')?.addEventListener('click', () => {
    state.eventChannelAdd.selected = null
    renderEventChannelAddSelectedOnly()
  })
}

function bindSelectedChannelActions(root: ParentNode) {
  root.querySelectorAll<HTMLButtonElement>('[data-remove-selected]').forEach((button) => {
    button.addEventListener('click', () => {
      state.selectedChannels = state.selectedChannels.filter((channel) => selectedChannelId(channel) !== button.dataset.removeSelected)
      renderSelectedChannelsOnly()
    })
  })

  root.querySelectorAll<HTMLInputElement>('input[data-channel-pos-id]').forEach((input) => {
    input.addEventListener('change', (event) => {
      const id = input.dataset.channelPosId
      const value = Math.max(1, Number((event.target as HTMLInputElement).value || 1))
      const channel = state.selectedChannels.find((c) => selectedChannelId(c) === id)
      if (channel) {
        channel.position = value
      }
    })

    input.addEventListener('blur', () => {
      renderSelectedChannelsOnly()
    })

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        const id = input.dataset.channelPosId
        const value = Math.max(1, Number((event.target as HTMLInputElement).value || 1))
        const channel = state.selectedChannels.find((c) => selectedChannelId(c) === id)
        if (channel) {
          channel.position = value
        }
        renderSelectedChannelsOnly()
      }
    })
  })
}

function renderSearchResultsOnly() {
  const results = document.querySelector<HTMLElement>('#searchResults')
  if (!results) return
  results.innerHTML = renderSearchResults()
  bindSearchResultActions(results)
}

function renderEventChannelAddResultsOnly() {
  const results = document.querySelector<HTMLElement>('#eventChannelAddResults')
  if (!results) return
  results.innerHTML = renderEventChannelAddResults()
  bindEventChannelAddActions(results)
}

function renderEventChannelAddSelectedOnly() {
  const selected = document.querySelector<HTMLElement>('#eventChannelAddSelected')
  if (!selected) return
  selected.innerHTML = renderEventChannelAddSelected()
  bindEventChannelAddActions(selected)
  const submit = document.querySelector<HTMLButtonElement>('#eventChannelAddForm button[type="submit"]')
  if (submit) submit.disabled = !state.eventChannelAdd.selected
}

function renderSelectedChannelsOnly() {
  const selected = document.querySelector<HTMLElement>('.selected-list')
  if (!selected) return
  selected.innerHTML = renderSelectedChannelsTable()
  bindSelectedChannelActions(selected)
}

async function setView(view: string) {
  if (view === 'channels' && !state.settings.showAllChannels) view = 'home'
  state.view = view
  render()
  if (view === 'channels' && !state.channels.length) {
    await loadChannels()
  }
}

async function refresh() {
  const [sources, events, homeChannels, auth, settings] = await Promise.all([
    api.get<Source[]>('/api/sources'),
    api.get<EventItem[]>('/api/events'),
    api.get<Channel[]>('/api/upcoming-channels'),
    api.get<{ authenticated: boolean }>('/api/auth/me'),
    api.get<SiteSettings>('/api/settings'),
  ])
  state.sources = sources
  state.events = events
  state.homeChannels = homeChannels
  state.isAuthenticated = auth.authenticated
  state.settings = settings
  if (!settings.showAllChannels && state.view === 'channels') state.view = 'home'
  if (!state.activeSourceId || !sources.some((source) => source.id === state.activeSourceId)) {
    state.activeSourceId = sources[0]?.id || 0
    state.channels = []
    state.channelOffset = 0
  }
  render()
}

async function loadChannels() {
  if (!state.activeSourceId || state.loadingChannels) return
  state.loadingChannels = true
  render()
  await runAction(async () => {
    const data = await api.get<{ total: number; channels: Channel[] }>(
      `/api/sources/${state.activeSourceId}/channels?limit=10&offset=${state.channelOffset}&q=${encodeURIComponent(state.channelQuery)}`,
    )
    state.channelTotal = data.total
    state.channels = [...state.channels, ...data.channels]
    state.channelOffset = state.channels.length
  })
  state.loadingChannels = false
  render()
}


function playEvent(event: EventItem) {
  if (!event.channels.length) {
    showToast('No channel selected for this event.')
    return
  }
  state.playQueue = event.channels
  state.playIndex = 0
  playChannel(event.channels[0], true)
}

function playNextEventChannel() {
  if (!state.playQueue.length) return
  state.playIndex += 1
  if (state.playIndex >= state.playQueue.length) {
    showToast('No more channels available for this event.')
    syncPlayerControls()
    return
  }
  showToast('Trying another server for this event.')
  playChannel(state.playQueue[state.playIndex], true)
}

function playbackUrlFor(channel: Channel) {
  if (channel.upcomingChannelId) return `/api/play/upcoming-channel/${channel.upcomingChannelId}`
  return channel.eventChannelId
    ? `/api/play/event-channel/${channel.eventChannelId}`
    : `/api/play/channel/${channel.sourceId}/${encodeURIComponent(channel.key)}`
}

function isHlsStream(channel: Channel, url: string) {
  if (channel.playbackType) return channel.playbackType === 'hls'
  return /\.m3u8(?:$|[?#])/i.test(channel.streamUrl || url)
}

function setPlayerLoading(isLoading: boolean) {
  const spinner = document.querySelector<HTMLElement>('#playerSpinner')
  if (spinner) spinner.hidden = !isLoading
}

function setReloadVisible(isVisible: boolean) {
  const reload = document.querySelector<HTMLButtonElement>('#reloadPlayer')
  if (reload) reload.hidden = !isVisible
}

function syncPlayerControls() {
  const play = document.querySelector<HTMLButtonElement>('#playerPlayControl')
  const next = document.querySelector<HTMLButtonElement>('#playerNextControl')
  const mute = document.querySelector<HTMLButtonElement>('#playerMuteControl')
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')
  if (play && video) play.innerHTML = `${icon(video.paused ? 'play' : 'settings')} ${video.paused ? 'Play' : 'Pause'}`
  if (next) next.disabled = !state.playQueue.length || state.playIndex >= state.playQueue.length - 1
  if (mute && video) mute.textContent = video.muted ? 'Unmute' : 'Mute'
}

function togglePlayerPlay() {
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')
  if (!video) return
  if (video.paused) {
    video.play().catch(() => showToast('Press play to start this channel.'))
  } else {
    video.pause()
  }
  syncPlayerControls()
}

function togglePlayerMute() {
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')
  if (!video) return
  video.muted = !video.muted
  syncPlayerControls()
}

function requestPlayerFullscreen() {
  const target = document.querySelector<HTMLElement>('.player-dialog') || document.querySelector<HTMLElement>('#videoPlayer')
  const request = target?.requestFullscreen?.()
  if (request) {
    void request.then(() => lockLandscape()).catch(() => lockLandscape())
  } else {
    lockLandscape()
  }
}

function showReloadAfterRetries(message = 'Stream failed after several retries.') {
  setPlayerLoading(false)
  setReloadVisible(true)
  showToast(message)
}

function bindPlaybackEvents(video: HTMLVideoElement, failOver: () => void) {
  const showLoading = () => setPlayerLoading(true)
  const hideLoading = () => {
    window.clearTimeout(state.switchTimer)
    setPlayerLoading(false)
  }
  const handleError = () => failOver()

  video.addEventListener('loadstart', showLoading)
  video.addEventListener('waiting', showLoading)
  video.addEventListener('stalled', showLoading)
  video.addEventListener('playing', hideLoading)
  video.addEventListener('canplay', hideLoading)
  video.addEventListener('loadeddata', hideLoading)
  video.addEventListener('play', syncPlayerControls)
  video.addEventListener('pause', syncPlayerControls)
  video.addEventListener('error', handleError)

  state.videoCleanup = () => {
    video.removeEventListener('loadstart', showLoading)
    video.removeEventListener('waiting', showLoading)
    video.removeEventListener('stalled', showLoading)
    video.removeEventListener('playing', hideLoading)
    video.removeEventListener('canplay', hideLoading)
    video.removeEventListener('loadeddata', hideLoading)
    video.removeEventListener('play', syncPlayerControls)
    video.removeEventListener('pause', syncPlayerControls)
    video.removeEventListener('error', handleError)
  }
}

function startNativePlayback(video: HTMLVideoElement, url: string) {
  video.src = url
}

async function startHlsPlayback(video: HTMLVideoElement, url: string, playbackToken: number) {
  let hlsRetries = 0
  const { default: Hls } = await loadHlsModule()
  if (playbackToken !== state.playbackToken) return

  const initializeHls = () => {
    if (playbackToken !== state.playbackToken) return
    state.hls?.destroy()
    state.hls = new Hls(hlsConfig)
    state.hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (state.hls) state.hls.config.liveSyncDuration = 999999
      syncQualityLevels()
    })
    state.hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
      state.activeQualityIndex = data.level
      syncQualityLevels()
    })
    state.hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal || playbackToken !== state.playbackToken) return

      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        if (hlsRetries >= maxHlsRetries) {
          showReloadAfterRetries('The stream could not recover. Use Reload to try again.')
          return
        }
        hlsRetries += 1
        setPlayerLoading(true)
        state.hls?.recoverMediaError()
        return
      }

      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (hlsRetries >= maxHlsRetries) {
          showReloadAfterRetries('The stream network failed. Use Reload to reconnect.')
          return
        }
        hlsRetries += 1
        setPlayerLoading(true)
        const failedHls = state.hls
        state.hls = null
        failedHls?.destroy()
        window.setTimeout(initializeHls, 800)
        return
      }

      showReloadAfterRetries('The stream failed. Use Reload to try again.')
    })
    state.hls.loadSource(url)
    state.hls.attachMedia(video)
  }

  if (Hls.isSupported()) {
    initializeHls()
    return
  }

  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url
    return
  }

  showReloadAfterRetries('This browser cannot play this HLS stream.')
}

function playChannel(channel: Channel, keepQueue = false) {
  const dialog = document.querySelector<HTMLDialogElement>('#playerDialog')!
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')!
  const title = document.querySelector<HTMLElement>('#playerTitle')!
  const meta = document.querySelector<HTMLElement>('#playerMeta')!
  const switcher = document.querySelector<HTMLElement>('#serverSwitcher')!
  const proxiedUrl = playbackUrlFor(channel)

  if (!keepQueue) {
    state.playQueue = []
    state.playIndex = 0
  }
  closePlayer(false)
  state.qualityLevels = []
  state.activeQualityIndex = -1
  const playbackToken = ++state.playbackToken
  state.currentChannel = channel
  state.currentKeepQueue = keepQueue
  title.textContent = channel.name
  meta.textContent = channel.groupTitle || channel.sourceName || 'Live TV'
  switcher.innerHTML = state.playQueue.length > 1
    ? state.playQueue.map((_item, index) => `<button class="${index === state.playIndex ? 'active' : ''}" data-switch-server="${index}">Server ${index + 1}</button>`).join('')
    : ''
  switcher.querySelectorAll<HTMLButtonElement>('[data-switch-server]').forEach((button) => {
    button.addEventListener('click', () => {
      state.playIndex = Number(button.dataset.switchServer)
      playChannel(state.playQueue[state.playIndex], true)
    })
  })
  syncPlayerControls()

  setPlayerLoading(true)
  setReloadVisible(false)
  video.removeAttribute('src')
  video.load()
  const failOver = () => {
    if (keepQueue) {
      playNextEventChannel()
      return
    }
    showReloadAfterRetries('The stream could not start. Use Reload to try again.')
  }
  bindPlaybackEvents(video, failOver)

  if (isHlsStream(channel, proxiedUrl)) {
    void startHlsPlayback(video, proxiedUrl, playbackToken)
      .then(() => {
        if (playbackToken === state.playbackToken) {
          video.play().catch(() => showToast('Press play to start this channel.'))
        }
      })
      .catch(() => {
        if (playbackToken === state.playbackToken) showReloadAfterRetries('Unable to load the HLS player. Use Reload to try again.')
      })
  } else {
    startNativePlayback(video, proxiedUrl)
    video.play().catch(() => showToast('Press play to start this channel.'))
  }

  dialog.showModal()
  state.switchTimer = window.setTimeout(() => {
    if (keepQueue && video.readyState < 3) playNextEventChannel()
  }, 25000)
}

function syncQualityLevels() {
  if (!state.hls) return
  state.qualityLevels = state.hls.levels
    .map((level, index) => ({
      index,
      height: level.height || 0,
      label: level.height ? `${level.height}p` : level.bitrate ? `${Math.round(level.bitrate / 1000)}k` : `Level ${index + 1}`,
    }))
    .sort((left, right) => left.height - right.height || left.index - right.index)
  const select = document.querySelector<HTMLSelectElement>('#qualitySelect')
  if (!select) return
  select.disabled = state.qualityLevels.length === 0
  select.innerHTML = `
    <option value="-1">Auto</option>
    ${state.qualityLevels.map((level) => `<option value="${level.index}" ${level.index === state.activeQualityIndex ? 'selected' : ''}>${escapeHtml(level.label)}</option>`).join('')}
  `
}

function lockLandscape() {
  const request = screen.orientation?.lock?.('landscape')
  if (request) void request.catch(() => undefined)
}

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) {
    void screen.orientation?.unlock?.()
  }
})

function closePlayer(closeDialog = true) {
  const dialog = document.querySelector<HTMLDialogElement>('#playerDialog')
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')
  state.playbackToken += 1
  window.clearTimeout(state.switchTimer)
  state.videoCleanup?.()
  state.videoCleanup = null
  state.hls?.destroy()
  state.hls = null
  setPlayerLoading(false)
  setReloadVisible(false)
  if (video) {
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  if (closeDialog) {
    state.currentChannel = null
    state.currentKeepQueue = false
  }
  if (closeDialog && dialog?.open) dialog.close()
}

async function runAction(action: () => Promise<void>) {
  try {
    await action()
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Something went wrong.')
  }
}

function showToast(message: string) {
  const toast = document.querySelector<HTMLElement>('#toast')
  if (!toast) return
  toast.textContent = message
  toast.classList.add('show')
  window.setTimeout(() => toast.classList.remove('show'), 2800)
}

function debounce<T extends Event>(callback: (event: T) => void, wait: number) {
  let timeout = 0
  return (event: T) => {
    window.clearTimeout(timeout)
    timeout = window.setTimeout(() => callback(event), wait)
  }
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  })[char] || char)
}

function jsonAttr(value: unknown) {
  return escapeHtml(JSON.stringify(value))
}

function installClientGuards() {
  document.addEventListener('contextmenu', (event) => event.preventDefault())
  document.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase()
    const blocked =
      event.key === 'F12' ||
      (event.ctrlKey && event.shiftKey && ['i', 'j', 'c'].includes(key)) ||
      (event.ctrlKey && ['u', 's'].includes(key))
    if (blocked) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)
}

window.addEventListener('hashchange', () => {
  if (!state.isAdminPage) setView(location.hash.replace('#', '') || 'home')
})

state.isAdminPage = location.pathname === '/admin'
state.view = state.isAdminPage ? 'home' : location.hash.replace('#', '') || 'home'
installClientGuards()
await refresh()
if (!state.isAdminPage && state.view === 'channels') await loadChannels()
