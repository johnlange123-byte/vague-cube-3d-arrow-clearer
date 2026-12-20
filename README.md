# Vague Cube 3D Arrow Clearer

> **Status: Experimental (14-day kill rule)** — built to test a crisp, one-handed, ad-free 3D directional voxel unpeeling PWA. Delete if unused 3× in 14 days.

Live PWA: https://johnlange123-byte.github.io/vague-cube-3d-arrow-clearer/

A quiet, paywall-free, ad-free, **zero-audio (haptic-only)** 3D directional arrow-cube mobile web PWA.

## Features
- **3D directional voxel unpeeling:** Tap any block to launch it along its painted 3D arrow. Unobstructed blocks fly cleanly away; blocked cubes lunge, bump their blocker, and recoil with a double-thud haptic.
- **Provable 0-booster solvability:** All 16 handcrafted sculptural stages and seeded Endless stages (`#17+`) are constructed by forward-peel interlocking and verified by an exact deterministic greedy peel solver (`verifyBoardSolvable`).
- **One-handed mobile controls:** Single-finger 360° spherical drag-to-orbit (`8px` tap/drag threshold), pinch-to-zoom, double-tap background or `Center` button to recenter.
- **Zero paywalls, zero ads, zero audio:** Unlimited free `Undo`, free `Hint`, `Reset`, `Stages` picker, silent tactile haptics (`navigator.vibrate` + optional iOS 18+ switch fallback), and `localStorage` autosave (`vc3ac-save-v1`).
- **GitHub Pages ready:** Vite `base: './'` and relative `./` paths in `index.html`, `manifest.webmanifest`, and offline `sw.js`.

## Scripts
```powershell
npm run dev
npm run typecheck
npm test
npm run build
```
