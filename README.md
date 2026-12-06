# CYBERDECK

A desktop browser that turns the live web into a 3D data city you fly through, in the spirit of the cyberspace scenes in *Johnny Mnemonic* (1995).

**Project page:** https://plicerin.github.io/cyberdeck/ · **Download:** a portable Windows build (64-bit zip, no installer) is on the [latest release](https://github.com/Plicerin/cyberdeck/releases/latest). It isn't code-signed, so Windows SmartScreen warns the first time you run it. Read the next section before you do.

## What CYBERDECK does on your computer (read this first)

CYBERDECK draws your real network: your connections, the programs holding them, the companies with cookies on you. To do that it reads a lot from this PC and sends some things out. This section lists all of it.

### The boot screen: nothing runs until you jack in

Every launch opens on a boot screen with a **SYSTEMS CHECK**: one switch for each thing below that reads this PC or goes out to the internet, with what it does and who sees it. **Until you click JACK IN (or press Enter), nothing is read, run or sent**, not even the first page. (The browser engine inside, Electron, does set up its usual files in the app's data folder when it opens, as any browser does.) Then only what's switched on starts. Your choices are remembered for the next launch. Only one copy runs at a time: starting it again brings the open window forward.

| Switch | Covers |
|---|---|
| CONNECTIONS ON THIS PC | `netstat`, `tasklist` and `Get-NetIPConfiguration`: every program's connections, program names, network settings, byte totals |
| PROGRAM LOOKUPS | reading Windows' DNS Client log, and `tasklist` to name the programs that asked |
| COOKIE JARS | reading Chrome, Edge, Brave and Firefox's cookie jars |
| ADDRESS NAMES | reverse DNS lookups sent to your DNS server |
| ROUTE TRACES | `tracert` |
| LIVE ROUTING FEED (also B) | RIPE NCC's RIS Live |
| NEW CERTIFICATES FEED (also N) | Let's Encrypt's Certificate Transparency log |

**TOOLS → SWITCHES** on the gizmo brings the same screen back at any time. A switch turned off stops at once: a command or download it had under way is stopped (a running `tracert`, `netstat`, `tasklist`, PowerShell or `wevtutil` is ended, certificate downloads are cancelled, a log read in progress is thrown away, a reverse-DNS answer that arrives late is dropped), and what it had found leaves the city: connections, lookups, cookie owners, every route, the names from reverse DNS. Everything is switched on until you change it. Pages you jack into are always real visits; that is the browser itself, not a switch.

### Admin rights

- **CYBERDECK never asks for admin rights.** It runs as your normal user account: no UAC prompt, no installer, no service, no driver, nothing that runs when the app is closed.
- **One optional feature needs one admin command, which you run yourself.** Program lookups (see below) read Windows' DNS Client log, which is off by default. CYBERDECK never turns it on and never runs anything as admin. If you choose to turn it on, know what that changes in Windows:
  - Windows starts keeping a record, on disk, of every domain name **every program and every account** on this PC looks up (a rolling 16 MB file in `C:\Windows\System32\Winevt\Logs\`).
  - **Any signed-in user of this PC can read that record**, including other people's lookups if the PC is shared. CYBERDECK will show other accounts' lookups too.
  - It **stays on after you close CYBERDECK**, until you turn it off: `wevtutil sl Microsoft-Windows-DNS-Client/Operational /e:false` (admin PowerShell). `wevtutil gl Microsoft-Windows-DNS-Client/Operational` shows whether it is on (`enabled: true`).
- Without admin rights Windows doesn't say how many bytes each program or connection uses, so CYBERDECK shows the whole PC's totals instead and doesn't ask for more.

### It does not scan your network

CYBERDECK does **not** look for other devices on your local network, scan ports, capture or sniff packets (it installs no capture driver), or open any port for others to connect to. Everything it knows about your network comes from Windows' own tools reporting on **this PC's** settings and connections, listed next. The only packets it sends into the network itself are the route traces described under "What goes out". One caveat: a page you jack into runs its own scripts, as in any browser, for up to 2 minutes, and a hostile page could try to reach addresses on your network the way any web page can. CYBERDECK's own image downloads refuse local and private addresses: each address a name resolves to is checked, the connection is made to exactly the address that was checked, every redirect is checked again, and only web addresses are fetched, never local files. So a page can't use the app itself to reach your network.

### What it reads on this PC

| What | How, and how often |
|---|---|
| **Network settings**: adapter name, this PC's local IP address, router (gateway) and DNS server addresses, computer name, Windows version | `Get-NetIPConfiguration` (PowerShell), once after JACK IN, and again if CONNECTIONS is switched back on |
| **Every program's live internet connections**: the remote address and port of each open TCP connection on this PC, for every program, with the program's process ID | `netstat -ano` every 5 seconds |
| **Names of running programs**, to label those connections | `tasklist` every 30 seconds; with PROGRAM LOOKUPS on, also up to every 5 seconds while a program that looked something up has no name yet |
| **The PC's total bytes sent and received** (all programs, from the network adapters' counters) | `netstat -e` every second |
| **Every program's DNS lookups** (every domain name looked up on this PC, and which program asked), only if you turned the DNS Client log on (see above) | `wevtutil` every 5 seconds while the log is on. Whether it is on is checked with `wevtutil gl` (every 30 seconds while it's off, every minute while it's on), so that runs even if you never turned the log on. The first read takes the newest 3,000 events already in the log (a lookup is usually two events, so about 1,500 lookups), so it can show lookups from before CYBERDECK started, even days old. After the switch has been off, reading resumes from the newest event, so nothing looked up while it was off is read |
| **Your browsers' cookie jars**: Chrome, Edge and Brave (the default profile and each `Profile N`), Firefox (every profile, the usual install and the Microsoft Store one: each folder in `Profiles`, and every profile Firefox's `profiles.ini` lists, which can be anywhere; only that file's profile names and paths are read), plus CYBERDECK's own. For each cookie, only its domain, name and dates (created, last used, expires) are read; **your browsers' cookie values are never read**, encrypted or not. (For CYBERDECK's own profile, Electron's cookie list includes the values; they are ignored and never stored.) | At JACK IN, again when COOKIE JARS is switched back on, and whenever you press K. Each jar is copied into the app's data folder (a running Chrome, Edge or Brave locks the original), read, and the copy deleted at once. Firefox's jar is copied together with its write-ahead log (`cookies.sqlite-wal`, its newest changes), so it can be read while Firefox runs |

Those five Windows commands (`powershell`, `netstat`, `tasklist`, `wevtutil`, `tracert`) are the only programs CYBERDECK starts, apart from Electron's own helper processes (and `python`, which the one-off build script `tools/interconnects.mjs` uses to unpack its data if `bzip2` isn't installed). Each is started by its full path in `C:\Windows\System32`, never looked up by name. Each runs only while its switch is on; all of them only read, and none needs admin rights. Closing the app ends any still running. **None of what it reads on this PC is sent anywhere**, with one exception: with ADDRESS NAMES on, the addresses it found (the remote addresses from `netstat`, your router and DNS servers, and each route-trace hop) are looked up in reverse DNS (see the next table). It has no telemetry, no analytics, no account and no update check.

### What goes out to the internet

| What | When | Who sees it |
|---|---|---|
| **Web pages** | The first page (Wikipedia's *Johnny Mnemonic* article) opens when you click JACK IN, and every page you jack into is a real visit in a hidden browser window | The site and everything it loads, as in any browser: your IP address, and cookies, which are kept in CYBERDECK's own profile, separate from your browsers'. The hidden window's user-agent string says plain Chrome. It is muted, can't open pop-ups or download files, and gets no permissions. CYBERDECK also downloads up to 16 of each page's images itself, to hang them in the city: public addresses only, up to 6 MB each, with no cookies and no referrer, so the image's server isn't sent your cookies or told which page it was on |
| **Company logos** | Never: the 81 companies' icons ship with the app, in `assets/logos/` | Nobody |
| **Route traces** | `tracert` to 1.1.1.1 when you jack in, and to every site you visit (at most 12 at once): up to 18 hops of ICMP packets | Every router along the way, and the site. Turning ROUTE TRACES off ends a trace under way; switching ADDRESS NAMES on or off only redraws finished traces |
| **Reverse DNS lookups**: the name of every remote address any program on this PC is connected to, every route-trace hop, your router and DNS servers | Whenever a new address appears, while ADDRESS NAMES is on. Off, connections are named from program lookups when that log is on, and otherwise shown as bare addresses with their network's owner | Your DNS server (your router, ISP or whoever you set), and the owner of each address block |
| **Live routing feed** (RIPE NCC RIS Live, about 20–25 KB/s) | **On by default**; B turns it off (remembered) | RIPE NCC |
| **New certificates feed** (Let's Encrypt's Certificate Transparency log, and Google's list of logs; about 12 KB/s) | **On by default**; N turns it off (remembered) | Let's Encrypt, Google |
| **Searches** typed in the address bar | When you search | DuckDuckGo |
| **Client certificates** (the ones Windows keeps for work, school or device sign-in) | Never: a server that asks for one gets none | Nobody |
| **Installing** (`npm install`) | Once, when you set it up | The npm registry, and GitHub (Electron's own installer downloads its program from there) |

Pages in the hidden window use your Windows proxy settings, as any browser does. The two live feeds and CYBERDECK's own image downloads don't: they connect directly.

### What it keeps on disk

All in the app's data folder, `%APPDATA%\cyberdeck`. **TOOLS → FORGET STORED DATA** (press it twice) deletes the cookie-jar summaries (the empty `cookie-scan` folders stay) and the image shapes you set, and clears CYBERDECK's own browsing profile at once. Chromium keeps a few profile files open while it runs (its script cache and its list of servers among them), so the profile folder is deleted completely the next time CYBERDECK starts (an empty `forget-profile` file marks that it's due, and goes with it). The city already on screen stays until you close the app. Deleting the folder removes everything, settings included:

- `cookie-scan/`: the last summary read from each browser's cookie jar (which domains hold cookies, how many, and their dates). It amounts to an outline of where you have browsed, and it is kept until you delete it.
- CYBERDECK's own browser profile (`Partitions/cyberdeck`): cookies, cache and site storage of the pages you jacked into.
- Your settings (switches, feeds on or off, field of view, glitch level) and the image shapes you set (kept per image address, so they say which pages you saw), in its local storage.
- Electron's usual engine files (its cache, GPU cache and preferences).

Nothing is written anywhere else, apart from the app's own folder, where `npm start` rebuilds `dist/renderer.js` (and its source map) each time, and screenshots from the debug `--shot` flag (`shots/`, or wherever `--out` points). Older versions put the cookie-jar copies in your temp folder; CYBERDECK deletes any it finds there, along with its own leftovers, when it next reads the jars. Older versions also downloaded the company logos into a `logos/` folder in the data folder; CYBERDECK deletes it when it starts.

## Run

```
npm install
node tools/geo.mjs
npm start
```

`node tools/geo.mjs` builds the server-location index from the DB-IP table in `data/geo/`, once, on this PC (the index is too big to keep in git).

`npm run package` builds the portable Windows release into `release/` (`CYBERDECK-<version>-win-x64.zip`: unzip anywhere and run `CYBERDECK.exe`). It holds only what the app reads at run time; the build-time data, tools and docs stay out.

The company logos in `assets/logos/` were fetched once with `npx electron tools/logos.mjs`, which takes each company's icon from its own home page through Electron's browser engine (cookies kept in memory only). Run it again to fetch missing ones, or with company ids from `src/corps.js` to refetch those. The app itself never downloads them.

## The gizmo

A solid metal pyramid floats in the lower-left corner: the deck's toolkit. Each of its four faces carries a glowing symbol, and the face turned toward you opens a panel above it:

| Face | What its panel does |
|---|---|
| **FEEDS** (a mast sending out rings) | Turns the live data feeds on and off: live routing, new certificates, street traffic, cables and exchanges, security walls, speed and distance, program lookups |
| **LOG** (a framed stack of lines) | The newest requests the browser made, coloured like the request log wall, with totals; and the wall itself on or off (it starts hidden) |
| **SCAN** (rings and a sweep) | The live readouts (counts, traffic, alerts, who knows you, program lookups). The top-right corner stays empty by default so the view is clear; a switch here shows them there too |
| **TOOLS** (a cog around a hex key) | Jack in, back, overview, release grabbed panels, rescan the cookie jars, the boot screen's switches (what it reads and sends), forget stored data (press twice), field of view, a GLITCH slider (how much screen tearing, colour fringing, scanlines and grain: turn it down for a sharper picture), full screen, controls |

Z and X turn it a face at a time (or drag it, or scroll over it); Tab, or a click on the face toward you, opens and closes that face's panel, and frees the mouse so the panel can be clicked. Click the floating capstone to close it.

## How a page becomes a city

A hidden Chromium window loads the real page (web addresses only: never local files or app links), and a script reads its structure from a JavaScript world of its own, so the page can't tamper with it, and without counting as a click on the page. The page stays live there for two minutes after its city is built, so its late requests still show, then is unloaded; it gets no permissions (camera, microphone, location, notifications…), since nobody could see a prompt. Its dialogs and `print()` do nothing, a "leave this page?" handler can't keep it loaded, and if reading it takes over 15 seconds (a frozen page) the hidden window is closed and a fresh one made. Page images over 40 megapixels are skipped and the rest are drawn at most 4096 px on a side:

| Page part | Appears as |
|---|---|
| The site | Central tower, colored by its domain, with the page title on top |
| Headings (h1–h3) | Floors of the tower ("sectors") |
| Paragraphs | Glowing blocks orbiting the floor of their section |
| Links within the site | Buildings on a spiral around the tower, with data lines to the core |
| Links to other sites | Pink "uplink" pylons, one per domain, one node per link |
| Images | Picture panels floating above the district, in each picture's real proportions. Point at one and press `[` / `]` to make it narrower / wider (Shift for big steps) or `\` to restore its real shape; your setting is remembered per image |
| Third-party hosts the page contacted | A red ICE lattice around the tower |

## The wider net

The world is a city on a street grid, built from the real network your machine is using:

| What you see | Where it comes from |
|---|---|
| **Home cluster** (THIS COMPUTER, DNS, ROUTER, ISP) | Windows network config (`Get-NetIPConfiguration`) and a `tracert` to 1.1.1.1 |
| **Downtown**: one skyscraper per corporation (NVIDIA, Apple, Microsoft, Google, Amazon, Meta, … down to Wikimedia), biggest in the centre | `src/corps.js`: approximate company value (late 2025, editable) sets height and footprint; domains decide who owns which host. They light up as traffic reaches them. Click one to jack into its site |
| **Logo** spinning on each skyscraper's roof | The company's own site icon (`<link rel=icon>` / `apple-touch-icon` on its home page, or its web-app manifest), shipped with the app in `assets/logos/`. A company with none shows its name on the badge |
| **Host modules** around a skyscraper's base | One small annex per host of that company seen this session (from browser requests and the PC's live connections), bridged to the tower; it grows with that host's traffic and flashes on each request. Hover for its numbers, click for a panel. Up to 72 per company |
| **Ticker** band scrolling round each skyscraper | Live numbers for that company: requests from this browser, live connections, hosts seen, which programs hold the connections, then its busiest hosts with their counts. Refreshed every 1.5 s; a company with no traffic shows its value and the domains it owns |
| **Floating screen** hovering beside each active skyscraper | That company's live connections from this PC: which programs hold them (with counts) and each remote host:port ×count, plus browser requests and hosts seen. It turns to face you, fades out when the traffic stops, and a click opens the full list |
| **Traffic volume** | Every response the browser receives is sized by Chromium's own byte count: bigger packets with longer tails carry more data home, and a building glows with its data rate (2-second average). Tickers, floating screens and panels show the bytes per company and per host. The home block streams the whole PC's throughput (all programs, LAN included, from the adapters' counters) between the computer, router and ISP, with a live ↓/↑ readout; the HUD shows PC DOWN / UP, WEB DATA (this browser) and PC TOTAL since launch. Windows only splits bytes per connection or program with admin rights, so per-company numbers are this browser's traffic |
| **Flows** (magenta arcs) | A company's page made your browser request another organisation: Chromium reports the page every request belongs to. The arc between the two buildings brightens and carries a packet per request; it turns red when most of it goes to trackers. Panels list where each company's pages sent you, and which pages sent you to it. Counts are requests the page started, including ones that later failed |
| **Delivery** (dashed ground lines) | Who actually served a site: each server's IP is looked up in `data/ip2asn-combined.tsv.gz` (from [iptoasn.com](https://iptoasn.com), loaded locally; nothing is sent anywhere) to find the network that owns it, and `NETWORKS` in `src/corps.js` maps network owners to towers. A dashed line runs from that tower to the site (e.g. Fastly → Reddit); the hover line says "delivered by …" and panels list the networks with AS numbers. Refresh the table by downloading the file again |
| **Street traffic** (amber roads, white/red cars) | Public data, not your traffic: towers whose networks connect directly, as peers or as provider and customer, are joined by a route along the streets. Roads glow brighter where routes share them; cars run both ways (headlights one way, taillights the other) faster for pairs with more links. Panels list each tower's interconnects with link counts. Built by `node tools/interconnects.mjs` from the CAIDA file in `data/` into `src/interconnects.json`. The data is inferred from public BGP and traceroute views, so private peering between big networks is mostly missing |
| **Live routing** (green sparks up a tower, orange sparks down it, red beacon) | The internet's routing changes as they happen: BGP updates from RIPE NCC's RIS Live service, as seen by its route collector rrc00 (peers worldwide). A green spark climbs a tower when one of its networks announces routes, an orange one falls when routes to its networks are withdrawn; busier towers spark more. A **withdrawal burst** (a network losing 10+ prefixes, each withdrawn by 3+ of the collector's peers, within a minute, at least 4× its usual rate) raises a route alert: a red beacon on the tower, a glowing ring round its plaza, the status line and the ROUTE ALERTS list under the stats. Non-tower networks alert too (25+ prefixes) and are named by their owner. A burst can be an outage, maintenance or a routing change; the feed cannot tell which, so it's called a burst. Tower panels show the last minute's counts and the latest updates with their AS paths. The towers' network numbers come from `node tools/towerasns.mjs` (`src/towerasns.json`). Uses about 20–25 KB/s while on; B turns it off |
| **New certificates** (lilac flares and seeds of light) | Every publicly trusted TLS certificate is recorded in public Certificate Transparency logs the moment it is issued. CYBERDECK reads Let's Encrypt's Sycamore log, which takes certificates from every authority (Let's Encrypt, Google, ZeroSSL, SSL.com, Amazon, Microsoft, GoDaddy, …), in the shard where ordinary certificates issued today land. It grows by about 250 certificates a second; the HUD's NEW CERTS/S shows that rate, and the city draws a sample of about 1 in 12: every 12 s the newest second or so of the log is fetched and spread over the next 12 s. A certificate lands where its names belong: a lilac flare off the roof of the tower whose company owns the names, a flare off a top site's skyline building (its hover line shows the latest one), or, for everything else, a new seed of light in the outskirts that flashes and fades over six minutes, the same spot each time for the same domain, with a newborn's name floating up every few seconds. A certificate for bare IP addresses lands on the network that owns the address. A certificate is a new site, a new subdomain or, most often, a renewal; the logs cannot tell which. Tower panels show how many were drawn in the last minute and the latest names with their issuers. Uses about 12 KB/s while on; N turns it off |
| **Undersea cables** (glowing map beneath the floor) | The world's undersea cables, about 700 of them, as a map seen through the city's glass floor: longitude 0 lies under downtown and north is ahead as you look from the home block (the Americas to the west, Asia to the east). Light runs along the cables, with more on the longer ones; planned cables are dimmer, and the 18 longest are named. Cables that a tower's company owns or co-owns (Google, Meta, AT&T, Verizon, Microsoft, Amazon) are drawn in its colour, with conduits from the tower's foot down to each one, and are listed in its panel with length, year and number of owners. Built by `node tools/infra.mjs` into `src/infra.json` |
| **Live request log** (a wall of data beside home) | Every request the browser makes, one line each as it finishes, on a wall floating beside the home block that turns to face you: time, kind (document, script, image…), status, size on the wire, how long it took, host and path, owner (a tower's company or a Tracker Radar owner) and flags (tracker, unencrypted, failed or blocked, cancelled). Trackers run red, failures grey, unencrypted requests orange, cached ones dim, and new lines flash as they arrive. Taken from Chromium's own record of each request in the page window. O shows or hides it |
| **Program lookups** (coloured threads from this PC) | Every domain name a program on this PC asks Windows to resolve, and which program asked, from Windows' DNS Client event log. Each name goes to its building (a tower, a ranked site, or a suburb building for the 70 busiest names), with a thread in the program's colour from this PC to it and a pulse along it for each new lookup. Live connections are named after the lookup that answered with their address, so Battle.net, Agent and other background programs reach their own buildings, not just bare addresses. Panels list who looked each building up; the HUD lists the five busiest programs. The log is off by default. Read [Admin rights](#admin-rights) before turning it on: Windows then records every account's lookups, any signed-in user can read them, and it stays on until you turn it off. To turn it on, run once in an **admin** PowerShell with `wevtutil sl Microsoft-Windows-DNS-Client/Operational /e:true /ms:16777216` (Windows then keeps a rolling 16 MB record of lookups on disk) and off again with `/e:false`. CYBERDECK only reads it, as a normal user, and its own lookups are left out. P shows or hides the threads |
| **Speed and distance** (pins on the world map, lines down from buildings) | Chromium's timing of every response (DNS lookup, connection handshake, time to first byte) and its server's city (from the DB-IP city table, looked up on this PC) pin each host to its place on the world map under the floor, with a line down from its building and an arc across the map from you (your provider's first public hop, from the route trace). Lines, pins and packets run green for a quick round trip to red at 300 ms and beyond, and slow buildings dim. Light in fibre covers about 200 km per millisecond, so a server that answered faster than a round trip to its listed city allows is a nearby copy (an edge or anycast address) and is pinned beside you instead. Every program's live connections (Chrome, games, background apps; read every few seconds) are pinned too, in violet at their listed city with the programs holding them, and a line down from their building: Windows doesn't time other programs' connections, so these have no round-trip colour or edge check, and a shared edge address sits wherever the table lists it. Panels give each host's city, distance, round trip and timings, and each live connection's place and programs; the HUD shows the median round trip and the farthest server. Built by `node tools/geo.mjs` into `data/geo/`. G shows or hides it |
| **Security** (walls and cracks around buildings) | Every building the browser connected to gets a wall, coloured by the worst encrypted connection seen there (Chromium's own record of each response's TLS details): pale and doubled for TLS 1.3 with a post-quantum key exchange, cyan for TLS 1.3, blue for TLS 1.2, flickering orange for an old protocol or cipher or a certificate within 14 days of expiring, broken red for a certificate the browser rejected. Cracks run up the walls where responses came back unencrypted (red), the browser blocked a request (magenta) or a request failed (grey). Panels list each host's protocol, cipher, key exchange and certificate (issuer, dates, Certificate Transparency); the HUD counts unencrypted and failed requests and shows the current site's connection. L shows or hides it |
| **Who knows you** (crimson tags clinging to buildings) | The cookie jars of this PC's Chrome, Edge, Brave and Firefox (every profile) and of CYBERDECK itself, read locally and never sent anywhere; only each cookie's domain, name and dates are read, never its value. Every company holding identifier cookies on you (persistent for 30+ days) gets tags on its building, more for more: crimson for trackers, pale pink for a site's own. Tracking code a site runs for a company (Google Analytics, Meta Pixel, Microsoft Clarity, TikTok Pixel, …) counts for that company; point at its building for threads to the sites that code sits on. Panels list the company's identifiers, its domains and when the oldest was set; the HUD lists the top five. A running Chrome, Edge or Brave locks its jar, so close it and press K to read it (Firefox can be read while it runs); the last read of each jar is kept in the app's data folder (`cookie-scan/`), delete that folder to forget them |
| **Internet exchanges** (gold blocky clouds overhead) | The 36 biggest internet exchanges that at least 3 towers belong to, where networks meet to swap traffic directly, as blocky, voxel-built clouds floating above their real places on the cable map, sized by member networks, with a shaft down to the map. Faint lines join each to its member towers; point at a cloud to light them up and see the members, click to jack into the exchange's site. Tower panels say how many exchanges (of about 1,600) its networks are in. Built by `node tools/infra.mjs`. I shows or hides cables and exchanges |
| **Skyline** (thousands of small buildings) | The internet's top 20,000 sites (Tranco ranking), taller the higher they rank. About half are plain boxes; the rest are pyramids, domes, spheres on plinths, ziggurats, cylinders and octagons among the low buildings, and tapered towers, obelisks, needles and domed towers among the tall ones, each site always the same shape (picked from its name). Each tower's own sites stand in the blocks around it, in its colour; every other owner's sites are grouped and labelled (Hearst, Paramount, Yahoo, …), and independent sites fill outward by rank in pale blue. Owners come from DuckDuckGo's Tracker Radar entity map, which also names the owner of ~38,000 domains everywhere else in the city. Hover a building for its rank and owner, click to jack in. A ranked site your browser or PC touches turns into a live building on its own lot; a page district clears the skyline off the block it's built on. Built by `node tools/skyline.mjs` into `src/skyline.json` |
| **Suburbs** on the outskirts | Every other organisation the browser or the PC talks to that isn't in the ranking, a small building in the ring just outside the skyline that grows with its traffic, in one of the same shapes (a ranked site that turns live keeps its skyline shape) |
| **Packets** | Each real request the browser makes flies computer → router → ISP → owner and back. Trackers are red |
| **Searchlights** sweeping from a building's roof | It holds live TCP connections from this PC right now (`netstat`, every 5 s): one beam for 1 connection, up to 4 as they grow, wider with more connections; they fade out when the connections close |
| **Beams** | The whole PC's live TCP connections (`netstat`), grouped by owner using reverse DNS, with steady packet flow |
| **Amber hop chain** into each district | A `tracert` to that site, one node per hop (click for the full route) |

Click the home nodes for details: the computer node lists which programs hold live connections.
None of what CYBERDECK reads on this PC is sent to an outside service. What does go out (pages, their images, route traces, reverse DNS lookups, the two live feeds) is listed under [What CYBERDECK does on your computer](#what-cyberdeck-does-on-your-computer-read-this-first).

## Moving around

Clicking a link or a building "jacks in": the page is built as a district on a free block beside its owner's skyscraper (an unknown site goes beside its suburb building), joined to where you came from by a light trail. The last 6 districts stay in the world. Your home block (computer, DNS, router, ISP) sits at the south edge of the city; hold Shift to cross town quickly.

## Controls

The bar at the top (or Enter) takes any URL or search, with shortcuts to popular sites.

Mouse look (click the view to capture the mouse, Esc to free it; while it's free a click only captures it, so things are clicked with the crosshair) · WASD fly · E/Space rise · Q/C sink · Shift boost · click a link to jack in · click a block, sector or image to grab it as a reading panel, click the panel to release it · Enter or / opens the address bar (URL or DuckDuckGo search) · Backspace goes back · F returns to the overview · R releases all panels · `[` / `]` / `\` reshape the image you point at · `-` / `=` narrow or widen the field of view (`0` resets; wide screens are capped at 100° across so the edges are not stretched) · T shows or hides the street traffic (remembered) · B turns the live routing feed on or off (remembered) · N turns the new-certificate feed on or off (remembered) · I shows or hides the undersea cables and internet exchanges (remembered) · K rereads the cookie jars (close a browser first so its jar can be read) · L shows or hides the security walls and cracks (remembered) · G shows or hides speed and distance (remembered) · P shows or hides the program lookup threads (remembered) · O shows or hides the live request log wall (hidden until you turn it on; remembered) · Z / X turn the gizmo, Tab opens the face toward you · F11 fullscreen · H shows help

## Debug flags

- `npm run shot -- --url=<page> [--eval=<js>] [--after=ms] [--out=file.png]` skips the boot screen (starting whatever the saved switches have on), loads a page, waits for the fly-in, optionally runs JS (`window.__deck` has `aim`, `act`, `jack`, `state`), saves a screenshot and quits.
- `npx electron . --url=<page> --probe=<file.js>` loads a page in the hidden window straight away (no boot screen), prints the value of the JS expression in the file, and quits.
- `--user-data=<folder>` (with any of the above, or alone) keeps everything the app stores in that folder instead of `%APPDATA%\cyberdeck`, so a test run can't touch your settings or stored data.

## Data sources

- **Company logos**: each company's own site icon (`assets/logos/`), a trademark of that company, used only to label its building.
- **Network owners**: [iptoasn.com](https://iptoasn.com) IP-to-ASN table (`data/ip2asn-combined.tsv.gz`), looked up locally.
- **Top sites**: the Tranco list (`data/tranco-<id>-top20000.csv`), https://tranco-list.eu: V. Le Pochat et al., "Tranco: A Research-Oriented Top Sites Ranking Hardened Against Manipulation", NDSS 2019.
- **Owners**: DuckDuckGo Tracker Radar entity map (`data/tracker-radar-entity_map.json`), https://github.com/duckduckgo/tracker-radar, © Duck Duck Go, Inc., licensed CC BY-NC-SA 4.0. `src/skyline.json`, built from it, is under the same licence. `tools/skyline.mjs` corrects three stale entries (Yahoo, Adevinta, Marxist Internet Archive).
- **Live routing**: RIPE NCC Routing Information Service, RIS Live (https://ris-live.ripe.net), real-time BGP updates from collector rrc00, subject to the [RIPE NCC Terms of Service](https://www.ripe.net/about-us/legal/terms-of-service). Connected only while live routing is on; the client identifies itself as `cyberdeck`.
- **New certificates**: Certificate Transparency (RFC 6962), read from Let's Encrypt's Sycamore log (https://mon.sycamore.ct.letsencrypt.org/) through its static-ct-api tiles. Logs are sharded by certificate expiry date; each time the feed starts, the shard holding certificates that expire about 60 days from now is looked up in Chrome's log list (https://www.gstatic.com/ct/log_list/v3/log_list.json). Only complete tiles are fetched; the client identifies itself as `cyberdeck`. Connected only while new certificates are on.
- **Server locations**: [IP Geolocation by DB-IP](https://db-ip.com), "IP to City Lite" (`data/geo/dbip-city-lite-2026-12.csv.gz`, December 2026), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); indexed by `node tools/geo.mjs` into `data/geo/city-index.bin` and `cities.tsv`.
- **Internet exchanges**: CAIDA IXPs dataset, 2026-11 (`data/ixps/`: ixs, ix-asns, facilities, ix-facilities), https://catalog.caida.org/dataset/ixps, derived from PeeringDB, Hurricane Electric and Packet Clearing House, used under the [CAIDA Acceptable Use Agreement](https://www.caida.org/about/legal/aua/public_aua/).
- **Undersea cables**: TeleGeography Submarine Cable Map (https://www.submarinecablemap.com), routes, landing points and per-cable details (`data/cables/`). Historically published under CC BY-NC-SA 3.0 (non-commercial, attribution); the current terms could not be confirmed.
- **Interconnects**: The CAIDA AS Relationships Dataset, 2026-11-01 (serial-2), https://www.caida.org/catalog/datasets/as-relationships/ (`data/20261101.as-rel2.txt.bz2`), used under the [CAIDA Acceptable Use Agreement](https://www.caida.org/about/legal/aua/public_aua/).

## License

CYBERDECK's own code is released under the [MIT License](LICENSE). The MIT License doesn't cover the third-party material bundled with it, which stays under its own terms as listed under Data sources above: the datasets in `data/` and the files built from them (`src/skyline.json` is CC BY-NC-SA 4.0, like the Tracker Radar map it comes from; `src/infra.json` and `src/interconnects.json` come from TeleGeography and CAIDA data), and the company logos in `assets/logos/`, which are their companies' trademarks.
