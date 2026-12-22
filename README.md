# Undercover

A real-life party game played on phones. Everyone gets one secret target and one small mission, like *get them to say sorry to a mosquito*. Somebody else has you. It works indoors and needs no GPS, app store or login.

## Start it

You need [Node.js](https://nodejs.org) 20 or newer.

```
cd Undercover
npm install
node server.js
```

`npm install` is only needed the first time. The window then shows two addresses, for example:

```
On this laptop:       http://localhost:3000
Friends, same Wi-Fi:  http://192.168.1.20:3000
```

Keep the window open while you play. Ctrl+C stops it. A match that was running carries on when you start it again.

## Friends on the same Wi-Fi

1. Put the laptop and all the phones on the same Wi-Fi, or on one phone's hotspot.
2. Open the address on any phone or the laptop and tap **Start a new game**.
3. Friends scan the QR code, or open the address and type the five-number game PIN.

**If phones can't open the page:**

- Windows may ask about the firewall the first time. Allow Node.js on **private** networks.
- If you missed that question: Windows Security > Firewall & network protection > Allow an app through firewall > tick Node.js for Private. The Wi-Fi itself must also be set to Private in Windows Settings.
- Many college and hostel networks stop devices from seeing each other. Use a phone hotspot instead.
- If the address shown is wrong, run `ipconfig` and use the IPv4 address under Wi-Fi.

## Rules

- 3 to 40 players, 20 to 60 minutes.
- Hold the blue button to read your secret. Let go and it is hidden.
- Did your mission? Tap **Mission done**. Your target has 2 minutes to say yes or no on their phone.
- If they say no, or don't answer, everyone else gets 1 minute to vote, including people who are out. The host's vote breaks a tie. If there is still no decision, the target stays in.
- If it didn't count, you get a new mission for the same target and wait 45 seconds before claiming again.
- When you catch someone, you get their target and a new mission.
- Each player can change their mission twice.
- Last one in wins. If time runs out, most catches wins; a tie goes to whoever was never caught, and can be shared.

**When things go wrong**

| What happens | What the game does |
|---|---|
| Phone locks, page refreshes, signal drops | Your seat is kept. Open the page again. |
| You must switch phone or browser | Join > "I was already in this game", with your nickname and secret number (shown in the lobby and menu). |
| Someone leaves | Their hunter gets their target. Nobody gets a point. |
| Someone goes home without leaving | The host removes them from the menu. |
| The host leaves, or their phone is away for a minute | Another player becomes host. |
| Two people finish at once | Both count. If the last two claim each other, the first tap is settled first. |
| Time runs out during a claim | That claim is settled first, then the match ends. |

## Tests

```
npm test
npm run test:browser
```

The first checks the rules (including 300 random matches), the missions and the server. The second plays a full match with seven phones in hidden Chrome and saves pictures in `test/shots`. If Chrome is somewhere unusual, set `CHROME` to its path.

## What the host can set

- **Mode:** Normal, Friendly, Spicy, Filmy, Chaos, Campus or Sneaky. Each has its own missions.
- **Lives:** 1 for a quick match, 3 for a longer one. A caught player with lives left stays in, and the hunter gets a new mission for the same person.
- **Own missions:** anyone can write up to three in the lobby. The host allows or refuses each one.

There is no live scoreboard on purpose: a score that jumps when someone is caught would show who caught them. Times and scores come at the end, and add up over the rounds.

Each phone keeps its own face, past games and which tips it has shown. Nothing about them is stored on the server after the room closes.

## Practice players

`node test/bots.mjs https://your-address/12345 4` sends four bots into the game with PIN 12345.

## Online on Render

`render.yaml` holds the settings (free plan, Singapore). In Render choose **New > Blueprint** and pick this repo. It is one Node server with no database.

- **First visit can take about a minute.** The free plan sleeps after 15 quiet minutes. While a match is running the server visits its own address so it stays awake.
- **Restarts lose matches.** The free plan has no disk, so a restart or a new push wipes rooms. Don't push during a match.
- **Installing it as an app** needs `https`, which Render gives.
- On another host: build `npm install`, start `npm start`. Matches are saved in `data/rooms.json` (change with `DATA_FILE`).
- Run only one copy of the server, because rooms live in its memory.

## Files

- `src/missions.js`: all the missions. Add your own here.
- `src/game.js`: the rules, with timings at the top.
- `src/app.js`: web server, WebSockets, saving.
- `public/`: what the phone shows. `face.js` draws the faces, `card.js` the result picture.

Fonts: Bricolage Grotesque and Kalam, both under the SIL Open Font License (see `public/fonts`).
