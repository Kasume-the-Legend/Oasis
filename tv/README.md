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
