# FanFi mobile app (Capacitor)

The Android app wraps the same React build as the website. Config lives in
`capacitor.config.json`; the native project is in `android/`.

## Everyday workflow

```bash
npm run cap:sync   # build with .env.mobile (live API) and copy into android/
npm run android    # same, then open Android Studio → ▶ Run
```

Run `npm run cap:sync` after every frontend change, before building in Android Studio.

## One-time setup

1. Install [Android Studio](https://developer.android.com/studio) (it bundles the JDK and Android SDK).
2. **Firebase Android app** — Firebase Console → Project settings → Add app → Android,
   package name `com.fanfi.app`. Add your debug and release **SHA-1** fingerprints
   (Android Studio: Gradle panel → `signingReport`, or `cd android && gradlew signingReport`).
   Download `google-services.json` into `android/app/`. Required for Google sign-in;
   email/password login works without it.
3. **Backend** — the server already allows the app origins (`https://localhost`,
   `capacitor://localhost`) in `server/src/config/env.js`; redeploy the server once.

## Release build (Play Store)

Android Studio → Build → Generate Signed App Bundle → create a keystore
(**back it up — you can never update the app without it**) → upload the `.aab`
to the Google Play Console. Add the release keystore's SHA-1 to Firebase too.

## Icons & splash

Generated from `assets/` (made from `brand/fanfi-icon.png`). To regenerate:

```bash
npx capacitor-assets generate --android --iconBackgroundColor '#1d1734' --iconBackgroundColorDark '#1d1734' --splashBackgroundColor '#F6F3FB' --splashBackgroundColorDark '#120E1C'
```

## Native-specific code

- `src/firebase.js` — `initializeAuth` with IndexedDB persistence on native.
- `src/context/AuthContext.jsx` — Google sign-in via `@capacitor-firebase/authentication`.
- `src/components/TransactionDetailModal.jsx` — receipts shared via `@capacitor/share`.
- Referral links use `VITE_SITE_URL`, not `window.location.origin`.

## Push notifications (FCM)

- The app asks for notification permission after login and registers the phone's
  FCM token with `POST /api/users/me/push-token` (`src/push.js`,
  `src/components/PushNotifications.jsx`). Logout removes it.
- Server side lives in `server/src/services/push.js`:
  - **Transaction alerts** — sent automatically from `services/wallet.js` on every
    credit/debit (developer API traffic opts out with `{ notify: false }`).
  - **Broadcasts** — the admin Marketing → Notifications form also pushes to the
    `all-users` FCM topic.
  - **One user** — admin user page → *Send Notification* (`POST /api/admin/users/:uid/push`).
- Android channels: `transactions` and `announcements` (users can mute each in
  system settings). Status-bar icon: `res/drawable-*/ic_stat_notify.png`.
- No extra keys needed — uses the existing Firebase service account and `google-services.json`.
