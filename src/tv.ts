import './tv.css'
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

const app = document.querySelector<HTMLDivElement>('#tvApp')!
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
  selectedEventId: 0,
  currentChannel: null as Channel | null,
  playQueue: [] as Channel[],
  playIndex: 0,
  qualityLevels: [] as PlaybackQualityLevel[],
  activeQualityIndex: -1,
  updateAvailable: false,
}

await boot()

async function boot() {
  installRemoteNavigation()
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
    updateApkNotice(data.settings.tvApkUrl)
    if (!data.sources.some((source) => source.id === state.activeSourceId)) {
      state.activeSourceId = data.sources[0]?.id || 0
      state.channels = []
      state.channelTotal = 0
    } else {
      state.activeSourceId = state.activeSourceId || data.sources[0]?.id || 0
    }
    if (state.selectedEventId && !data.events.some((event) => event.id === state.selectedEventId)) {
      state.selectedEventId = data.events[0]?.id || 0
    }
    if (!data.settings.showAllChannels && state.view === 'channels') state.view = 'events'
    state.message = ''
  } catch (error) {
    state.message = error instanceof Error ? error.message : 'Unable to connect.'
  }
  if (showLoading) state.loading = false
  if (!state.currentChannel) render()
  if (state.view === 'channels' && state.activeSourceId) await fetchChannels()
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
    app.innerHTML = '<main class="tv-shell"><div class="tv-empty">Loading...</div></main>'
    return
  }

  if (!data) {
    renderConnectionIssue()
    return
  }

  app.innerHTML = `
    <main class="tv-shell">
      <aside class="tv-rail">
        <div class="tv-brand">
          <span>${data.settings.logoUrl ? `<img src="${assetUrl(data.settings.logoUrl)}" alt="" />` : 'TV'}</span>
          <strong>${escapeHtml(data.settings.siteName)}</strong>
        </div>
        <button class="tv-nav tv-focus ${state.view === 'events' ? 'active' : ''}" data-view="events">Events</button>
        ${data.settings.showAllChannels ? `<button class="tv-nav tv-focus ${state.view === 'channels' ? 'active' : ''}" data-view="channels">Channels</button>` : ''}
      </aside>
      <section class="tv-main">
        ${state.message ? `<div class="tv-alert">${escapeHtml(state.message)}</div>` : ''}
        ${renderUpdateBanner()}
        ${state.view === 'events' ? renderEvents() : renderChannels()}
      </section>
    </main>
    ${renderPlayer()}
  `
  bind()
  focusFirst()
}

function renderUpdateBanner() {
  const apkUrl = state.data?.settings.tvApkUrl
  if (!state.updateAvailable || !apkUrl) return ''
  return `
    <section class="tv-update-banner">
      <div><strong>Update available</strong><span>Download the latest Android TV APK.</span></div>
      <a class="tv-focus" href="${apiUrl('/api/download/tv-apk')}">Update</a>
      <button class="tv-focus" id="dismissUpdate" type="button">Later</button>
    </section>
  `
}

function renderConnectionIssue() {
  app.innerHTML = `
    <main class="tv-setup">
      <section class="tv-server-card">
        <p>LiveTV</p>
        <h1>Unable to load LiveTV</h1>
        ${state.message ? `<div class="tv-alert">${escapeHtml(state.message)}</div>` : ''}
        <button class="tv-primary tv-focus" id="retryConnection" type="button">Retry</button>
      </section>
    </main>
  `
  document.querySelector<HTMLButtonElement>('#retryConnection')?.addEventListener('click', () => {
    void refresh()
  })
  focusFirst()
}

function renderEvents() {
  const events = state.data?.events || []
  const upcomingChannels = state.data?.upcomingChannels || []
  const selected = events.find((event) => event.id === state.selectedEventId) || events[0]
  const total = events.length + upcomingChannels.length
  return `
    <header class="tv-head">
      <div><p>Schedule</p><h1>Upcoming Events</h1></div>
      <span>${total} listed</span>
    </header>
    <div class="tv-content-grid">
      <section class="tv-poster-row">
        ${total ? `
          ${upcomingChannels.map((channel) => `
            <button class="tv-poster tv-channel-poster tv-focus" data-channel='${escapeHtml(JSON.stringify(channel))}'>
              <span>${channel.logo ? `<img src="${assetUrl(channel.logo)}" alt="" />` : 'TV'}</span>
              <strong>${escapeHtml(channel.name)}</strong>
            </button>
          `).join('')}
          ${events.map((event) => `
          <button class="tv-poster tv-focus ${event.id === selected?.id ? 'selected' : ''}" data-event-id="${event.id}">
            <img src="${assetUrl(event.imageUrl)}" alt="${escapeHtml(event.name)}" />
            <strong>${escapeHtml(event.name)}</strong>
          </button>
        `).join('')}
        ` : '<div class="tv-empty">No upcoming events.</div>'}
      </section>
      <aside class="tv-detail">
        ${selected ? `
          <img src="${assetUrl(selected.imageUrl)}" alt="" />
          <h2>${escapeHtml(selected.name)}</h2>
          <p>${selected.channels.length} server${selected.channels.length === 1 ? '' : 's'} available</p>
          <button class="tv-primary tv-focus" data-play-event="${selected.id}">Play</button>
        ` : ''}
      </aside>
    </div>
  `
}

function renderChannels() {
  const sources = state.data?.sources || []
  return `
    <header class="tv-head">
      <div><p>Library</p><h1>All Channels</h1></div>
      <span>${state.channels.length} of ${state.channelTotal}</span>
    </header>
    <div class="tv-source-row">
      ${sources.map((source) => `<button class="tv-pill tv-focus ${source.id === state.activeSourceId ? 'active' : ''}" data-source-id="${source.id}">${escapeHtml(source.name)}</button>`).join('')}
    </div>
    <section class="tv-channel-grid">
      ${state.channels.map((channel) => `
        <button class="tv-channel tv-focus" data-channel='${escapeHtml(JSON.stringify(channel))}'>
          <span>${channel.logo ? `<img src="${assetUrl(channel.logo)}" alt="" />` : 'TV'}</span>
          <strong>${escapeHtml(channel.name)}</strong>
          <small>${escapeHtml(channel.groupTitle || 'Live TV')}</small>
        </button>
      `).join('')}
      ${!state.channels.length ? '<div class="tv-empty">No channels found.</div>' : ''}
    </section>
  `
}

function renderPlayer() {
  return `
    <dialog id="playerDialog" class="tv-player">
      <div class="tv-player-head">
        <div><strong>${escapeHtml(state.currentChannel?.name || 'Live TV')}</strong><span>${escapeHtml(state.currentChannel?.groupTitle || '')}</span></div>
        <button class="tv-close tv-focus" id="closePlayer">Close</button>
      </div>
      <div id="serverSwitcher" class="tv-server-switcher">
        ${state.playQueue.length > 1 ? state.playQueue.map((_item, index) => `<button class="tv-focus ${index === state.playIndex ? 'active' : ''}" data-switch-server="${index}">Server ${index + 1}</button>`).join('') : ''}
      </div>
      <video id="videoPlayer" controls autoplay playsinline crossorigin="anonymous"></video>
      <div id="playerError" class="tv-player-error" aria-live="polite"></div>
      <div class="tv-player-controls">
        <button class="tv-primary tv-focus" id="reloadPlayer">Reload</button>
        <button class="tv-primary tv-focus" id="nextPlayer">Next</button>
        <button class="tv-primary tv-focus" id="mutePlayer">Mute</button>
        <button class="tv-primary tv-focus" id="fullscreenPlayer">Fullscreen</button>
      </div>
      <label class="tv-quality-control">
        <span>Resolution</span>
        <select id="qualitySelect" class="tv-focus" ${state.qualityLevels.length ? '' : 'disabled'}>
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
      if (state.view === 'channels' && !state.channels.length) await fetchChannels()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-event-id]').forEach((button) => {
    button.addEventListener('click', () => {
      state.selectedEventId = Number(button.dataset.eventId)
      const event = state.data?.events.find((item) => item.id === state.selectedEventId)
      if (event?.channels[0]) openEventPlayer(event.channels)
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-play-event]').forEach((button) => {
    button.addEventListener('click', () => {
      const event = state.data?.events.find((item) => item.id === Number(button.dataset.playEvent))
      if (event?.channels[0]) openEventPlayer(event.channels)
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-source-id]').forEach((button) => {
    button.addEventListener('click', async () => {
      state.activeSourceId = Number(button.dataset.sourceId)
      await fetchChannels()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-channel]').forEach((button) => {
    button.addEventListener('click', () => openPlayer(JSON.parse(button.dataset.channel || '{}')))
  })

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

async function fetchChannels() {
  if (!state.activeSourceId) return
  try {
    const data = await loadChannels(state.activeSourceId, 0, '', 60)
    state.channelTotal = data.total
    state.channels = data.channels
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
  const target = document.querySelector<HTMLElement>('.tv-player') || document.querySelector<HTMLElement>('#videoPlayer')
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
  const key = 'livetv-tv-apk-url'
  const dismissedKey = 'livetv-tv-apk-dismissed'
  const previous = localStorage.getItem(key)
  const dismissed = localStorage.getItem(dismissedKey)
  state.updateAvailable = Boolean(previous && previous !== apkUrl && dismissed !== apkUrl)
  if (!previous) localStorage.setItem(key, apkUrl)
}

function dismissUpdateNotice() {
  const apkUrl = state.data?.settings.tvApkUrl
  if (apkUrl) localStorage.setItem('livetv-tv-apk-dismissed', apkUrl)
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

function installRemoteNavigation() {
  document.addEventListener('keydown', (event) => {
    if (document.activeElement instanceof HTMLInputElement) return
    if (event.key === 'Escape' || event.key === 'Backspace') {
      const dialog = document.querySelector<HTMLDialogElement>('#playerDialog')
      if (dialog?.open) {
        event.preventDefault()
        closePlayer()
      }
      return
    }
    const directions = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
    if (!directions.includes(event.key)) return
    const items = getFocusableItems()
    const current = document.activeElement as HTMLElement | null
    const index = current ? items.indexOf(current) : -1
    if (index < 0) return
    event.preventDefault()
    const columns = state.view === 'channels' ? 5 : 4
    const moves: Record<string, number> = {
      ArrowLeft: Math.max(index - 1, 0),
      ArrowRight: Math.min(index + 1, items.length - 1),
      ArrowUp: Math.max(index - columns, 0),
      ArrowDown: Math.min(index + columns, items.length - 1),
    }
    const nextIndex = moves[event.key]
    items[nextIndex]?.focus()
  })
}

function getFocusableItems() {
  return Array.from(document.querySelectorAll<HTMLElement>('.tv-focus:not(:disabled)'))
    .filter((item) => item.offsetParent !== null || item.matches('dialog[open] *'))
}

function focusFirst() {
  window.setTimeout(() => getFocusableItems()[0]?.focus(), 0)
}
