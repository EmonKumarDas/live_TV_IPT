import type Hls from 'hls.js'
import type { HlsConfig } from 'hls.js'

export type Source = {
  id: number
  name: string
  updatedAt?: string
  hasUrl?: boolean
}

export type Channel = {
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
  directStreamUrl?: string
}

export type EventItem = {
  id: number
  name: string
  imageUrl: string
  sortOrder: number
  channels: Channel[]
}

export type SiteSettings = {
  siteName: string
  siteTagline: string
  logoUrl: string
  showAllChannels: boolean
  mobileApkUrl: string
  mobileApkName: string
  tvApkUrl: string
  tvApkName: string
}

export type AppData = {
  settings: SiteSettings
  events: EventItem[]
  upcomingChannels: Channel[]
  sources: Source[]
}

export type PlaybackQualityLevel = {
  index: number
  label: string
  height: number
}

export type PlaybackOptions = {
  onError: (message: string) => void
  onLevels?: (levels: PlaybackQualityLevel[], activeIndex: number) => void
}

const defaultApiBaseUrl = 'http://103.208.180.126:4292'
let hls: Hls | null = null
let hlsModulePromise: Promise<typeof import('hls.js')> | null = null
let playbackId = 0

const hlsConfig: Partial<HlsConfig> = {
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  lowLatencyMode: false,
  liveSyncDurationCount: 6,
  liveMaxLatencyDurationCount: 12,
  liveBackBufferLength: 60,
  maxBufferHole: 0.5,
  nudgeMaxRetry: 5,
  nudgeOffset: 0.1,
  manifestLoadingTimeOut: 20000,
  levelLoadingTimeOut: 20000,
  fragLoadingTimeOut: 20000,
  xhrSetup(xhr) {
    xhr.withCredentials = false
  },
}

function loadHlsModule() {
  hlsModulePromise ??= import('hls.js')
  return hlsModulePromise
}

export function getApiBaseUrl() {
  const configured = import.meta.env.VITE_API_BASE_URL
  if (configured) return normalizeUrl(configured)
  if (typeof window !== 'undefined' && !(window as Window & { Capacitor?: unknown }).Capacitor && /^https?:$/i.test(window.location.protocol)) {
    return ''
  }
  return normalizeUrl(defaultApiBaseUrl)
}

export function apiUrl(path: string) {
  const base = getApiBaseUrl()
  if (/^https?:\/\//i.test(path)) return path
  if (!base) return path
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}

export function assetUrl(path = '') {
  if (!path) return ''
  if (/^(https?:|data:|blob:)/i.test(path)) return path
  return apiUrl(path)
}

export async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(apiUrl(path), { credentials: 'omit' })
  if (!response.ok) throw new Error(await readError(response))
  return response.json()
}

export async function loadAppData(): Promise<AppData> {
  const [settings, events, upcomingChannels, sources] = await Promise.all([
    fetchJson<SiteSettings>('/api/settings'),
    fetchJson<EventItem[]>('/api/events'),
    fetchJson<Channel[]>('/api/upcoming-channels'),
    fetchJson<Source[]>('/api/sources'),
  ])
  return { settings, events, upcomingChannels, sources }
}

export async function loadChannels(sourceId: number, offset = 0, q = '', limit = 30) {
  return fetchJson<{ total: number; channels: Channel[] }>(
    `/api/sources/${sourceId}/channels?limit=${limit}&offset=${offset}&q=${encodeURIComponent(q)}`,
  )
}

export function playbackUrlFor(channel: Channel) {
  if (channel.upcomingChannelId) return apiUrl(`/api/play/upcoming-channel/${channel.upcomingChannelId}`)
  return channel.eventChannelId
    ? apiUrl(`/api/play/event-channel/${channel.eventChannelId}`)
    : apiUrl(`/api/play/channel/${channel.sourceId}/${encodeURIComponent(channel.key)}`)
}

export function isHlsStream(channel: Channel, url: string) {
  if (channel.playbackType) return channel.playbackType === 'hls'
  return /\.m3u8(?:$|[?#])/i.test(url)
}

export function startPlayback(video: HTMLVideoElement, channel: Channel, options: PlaybackOptions | PlaybackOptions['onError']) {
  const playbackOptions = typeof options === 'function' ? { onError: options } : options
  stopPlayback(video)
  const currentPlaybackId = ++playbackId
  const url = playbackUrlFor(channel)
  video.removeAttribute('src')
  video.load()

  if (!isHlsStream(channel, url)) {
    playbackOptions.onLevels?.([], -1)
    video.src = url
    video.play().catch(() => playbackOptions.onError('Press play to start.'))
    return
  }

  void loadHlsModule()
    .then(({ default: Hls }) => {
      if (currentPlaybackId !== playbackId) return
      if (!Hls.isSupported()) {
        playbackOptions.onLevels?.([], -1)
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = url
          video.play().catch(() => playbackOptions.onError('Press play to start.'))
          return
        }
        playbackOptions.onError('This device cannot play this HLS stream.')
        return
      }

      hls = new Hls(hlsConfig)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (currentPlaybackId !== playbackId || !hls) return
        playbackOptions.onLevels?.(qualityLevelsFromHls(hls), hls.currentLevel)
      })
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        if (currentPlaybackId !== playbackId || !hls) return
        playbackOptions.onLevels?.(qualityLevelsFromHls(hls), data.level)
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal && currentPlaybackId === playbackId) playbackOptions.onError('Stream failed. Try another channel or reload.')
      })
      hls.loadSource(url)
      hls.attachMedia(video)
      video.play().catch(() => playbackOptions.onError('Press play to start.'))
    })
    .catch(() => playbackOptions.onError('Unable to load the HLS player.'))
}

export function setPlaybackQuality(levelIndex: number) {
  if (!hls) return
  hls.currentLevel = Number.isFinite(levelIndex) ? levelIndex : -1
}

export function stopPlayback(video?: HTMLVideoElement | null) {
  playbackId += 1
  hls?.destroy()
  hls = null
  if (!video) return
  video.pause()
  video.removeAttribute('src')
  video.load()
}

function qualityLevelsFromHls(player: Hls): PlaybackQualityLevel[] {
  return player.levels
    .map((level, index) => ({
      index,
      height: level.height || 0,
      label: level.height ? `${level.height}p` : level.bitrate ? `${Math.round(level.bitrate / 1000)}k` : `Level ${index + 1}`,
    }))
    .sort((a, b) => a.height - b.height || a.index - b.index)
}

export function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  })[char] || char)
}

function normalizeUrl(value: string) {
  return String(value || '').trim().replace(/\/+$/, '')
}

async function readError(response: Response) {
  try {
    const data = await response.json()
    return data.error || response.statusText
  } catch {
    return response.statusText
  }
}
