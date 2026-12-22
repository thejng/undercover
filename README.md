<p align="center">
  <a href="https://undercover-missions.onrender.com"><img src="docs/banner.png" alt="Undercover. You have a secret target. Someone in this room has you."></a>
</p>

<p align="center">
  <b>A real-life party game of secret targets and silly dares, played on your phones.</b><br>
  3 to 40 players. No app store, no login, no GPS.
</p>

<h3 align="center"><a href="https://undercover-missions.onrender.com">Play it now</a></h3>
<p align="center"><sub>It runs on a free server, so the first visit can take about a minute to wake up.</sub></p>

## How it works

1. **Get in.** One person starts a game. Everyone else scans the QR code or types the five-number PIN.
2. **Read your secret.** Your phone gives you one target and one dare to pull on them. Somebody else has you.
3. **Act normal.** Get them to do it without them noticing.
4. **Tap "Mission done".** Their phone asks if you really got them. If they deny it, the group votes.
5. **Take over their target.** The last one in wins, and then every secret comes out.

<p align="center"><img src="docs/screens.png" alt="Four phone screens: reading your secret, the target answering, the group voting, and the winner"></p>

## Pick a mood

| Mode | What you are in for | A dare from it |
|---|---|---|
| **Normal** | Silly, and good for any group | *Whisper everything you say to them until they whisper back.* |
| **Friendly** | Silly acting, best for new groups | *Get them to gossip like two aunties with you about someone who does not exist.* |
| **Spicy** | Fake breakups, roasts, bad flirting | *Break up with them in public, though you were never together. Get them to argue.* |
| **Filmy** | Dialogues, dances and overacting | *Get them to say “utha le re baba” like Babu Bhaiya.* |
| **Chaos** | Makes no sense at all | *Get them to marry two objects, with vows. You are the crying parent.* |
| **Campus** | Vivas, mess food and 8 am classes | *Get them to act out a viva where they know nothing.* |
| **Sneaky** | Mind games, the hardest one | *Get them to ask you “are you hunting me?”, then look very hurt.* |

There are 312 dares in total, and players can write their own in the lobby. All of them work indoors. None needs touching anyone or taking their things.

## What's inside

- **One life or three:** a quick match, or a longer one where being caught costs a life.
- **Your own dares:** each player can add up to three. The host allows or refuses each one.
- **Faces:** pick a colour, a face and a disguise.
- **A proper ending:** who had whom, fastest catches, funny awards and a result picture to share.
- **Hard to break:** refresh, lose signal or change phones and your seat is still there.
- **Secrets stay secret:** a phone is only sent what its player may see. Another player's dare shows up only when you have to confirm it or vote on it.

There is no live scoreboard on purpose. A score that jumps when someone is caught would show who caught them.

## Run it yourself

You need [Node.js](https://nodejs.org) 20 or newer.

```
git clone https://github.com/thejng/undercover.git
cd undercover
npm install
npm start
```

The window shows two addresses, one for your computer and one for friends on the same Wi-Fi. Ctrl+C stops it. A match that was running carries on when you start it again.

<details>
<summary><b>Playing with friends on the same Wi-Fi</b></summary>

1. Put the laptop and all the phones on the same Wi-Fi, or on one phone's hotspot.
2. Open the address on any phone or the laptop and tap **Start a new game**.
3. Friends scan the QR code, or open the address and type the five-number game PIN.

**If phones can't open the page:**

- Windows may ask about the firewall the first time. Allow Node.js on **private** networks.
- If you missed that question: Windows Security > Firewall & network protection > Allow an app through firewall > tick Node.js for Private. The Wi-Fi itself must also be set to Private in Windows Settings.
- Many college and hostel networks stop devices from seeing each other. Use a phone hotspot instead.
- If the address shown is wrong, run `ipconfig` and use the IPv4 address under Wi-Fi.

</details>

<details>
<summary><b>Full rules</b></summary>

- 3 to 40 players, 20 to 60 minutes.
- Hold the blue button to read your secret. Let go and it is hidden.
- Did your mission? Tap **Mission done**. Your target has 2 minutes to say yes or no on their phone.
- If they say no, or don't answer, everyone else gets 1 minute to vote, including people who are out. The host's vote breaks a tie. If there is still no decision, the target stays in.
- If it didn't count, you get a new mission for the same target and wait 45 seconds before claiming again.
- When you catch someone, you get their target and a new mission.
- Each player can change their mission twice.
- Last one in wins. If time runs out, most catches wins; a tie goes to whoever was never caught, and can be shared.

</details>

<details>
<summary><b>When things go wrong in a match</b></summary>

| What happens | What the game does |
|---|---|
| Phone locks, page refreshes, signal drops | Your seat is kept. Open the page again. |
| You must switch phone or browser | Join > "I was already in this game", with your nickname and secret number (shown in the lobby and menu). |
| Someone leaves | Their hunter gets their target. Nobody gets a point. |
| Someone goes home without leaving | The host removes them from the menu. |
| The host leaves, or their phone is away for a minute | Another player becomes host. |
| Two people finish at once | Both count. If the last two claim each other, the first tap is settled first. |
| Time runs out during a claim | That claim is settled first, then the match ends. |

</details>

<details>
<summary><b>Putting it online with Render</b></summary>

`render.yaml` holds the settings (free plan, Singapore). In Render choose **New > Blueprint** and pick this repo. It is one Node server with no database.

- **First visit can take about a minute.** The free plan sleeps after 15 quiet minutes. While a match is running the server visits its own address so it stays awake.
- **Restarts lose matches.** The free plan has no disk, so a restart or a new push wipes rooms. Don't push during a match.
- **Installing it as an app** needs `https`, which Render gives.
- On another host: build `npm install`, start `npm start`. Matches are saved in `data/rooms.json` (change with `DATA_FILE`).
- Run only one copy of the server, because rooms live in its memory.

</details>

## How it is built

Node.js, plain JavaScript and WebSockets. There is no framework, build step or database, and only two packages are needed to run it: `ws` and `qrcode-generator`.

| Where | What |
|---|---|
| `src/missions.js` | Every dare. Add your own here. |
| `src/game.js` | The rules, with timings at the top. |
| `src/app.js` | Web server, WebSockets and saving. |
| `public/` | What the phone shows. |
| `test/` | Tests, practice players and the picture makers. |

```
npm test                 # rules, 300 random matches, dares and server
npm run test:browser     # a full match with seven phones in hidden Chrome
node test/bots.mjs https://undercover-missions.onrender.com/12345 4
```

The last line sends four practice players into the game with PIN 12345. If Chrome is somewhere unusual, set `CHROME` to its path.

## Credits

Made by [Jatin](https://github.com/thejng). Fonts: Bricolage Grotesque and Kalam, both under the SIL Open Font License (see `public/fonts`).
