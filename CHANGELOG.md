## [4.3.13] - 2026-12-30

* Feature: after you log in to a repeater or room server, MeshShack says whether you have admin rights there, and what will not load without them. The login response of the API has it too, as `is_admin`
* Misc: security updates for frontend development tools (js-yaml, minimatch). They are not part of the app

## [4.3.12] - 2026-12-30

* Bugfix: long channel messages (about 140 characters or more, including the sender name) no longer go missing. MeshShack now keeps your channels loaded on the radio, favorites first, up to the number of slots the radio has. These messages show no path or signal
* Feature: Settings > Radio has a console for the radio MeshShack is connected to, for settings the page does not show, such as duty cycle, receive gain, GPS and screen options. It needs companion firmware 1.18 or newer

## [4.3.11] - 2026-12-30

* Feature: a notification goes away once you have read its message, on that device or another. On Android the dot on the app's icon goes with it

## [4.3.10] - 2026-12-30

* Bugfix: the app's icon on an iPhone or iPad Home Screen shows how many unread messages you have, in the chats that notify you. It goes down as you read them

## [4.3.9] - 2026-12-29

* Feature: Settings > Statistics is split into Overview, Nodes, Range, Channels and Radio, and opens on the one you used last. Long lists start with a few rows, and what a number means is behind the info button

## [4.3.8] - 2026-12-28

* Feature: Settings > Statistics lists the repeaters, room servers and sensors heard from farthest away over the fewest hops, with the average distance of each link and the route on a map

## [4.3.7] - 2026-12-24

* Bugfix: uploaded files and pictures no longer redraw or move the chat each time you open it

## [4.3.6] - 2026-12-24

* Feature: choose which alerts you get in Settings > Radio-App Management > Alerts: companions not heard, repeaters not heard, new routes, repeaters relaying less, and low batteries. All stay on until you turn them off
* Bugfix: link previews no longer appear a moment after you open a chat. They now survive an update or restart, the app remembers them on the device, and a new message's link is fetched when it arrives
* Misc: the path and the recent traces on the Trace page use the full width of the window

## [4.3.5] - 2026-12-24

* Feature: the Trace page draws the path as a connected route. A pulse runs along it while a trace is out, then each link lights up with its signal (strong, fair or weak), and the weakest link is named
* Feature: recent traces show where they went, how, and their weakest signal, and can be deleted one by one or all at once
* Misc: the Trace page also lists the 10 nearest repeaters below your favorites, and "Always go through" offers them without a star

## [4.3.4] - 2026-12-24

* Feature: star repeaters on the Trace page, and it opens with those instead of every repeater ever heard. These favorites are separate from your contact favorites
* Feature: "Always go through" on the Trace page sends every trace out and back through a starred repeater, such as your own
* Misc: the Trace page is simpler. A phone shows the repeaters or the path, one at a time, the signal shows on the path itself, and the full list sorts by distance unless you pick another order
* Misc: Web Push is no longer marked as beta testing. It is confirmed on an iPhone; Chrome, Edge and Android should work the same way but are not confirmed yet

## [4.3.3] - 2026-12-24

* Bugfix: Web Push no longer drops a device after 15 failed notifications, for example while the server had no internet. Only a device its push service says is gone is removed
* Bugfix: a push notification that fails for a moment is tried again, for up to about 6 minutes. Before, it was lost
* Bugfix: Web Push works on iPhones without setting `MESHCORE_VAPID_SUBJECT`. Apple refuses the old default address
* Bugfix: the Test button for a push device says why it failed, and no longer removes a device when only the server was refused
* Bugfix: reactions to someone you blocked are hidden and no longer notify, like their messages. A reaction that does not say who it is for still shows
* Feature: when notifications have stopped on a device, the app says so when you open it and offers to turn them on again
* Misc: on an iPhone, Settings explains that Web Push needs the app on the Home Screen

## [4.3.2] - 2026-12-23

* Bugfix: a direct message the radio did not confirm stays in the chat, like a channel message already did. Before, its text went back in the box, where sending it again could deliver it twice
* Bugfix: a message you delete right after sending it no longer comes back when a repeater repeats it

## [4.3.1] - 2026-12-23

* Misc: when the app starts again, it opens the page you had open last instead of the Public channel, as when a phone dropped it from memory in the background. To always start in Public, turn off "Reopen the Last Page" (before: "Reopen Last Conversation") in Settings > Local Configuration. If you had turned it off before, turn it off once more

## [4.3.0] - 2026-12-23

* Feature: the visualizer's Live graph starts with the packets of the last 30 minutes instead of empty, and fills in what came in while the page was disconnected or a phone had the app in the background
* Misc: the visualizer now keeps nodes heard in the last 30 minutes instead of 5. A window you set yourself stays, and it also decides how far back the graph starts

## [4.2.0] - 2026-12-23

* Feature: "Most hops heard" in Settings > Statistics lists the messages that came through the most repeaters, with the sender, the channel, how far away it was when known, and a map of the route

## [4.1.5] - 2026-12-22

* Bugfix: a slow answer from the radio no longer counts as a refusal. It could restart the radio over its clock, show a false "radio inconsistencies" error, stop the stats of a community feed until a restart, or report "Failed to send command" for a command the repeater did get
* Bugfix: Home Assistant and other integrations keep the last radio readings when the radio is busy or answers only in part, instead of showing "unknown"
* Bugfix: an SQS FIFO queue gets every time a packet was heard, not only the first
* Bugfix: a chat you marked unread while it was open counts as read again after "mark all read", or after you read it on another device
* Bugfix: a message you deleted on another device while this one was disconnected no longer stays in the chat
* Bugfix: when a send fails while you are typing the next message, the error has a button that puts the text back. Before, the text was lost
* Bugfix: a setting you changed twice on a bad connection no longer goes back to the first choice
* Bugfix: a route you are typing for a contact is no longer wiped when that contact is heard, and ticking "Extra Direct ACK Transmission" no longer wipes other radio settings you typed but did not save
* Bugfix: webhook headers that are not valid JSON are refused with an error. Before, it said "Integration saved" and kept the old headers
* Bugfix: "Clear & Reset" in the visualizer stays cleared, instead of drawing every recent packet again when the next one arrives
* Bugfix: "Nearest Repeaters" in contact details leaves out a repeater not heard for a week, also when its own clock runs ahead
* Bugfix: the command palette opens empty, instead of with your last search
* Bugfix: direct messages from a contact could stop being stored if one of them was already saved twice, under the full key and under only its first characters
* Bugfix: deleting a contact also stops its telemetry collection. Before, it kept using up one of the places
* Bugfix: a repeater's telemetry chart shows the newest stored readings when you open the repeater again
* Bugfix: a repeater's Actions buttons no longer move the cursor to the console, which opened the keyboard on a phone
* Bugfix: the mesh report no longer shows the last period's numbers while the new period loads, and "Try again" on Mentions loads the newest ones when those had failed
* Bugfix: ending a sidebar search no longer opens the closed sections for a moment on your other devices
* Bugfix: the debug report lists channels the radio did not answer for separately, not as wrong, and an error shows when the report cannot be made
* Bugfix: notification devices are named right for Chrome, Firefox and Edge on an iPhone
* Security: in a CSV export, a message or name that a spreadsheet would run as a formula is kept as text

## [4.1.4] - 2026-12-22

* Bugfix: when the radio does not answer a send in time, the message counts as "may have been sent". Before, a scheduled message or an area alert could go out twice, and a channel message disappeared from the chat and could come back as one from someone with your name
* Bugfix: sending an old channel message again after you renamed your radio no longer puts the old name in the text
* Bugfix: a node's name no longer includes text that its owner did not sign, which anyone passing on the advert could add
* Misc: the script that collects the license texts no longer cuts LICENSES.md short when Docker is not running

## [4.1.3] - 2026-12-22

* Bugfix: on a phone, a chat you only touched while scrolling the sidebar no longer stays highlighted like the open one

## [4.1.2] - 2026-12-22

* Bugfix: a message that arrives while you scroll down to the newest ones is no longer missing from the chat until it reloads
* Bugfix: a direct message whose retries ended while the page was disconnected shows "Not delivered" with a Retry button, instead of "trying" forever. A failed status check no longer calls a message undelivered while it may still be retried
* Bugfix: the debug report no longer contains the radio's Bluetooth PIN
* Bugfix: connecting to the radio no longer replaces a learned route with an empty one or with your own route override, or the time an advert was heard with the sender's clock
* Bugfix: the "Unread messages" line shows in the channel that opens at startup
* Bugfix: when the radio is restarted to fix a clock that runs ahead, it is set up again from the start instead of being sent commands while it restarts

## [4.1.1] - 2026-12-22

* Bugfix: adding the app to a phone's home screen right after an update no longer picks up the old icon

## [4.1.0] - 2026-12-22

* Misc: MeshShack has its own look, with its own colors, type, logo and icons. It replaces all color themes: the theme list in Settings and the light/dark button at the top are gone. To see the new icon on a phone's home screen, add the app again
* Bugfix: the dark map works again. Its provider, CARTO, now wants an API key and sent empty tiles; it is drawn from OpenStreetMap's tiles instead
* Misc: maps are dark by default. The node map keeps the layer you picked, if you picked one

## [4.0.0] - 2026-12-22

* Bugfix: a repeater section no longer stays on "Loading..." when the radio was busy twice and the third try needed a new login
* Misc: RemoteTerm is now called MeshShack. Your database, settings and passwords carry over. With Docker, change the image to ghcr.io/jk0/meshshack; the old one gets no more updates. To see the new name on a phone's home screen, you may have to add the app again. If you use the built-in password (Basic auth), the browser asks for it once more
* Misc: MeshShack names itself "MeshShack" to the community MQTT brokers, instead of "RemoteTerm-jk0"
* Misc: new installs no longer start with a #remoteterm channel. If you have it, it stays until you delete it
* Misc: MeshShack is an independent project with its own version numbers, starting at 4.0.0. It no longer follows the releases of statico/remoteterm-meshcore, but still takes over fixes from there. Report problems at github.com/jk0/meshshack/issues
* Misc: the Arch Linux package is gone from this repository. It installed statico's version, not this one
* Misc: pull requests are welcome now, and Settings > About says who makes this version

## [3.31.0+jk0.26] - 2026-12-22

* Misc: the Channel Finder is gone. It only tried packets that came in while you kept it open. "Channels heard" in Settings > Statistics goes through the last 7 days by itself
* Bugfix: a contact marked as a favorite on the radio itself stays out of your favorites once you remove it. It came back at the next sync
* Bugfix: adding or removing a favorite shows in other open tabs and devices at once
* Bugfix: passwords and private keys in repeater and room console commands, and in the replies, are no longer written to the log, which is part of the debug report
* Bugfix: a picture that failed to load because its host was busy is tried again. It was treated as "not a picture" until the next restart
* Bugfix: turning the quiet alert for favorites off, or giving it more hours, no longer says a silent contact was heard again
* Bugfix: the automatic resend of a channel message keeps the region chosen for that message
* Bugfix: a failed MQTT publish is one line in the log instead of a full error trace, and a late failure on an old connection no longer drops the new one
* Misc: updated two packages of the web app with known security problems (es-toolkit, postcss-selector-parser)

## [3.31.0+jk0.25] - 2026-12-22

* Bugfix: when a repeater stops answering because it no longer knows your login, RemoteTerm logs in again by itself and loads what you asked for, instead of leaving it to the Retry button. At most once every 5 minutes per repeater
* Bugfix: neighbors and the access list say when the repeater or room did not answer. They were shown as empty
* Bugfix: a post the room confirmed clears "No login reply yet", since rooms answer members only
* Misc: the login retry box is shown on a repeater only when a login failed, not after every reload

## [3.31.0+jk0.24] - 2026-12-22

* Bugfix: pictures in a chat no longer load again each time you switch to it. Those you have seen stay loaded, and over HTTPS the browser keeps copies for the next visit
* Bugfix: link previews are there at once when you switch back to a chat, instead of appearing a moment later and moving the messages

## [3.31.0+jk0.23] - 2026-12-22

* Bugfix: holding a message on an iPhone or iPad opens only the message menu. The Copy / Look Up / Translate bar also opened, on top of it. To copy a message, use "Copy text" in the menu

## [3.31.0+jk0.22] - 2026-12-22

* Bugfix: a reaction from MeshCore One keeps its emoji on its own line in the chat. It was blank once the message it answers was loaded
* Bugfix: a message can't be scheduled while a file is still uploading, which scheduled it without the link
* Bugfix: "Mark as unread" on a chat with only your own messages says there is nothing to mark, instead of showing an error

## [3.31.0+jk0.21] - 2026-12-22

* Bugfix: on a phone, tapping a text field or list no longer zooms the page in
* Bugfix: a chat stays at the newest message when the message box grows, the keyboard opens, a picture loads or the reactions open. The newest message was covered
* Bugfix: the Regional Override dialog fits the screen with a long channel name. Its buttons ran off the side
* Bugfix: on a phone, "Show Key" no longer covers the bell of a channel with a long name, the Schedule box no longer runs off a narrow screen, and the packet feed title, the neighbors table, the New Conversation tabs and the radio save buttons fit
* Bugfix: on a phone, a link to a part of Settings opens that part instead of the closed list
* Bugfix: on a phone, the visualizer starts with its controls closed, since they cover the graph, and the map shows its map styles behind a button
* Bugfix: small buttons on a touchscreen (menu, theme, refresh, close, sort) take taps close to them too, and the reactions are larger
* Misc: on a phone, Send is an icon, which leaves more room for the message
* Bugfix: a long name in Busiest Channels keeps its beginning
* Bugfix: a dropped connection of an MQTT feed is one line in the log instead of a full error trace

## [3.31.0+jk0.20] - 2026-12-22

* Feature: right-click a channel, contact, room or repeater in the sidebar, or press and hold it on a phone, to mark it unread or read, add it to your favorites, mute it (channels), see its info, copy its key or delete it
* Bugfix: tapping the smiley beside a message on a phone no longer squeezes the message into a column a few letters wide. The reactions open on their own line under it
* Bugfix: lifting your finger after holding a message no longer also taps the link or picture under it
* Bugfix: "Mark unread from here" no longer counts messages from people you blocked

## [3.31.0+jk0.19] - 2026-12-22

* Bugfix: a long "What's new" list is easy to close on a phone. The X stays in place while the list scrolls, and there is a "Got it" button at the bottom
* Bugfix: Enter no longer sends a message while its attachment is still uploading, which sent it without the link
* Bugfix: saving one setting no longer resets what you typed, but had not saved, in the others
* Bugfix: "Jump to latest" while older or newer messages were still loading no longer leaves a gap in the chat
* Bugfix: scheduling a message and then opening another chat no longer empties that chat's message box
* Bugfix: the page checks its connection as soon as you come back to it, and reconnects within seconds when it was lost
* Bugfix: on a phone or tablet, an open chat counts as read when you return to the app, without tapping it first
* Bugfix: a contact the radio refuses no longer keeps the radio busy without end. It is skipped after three tries and the others still load
* Bugfix: a contact you deleted and added again is loaded onto the radio again
* Bugfix: a contact's advert no longer clears its flags, a contact stored on the radio without a name or location no longer erases the ones known here, and a favorite stays one when its full key arrives
* Bugfix: hourly telemetry of routed nodes also runs for the repeaters or contacts that are not due that hour, and a lost radio connection no longer ends a telemetry round
* Bugfix: Home Assistant readings no longer turn unavailable between collections when telemetry is collected less than every 10 hours
* Bugfix: a webhook, map upload or SQS add-on that timed out shows an error instead of "connected"
* Bugfix: an add-on whose saved settings are no longer accepted can be turned off
* Bugfix: older messages found when adding several channels show their region
* Bugfix: the last week in a contact's activity chart covers seven days like the others, instead of one
* Bugfix: the Channel Finder picks up new packets at once in a busy feed, and no longer drops waiting ones that left it
* Bugfix: Trace sorts "Heard" by when your radio heard a repeater. One with a clock set ahead stayed on top
* Bugfix: the visualizer shows a repeater as one once it is known, and the map asks for your location once instead of again for each node heard

## [3.31.0+jk0.18] - 2026-12-21

* Bugfix: a message whose last emoji or accented letter was cut off by the sender's radio is shown, without that character, instead of not at all
* Bugfix: a scheduled message, a message waiting for someone to be heard, or a weather alert is not sent again and again when the radio does not confirm it. It may already have gone out, so you are told instead
* Bugfix: people you blocked no longer cause Web Push, Apprise, Pushbullet or Pushover notifications
* Bugfix: a notification waits up to a day for a phone that is off or out of coverage. It was dropped after one minute
* Bugfix: devices that no longer accept notifications are removed at once
* Bugfix: the Docker container starts without internet access, and faster. It downloaded development tools each time it was created
* Bugfix: after a long time away from a busy channel, messages missed in between are no longer skipped when scrolling up
* Bugfix: the page reconnects within a minute when the connection died silently, such as after sleep
* Bugfix: Enter to pick a word on a Japanese, Chinese or Korean keyboard no longer sends the message
* Bugfix: request packets are named in the live packet feed instead of "Unknown"
* Bugfix: a repeater that stopped relaying is reported once, also when it is next heard under a longer ID
* Bugfix: a message that arrives in the open chat while the page is hidden or in the background counts as unread, and is marked read when you come back
* Bugfix: a channel message the radio did not confirm stays in the chat, where you can resend it, instead of only going back into the message box. It may already have gone out
* Bugfix: a repeating scheduled message keeps its local time when the clocks change
* Bugfix: automatic retries of a direct message wait their turn like other sends, so they no longer collide with one
* Bugfix: a name, location, transmit power or frequency the radio refuses is reported. It looked saved
* Bugfix: behind Cloudflare, a failed radio command shows its reason instead of a general error page
* Bugfix: the copy buttons work over plain HTTP, and say so when copying failed
* Bugfix: a search or Mentions list that could not load says so, instead of showing no results
* Bugfix: the map no longer jumps back while you look around, after opening it on a contact or when your location is found late
* Bugfix: telemetry of tracked nodes loads in Settings every time, also for nodes you just added
* Bugfix: telemetry charts of a contact use your units, and tell two sensors of the same kind apart
* Bugfix: contact and channel details no longer briefly show those of the one opened before
* Bugfix: the visualizer recognizes your own direct messages, forgets paths not heard lately, and no longer slows down when left open. "Me" is not highlighted until you point at it
* Bugfix: a password that a repeater or room server refuses is not remembered
* Bugfix: settings that could not be saved, and devices that could not be removed, show an error
* Bugfix: a path's total distance includes its last leg, and a forced route of more than 63 hops is refused
* Bugfix: a message of exactly the longest length is no longer called too long, and can be scheduled
* Bugfix: a private key of the wrong length is refused before it reaches the radio

## [3.31.0+jk0.17] - 2026-12-21

* Feature: tapping a picture or GIF in a chat shows it full size over a darkened page. Tap anywhere or press Escape to close it; Cmd/Ctrl-click still opens the link

## [3.31.0+jk0.16] - 2026-12-21

* Feature: a poll shows who voted for what, and votes no longer fill the chat as separate messages. A vote of yours that was not delivered still shows, so you can send it again
* Bugfix: more choices are kept after a refresh and shared by all your devices: showing older messages when adding a channel (Channels heard and the New dialog), exact channel names, Visualize packets on the map, all Channel Finder options, the packet feed's types, autoscroll and stats window, the period of the mesh report, the sensor shown in telemetry charts, and the sort order of traces, repeater neighbors and bulk delete

## [3.31.0+jk0.15] - 2026-12-21

* Bugfix: a file host that answers with a link on another private address is refused, and a private host is not fetched after you switch away from it. A picture on a public host is fetched at the address that host resolves to
* Bugfix: a link preview works when a public site only has an IPv6 address
* Bugfix: MeshCore One reactions show on the message they answer, your own room posts included, and one of the six quick emoji counts as a vote on a poll
* Bugfix: a message waiting for someone who was heard, but that could not be sent, says why when the wait runs out
* Bugfix: the quiet-hours morning summary is kept across a restart, and dropped when it is more than a day old

## [3.31.0+jk0.14] - 2026-12-21

* Feature: a list of the open and hashtag channels your radio heard in the last 7 days, in Settings > Statistics > Channels heard, with message counts and an Add button for the ones you do not have. Hashtag names are found by trying common words, names mentioned in messages, and any name you enter. Private channels are not listed, and nothing is sent over the radio

## [3.31.0+jk0.13] - 2026-12-21

* Feature: weather and emergency alerts for chosen US counties (Settings > Radio-App Management, off by default): National Weather Service warnings, AMBER alerts, evacuations and other emergencies, plus earthquakes and strong space weather if wanted. They go to your notifications and, if you choose one, to a channel, each once. Keep phone alerts or a weather radio too
* Feature: quiet hours (off by default) hold notifications overnight, with exceptions for DMs, mentions and favorites, and send one summary in the morning
* Feature: hold a direct message until the person is next heard, for up to 7 days (the clock beside the message box)
* Feature: reply from a notification. Its Reply button opens the chat with the message quoted. Safari has no such button, so there the open chat offers the reply
* Feature: no Web Push for a conversation you are reading right now, on any device
* Feature: reactions show on the message they answer, with a count and who sent them, and the reaction leads back to the message. A reaction that cannot be sent says so
* Feature: save messages to find again, under Saved Messages
* Feature: polls. Votes are ordinary reactions, so apps that support those can vote too
* Feature: share your location from the "+" beside the message box; shared locations show on a small map
* Feature: previews of linked pages (off by default), fetched by the server
* Feature: read recent conversations while the server cannot be reached
* Feature: a mesh report in Settings > Statistics, and an optional daily or weekly summary notification
* Feature: a battery forecast for repeaters, with an alert when a tracked one has about 3 days left
* Feature: attachments can go to a file host of your own instead of qu.ax
* Feature: attached files that are not pictures show as a card with their name and size
* Privacy: photos are redrawn before upload, which removes hidden details such as where they were taken and shrinks large ones. MP4 and QuickTime videos have the place and time they were filmed blanked
* Bugfix: a setting changed in one browser shows in the others at once
* Bugfix: closing a chat while a picture loads no longer leaves others waiting for that picture

## [3.31.0+jk0.12] - 2026-12-21

* Bugfix: pictures attached to messages now show in the chat on iPhone and iPad

## [3.31.0+jk0.11] - 2026-12-20

* Feature: display settings are kept on the server, so every browser and device shares them: theme, font size, GIFs and reactions, text replacements, sidebar, map and visualizer options, notification bells and the rest. Settings a browser already has are uploaded the first time it opens this version. Drafts and remembered passwords stay on each device
* Feature: the press-and-hold (or right-click) menu on a message starts with the six quick reactions, so phones can react too
* Feature: an emoji button beside the paperclip, with 40 common emoji (3 to 4 bytes each) and the ones used lately first. Hidden on phones, which have an emoji key
* Feature: dragging a file over RemoteTerm tints the window and shows "Drop to attach"

## [3.31.0+jk0.10] - 2026-12-20

* Feature: attachments now go to qu.ax instead of catbox.moe, which does not answer from some networks. Files are anonymous, never expire, and get a short qu.ax link. Pictures show in the chat: the server fetches them from qu.ax (qu.ax only serves pictures to its own pages), so qu.ax never sees who reads. Other files show as a link
* Bugfix: a backup taken from Settings now keeps only the newest backups, like the daily one, and a backup that fails part way no longer leaves a partial file
* Bugfix: a large attachment upload no longer holds up the server while it is sent

## [3.31.0+jk0.9] - 2026-12-20

* Feature: attach a picture or any other file to a message with the paperclip (Photos, Camera or Files on a phone), by pasting, or by dropping it on the conversation. RemoteTerm uploads it to catbox.moe, where anyone with the link can open it, and adds the short link to the message. Image links from catbox.moe show as pictures in RemoteTerm; other apps see the link. Up to 95 MB
* Feature: tapping a sender's name starts a reply with @[Name] ahead of anything already typed, once. Works in rooms too, for posts with a named author

## [3.31.0+jk0.8] - 2026-12-20

* Bugfix: the mesh visualizer no longer shows a shared short hop next to your radio (e.g. "10 (?)") when the repeater you hear directly is known. It now waits for the list of repeaters heard directly before drawing, retries the list if it fails to load, and refreshes it every 5 minutes

## [3.31.0+jk0.7] - 2026-12-20

* Feature: Basic auth locks out a client after 10 wrong passwords in 10 minutes, for 15 minutes. A good login clears the count, and a browser's first request without credentials does not count. Behind a proxy or tunnel on the same machine or network (cloudflared, Nginx, Caddy), the client is the address the proxy reports
* Feature: notifications are rate limited per conversation. A conversation with its bell on notifies at most once a minute, and the messages in between are summed up in one "N more new messages" notification. Mentions and DMs notify right away, up to 5 a minute per conversation, so a flood is summed up too. Applies to Web Push and desktop notifications

## [3.31.0+jk0.6] - 2026-12-20

* Bugfix: room notifications name the room. The title is the room ("New post in <room>" on the desktop) and the text starts with the author, instead of "Message from <author>" with no room

## [3.31.0+jk0.5] - 2026-12-20

* Feature: rooms have the notification bell, like channels and DMs, for desktop notifications and Web Push of every post. Posts arrive only while RemoteTerm is logged in to the room
* Bugfix: every Web Push notification alerts. Pushes in one conversation replaced each other silently, so on macOS Safari only the first one showed a banner
* Bugfix: mentions ignore the sender's own name, so a message from "N0CALL Mobile" no longer counts as mentioning N0CALL. Applies to badges, Mentions, Apprise, Web Push and desktop notifications
* Bugfix: while RemoteTerm restarts behind a proxy or tunnel, errors read "It may be restarting; try again in a moment" instead of showing the proxy's error page
* Change: the watch word and keyword help no longer suggests {name} Mobile; {name} alone already catches it

## [3.31.0+jk0.4] - 2026-12-20

* Feature: the mention switch is now "Notify me of mentions and DMs" (Settings > Radio-App Management, under Watch Words). Besides mentions in any channel, it covers every DM from a person and mentions in rooms, without turning on each conversation's bell. Repeaters are left out
* Feature: open tabs show a desktop notification for the same messages, muted channels included. Turning the switch on asks the browser for notification permission

## [3.31.0+jk0.3] - 2026-12-20

* Feature: Web Push for mentions in any channel. A new switch under Watch Words sends a push notification when a channel message contains @[your name] or a watch word, also in channels without push turned on and in muted ones, so no external notification app is needed
* Feature: watch words accept {name} for your radio's name. {name} on its own catches any message containing it, such as "N0CALL Mobile", and it follows a rename
* Feature: Apprise, Pushover and Pushbullet integrations have their own Keywords list for "Only channel messages that mention me", with {name} too

## [3.31.0+jk0.2] - 2026-12-20

* Bugfix: on messages you send, the mesh visualizer and the route popup name the repeater next to your radio when it shares a short path hash (such as "10") with others and is the only one of them you hear directly. jk0.5 did this only for messages you receive
* Change: a background send that fails (live update, Apprise, webhook, push) is logged with its name and error, instead of an anonymous asyncio warning

## [3.31.0+jk0.1] - 2026-12-19

Fork release, based on upstream 3.31.0. Upstream's 3.31.0 fixes were already in the fork.

* Feature: scheduled messages. The clock button beside the message box sends the typed message later, once or every day or week. RemoteTerm sends it, so the browser can be closed. Scheduled messages show above the box with a cancel button; one that cannot go out within 15 minutes of its time is skipped with a notice instead of sent late
* Feature: quick replies. Save messages in Settings > Radio & App, then pick one from the button beside the message box
* Feature: daily database backups in a backups folder next to the database, keeping the last 7 (adjustable, 0 turns them off). Settings > Database has Back up now and downloads
* Feature: Apprise integrations (ntfy, Pushover and others) can also send monitor alerts: a repeater relaying much less than usual, or a favorite gone quiet or on a new route. Tick Send monitor alerts in the integration
* Feature: repeater relay health shows a repeater's daily share over the last two weeks when you select it
* Feature: Settings > Statistics lists the nodes heard directly, with advert count, distance and best signal
* Feature: channel info shows the busiest hours over 30 days and the most active people, you included
* Feature: the room clock warning opens the room console with clock sync ready to send
* Feature: optional MESHCORE_ALLOWED_HOSTS lists the host names RemoteTerm answers to; requests addressed to any other name are refused, which blocks DNS rebinding. Loopback always works
* Change: the meshcore library's send_login_sync advice no longer fills the log, and the repeated-line notice no longer assumes a serial port

## [3.30.0+jk0.6] - 2026-12-19

* Bugfix: mark unread from here leaves earlier messages in that same second read, and other open tabs stay unread too
* Bugfix: mark unread now sticks while the conversation is open, instead of being cleared by the next unread refresh
* Bugfix: opening a copied message link in a new tab jumps to the message, instead of landing on the Public channel
* Bugfix: a direct message still being retried stays in progress after a reload, instead of looking failed and offering another send
* Bugfix: the room clock warning drops once a couple of new posts from the room arrive on the corrected clock. Hide dismisses the current reading for this browser session, and it comes back if the offset moves by half a minute or more

## [3.30.0+jk0.5] - 2026-12-19

* Bugfix: the mesh visualizer, a message's route popup and path discovery now name a repeater that shares a short path hash (such as "10") with others, when it is the hop next to your radio and the only one of them you hear directly. Repeater relay health got this in jk0.4

## [3.30.0+jk0.4] - 2026-12-19

Fork release, based on upstream 3.30.0 plus upstream's unreleased fixes for issues #18, #20-#24 and #27-#30.

* Feature: optional room keep-alive interval (Settings > Radio), from upstream: a request every N minutes keeps an open room pushing posts. The fork's keep-alive after every login stays on regardless
* Bugfix: repeater relay health no longer splits a repeater's traffic into an unnamed row (such as "10") for senders on 1-byte path hashes. When several repeaters share the hash, traffic goes to the one this radio hears directly
* Change: where upstream and the fork fixed the same issue, the fork now uses upstream's code

## [3.30.0+jk0.3] - 2026-12-19

Fork release, based on upstream 3.30.0. Issue numbers refer to statico/remoteterm-meshcore.

* Feature: repeater relay health. Settings > Statistics compares each repeater's share of channel traffic now with its usual share, and you get an alert when one suddenly carries much less, a sign it has gone deaf or offline
* Feature: DMs show delivery progress ("trying 2 of 3"), then "Not delivered" with a Retry button
* Feature: watch words. Messages containing words or phrases you choose count as mentions: badge, Mentions view and notifications (Settings > Radio & App)
* Feature: each conversation keeps its own unsent draft, across switches and reloads
* Feature: message menu adds Quote reply, Copy link (opens the conversation at that message) and Mark unread from here
* Feature: export a conversation as Markdown or CSV from the download button in its header
* Feature: the map can color nodes by hops instead of last heard, with SNR for nodes heard direct
* Feature: favorite alerts. Get an alert when a favorite has not been heard for a set number of hours (default 24) or reaches you by a new route
* Feature: a room view warns when the room server's clock runs fast, and says how to fix it
* Feature: What's new. After an update, the app shows what changed; Settings > About opens it any time
* Bugfix: the unread summary banner no longer lingers or repeats its request after switching channels (#31)
* Bugfix: marking a conversation read in one tab or device clears it everywhere
* Bugfix: on phones, the tap that opens the sidebar no longer also opens a conversation
* Bugfix: saving radio settings keeps the companion's repeat mode
* Bugfix: when the login session expires, the app reloads to sign in again instead of failing quietly
* Bugfix: no more false "ASGI callable returned without completing handshake" errors in the log after a refused WebSocket
* Change: Docker images are published to GitHub Container Registry, `ghcr.io/jk0/remoteterm-meshcore`, instead of Docker Hub
* Change: this fork identifies itself to the community MQTT broker as RemoteTerm-jk0

## [3.30.0+jk0.2] - 2026-12-19

Fork release, based on upstream 3.30.0.

* Feature: right-click a message, or press and hold on a phone, for a menu: copy text, mention the sender, sender info, view paths or echoes, send again, and delete. Delete is for your own sent messages only; it removes the message from RemoteTerm (a sent message cannot be recalled from the mesh) and stops any DM retries
* Change: fork releases are published on jk0/remoteterm-meshcore with the prebuilt frontend, and `fetch_prebuilt_frontend.py` downloads from there

## [3.30.0+jk0.1] - 2026-12-19

Fork release (jk0/remoteterm-meshcore), based on upstream 3.30.0. Issue numbers refer to statico/remoteterm-meshcore.

* Security: other websites can no longer use the browser to change settings or open the live WebSocket. `MESHCORE_ALLOWED_ORIGINS` allows specific origins; reverse proxies must forward the browser's `Host` header (see README_ADVANCED.md)
* Bugfix: a slow browser tab is disconnected and reconnects instead of silently going stale (#18)
* Bugfix: background work (WebSocket updates, fanout, push) can no longer be dropped before it finishes (#19)
* Bugfix: Apprise retries only the URLs that failed instead of re-sending to all of them (#20)
* Bugfix: a Basic auth password with non-ASCII characters returns 401 instead of 500 (#21)
* Bugfix: rooms resume pushing posts after login, and a stale room resyncs when its tab is shown again (#22)
* Bugfix: no toasts for MQTT drops that recover on their own (#23)
* Bugfix: a reload in development no longer leaves two WebSockets open (#24)
* Bugfix: writes to each WebSocket are serialized (#25)
* Change: the radio probe in the debug snapshot and Check Reach now use POST; GET /api/debug skips the probe (#26)
* Bugfix: the settings API describes the 6-second channel auto-resend (#27)
* Feature: Packet Feed remembers when the stats column is hidden (#28)
* Feature: repeater logins survive a page reload (#29)
* Bugfix: room replies stay below the post they answer when the room server's clock is fast (#30)
* Bugfix: messages read while a conversation is open, especially busy hashtag channels, no longer come back as unread, and the unread divider no longer reappears above messages already read
* Change: the Recent traces list in Trace is easier to read on desktop and mobile

## [3.31.0] - 2026-12-19

* Feature: Optional Room Server Keep-Alive restarts a room that stopped sending you new posts. Off by default because it adds mesh traffic (#22)
* Feature: The packet feed remembers when you hide its stats (#28)
* Feature: The repeater dashboard stays open after a page reload instead of asking you to log in again (#29)
* Bugfix: Room messages stay in order when the room server's clock is fast (#30)
* Bugfix: Opening a channel shows one unread summary and sends one AI request, instead of several (#31)
* Bugfix: A browser that falls too far behind is disconnected so it reconnects, instead of silently no longer updating (#18)
* Bugfix: Apprise retries only the URLs that failed, so working ones no longer get duplicate notifications. An invalid URL now shows as an error (#20)
* Bugfix: Basic auth works with non-ASCII usernames and passwords (#21)
* Bugfix: Brief MQTT reconnects no longer show error and "connected" notifications (#23)
* Misc: Development-mode WebSocket fix, and corrected API descriptions for channel auto-resend (#24, #27)

Thanks to @jk0 for reporting #18, #20, #21, #22, #23, #24, #27, #28, #29 and #30, and to @bernikr for reporting #31, tracking down its cause and offering a fix.

## [3.30.0] - 2026-12-05

* Unread channel summaries can now use OpenAI, any OpenAI-compatible API (OpenRouter, LM Studio, vLLM, llama.cpp server, and others), or Anthropic, in addition to Ollama (#17). Pick a provider, a server URL, a model and an API key in Settings. The API key is write-only: the settings API never returns it.
* If you already use Ollama, nothing changes.

## [3.29.0] - 2026-12-04

* Feature: Optional Check Reach in the message path view shows how many internet-connected observers heard a message, in which regions, and over how many hops, using MeshCore Analyzer and/or a CoreScope server. Off by default; only the packet hash is sent (#15)
* Bugfix: Extra Direct ACK Transmission saves as soon as you tick it (#16)
* Bugfix: Background decryption of old DMs no longer sorts every stored packet for each batch, so it finishes in seconds on large databases

## [3.28.0] - 2026-12-03

* Feature: Apprise, Pushover and Pushbullet let you choose all messages, mentions only, or none for each channel (#13)

## [3.27.0] - 2026-12-02

* Feature: Browse stored packets by time range in the packet feed and mesh visualizer (#10, #11)
* Feature: Pushover and Pushbullet integrations (#13)
* Feature: Apprise, Pushover and Pushbullet can send only the channel messages that mention you (#13)
* Feature: Contact info pane shows a small map for contacts with a location
* Feature: Packet details open beside the list, so you can click from packet to packet
* Bugfix: Map tiles load behind proxies that remove the referrer, such as Home Assistant ingress (#12)

## [3.26.9] - 2026-11-12

* Bugfix: No empty band at the top on iPhone when RemoteTerm is shown in a frame, such as Home Assistant ingress (#9)

## [3.26.8] - 2026-11-06

* Bugfix: Opening a conversation scrolls all the way to the bottom instead of stopping a few pixels short

## [3.26.7] - 2026-11-05

* Feature: Contact info pane has a "Send direct message" button (disabled, with the reason, for channel senders whose key we haven't heard)
* Feature: Blocking or unblocking someone updates the open chat in place and keeps your scroll position
* Bugfix: Smooth scrolling on mobile; the message list now uses Virtua for virtualization
* Bugfix: Messages, unread counts and contacts load much faster; reads no longer queue behind writes
* Bugfix: An open tab no longer goes blank after the server is upgraded
* Misc: Smaller initial download, fewer re-renders, and a large code cleanup

## [3.26.6] - 2026-11-03

* Bugfix: Typing and scrolling are fast again in Safari with large contact lists; sidebar sections now show 100 rows at a time with a "Show more" button
* Bugfix: Page load no longer waits seconds on the health check with many undecrypted packets
* Bugfix: Contacts of unknown type are no longer loaded onto the radio, which stopped the "Could not load all desired contacts" error from repeating

## [3.26.5] - 2026-11-02

* Feature: Sending no longer locks the message box; messages queue (dimmed with a … status) and go out in order while you keep typing
* Misc: Resolve Dependabot alerts for minimatch and postcss-selector-parser

## [3.26.4] - 2026-10-30

* Bugfix: Radio contact sync no longer stalls on large message databases (could hang post-connect setup for 5+ minutes and stop bots from replying)

## [3.26.3] - 2026-10-30

* Feature: Telemetry checks on monitored repeaters retry up to 3 times (30s apart) when the radio is busy or the repeater doesn't answer, so distant repeaters on weak links still get logged

## [3.26.2] - 2026-10-26

* Feature: Repeaters with telemetry monitoring can show their latest battery reading (volts or percent) and its age in the sidebar; turn it on in Local Configuration
* Feature: Optionally show the repeater's temperature sensor reading next to it as well

## [3.26.1] - 2026-10-25

* Bug: Web push notifications now work in Microsoft Edge; Edge's push service rejected them because they were sent with a zero time-to-live

## [3.26.0] - 2026-10-23

* Feature: A Mentions list in the sidebar shows every message that mentions you, newest first, so you can find them after many newer messages arrive
* Feature: Unread mentions are marked in the list and counted with a red badge; click one to jump to that message

## [3.25.3] - 2026-10-23

* Security: Bump certifi to 2026.10.23, which removes the emSign root certificates whose intermediate keys were compromised
* Misc: Bump vitest to 4.1.12 for @vitest/mocker Dependabot alerts

## [3.25.2] - 2026-10-22

* Misc: Bump vite to 8.3.5 for launch-editor Dependabot alerts

## [3.25.1] - 2026-10-20

* Bug: Channel auto-resend waits 6 seconds (was 2) and for quiet air before resending; it used to resend before repeaters had time to repeat, so every message went out twice and collided
* Bug: Every send, including a bot's first reply, waits for 3 seconds of quiet air (was 2, and only between back-to-back sends), so replies no longer land on the flood of the command they answer

## [3.25.0] - 2026-10-19

* Feature: Every outgoing message (UI, API, bots) waits for a repeat of the previous one plus 2 seconds of quiet air before sending, so back-to-back messages no longer collide at repeaters
* Feature: "Max Gap Between Sent Messages" in Settings > Radio caps that wait (default 10 seconds, 0 turns it off)
* Feature: Skeleton placeholders instead of spinners while messages, conversations, settings and info panes load
* Bug: Channel auto-resend no longer fires while another message is waiting to send
* Misc: Bot execution timeout defaults to 30 seconds (was 10)
* Misc: Bump aiohttp to 3.14.4 for Dependabot alerts

## [3.24.1] - 2026-10-19

* Bug: Room servers show a green unread badge for new posts, like channels; the badge turns red only when a post mentions you
* Misc: Rewrite the README in plain English, with numbered install steps and one security section
* Misc: Remove a stray pnpm lockfile that reopened dismissed Dependabot alerts

## [3.24.0] - 2026-10-16

* Feature: Opening a room logs in automatically with the saved password or guest access, with a Cancel button while it connects
* Feature: Room status and controls (Sync Now, Change Password, Tools) move into the chat header, replacing the separate toolbar row
* Feature: Spinners while conversations, messages, radio status and settings load on startup
* Feature: Bots can opt into `message_id`, every heard `paths` entry (with SNR/RSSI/time) and `is_room` kwargs
* Feature: Bot dict replies can route elsewhere with `"dm": <public key>` or `"channel": <key>`
* Feature: Per-bot execution timeout (1-120 seconds) in the bot editor
* Feature: Bot replies too long for one radio message are split on word boundaries
* Bug: Room logins no longer report a timeout while the room is working; an incoming room post now confirms the login
* Bug: The send endpoints return 422 for text over the radio's byte limit instead of it being silently dropped or truncated
* Bug: Bot replies to room posts go to the room instead of a DM to the post's author
* Bug: `after_id` works as a forward cursor on its own in `GET /api/messages`
* Misc: Chat header status line is vertically centered and matches the room status font

## [3.23.1] - 2026-10-13

* Misc: Bump source-map-js and multidict for Dependabot alerts

## [3.23.0] - 2026-10-13

* Feature: Room servers you've synced before open straight to chat, and re-sync quietly in the background (at most every 15 minutes) instead of showing the login form
* Feature: Room sync status is a single line in a slimmer toolbar; room login toasts and the alpha banner are gone
* Bug: Stop the room server toolbar duplicating with every incoming message after login
* Bug: Stop a synced room's chat being hidden after switching between rooms
* Misc: Bump urllib3, oauthlib and undici for Dependabot alerts

## [3.22.1] - 2026-09-16

* Added a per-contact regional override (the globe in the chat header now works for contacts, not just channels), so DMs can be scoped to a region, forced unscoped, or left to inherit the global setting. The override only applies to flood-routed DMs; a direct send over a known path carries no region. Thanks to @2steuer for the report (#4).

## [3.22.0] - 2026-09-10

* Added Ollama-powered summaries of unread channel messages, shown above the unread marker (off by default; enable it and set a model in Settings)

## [3.21.0] - 2026-09-10

* Send MeshCore Open emoji reactions: hover a message and pick one of the six quick emoji (#2)
* Send GIFs by pasting a Giphy link, which goes out as the short MeshCore Open GIF payload (#2)

## [3.20.0] - 2026-09-10

* Misc: Report this fork as RemoteTerm-statico on community MQTT, so its traffic is distinguishable from upstream
* Misc: Update all dependencies behind a 14-day minimum release age gate, keeping freshly published registry versions out of the lockfiles
* Misc: Upgrade the frontend to React 19
* Misc: Only cancel PR image builds, so the Docker badge stops reading "failing"

## [3.19.0] - 2026-09-04

* Feature: Auto-login to room servers on open and add a Sync Now button to pull recent messages
* Feature: Add a Re-enter Password action so a mistyped repeater or room password no longer requires a browser reload
* Bug: Stop room server login state leaking between rooms when switching conversations
* Misc: Publish releases from CI only, so the release artifact no longer depends on the machine cutting it

## [3.18.0] - 2026-09-04

* Feature: Render MeshCore One emoji reactions instead of garbled text (jkingsman/Remote-Terminal-for-MeshCore#354)
* Bug: Stop mobile keyboards autocapitalising repeater CLI commands (jkingsman/Remote-Terminal-for-MeshCore#349)
* Misc: First release of the statico fork; Docker images now publish to ghcr.io/statico/remoteterm-meshcore
* Misc: Document that uv sync is required, and add update instructions (jkingsman/Remote-Terminal-for-MeshCore#356, jkingsman/Remote-Terminal-for-MeshCore#348)

## [3.17.1] - 2026-07-26

* Feature: Auto-retry with flood for no-response-heard repeater login
* Misc: Optimize frontend data handling for improved performance
* Misc: Doc drift, test improvements, and library updates

## [3.17.0] - 2026-07-21

* Feature: Add toggleable UI tweak for hop width display inline on channel messages
* Feature: Launch packet analyzer from visualizer feed
* Feature: Add customizable date binning on map view
* Feature: Add repeater telemetry export as CSV
* Misc: Tidy up Github issue templates

## [3.16.2] - 2026-07-10

* Feature: Zero hop repeater region discover

## [3.16.1] - 2026-07-10

* Feature: Try using direct admin-binary fetch for repeater owner
* Feature: Add packet search to raw feed
* Feature: Add repeater region display
* Bug: Misc bugs around dm region scope + scope display, and flood-scope leak
* Misc: Add clearer error on missing privkey export for community MQTT
* Misc: Fix flaky test

## [3.16.0] - 2026-07-08

* Feature: Add incoming message region to bot kwargs
* Feature: Allow bots to send region scoped messages
* Feature: Show total neighbor count from repeater even if we don't successfully fetch all of them
* Feature: Add duty cycle setting display to repeaters
* Feature: Allow for empty-override regions
* Feature: Use request-scoped subscriptions for console commands (should make repeater comms much more reliable!)
* Bug: Clear out stale HA states
* Bug: Fix floating point gnarliness on recharts
* Bug: Be more forgiving around hashtag channel names
* Bug: More aggressive packet validity checking
* Bug: Defer chart render until node info drawer is done flying in
* Bug: Fix issue in gif rendering with mentions
* Misc: Suppress notification on expected JWT renewal community MQTT reconnect
* Misc: Add issue template

## [3.15.2] - 2026-06-23

* Bugfix: filter out geo from non-geo sensors, and publish gps for device tracking

## [3.15.1] - 2026-06-20

* Feature: Per-message + analyzer region tag support
* Feature: Sortable neighbor list in repeater pane
* Feature: Option to disable autoscroll on packet feed
* Feature: Bot globals
* Feature: Add draft support for Open gifs + reactions
* Bugfix: Use correct last-heard time for repeater recency
* Bugfix: Configurable VAPID subject for iOS web push
* Misc: Library updates, logging, test

## [3.15.0] - 2026-06-11

* Feature: Enhanced repeater telemetry with scrubbing and better extents
* Feature: Outbound message opt-in for Apprise
* Feature: Reverse-link button on trace pane
* Feature: Add recently traced contacts as own category in repeater pane
* Feature: More compact trace pane display
* Bugfix: Scavenge ACK codes for standalone acks, resolving issues with DM ack detection
* Bugfix: Proper timestamps for community MQTT
* Bugfix: Clearer packet history legend in packet view
* Misc: Add pubkey suffix to repeater neighbors
* Misc: Dependency bumps & test fixes

## [3.14.1] - 2026-06-01

* Feature: Enhance online documentation
* Feature: Chain nav to browser history state
* Feature: Add packet_hash to bot kwargs
* Bug: Fix amp/ma units for HA integration of LPP sensors
* Bug: Don't display blocked contacts on the map
* Bug: Don't trim trailing space from repeater console commands
* Bug: Make the trace pane not unusable with a bunch of hops or a bunch of recents
* Misc: Dependency bumps + test updates

## [3.14.0] - 2026-05-13

* Feature: Support active/intervalized contact telemetry gathering + HA forwarding
* Feature: Stable packet analyzer chart coloring
* Feature: Add packet scope to inscpection
* Feature: Support websocket path config for community mqtt
* Bugfix: Drop token renewal time to 1hr for more sensitive services
* Bugfix: Don't forward unparseable packets to communitya ggregators
* Bugfix: Persist login status for rooms
* Bugfix: Fix gap in repeater/contact/sensor non-ingest logic
* Misc: Revise hop-length buckets to reflect path bit width
* Misc: Remove autocomplete from textarea
* Misc: Test & Dependency updates

## [3.13.0] - 2026-04-30

* Feature: Error counts included in repeater telemetry
* Feature: RX error rate + percentage surfaced and tracked for repeaters
* Feature: Dynamic as-you-type text replacement for Cyrillic byte optimization
* Feature: Permit hourly checks for direct/routed repeaters
* Feature: Allow newlines in input
* Feature: Packet-send radio time added to packet analyzer
* Feature: Enable forced plaintext for Apprise
* Bugfix: Less annoying MQTT failure notifications with backoff
* Bugfis: Don't obscure input; use dvh everywhere
* Bugfix: Clearer save button for advert interval
* Misc: Library updates
* Misc: Rewrite 5xx to 4xx to avoid issues with proxies that don't react well to 503/504

## [3.12.3] - 2026-04-24

* Feature: Customizable Apprise strings
* Feature: Choose contact addition type
* Featuer: Make bulk-delete sortable by last-heard
* Misc: Bypass error on fail-to-unload-contact when it's not there
* Misc: Docs & test updates

## [3.12.2] - 2026-04-21

* Feature: Auto-disambiguate colliding LPP sensor names
* Feature: Radio config import/export
* Bugfix: Don't push stale firmware version/model on community MQTT
* Misc: Expose env vars in debug blob
* Misc: Longer linger for web push error
* Misc: Docs, test, & CI/CD improvements

## [3.12.1] - 2026-04-19

* Feature: Auto-evict/circular-buffer contact load mode (solves potential T-Beam issues)
* Feature: Channel mute
* Misc: HA Documentation improvements
* Misc: Bump deps & update tests
* Misc: Improve warnings around web push in untrusted contexts

## [3.12.0] - 2026-04-17

* Feature: Web Push -- get your mesh notifications on a locked phone or when your browser is closed!
* Feature: Add link to node from map display
* Feature: Map layers
* Feature: Better contact/channel selection for fanout
* Feature: Add glittering status dot option
* Feature: Add airtime math and average packets/min for repeater info displays
* Feature: Offer multiple timing intervals for repeater telemetry aurofetch
* Feature: Add ability to follow OS light/dark mode
* Bugfix: Clear 100% of messages from radio in fallback mode; don't stop at 100
* Bugfix: Don't stop DM retry just because the radio did not provide a radio ack on the wire
* Bugfix: Don't strip outgoing colons on DMs or room servers
* Bugfix: Patch statusbar overlap on PWA
* Bugfix: Patch default map upload URL
* Bugfix: Show learned path in routing override
* Bugfix: Centralize on "only means RF heard" for first_seen/last_seen
* Misc: Reduce frequency of time set failure chirping
* Misc: QoL improvements for Home Assistant integration
* Misc: Overhaul settings styling
* Misc: Documentation + tests updates

## [3.11.3] - 2026-04-12

* Bugfix: Add icons and screenshots for webmanifest
* Bugfix: Use incoming DMs, not just outgoing, for recency ranking for preferential radio contact load

## [3.11.2] - 2026-04-12

* Feature: Unread DMs are always at the top of the DM list no matter what
* Bugfix: Webmanifest needs withCredentials

## [3.11.1] - 2026-04-12

* Feature: Home Assistant MQTT fanout
* Feature: Add dummy service worker to enable PWA
* Bugfix: DB connection plurality issues
* Misc: Migration improvements
* Misc: Search keys from beginning

## [3.11.0] - 2026-04-10

* Feature: Radio health and contact data accessible on fanout bus
* Feature: Local node radio stats (voltage etc.) on WS health bus
* Feature: Battery indicator optional in status bar (configured in Local Settings)
* Bugfix: Fix same-second same-message collision in room servers
* Bugfix: Don't consume DM resend attempt if the radio was just busy
* Bugfix: Assume that a same-second same-message same-first-byte-key DM is more likely an echo than them sending the same message
* Bugfix: Multi-retry for flood scope restoration
* Misc: Testing & documentation improvements

## [3.10.0] - 2026-04-10

* Feature: Add Arch AUR package
* Feature: 72hr packet density view in statistics
* Feature: Add warnings for event loop selection for MQTT on Windows startup
* Bugfix: Bump Apprise to 1.9.9 to fix Matrix bug
* Misc: More memory-conscious on recent contact fetch
* Misc: Fix statistics pane e2e test

## [3.9.0] - 2026-04-06

* Feature: Add hop counts to hop-width selection options
* Feature: Show cached repeater telemetry inline in settings
* Feature: Retain recent traces and make them click-to-re-run
* Feature: Autofocus channel/DM textbox on desktop
* Feature: Favorites on the radio are now imported as favorites
* Bugfix: Be clearer on issue identification for missing HTTPS context in channel finder
* Bugfix: Don't use sender timestamp for message sequence display
* Bugfix: Function on subdomains happily
* Misc: Be gentler, room s/cracker/finder/
* Misc: Test and frontend correctness & test fixes
* Misc: Don't repeat clock sync failure logs
* Misc: Make warning in readme clearer about taking over the radio
* Misc: Improve readme phrasings
* Misc: Better y-axis selection for battery read-out
* Misc: Provide clearer warning on docker setup without docker installed
* Misc: Default visualizer stale pruning to on/5 minutes
* Misc: Migrate favorites to better storage pattern
* Misc: Provide dumper script for API + WS interfaces for prep for HA integration

## [3.8.0] - 2026-04-03

* Feature: Per-channel hop width override
* Feature: Intervalized repeater telemetry collection
* Feature: Auto-resend option for byte-perfect resends on no repeater echo
* Feature: Attach RSSI/SNR to received packets
* Feature: Add motion packet display to map
* Feature: Map dark mode
* Bugfix: Make DB indices more useful around capitalization
* Misc: Bump required Python to 3.11
* Misc: Performance, documentation, and test improvements
* Misc: More yields during long radio operations
* Misc: Dead code & crufty test removal
* Misc: Remove all but stub frontend favorites migration for very very old versions

## [3.7.1] - 2026-04-02

* Feature: Redact Apprise URLs to prevent sensitive information disclosure

## [3.7.0] - 2026-04-02

* Feature: Repeater battery tracking
* Feature: Repeater info pane just like contacts
* Feature: Make repeaters blockable
* Feature: Add new-node advert blocking
* Feature: Add bulk deletion interface
* Feature: Bulk room add on alt+click of new channel button
* Feature: More info in debug endpoint
* Bugfix: Be more conservative around radio load limits and don't exceed radio-reported capacity
* Misc: Default auto-DM decrypt to true
* Misc: Reorganize some settings panes
* Misc: Enable FK pragma
* Misc: Various performance and correctness fixes
* Misc: Correct TCP default port

## [3.6.7] - 2026-03-31

* Misc: Remove armv7 (for now)

## [3.6.6] - 2026-03-31

* Misc: Please I'm begging for the build scripts to be working now

## [3.6.5] - 2026-03-31

* Bugfix: Maybe fix problem with publish script

## [3.6.4] - 2026-03-31

* Feature: Clarify New Channel/Contact button
* Bugfix: Rename "Best RSSI" to "Strongest Neighbor"
* Bugfix: Improve layout of Trace pane
* Misc: Docker setup improvements

## [3.6.3] - 2026-03-30

* Feature: Add multi-byte trace
* Feature: Show node name on discovered node if we know it
* Feature: Add docker installation script
* Feature: Add historical noise floor to stats
* Feature: Add trace tool
* Bugfix: 100x performance on statistics endpoint with indices and better queries
* Misc: Performance and correctness improvements for backend-of-the-frontend
* Misc: Reorganize scripts

## [3.6.2] - 2026-03-29

* Feature: Be more flexible about timing and volume of full contact offload
* Feature: Improve room server and repeater ops to be much more clearer about auth status
* Feature: Show last error status on integrations
* Feature: Push multi-platform docker builds
* Bugfix: Fix advert interval time unit display
* Bugfix: Don't cast RSSI/SNR to string for community MQTT
* Bugfix: Map uploader follows redirect
* Misc: Thin out unnecessary cruft in unreads endpoint
* Misc: Fall back gracefully if linked to an unknown contact

## [3.6.1] - 2026-03-26

* Feature: MeshCore Map integration
* Feature: Add warning screen about bots
* Feature: Favicon reflects unread message state
* Feature: Show hop map in larger modal
* Feature: Add prebuilt frontend install script
* Feature: Add clean service installer script
* Feature: Swipe in to show menu
* Bugfix: Invalid backend API path serves error, not fallback index
* Bugfix: Fix some spacing/page height issues
* Misc: Misc. bugfixes and performance and test improvements

## [3.6.0] - 2026-03-22

* Feature: Add incoming-packet analytics
* Feature: BYOPacket for analysis
* Feature: Add room activity to stats view
* Bugfix: Handle Heltec v3 serial noise
* Misc: Swap repeaters and room servers for better ordering

## [3.5.0] - 2026-03-19

* Feature: Add room server alpha support
* Feature: Add option to force-reset node clock when it's too far ahead
* Feature: DMs auto-retry before resorting to flood
* Feature: Add impulse zero-hop advert
* Feature: Utilize PATH packets to correctly source a contact's route
* Feature: Metrics view on raw packet pane
* Feature: Metric, Imperial, and Smoots are now selectable for distance display
* Feature: Allow favorites to be sorted
* Feature: Add multi-ack support
* Feature: Password-remember checkbox on repeaters + room servers
* Bugfix: Serialize radio disconnect in a lock
* Bugfix: Fix contact bar layout issues
* Bugfix: Fix sidebar ordering for contacts by advert recency
* Bugfix: Fix version reporting in community MQTT
* Bugfix: Fix Apprise duplicate names
* Bugfix: Be better about identity resolution in the stats pane
* Misc: Docs, test, and performance enhancements
* Misc: Don't prompt "Are you sure" when leaving an unedited integration
* Misc: Log node time on startup
* Misc: Improve community MQTT error bubble-up
* Misc: Unread DMs always have a red unread counter
* Misc: Improve information in the debug view to show DB status

## [3.4.1] - 2026-03-16

* Bugfix: Improve handling of version information on prebuilt bundles
* Bugfix: Improve frontend usability on disconnected radio
* Misc: Docs and readme updates
* Misc: Overhaul DM ingest and frontend state handling

## [3.4.0] - 2026-03-16

* Feature: Add radio model and stats display
* Feature: Add prebuilt frontends, then deleted that and moved to prebuilt release artifacts
* Bugfix: Misc. frontend performance and correctness fixes
* Bugfix: Fix same-second same-content DM send collition
* Bugfix: Discard clearly-wrong GPS data
* Bugfix: Prevent repeater clock skew drift on page nav
* Misc: Use repeater's advertised location if we haven't loaded one from repeater admin
* Misc: Don't permit invalid fanout configs to be saved ever`

## [3.3.0] - 2026-03-13

* Feature: Use dashed lines to show collapsed ambiguous router results
* Feature: Jump to unread
* Feature: Local channel management to prevent need to reload channel every time
* Feature: Debug endpoint
* Feature: Force-singleton channel management
* Feature: Local node discovery
* Feature: Node routing discovery
* Bugfix: Don't tell users to us npm ci
* Bugfix: Fallback polling dm message persistence
* Bugfix: All native-JS inputs are now modals
* Bugfix: Same-second send collision resolution
* Bugfix: Proper browser updates on resend
* Bugfix: Don't use last-heard when we actually want last-advert for path discovery for nodes
* Bugfix: Don't treat prefix-matching DM echoes as acks like we do for channel messages
* Misc: Visualizer data layer overhaul for future map work
* Misc: Parallelize docker tests

## [3.2.0] - 2026-03-12

* Feature: Improve ambiguous-sender DM handling and visibility
* Feature: Allow for toggling of node GPS broadcast
* Feature: Add path width to bot and move example to full kwargs
* Feature: Improve node map color contrast
* Bugfix: More accurate tracking of contact data
* Bugfix: Misc. frontend performance and bugfixes
* Misc: Clearer warnings on user-key linkage
* Misc: Documentation improvements

## [3.1.1] - 2026-03-11

* Feature: Add basic auth
* Feature: SQS fanout
* Feature: Enrich contact info pane
* Feature: Search operators for node and channel
* Feature: Pause radio connection attempts from Radio settings
* Feature: New themes! What a great use of time!
* Feature: Github workflows runs for validation
* Bugfix: More consistent log format with times
* Bugfix: Patch meshcore_py bluetooth eager reconnection out during pauses

## [3.1.0] - 2026-03-11

* Feature: Add basic auth
* Feature: SQS fanout
* Feature: Enrich contact info pane
* Feature: Search operators for node and channel
* Feature: Pause radio connection attempts from Radio settings
* Feature: New themes! What a great use of time!
* Feature: Github workflows runs for validation
* Bugfix: More consistent log format with times
* Bugfix: Patch meshcore_py bluetooth eager reconnection out during pauses

## [3.0.0] - 2026-03-10

* Feature: Custom regions per-channel
* Feature: Add custom contact pathing
* Feature: Corrupt packets are more clear that they're corrupt
* Feature: Better, faster patterns around background fetching with explicit opt-in for recurring sync if the app detects you need it
* Feature: More consistent icons
* Feature: Add per-channel local notifications
* Feature: New themes
* Feature: Massive codebase refactor and overhaul
* Bugfix: Fix packet parsing for trace packets
* Bugfix: Refetch channels on reconnect
* Bugfix: Load All on repeater pane on mobile doesn't extend into lower text
* Bugfix: Timestamps in logs
* Bugfix: Correct wrong clock sync command
* Misc: Improve bot error bubble up
* Misc: Update to non-lib-included meshcore-decoder version
* Misc: Revise refactors to be more LLM friendly
* Misc: Fix script executability
* Misc: Better logging format with timestamp
* Misc: Repeater advert buttons separate flood and one-hop
* Misc: Preserve repeater pane on navigation away
* Misc: Clearer iconography and coloring for status bar buttons
* Misc: Search bar to top bar

## [2.7.9] - 2026-03-08

* Bugfix: Don't obscure new integration dropdown on session boundary

## [2.7.8] - 2026-03-08

* Bugfix: Improve frontend asset resolution and fixup the build/push script

## [2.7.1] - 2026-03-08

* Bugfix: Fix historical DM packet length passing
* Misc: Follow better inclusion patterns for the patched meshcore-decoder and just publish the dang package
* Misc: Patch a bewildering browser quirk that cause large raw packet lists to extend past the bottom of the page

## [2.7.0] - 2026-03-08

* Feature: Multibyte path support
* Feature: Add multibyte statistics to statistics pane
* Feature: Add path bittage to contact info pane
* Feature: Put tools in a collapsible

## [2.6.1] - 2026-03-08

* Misc: Fix busted docker builds; we don't have a 2.6.0 build sorry

## [2.6.0] - 2026-03-08

* Feature: A11y improvements
* Feature: New themes
* Feature: Backfill channel sender identity when available
* Feature: Modular fanout bus, including Webhooks, more customizable community MQTT, and Apprise
* Bugfix: Unreads now respect blocklist
* Bugfix: Unreads can't accumulate on an open thread
* Bugfix: Channel name in broadcasts
* Bugfix: Add missing httpx dependency
* Bugfix: Improvements to radio startup frontend-blocking time and radio status reporting
* Misc: Improved button signage for app movement
* Misc: Test, performance, and documentation improvements

## [2.5.0] - 2026-03-05

* Feature: Far better accessibility across the app (with far to go)
* Feature: Add community MQTT stats reporting, and improve over a few commits
* Feature: Color schemes and misc. settings reorg
* Feature: Add why-active to filtered nodes
* Feature: Add channel and contact info box
* Feature: Add contact blocking
* Feature: Add potential repeater path map display
* Feature: Add flood scoping/regions
* Feature: Global message search
* Feature: Fully safe bot disable
* Feature: Add default #remoteterm channel (lol sorry I had to)
* Feature: Custom recency pruning in visualizer
* Bugfix: Be more cautious around null byte stripping
* Bugfix: Clear channel-add interface on not-add-another
* Bugfix: Add status/name/MQTT LWT
* Bugfix: Channel deletion propagates over WS
* Bugfix: Show map location for all nodes on link, not 7-day-limited
* Bugfix: Hide private key channel keys by default
* Misc: Logline to show if cleanup loop on non-sync'd meshcore radio links fixes anything
* Misc: Doc, changelog, and test improvements
* Misc: Add, and remove, package lock (sorry Windows users)
* Misc: Don't show mark all as read if not necessary
* Misc: Fix stale closures and misc. frontend perf/correctness improvements
* Misc: Add Windows startup notes
* Misc: E2E expansion + improvement
* Misc: Move around visualizer settings

## [2.4.0] - 2026-03-02

* Feature: Add community MQTT reporting (e.g. LetsMesh.net)
* Misc: Build scripts and library attribution
* Misc: Add sign of life to E2E tests

## [2.3.0] - 2026-03-01

* Feature: Click path description to reset to flood
* Feature: Add MQTT publishing
* Feature: Visualizer remembers settings
* Bugfix: Fix prefetch usage
* Bugfix: Fixed an issue where busy channels can result in double-display of incoming messages
* Misc: Drop py3.12 requirement
* Misc: Performance, documentation, test, and file structure optimizations
* Misc: Add arrows between route nodes on contact info
* Misc: Show repeater path/type in title bar

## [2.2.0] - 2026-02-28

* Feature: Track advert paths and use to disambiguate repeater identity in visualizer
* Feature: Contact info pane
* Feature: Overhaul repeater interface
* Bugfix: Misc. frontend rendering + perf improvements
* Bugfix: Better behavior around radio locking and autofetch/polling
* Bugfix: Clear channel name field on new-channel modal tab change
* Bugfix: Repeater inforbox can scroll
* Bugfix: Better handling of historical DM encrypts
* Bugfix: Handle errors if returned in prefetch phase
* Misc: Radio event response failure is logged/surfaced better
* Misc: Improve test coverage and remove dead code
* Misc: Documentation and errata improvements
* Misc: Database storage optimization

## [2.1.0] - 2026-02-23

* Feature: Add ability to remember last-used channel on load
* Feature: Add `docker compose` support (thanks @suymur !)
* Feature: Better-aligned favicon (lol)
* Bugfix: Disable autocomplete on message field
* Bugfix: Legacy hash restoration on page load
* Bugfix: Align resend buttons in pathing modal
* Bugfix: Update README.md (briefly), then docker-compose.yaml, to reflect correct docker image host
* Bugfix: Correct settings pane scroll lock on zoom (thanks @yellowcooln !)
* Bugfix: Improved repeater comms on busy meshes
* Bugfix: Drain before autofetch from radio
* Bugfix: Fix, or document exceptions to, sub-second resolution message failure
* Bugfix: Improved handling of radio connection, disconnection, and connection-aliveness-status
* Bugfix: Force server-side keystore update when radio key changes
* Bugfix: Reduce WS churn for incoming message handling
* Bugfix: Fix content type signalling for irrelevant endpoints
* Bugfix: Handle stuck post-connect failure state
* Misc: Documentation & version parsing improvements
* Misc: Hide char counter on mobile for short messages
* Misc: Typo fixes in docs and settings
* Misc: Add dynamic webmanifest for hosts that can support it
* Misc: Improve DB size via dropping unnecessary uniqs, indices, vacuum, and offering ability to drop historical matches packets
* Misc: Drop weird rounded bounding box for settings
* Misc: Move resend buttons to pathing modal
* Misc: Improved comments around database ownership on *nix systems
* Misc: Move to SSoT for message dedupe on frontend
* Misc: Move DM ack clearing to standard poll, and increase hold time between polling
* Misc: Holistic testing overhaul

## [2.0.1] - 2026-02-16

* Bugfix: Fix missing trigger condition on statistics pane expansion on mobile

## [2.0.0] - 2026-02-16

* Feature: Frontend UX + log overhaul
* Bugfix: Use contact object from DB for broadcast rather than handrolling
* Bugfix: Fix out of order path WS messages overwriting each other
* Bugfix: Make broadcast timestamp match fallback logic used in storage code
* Bugfix: Fix repeater command timestamp selection logic
* Bugfix: Use actual pubkey matching for path update, and don't action serial path update events (use RX packet)
* Bugfix: Add missing radio operation locks in a few spots
* Bugfix: Fix dedupe for frontend raw packet delivery (mesh visualizer much more active now!)
* Bugfix: Less aggressive dedupe for advert packets (we don't care about the payload, we care about the path, duh)
* Misc: Visualizer layout refinement & option labels

## [1.10.0] - 2026-02-16

* Feature: Collapsible sidebar sections with per-section unread badge (thanks @rgregg !)
* Feature: 3D mesh visualizer
* Feature: Statistics pane
* Feature: Support incoming/outgoing indication for bot invocations
* Feature: Quick byte-perfect message resend if you got unlucky with repeats (thanks @rgregg -- we had a parallel implementation but I appreciate your work!)
* Bugfix: Fix top padding out outgoing message
* Bugfix: Frontend performance, appearance, and Lighthouse improvements (prefetches, form labelling, contrast, channel/roomlist changes)
* Bugfix: Multiple-sent messages had path appearing delays until rerender
* Bugfix: Fix ack/message race condition that caused dropped ack displays until rerender
* Misc: Dedupe contacts/rooms by key and not name to prevent name collisions creating unreachable conversations
* Misc: s/stopped/idle/ for room finder

## [1.9.3] - 2026-02-12

* Feature: Upgrade the room finder to support two-word rooms

## [1.9.2] - 2026-02-12

* Feature: Options dialog sucks less
* Bugfix: Move tests to isolated memory DB
* Bugfix: Mention case sensitivity
* Bugfix: Stale header retention on settings page view
* Bugfix: Non-isolated path writing
* Bugfix: Nullable contact fields are now passed as real nulls
* Bugfix: Look at all fields on message reconcile, not just text
* Bugfix: Make mark-all-as-read atomic
* Misc: Purge unused WS handlers from back when we did chans and contacts over WS, not API
* Misc: Massive test and AGENTS.md overhauls and additions

## [1.9.1] - 2026-02-10

* Feature: Contacts and channels use keys, not names
* Bugfix: Fix falsy casting of 0 in lat lon and timing data
* Bugfix: Show message length in bytes, not chars
* Bugfix: Fix phantom unread badges on focused convos
* Misc: Bot invocation to async
* Misc: Use full key, not prefix, where we can

## [1.9.0] - 2026-02-10

* Feature: Favorited contacts are preferentially loaded onto the radio
* Feature: Add recent-message caching for fast switching
* Feature: Add echo paths modal when echo-heard checkbox is clicked
* Feature: Add experimental byte-perfect double-send for bad RF environments to try to punch the message out
Frontend: Better styling on echo + message path display
* Bugfix: Prevent frontend static file serving path traversal vuln
* Bugfix: Safer prefix-claiming for DMs we don't have the key for
* Bugfix: Prevent injection from mentions with special characters
* Bugfix: Fix repeaters comms showing in wrong channel when repeater operations are in flight and the channel is changed quickly
* Bugfix: App can boot and test without a frontend dir
* Misc: Improve and consistent-ify (?) backend radio operation lock management
* Misc: Frontend performance and safety enhancements
* Misc: Move builds to non-bundled; usage requires building the Frontend
* Misc: Update tests and agent docs

## [1.8.0] - 2026-02-07

* Feature: Single hop ping
* Feature: PWA viewport fixes(thanks @rgregg)
Feature (?): No frontend distribution; build it yourself ;P
* Bugfix: Fix channel message send race condition (concurrent sends could corrupt shared radio slot)
* Bugfix: Fix TOCTOU race in radio reconnect (duplicate connections under contention)
* Bugfix: Better guarding around reconnection
* Bugfix: Duplicate websocket connection fixes
* Bugfix: Settings tab error cleanliness on tab swap
* Bugfix: Fix path traversal vuln
UI: Swap visualizer legend ordering (yay prettier)
* Misc: Perf and locking improvements
* Misc: Always flood advertisements
* Misc: Better packet dupe handling
* Misc: Dead code cleanup, test improvements

## [1.7.1] - 2026-02-03

* Feature: Clickable hyperlinks
* Bugfix: More consistent public key normalization
* Bugfix: Use more reliable cursor paging
* Bugfix: Fix null timestamp dedupe failure
* Bugfix: More consistent prefix-based message claiming on key receipt
* Misc: Bot can respond to its own messages
* Misc: Additional tests
* Misc: Remove unneeded message dedupe logic
* Misc: Resync settings after radio settings mutation

## [1.7.0] - 2026-01-27

* Feature: Multi-bot functionality
* Bugfix: Adjust bot code editor display and add line numbers
* Bugfix: Fix clock filtering and contact lookup behavior bugs
* Bugfix: Fix repeater message duplication issue
* Bugfix: Correct outbound message timestamp assignment (affecting outgoing messages seen as incoming)
UI: Move advertise button to identity tab
* Misc: Clarify fallback functionality for missing private key export in logs

## [1.6.0] - 2026-01-26

* Feature: Visualizer: extract public key from AnonReq, add heuristic repeater disambiguation, add reset button, draggable nodes
* Feature: Customizable advertising interval
* Feature: In-app bot setup
* Bugfix: Force contact onto radio before DM send
* Misc: Remove unused code

## [1.5.0] - 2026-01-19

* Feature: Network visualizer

## [1.4.1] - 2026-01-19

* Feature: Add option to attempt historical DM decrypt on new-contact advertisement (disabled by default)
* Feature: Server-side preference management for favorites, read status, etc.
UI: More compact hop labelling
* Bugfix: Misc. race conditions and websocket handling
* Bugfix: Reduce fetching cadence by loading all contact data at start to prevent fetches on advertise-driven update

## [1.4.0] - 2026-01-18

UI: Improve button layout for room searcher
UI: Improve favicon coloring
UI: Improve status bar button layout on small screen
* Feature: Show multi-path hop display with distance estimates
* Feature: Search rooms and contacts by key, not just name
* Bugfix: Historical DM decryption now works as expected
* Bugfix: Don't double-set active conversation after addition; wait for backend room name normalization

## [1.3.1] - 2026-01-17

UI: Rework restart handling
* Feature: Add `dutycyle_start` command to logged-in repeater session to start five min duty cycle tracking
Bug: Improve error message rendering from server-side errors
UI: Remove octothorpe from channel listing

## [1.3.0] - 2026-01-17

* Feature: Rework database schema to drop unnecessary columns and dedupe payloads at the DB level
* Feature: Massive frontend settings overhaul. It ain't gorgeous but it's easier to navigate.
* Feature: Drop repeater login wait time; vestigial from debugging a different issue

## [1.2.1] - 2026-01-17

Update: Update meshcore-hashtag-cracker to include sender-identification correctness check

## [1.2.0] - 2026-01-16

* Feature: Add favorites

## [1.1.0] - 2026-01-14

* Bugfix: Use actual pathing data from advertisements, not just always flood (oops)
* Bugfix: Autosync radio clock periodically to prevent drift (would show up most commonly as issues with repeater comms)

## [1.0.3] - 2026-01-13

* Bugfix: Add missing test management packages
* Improvement: Drop unnecessary repeater timeouts, and retain timeout for login only -- repeater ops are faster AND more reliable!

## [1.0.2] - 2026-01-13

* Improvement: Add delays between router ops to prevent traffic collisions

## [1.0.1] - 2026-01-13

* Bugixes: Cleaner DB shutdown, radio reconnect contention, packet dedupe garbage removal

## [1.0.0] - 2026-01-13

* Initial full release!

