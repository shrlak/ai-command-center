# AI Command Center

A Mac app that shows your Claude, ChatGPT and Gemini work in one place: every chat and whose turn it is, how much of each plan is left, your projects, and group chats where the three AIs work on something together. It runs on your Mac and uses your existing plans. No API keys.

## Install

You need macOS 13 or newer. Double-click the zip in Downloads to unpack it, then run this in Terminal:

```bash
bash ~/Downloads/ai-command-center-1.2.0/install.sh
```

If macOS asks whether Terminal may open your Downloads folder, choose Allow.

The script downloads the app frame ([Electron](https://github.com/electron/electron/releases), about 120 MB), checks it against its published checksum, builds **AI Command Center.app** with its icon, puts it in Applications and opens it.

To look around with sample data first:

```bash
open -n -a "AI Command Center" --args --demo
```

## Updates

**Settings → Updates** shows every version and has the switch. By itself, the app

- keeps Claude Code, Codex and Antigravity CLI current with each company's own update command, about once a day and never while one of them is writing a reply here. Tools that Homebrew installed show the command to run instead.
- looks every few hours for a new version of itself. It downloads and builds it quietly, then shows **Restart to update**. If you do nothing, it's installed the next time you quit. Your chats and settings stay.

New versions of the app come from the releases of a repository named `ai-command-center` in your own GitHub account, private or public, so GitHub has to be connected. A download is used only if it matches the checksum GitHub publishes and holds this app in a higher version. To name another repository, set `updates.repo` in `package.json`.

If a new version causes trouble, this puts the one before it back:

```bash
bash "/Applications/AI Command Center.app/Contents/Resources/app/install.sh" --back
```

To publish a version: raise `version` in `package.json`, say what's new in `CHANGELOG.md`, commit, and push a tag such as `v1.2.0`. The workflow in `.github/workflows/release.yml` tests, packs and publishes it. `npm run pack` builds the same zip here.

## Connect your three plans

The app talks to each AI through its company's own command-line tool, signed in with your plan. **Settings → AIs** shows what is missing and the commands to copy.

| AI | Tool | Sign in with |
|---|---|---|
| Claude Pro | Claude Code | your Claude account |
| ChatGPT Plus | Codex | "Sign in with ChatGPT" |
| Google AI Pro | Antigravity CLI | the Google account that has the plan |

Install each tool once, start it once, sign in. API keys in your environment are never passed on, so nothing is billed per use.

## What syncs, and how fast

Everything below arrives by itself. **Settings → Sync** shows when each part last changed.

| | How it arrives |
|---|---|
| Claude Code, Claude Cowork, Codex and Antigravity chats | From their folders on your Mac, about 0.1 seconds after a message is written. Names and the archive of the Claude app count here too: an archived chat is done |
| The chats you already have on claude.ai, chatgpt.com and gemini.google.com | From each company's own export. The app finds the file in Downloads and adds what's new |
| New chats on claude.ai, gemini.google.com and your phone | Through a connector you add to each AI, right after a reply. See below |
| Plan limits | Every 3 minutes while the app is open, 1.5 minutes after you use an AI on this Mac, and right after a reply in a group chat |
| The project on your screen | Its folder every 2 seconds, GitHub and Cloudflare every 15 seconds. Other projects less often |
| Memory pressure, memory use, download and upload speed | Every 2 seconds |

Two limits to know about: the ChatGPT number is the Codex limit of your plan, because OpenAI doesn't publish how many messages are left on chatgpt.com. The Gemini number is the Antigravity limit, because Google doesn't publish what is left in the Gemini app. Claude's limits cover claude.ai and Claude Code together.

Memory in use counts apps, system and compressed memory. It is close to Activity Monitor's number but can differ a little. The network speed is what your Mac sends and receives at that moment, not the most your connection can do.

### Chats on the websites and your phone

The three companies don't allow other apps to read your chats on their websites, so this app doesn't try. It uses the two ways they offer. **Settings → Sync** has the steps for each AI.

**The chats you already have: an export.** Ask the AI for your data, download the file from its email, and press **Look in Downloads**. The app recognises the export by what's in it, zipped or unpacked, and only reads it. A later export adds what's new and makes no copies.

- [Claude](https://support.claude.com/en/articles/9450526-export-your-claude-data): the links work for 24 hours, and maybe only once. The first file is only a list of links. The app shows the ones to press. The part with your Claude Code chats from the web can't be read yet.
- [ChatGPT](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data): it can take up to 7 days to arrive, and the link works for 24 hours.
- Gemini: Google Takeout, "My Activity", only "Gemini Apps", as JSON.

**New chats: a connector.** After each reply, the AI itself sends a short version of it (at most 1,200 characters of your message and 4,000 of the reply) to a small mailbox on your own free Cloudflare account, and the app picks it up at once.

| | What to expect |
|---|---|
| Claude | Works on Pro, also on your phone and for Claude Code in the cloud. Always allow the tool, and it runs by itself |
| ChatGPT | OpenAI's [help page](https://help.openai.com/en/articles/12584461) lists this for Business, Enterprise and Edu plans only. With Plus, a fresh export now and then is the way. Your Codex chats are always live |
| Gemini | Asks you to confirm each note. In the US, in English, for personal accounts |

An AI can forget to send a note, and each note uses a little of its plan. When a later export brings the full chat, it takes the place of the short one.

**Claude Code in the cloud** runs at claude.ai/code, not on your Mac. Type `/teleport` in such a chat and run the command it gives you in Terminal, in the project's folder. From then on it is a chat on your Mac and shows up here.

## Going on with a chat

Every chat has a message box. What happens when you write in it:

- **Claude Code, Codex and Antigravity:** the same chat goes on, in its own folder and on your plan. Below the box you pick what the AI may do in this chat: only read, edit files (the usual choice), or also run commands. Claude asks before each command, right in the chat. ChatGPT's commands can only change the chat's folder and temporary files, and Gemini's run closed off from the rest of your Mac. A Codex chat in the archive comes back out of it.
- **Chats from the websites and Claude Cowork:** other apps can't write into those. Your message starts a new chat in this app that knows what was said before, and the two link to each other. The AI can't open files there.

**Stop** ends a reply at once. If a reply fails, your message stays, and you can send it again. While a chat is being worked on in another window, the app waits with yours, so the two don't get in each other's way.

If your plan runs out, your message waits and is answered by itself once the limit has reset. A chat from Terminal that stopped at the limit gets a button for this, **Continue at the reset**. Both work like in the groups, described below.

## Group chats

Press **⌘N**, give each AI a role, and describe the work. They first write their own view at the same time, then reply to each other, then one of them writes the final answer. Write in between at any time. `@Claude`, `@ChatGPT` or `@Gemini` asks only that one.

If you pick a folder, the AIs can read it. They change files only when you press **Make these changes**, and they can't run commands.

A group of three with one round of discussion is up to 7 replies, counted against your plans.

If a plan runs out in the middle, the others carry on. When the limit resets, the group picks up where it stopped: missing replies first, then the rest of the discussion and the final answer. The note in the chat says when, with **Continue now** and **Don't continue**. This works as long as the app is open and your Mac is awake, and it catches up after sleep. **Settings → AIs** turns it off.

## The widget

The widget shows the session in progress, what is left of each plan, and how full your Mac's memory is.

- **In the app** it is the black capsule in the corner of every tab. It also shows how fast your Mac is downloading.
- **Above your other apps** it is a tiny strip, 26 pixels wide, at the right edge of every display, on every Space. From top to bottom: the AI that is working, with a ring that fills as its steps get done, then Claude, ChatGPT and Gemini with the percentage that’s left, then memory with the percentage in use. A number on orange is running low. When nothing is running, the top shows how many chats wait for you, or a check mark.

Click it to see the details. Drag the strip anywhere: it settles at the edge when you let go near one, and each display remembers its place. **Settings → Widget** turns the strip off, hides chat titles, hides memory and network, or hides the percentages in the menu bar.

## GitHub and Cloudflare

Both are optional and need a read-only token. **Settings → GitHub** and **Settings → Cloudflare** say which permissions to choose. If you use GitHub's `gh` tool, GitHub is already connected.

## Your data

Everything is in `~/.ai-command-center` on your Mac: a database, and a settings file only your user can read. The app's server accepts connections from this Mac only. Your messages to a chat or a group go to Anthropic, OpenAI and Google through their own tools. Notes from website chats pass through the mailbox on your Cloudflare account, which deletes them once your Mac has them.

To uninstall, delete the app and that folder. If you set up website chats, first press **Turn off** in **Settings → Sync**, remove the connector from each AI, and delete the mailbox at Cloudflare. The link is in the same place.

## For developers

```bash
npm install
npm start        # in the browser, needs Node.js 22.15 or newer
npm run demo     # the same with sample data
npm test
```

`server/` is the local server, `web/` the interface (no build step), `app/` the Mac shell, `connector/` the mailbox that runs on Cloudflare, `demo/` the sample data and stand-in tools that the tests also use. `node tools/icons.mjs` redraws the icon.

## Logos

The Claude, ChatGPT, Codex, Gemini, Antigravity, GitHub and Cloudflare logos belong to their companies and are used here only to say which service is meant. The [Git logo](https://git-scm.com/downloads/logos) by Jason Long is licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). This app isn't made or endorsed by any of them.
