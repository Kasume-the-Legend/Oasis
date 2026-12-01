# Oasis TV (stand-alone)

One file: `index.html`. Host it anywhere over HTTPS (GitHub Pages, Netlify, Cloudflare Pages) or open it from `localhost`.
The browser needs HTTPS because the room encryption uses WebCrypto.

## What is the same as the Oasis
The TV code, the emulator code (EmulatorJS cores, the Play! PS2 build, 4 player slots, keyboard map, gamepad sampling, hold Back to step away),
your-video streaming to the room, YouTube / vdo.ninja / web pages, bookmarks, the encrypted room networking (same library and relays), and Retro-Gift.
The 3D scene is replaced by a flat 16:9 screen. Chat is a small log.

## Use
Create a room, send the invite link (`?room=CODE`). `R` opens the remote. Load a game you own under "Retro games", plug in as P1-P4, press Play.
Retro-Gift: friends are the people in the room; files go straight between browsers.

## Needs internet for
Tailwind (CDN), Font Awesome, fonts, and the EmulatorJS data files (cdn.emulatorjs.org). Nothing is stored on a server.

## Source
`source/build.py` rebuilds `index.html` from the Oasis code (`pre.js` + extracted TV code + `post.js`).

## Rollback versus (new)
Open the TV panel (R) and use **Rollback versus** under Retro games. Both players load the *same* game file they own (checked by hash), the host's save state is sent over, and from then on only controller presses travel. Each side runs the game locally and rewinds a few frames when a late press arrives. NES is tested end to end; SNES, Genesis, Master System, Game Boy and GBA use the same method but are untested, and the game warns you if the two sides ever drift apart. Sound is off by default (experimental). Two players for now.

Fixes in this build: friends no longer appear twice, Retro-Gift gift messages now arrive, and gift transfers use the room's relay servers when a direct connection is not possible.

Retro-Gift inside the TV keeps opened games in the app's own storage (no folder picker, no Chrome-only features), with a **Play on TV** button and a **Download file** button in the case view.
