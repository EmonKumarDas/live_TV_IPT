import './mobile.css'
import {
  apiUrl,
  assetUrl,
  escapeHtml,
  loadAppData,
  loadChannels,
  setPlaybackQuality,
  startPlayback,
  stopPlayback,
  type AppData,
  type Channel,
  type PlaybackQualityLevel,
} from './shared'

const app = document.querySelector<HTMLDivElement>('#mobileApp')!
const liveRefreshMs = 5000
let refreshTimer = 0

const state = {
  view: 'events',
  loading: true,
  message: '',
  data: null as AppData | null,
  activeSourceId: 0,
  channels: [] as Channel[],
  channelTotal: 0,
  channelOffset: 0,
  query: '',
  currentChannel: null as Channel | null,
  playQueue: [] as Channel[],
  playIndex: 0,
  qualityLevels: [] as PlaybackQualityLevel[],
  activeQualityIndex: -1,
  updateAvailable: false,
}

await boot()

async function boot() {
  await refresh()
  startLiveUpdates()
}

async function refresh(showLoading = true) {
  if (showLoading) {
    state.loading = true
    render()
  }
  try {
    const data = await loadAppData()
    state.data = data
    updateApkNotice(data.settings.mobileApkUrl)
    if (!data.sources.some((source) => source.id === state.activeSourceId)) {
      state.activeSourceId = data.sources[0]?.id || 0
      state.channels = []
      state.channelOffset = 0
      state.channelTotal = 0
    } else {
      state.activeSourceId = state.activeSourceId || data.sources[0]?.id || 0
    }
    if (!data.settings.showAllChannels && state.view === 'channels') state.view = 'events'
    state.message = ''
  } catch (error) {
    state.message = error instanceof Error ? error.message : 'Unable to connect.'
  }
  if (showLoading) state.loading = false
  if (!state.currentChannel) render()
  if (state.view === 'channels' && state.activeSourceId) {
    await fetchChannels(true, showLoading, Math.max(30, state.channels.length || 30))
  }
}

function startLiveUpdates() {
  window.clearInterval(refreshTimer)
  refreshTimer = window.setInterval(() => {
    if (!document.hidden) void refresh(false)
  }, liveRefreshMs)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh(false)
  })
}

function render() {
  const data = state.data
  if (state.loading && !data) {
    app.innerHTML = '<main class="mobile-shell"><div class="mobile-empty">Loading...</div></main>'
    return
  }

  if (!data) {
    renderConnectionIssue()
    return
  }

  app.innerHTML = `
    <main class="mobile-shell">
      <header class="mobile-topbar">
        <div class="mobile-brand">
          <span class="mobile-brand-mark">${data.settings.logoUrl ? `<img src="${assetUrl(data.settings.logoUrl)}" alt="" />` : 'TV'}</span>
          <span><strong>${escapeHtml(data.settings.siteName)}</strong><small>${escapeHtml(data.settings.siteTagline)}</small></span>
        </div>
      </header>
      <nav class="mobile-tabs">
        <button class="${state.view === 'events' ? 'active' : ''}" data-view="events">Events</button>
        ${data.settings.showAllChannels ? `<button class="${state.view === 'channels' ? 'active' : ''}" data-view="channels">Channels</button>` : ''}
      </nav>
      ${state.message ? `<div class="mobile-alert">${escapeHtml(state.message)}</div>` : ''}
      ${renderUpdateBanner()}
      ${state.view === 'events' ? renderEvents() : renderChannels()}
    </main>
    ${renderPlayer()}
  `
  bind()
}

function renderUpdateBanner() {
  const apkUrl = state.data?.settings.mobileApkUrl
  if (!state.updateAvailable || !apkUrl) return ''
  return `
    <section class="mobile-update-banner">
      <div><strong>Update available</strong><span>Download the latest mobile APK.</span></div>
      <a href="${apiUrl('/api/download/mobile-apk')}">Update</a>
      <button id="dismissUpdate" type="button">Later</button>
    </section>
  `
}

function renderConnectionIssue() {
  app.innerHTML = `
    <main class="mobile-shell setup-shell">
      <section class="server-card">
        <div>
          <p class="mobile-kicker">LiveTV</p>
          <h1>Unable to load LiveTV</h1>
        </div>
        ${state.message ? `<div class="mobile-alert">${escapeHtml(state.message)}</div>` : ''}
        <button class="mobile-primary" id="retryConnection" type="button">Retry</button>
      </section>
    </main>
  `
  document.querySelector<HTMLButtonElement>('#retryConnection')?.addEventListener('click', () => {
    void refresh()
  })
}

function renderEvents() {
  const events = state.data?.events || []
  const upcomingChannels = state.data?.upcomingChannels || []
  const total = events.length + upcomingChannels.length
  return `
    <section class="mobile-section-head">
      <div><p class="mobile-kicker">Schedule</p><h1>Upcoming</h1></div>
      <span>${total}</span>
    </section>
    <section class="mobile-poster-grid">
      ${total ? `
        ${upcomingChannels.map(renderUpcomingChannel).join('')}
        ${events.map((event) => `
        <button class="mobile-poster" data-event-id="${event.id}">
          <img src="${assetUrl(event.imageUrl)}" alt="${escapeHtml(event.name)}" loading="lazy" />
          <strong>${escapeHtml(event.name)}</strong>
          <span>${event.channels.length} server${event.channels.length === 1 ? '' : 's'}</span>
        </button>
      `).join('')}
      ` : '<div class="mobile-empty">No upcoming events.</div>'}
    </section>
  `
}

function renderUpcomingChannel(channel: Channel) {
  return `
    <button class="mobile-poster mobile-channel-poster" data-channel='${escapeHtml(JSON.stringify(channel))}'>
      <span class="mobile-poster-logo">${channel.logo ? `<img src="${assetUrl(channel.logo)}" alt="${escapeHtml(channel.name)}" loading="lazy" />` : 'TV'}</span>
      <strong>${escapeHtml(channel.name)}</strong>
      <span>${escapeHtml(channel.groupTitle || channel.sourceName || 'Live Channel')}</span>
    </button>
  `
}

function renderChannels() {
  const sources = state.data?.sources || []
  return `
    <section class="mobile-section-head">
      <div><p class="mobile-kicker">Library</p><h1>Channels</h1></div>
    </section>
    <label class="mobile-search"><input id="channelSearch" value="${escapeHtml(state.query)}" placeholder="Search channel" /></label>
    <div class="mobile-source-row">
      ${sources.map((source) => `<button class="${source.id === state.activeSourceId ? 'active' : ''}" data-source-id="${source.id}">${escapeHtml(source.name)}</button>`).join('')}
    </div>
    <section class="mobile-channel-list">
      ${state.channels.map(renderChannel).join('')}
      ${!state.channels.length ? '<div class="mobile-empty">No channels found.</div>' : ''}
    </section>
    <button class="mobile-secondary" id="loadMore" ${state.channels.length >= state.channelTotal ? 'disabled' : ''}>Load more</button>
  `
}

function renderChannel(channel: Channel) {
  return `
    <button class="mobile-channel" data-channel='${escapeHtml(JSON.stringify(channel))}'>
      <span class="mobile-logo">${channel.logo ? `<img src="${assetUrl(channel.logo)}" alt="" />` : 'TV'}</span>
      <span><strong>${escapeHtml(channel.name)}</strong><small>${escapeHtml(channel.groupTitle || channel.sourceName || 'Live TV')}</small></span>
      <span class="mobile-play">Play</span>
    </button>
  `
}

function renderPlayer() {
  return `
    <dialog id="playerDialog" class="mobile-player">
      <div class="mobile-player-head">
        <div><strong id="playerTitle">${escapeHtml(state.currentChannel?.name || 'Live TV')}</strong><span id="playerMeta">${escapeHtml(state.currentChannel?.groupTitle || '')}</span></div>
        <button id="closePlayer" class="mobile-icon-button" title="Close">x</button>
      </div>
      <div id="serverSwitcher" class="mobile-server-switcher">
        ${state.playQueue.length > 1 ? state.playQueue.map((_item, index) => `<button class="${index === state.playIndex ? 'active' : ''}" data-switch-server="${index}">Server ${index + 1}</button>`).join('') : ''}
      </div>
      <video id="videoPlayer" controls autoplay playsinline crossorigin="anonymous"></video>
      <div id="playerError" class="mobile-player-error" aria-live="polite"></div>
      <div class="mobile-player-controls">
        <button id="reloadPlayer" class="mobile-secondary">Reload</button>
        <button id="nextPlayer" class="mobile-secondary">Next</button>
        <button id="mutePlayer" class="mobile-secondary">Mute</button>
        <button id="fullscreenPlayer" class="mobile-secondary">Full</button>
      </div>
      <label class="mobile-quality-control">
        <span>Resolution</span>
        <select id="qualitySelect" ${state.qualityLevels.length ? '' : 'disabled'}>
          <option value="-1">Auto</option>
          ${state.qualityLevels.map((level) => `<option value="${level.index}" ${level.index === state.activeQualityIndex ? 'selected' : ''}>${escapeHtml(level.label)}</option>`).join('')}
        </select>
      </label>
    </dialog>
  `
}

function bind() {
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => {
    button.addEventListener('click', async () => {
      state.view = button.dataset.view || 'events'
      if (state.view === 'channels' && !state.data?.settings.showAllChannels) state.view = 'events'
      render()
      if (state.view === 'channels' && !state.channels.length) await fetchChannels(true)
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-event-id]').forEach((button) => {
    button.addEventListener('click', () => {
      const event = state.data?.events.find((item) => item.id === Number(button.dataset.eventId))
      if (event?.channels[0]) openEventPlayer(event.channels)
      else state.message = 'No channel selected for this event.'
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-channel]').forEach((button) => {
    button.addEventListener('click', () => openPlayer(JSON.parse(button.dataset.channel || '{}')))
  })

  document.querySelectorAll<HTMLButtonElement>('[data-source-id]').forEach((button) => {
    button.addEventListener('click', async () => {
      state.activeSourceId = Number(button.dataset.sourceId)
      await fetchChannels(true)
    })
  })

  document.querySelector<HTMLInputElement>('#channelSearch')?.addEventListener('input', debounce(async (event) => {
    state.query = (event.target as HTMLInputElement).value
    await fetchChannels(true)
  }, 300))

  document.querySelector<HTMLButtonElement>('#loadMore')?.addEventListener('click', () => fetchChannels(false))
  document.querySelector<HTMLButtonElement>('#closePlayer')?.addEventListener('click', closePlayer)
  document.querySelector<HTMLButtonElement>('#reloadPlayer')?.addEventListener('click', restartCurrentPlayer)
  document.querySelector<HTMLButtonElement>('#nextPlayer')?.addEventListener('click', playNextQueuedServer)
  document.querySelector<HTMLButtonElement>('#mutePlayer')?.addEventListener('click', togglePlayerMute)
  document.querySelector<HTMLButtonElement>('#fullscreenPlayer')?.addEventListener('click', requestPlayerFullscreen)
  document.querySelector<HTMLButtonElement>('#dismissUpdate')?.addEventListener('click', dismissUpdateNotice)
  document.querySelector<HTMLSelectElement>('#qualitySelect')?.addEventListener('change', (event) => {
    const value = Number((event.target as HTMLSelectElement).value)
    state.activeQualityIndex = value
    setPlaybackQuality(value)
  })
  document.querySelectorAll<HTMLButtonElement>('[data-switch-server]').forEach((button) => {
    button.addEventListener('click', () => {
      const index = Number(button.dataset.switchServer)
      if (state.playQueue[index]) playQueuedServer(index)
    })
  })
}

async function fetchChannels(reset: boolean, renderIntermediate = true, limit = 30) {
  if (!state.activeSourceId) return
  if (reset) {
    state.channelOffset = 0
    if (renderIntermediate) {
      state.channels = []
      render()
    }
  }
  try {
    const data = await loadChannels(state.activeSourceId, state.channelOffset, state.query, limit)
    state.channelTotal = data.total
    state.channels = reset ? data.channels : [...state.channels, ...data.channels]
    state.channelOffset = state.channels.length
    state.message = ''
  } catch (error) {
    state.message = error instanceof Error ? error.message : 'Unable to load channels.'
  }
  if (!state.currentChannel) render()
}

function openPlayer(channel: Channel) {
  state.playQueue = []
  state.playIndex = 0
  showPlayer(channel)
}

function openEventPlayer(channels: Channel[]) {
  state.playQueue = channels
  state.playIndex = 0
  showPlayer(channels[0])
}

function playQueuedServer(index: number) {
  state.playIndex = index
  showPlayer(state.playQueue[index])
}

function playNextQueuedServer() {
  if (!state.playQueue.length || state.playIndex >= state.playQueue.length - 1) return
  playQueuedServer(state.playIndex + 1)
}

function showPlayer(channel: Channel) {
  state.currentChannel = channel
  state.qualityLevels = []
  state.activeQualityIndex = -1
  render()
  const dialog = document.querySelector<HTMLDialogElement>('#playerDialog')!
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')!
  dialog.showModal()
  syncPlayerControls()
  startCurrentPlayback(video)
}

function startCurrentPlayback(video: HTMLVideoElement) {
  const channel = state.currentChannel
  if (!channel) return
  const errorBox = document.querySelector<HTMLElement>('#playerError')
  if (errorBox) errorBox.textContent = ''
  startPlayback(video, channel, {
    onError: (message) => {
      state.message = message
      if (errorBox) errorBox.textContent = message
    },
    onLevels: (levels, activeIndex) => {
      state.qualityLevels = levels
      state.activeQualityIndex = activeIndex
      renderQualitySelector()
    },
  })
}

function restartCurrentPlayer() {
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')
  if (video) startCurrentPlayback(video)
}

function syncPlayerControls() {
  const next = document.querySelector<HTMLButtonElement>('#nextPlayer')
  const mute = document.querySelector<HTMLButtonElement>('#mutePlayer')
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')
  if (next) next.disabled = !state.playQueue.length || state.playIndex >= state.playQueue.length - 1
  if (mute && video) mute.textContent = video.muted ? 'Unmute' : 'Mute'
}

function togglePlayerMute() {
  const video = document.querySelector<HTMLVideoElement>('#videoPlayer')
  if (!video) return
  video.muted = !video.muted
  syncPlayerControls()
}

function requestPlayerFullscreen() {
  const target = document.querySelector<HTMLElement>('.mobile-player') || document.querySelector<HTMLElement>('#videoPlayer')
  const request = target?.requestFullscreen?.()
  if (request) {
    void request.then(() => lockLandscape()).catch(() => lockLandscape())
  } else {
    lockLandscape()
  }
}

function closePlayer() {
  const dialog = document.querySelector<HTMLDialogElement>('#playerDialog')
  stopPlayback(document.querySelector<HTMLVideoElement>('#videoPlayer'))
  state.currentChannel = null
  state.playQueue = []
  state.playIndex = 0
  if (dialog?.open) dialog.close()
  render()
}

function renderQualitySelector() {
  const select = document.querySelector<HTMLSelectElement>('#qualitySelect')
  if (!select) return
  select.disabled = state.qualityLevels.length === 0
  select.innerHTML = `
    <option value="-1">Auto</option>
    ${state.qualityLevels.map((level) => `<option value="${level.index}" ${level.index === state.activeQualityIndex ? 'selected' : ''}>${escapeHtml(level.label)}</option>`).join('')}
  `
}

function updateApkNotice(apkUrl: string) {
  if (!apkUrl) return
  const key = 'livetv-mobile-apk-url'
  const dismissedKey = 'livetv-mobile-apk-dismissed'
  const previous = localStorage.getItem(key)
  const dismissed = localStorage.getItem(dismissedKey)
  state.updateAvailable = Boolean(previous && previous !== apkUrl && dismissed !== apkUrl)
  if (!previous) localStorage.setItem(key, apkUrl)
}

function dismissUpdateNotice() {
  const apkUrl = state.data?.settings.mobileApkUrl
  if (apkUrl) localStorage.setItem('livetv-mobile-apk-dismissed', apkUrl)
  state.updateAvailable = false
  render()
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

function debounce<T extends Event>(callback: (event: T) => void, wait: number) {
  let timeout = 0
  return (event: T) => {
    window.clearTimeout(timeout)
    timeout = window.setTimeout(() => callback(event), wait)
  }
}
