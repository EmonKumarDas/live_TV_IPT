import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.livetv.mobile',
  appName: 'LiveTV Mobile',
  webDir: 'dist-mobile',
  android: {
    path: 'android-mobile',
  },
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
}

export default config
