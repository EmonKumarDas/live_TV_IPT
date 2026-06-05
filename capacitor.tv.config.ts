import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.livetv.tv',
  appName: 'LiveTV TV',
  webDir: 'dist-tv',
  android: {
    path: 'android-tv',
  },
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
}

export default config
