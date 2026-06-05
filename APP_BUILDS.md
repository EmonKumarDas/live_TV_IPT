# LiveTV Web, Mobile APK, and Android TV APK

The web app remains the control center. Use `/admin` in the web app to manage the site name, logo, M3U links, and events. The mobile and Android TV apps are separate viewer apps that read from the same web server.

## Build Web

```powershell
npm install
npm run build
npm run start
```

Open:

- Web: `http://YOUR_SERVER:4292/`
- Admin panel: `http://YOUR_SERVER:4292/admin`
- Mobile web preview: `http://YOUR_SERVER:4292/mobile.html`
- TV web preview: `http://YOUR_SERVER:4292/tv.html`

## Build Mobile APK

Install Android Studio first so Java, Android SDK, and Gradle can run. Then:

```powershell
npm run android:mobile:sync
cd android-mobile
.\gradlew assembleDebug
```

APK output:

```text
android-mobile\app\build\outputs\apk\debug\app-debug.apk
```

## Build Android TV APK

```powershell
npm run android:tv:sync
cd android-tv
.\gradlew assembleDebug
```

APK output:

```text
android-tv\app\build\outputs\apk\debug\app-debug.apk
```

## Install On Devices

On first launch, enter the web server URL, for example `https://your-domain.com` or `http://192.168.1.20:4292`.

For an Android phone:

```powershell
adb install android-mobile\app\build\outputs\apk\debug\app-debug.apk
```

For Android TV:

```powershell
adb connect TV_IP_ADDRESS:5555
adb install android-tv\app\build\outputs\apk\debug\app-debug.apk
```

For production, use an HTTPS domain for the web server. Local HTTP is enabled in the Android projects for testing on your own network.
