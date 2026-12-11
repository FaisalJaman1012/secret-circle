# Secret-Circle

Party-game hub for your WiFi. No npm install needed (Node 16+).

    node server.js

Open one of the addresses it prints. Register an account, then pick a game.

- Spy Guess (/spy): 3-10 players, clues and votes, 18+ and Mr. White modes, 3 skins
- Chor-Police (/chor): 5-8 players, rounds and leaderboard, 3 themes

Files
- server.js  hub server, routing, Spy game engine
- auth.js    accounts (scrypt hashes, cookie sessions, rate limits). Users saved in data/users.json
- chor.js    Chor-Police engine (edit roles/points at the top)
- words.js   Spy word pairs (548 pairs, no repeats)
- hub.html, spy.html, chor.html, qr.js   pages

Passwords travel over plain HTTP on a LAN. Use HTTPS before putting this online.
