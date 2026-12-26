# Slapshot Pines (Android)

An Android Jetpack Compose application hosting the **Slapshot Pines 4.6.0** isometric pond hockey game.

## Features

- **Match Modes**: Quick Match (with optional Mutators), 8-team **Frozen League** (14 rounds, 56 fixtures, standings, awards, dynasty rollover), **Frozen Cup** knockout bracket, **Shootout Duel**, **Overtime Sudden Death**, **All-Star Pond Showdown**, **Gauntlet Run**, and **Pond School** training drills.
- **Tactics & Management**: Squad lineups (Centre/Wing swapping, player skill ratings, Captain pick), live **Line Changes** & **Tactical Postures** (Protect Lead / Balanced / Forecheck), and **Locker Room** unlockable kits, helmets, sticks, and trails.
- **On-Ice Simulation & Presentation**: Isometric 2D rink with ice scratches, snow/lighting variants, 6-region goalkeeper equipment sweeps, assisted passing/one-timers, board contests, highlight goal replays, and stereo menu music + SFX.
- **Native Android Integration**:
  - Landscape edge-to-edge Jetpack Compose host (`MainActivity.kt`) with immersive system bars and display cutout support.
  - Persistent save mirroring via Android `SharedPreferences` (`PocketPuckStorage`) and Storage Access Framework (SAF) JSON backup export/import.
  - Bluetooth/USB hardware gamepad routing (`SlapshotGamepad`) and native `VibrationEffect` haptics (`PocketPuckHaptics`).

## Build & Project Structure

- **Gradle / Kotlin DSL** (`settings.gradle.kts`, `build.gradle.kts`, `app/build.gradle.kts`) targeting Android SDK 36 (`minSdk` 24).
- **App Entry & Bridges**: `app/src/main/java/uk/pocketpuck/frostpine/` (`MainActivity.kt`, `bridge/SlapshotBridges.kt`, `ui/theme/Theme.kt`).
- **Game Engine & Assets**: `app/src/main/assets/`.
- **Build Debug APK**: `./gradlew :app:assembleDebug`
