# Vague Cube 3D Arrow Clearer

> **Status: Experimental (14-day kill rule)** — built to test a crisp, one-handed, ad-free 3D cube-surface winding arrow untangling PWA. Delete if unused 3× in 14 days.

Live PWA: https://johnlange123-byte.github.io/vague-cube-3d-arrow-clearer/

A quiet, paywall-free, ad-free, **zero-audio (haptic-only)** 3D cube arrow untangling mobile web PWA.

## Features
- **3D cube-surface winding arrows:** Long bent arrow ribbons wrap smoothly across all 6 faces and 90° cube corners, blocking each other's straight escape rays. Tap any unobstructed arrow to watch it slither along its winding path straight off the cube; blocked arrows lunge, flash crimson with a highlight ring on the exact blocking cell, and recoil with a double-thud haptic.
- **Provable 0-booster solvability:** All 16 handcrafted progression stages (`3×3` through `8×8`) and seeded Endless stages (`#17+`) are generated via reverse-peel interlocking across cube faces, colored via surface graph coloring, and verified by an exact confluent peel solver (`verifyBoardSolvable`).
- **One-handed mobile controls:** Single-finger 360° spherical drag-to-orbit (`8px` tap/drag threshold), pinch-to-zoom, double-tap background or `Center` button to recenter.
- **Zero paywalls, zero ads, zero audio:** Unlimited free `Undo`, free `Hint` (with dashed off-edge escape ray guide), `Reset`, `Stages` picker, silent tactile haptics (`navigator.vibrate` + optional iOS 18+ switch fallback), and `localStorage` autosave (`vc3ac-save-v1`).
- **GitHub Pages ready:** Vite `base: './'` and relative `./` paths in `index.html`, `manifest.webmanifest`, and offline `sw.js`.

## Scripts
```powershell
npm run dev
npm run typecheck
npm test
npm run build
```
