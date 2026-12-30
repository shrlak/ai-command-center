# AI Command Center

A Mac app that shows your Claude, ChatGPT, Gemini and Grok work in one place: every chat and whose turn it is, how much of each plan is left, your projects, and group chats where the AIs work on something together. Claude Duet can join the group chats, and its own chats come in too. It runs on your Mac and uses your existing plans. No API keys.

## Install

You need a Mac with Apple silicon and macOS 15 or newer.

1. [Download AI-Command-Center.dmg](https://github.com/shrlak/ai-command-center/releases/latest/download/AI-Command-Center.dmg) and open it.
2. Drag **AI Command Center** to Applications and open it there.

You can also just open the app in the disk image's window. It then offers to move itself to Applications, and replaces an older version that is there, even one that is open. Your chats and settings stay. The app can only update itself from Applications.

**The first time, macOS warns you** that Apple could not verify the app, because it has no paid Apple certificate. Close the warning, open **System Settings → Privacy & Security**, scroll down, click **Open Anyway** and confirm. That's needed once, and updates don't ask again.

**Then sign in to the AIs you use.** **Settings → AIs** shows the steps for each one. You need at least one of the plans below, and the app works with any mix of them.

At first the AIs only change files in the folder of the chat they work in. **Settings → AIs → What the AIs may do** gives them more or less room.

### With Terminal instead

Download `ai-command-center-3.1.1.zip` from the [newest release](https://github.com/shrlak/ai-command-center/releases/latest), double-click it in Downloads to unpack it, then run this:

```bash
bash ~/Downloads/ai-command-center-3.1.1/install.sh
```

If macOS asks whether Terminal may open your Downloads folder, choose Allow. The script checks the app, puts it in Applications and opens it. It downloads nothing.

### Look around first

This opens the app with sample data:

```bash
open -n -a "AI Command Center" --args --demo
```

## Updates

**Check for Updates…** in the app's menu looks for new versions right away and says what it found. **Settings → Updates** has the same button, shows every version and has the switch. By itself, the app

- keeps Claude Code, Codex, Antigravity CLI and Grok Build current with each company's own update command, about once a day and never while one of them is writing a reply here. Tools that Homebrew installed show the command to run instead.
- looks every few hours for a new version of itself, downloads it, checks it and puts it next to the running one.
- puts the new version in place while you're away: when nobody has touched the Mac for ten minutes, or its screen is locked. It waits for a reply that's being written, for a question that's open, for an import, and for a chat or group that goes on by itself once a limit has reset. What was open comes back without coming to the front, and messages you haven't sent are still there. **Restart to update** does it right away, and so does quitting.

If macOS doesn't let the app replace itself, allow it once in **System Settings → Privacy & Security → App Management**, then press **Try again**.

New versions of the app come from the releases of this repository. You don't need a GitHub account for that. A download is used only if it matches the checksum GitHub publishes and holds this app in a higher version. If you build a version of your own, set `updates.repo` in `package.json` to your repository.

If a new version causes trouble, this puts the one before it back:

```bash
bash "/Applications/AI Command Center.app/Contents/Resources/engine/install.sh" --back
```

To publish a version: raise `version` in `package.json`, say what's new in `CHANGELOG.md`, commit and push. Then press **Run workflow** on GitHub under **Actions → Release**, or push a tag such as `v1.3.0`. The workflow in `.github/workflows/release.yml` tests the engine, builds the app with Xcode on one of GitHub's Macs, opens it once with sample data, packs the zip and the disk image, and publishes both. On a Mac with Xcode, `bash tools/build-app.sh` builds the same app.

## Connect your plans

The app talks to each AI through its company's own command-line tool, signed in with your plan. **Settings → AIs** shows what is missing and the commands to copy.

| AI | Tool | Sign in with |
|---|---|---|
| Claude Pro | Claude Code | your Claude account |
| ChatGPT Plus | Codex | "Sign in with ChatGPT" |
| Google AI Pro | Antigravity CLI | the Google account that has the plan |
| Grok, if you use it | Grok Build | your xAI account |
| Claude Duet | Claude Code | nothing more. You allow it once in Duet |

The first three are what the app is made for. The others only show up where you use them.

Install each tool once, start it once, sign in. API keys in your environment are never passed on, so nothing is billed per use.

## What syncs, and how fast

Everything below arrives by itself. **Settings → Sync** shows when each part last changed.

| | How it arrives |
|---|---|
| Claude Code, Claude Cowork, Codex, Antigravity and Grok Build chats | From their folders on your Mac, about 0.1 seconds after a message is written. Names and the archive of the Claude app count here too: an archived chat is done |
| Claude Code chats in the cloud | The chat on your screen every 4 seconds while Claude works in it, otherwise every 10. The list of all chats every 15 to 30 seconds while you look at the app, every minute with only the widget, and every 5 minutes otherwise. Long chats take longer. See below |
| The chats you already have on claude.ai, chatgpt.com, gemini.google.com and grok.com, with Grok's from its app and from X | From each company's own export. The app finds the file in Downloads and adds what's new |
| New chats on claude.ai, gemini.google.com and your phone | Through a connector you add to each AI, right after a reply. See below |
| Plan limits | Every 3 minutes while the app is open, 1.5 minutes after you use an AI on this Mac, and right after a reply in a group chat |
| The project on your screen | Its folder every 2 seconds, GitHub and Cloudflare every 15 seconds. The ones you added every 2 minutes, the others you used last every 15 minutes |
| Memory pressure, memory use, download and upload speed | Every 2 seconds |

Two limits to know about: the ChatGPT number is the Codex limit of your plan, because OpenAI doesn't publish how many messages are left on chatgpt.com. The Gemini number is the Antigravity limit, because Google doesn't publish what is left in the Gemini app. Claude's limits cover claude.ai, Claude Code and Claude Duet together.

Memory in use counts apps, system and compressed memory. It is close to Activity Monitor's number but can differ a little. The network speed is what your Mac sends and receives at that moment, not the most your connection can do.

### Chats on the websites and your phone

None of the four companies offers other apps a way to read your chats on its website, so this app doesn't try. It uses the two ways they do offer. **Settings → Sync** has the steps for each AI.

**The chats you already have: an export.** Ask the AI for your data, download the file from its email, and press **Look in Downloads**. The app recognises the export by what's in it, zipped or unpacked, and only reads it. A later export adds what's new and makes no copies.

- [Claude](https://support.claude.com/en/articles/9450526-export-your-claude-data): the links work for 24 hours, and maybe only once. The first file is only a list of links. The app shows the ones to press. The part named after Claude Code holds no chats, only what you've scheduled there, so you don't need it. The part named after design holds your chats with Claude Design.
- [ChatGPT](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data): it can take up to 7 days to arrive, and the link works for 24 hours.
- Gemini: Google Takeout, "My Activity", only "Gemini Apps", as JSON.
- [Grok](https://accounts.x.ai/data): press **Download account data**, also found on grok.com and in the Grok app under **Data Controls**. xAI sends a link once the file is ready. Everything comes in from this one file:
  - your chats from grok.com, the Grok app and X, with their dates and the model
  - your projects, with their description and instructions
  - what you made with Imagine: your words, and a link to each picture or video at Grok

  Private chats stay out, and so do Grok's thinking and its scheduled tasks, though the chats those tasks write come in. The export also holds files with your sign-ins and bills. The app never opens those. xAI doesn't describe the file, so it can change without notice.
- Grok inside X, if you'd rather take it from there: X's own archive has a part with these chats. The app reads that part only.

**New chats: a connector.** After each reply, the AI itself sends a short version of it (at most 1,200 characters of your message and 4,000 of the reply) to a small mailbox on your own free Cloudflare account, or for ChatGPT on your own ChatGPT account, and the app picks it up at once.

| | What to expect |
|---|---|
| Claude | Works on Pro, also on your phone and for Claude Code in the cloud. Always allow the tool, and it runs by itself |
| ChatGPT | Works on [every plan](https://help.openai.com/articles/20001256), Plus too, and needs no Cloudflare. The app gives you a text. You send it to ChatGPT, which makes the mailbox as a [private Site](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites) with a plugin, and paste the end of its answer into the app. Notes are here within seconds. Making it counts toward your Codex limit. Hosting is free until January 31, 2027. After that it takes about 40 of the 125 [hosting credits](https://learn.chatgpt.com/docs/sites/usage-and-cost) that Plus has each month |
| Gemini | Asks you to confirm each note. In the US, in English, for personal accounts |
| Grok | [Connectors](https://docs.grok.com/grok/connectors) are open to every account. xAI doesn't say whether they also work in its phone app and on X. Grok may ask before it uses this one |

An AI can forget to send a note, and each note uses a little of its plan. When a later export brings the full chat, it takes the place of the short one. If you set up the mailbox before Grok was here, press **Set up** under Grok once more: Grok gets an address too, and the others keep theirs.

**Live with every plan, ChatGPT Plus too:**

- Chats you start in the app. **Settings → Sync** has a **New chat with** button for each AI. They're complete, not shortened.
- Codex chats in the ChatGPT app on your Mac.
- ChatGPT from your phone. In the ChatGPT app on your Mac, open **Settings → Connections → Control this Mac or PC**, press **Set up** and scan the code with your phone. What you start under **Codex** in the phone app then runs on your Mac, so it shows up here right away. The Mac has to be awake. See [OpenAI's guide](https://learn.chatgpt.com/docs/remote-connections).

The app doesn't read chatgpt.com's pages by itself. OpenAI's [terms](https://openai.com/policies/terms-of-use/) don't allow taking out data or replies automatically.

### Claude Duet

Duet sends its chats here itself, without a mailbox or another account. In Settings, Sync, Duet you copy a text and send it to Duet. After each reply, Duet then sends a short version to the small Claude Code session that this app keeps open. Duet shows a card before it does that: turn on **Always allow messages** there, or a card comes after every reply. It works in Duet's app, at [claude.ai/duet](https://claude.ai/duet) and on your phone. Each channel works on its own, so send the text in every channel you want here. Each one is a chat of its own in the app.

- The app takes each message without answering. If Duet tells you it got no reply, look at Settings, Sync, Duet: **Connected** there is what counts.
- Writing a note takes Duet a little of your Claude plan. Receiving it costs nothing.
- While your Mac is off, Claude [keeps the messages](https://code.claude.com/docs/en/cross-session-messaging) and delivers them once the app is open again.
- Duet writes the notes because you asked it to. It can forget one.
- The chats you already have are in [Claude's own data export](https://support.claude.com/en/articles/9450526-export-your-claude-data). The app can't read that part yet.

### Claude Code in the cloud

These chats run at claude.ai/code, not on your Mac. The app gets them from Claude Code on your Mac, which is signed in with your plan: the list that `claude --teleport` shows, and then the messages of each chat that has something new. Reading them doesn't use your plan. What you write in one is sent with `claude --cloud`, and the work goes on in the cloud.

- Claude Code only lists the 20 chats you used last. The app remembers every chat it has seen. An older one shows up once you use it again.
- Very long chats start at their last summary, because Claude Code hands over nothing from before it. The website has the rest.
- A chat you archive there is under Done here within a minute while you look at the app, and within 5 minutes otherwise. The app asks Claude Code what's archived, which doesn't use your plan either. Take the chat out of the archive, and it comes back. A chat you delete there goes to Done too, and its messages stay here.
- A chat in which Claude can use your computer opens only on a device Claude trusts. The app shows the command that makes your Mac one: `claude /login` in Terminal. Then the messages come in by themselves.

## Repositories and projects

**Chats** is arranged by repository. A chat belongs to the repository its folder is in, or the one it was started with in the cloud. Without a repository it belongs to its folder, or to its project at claude.ai, chatgpt.com or grok.com. The menu at the top arranges the chats by time or by app instead.

**Split screen** shows two chats next to each other, or a chat and a group, and you can write in both at the same time. Press the button with the two columns at the top of a chat (⌘\\), or drag a chat from the list to the left or right half. The blue frame marks the side you used last: the next chat you click in the list opens there. Drag the divider to change the widths. In a window narrower than 830 pixels you see one chat.

**Projects** fills itself with the same places. Open one to see its chats, its changes, pull requests, builds and deployments. To give one another name, or to link a folder, a repository or a Cloudflare site, press **Edit**. Removing a project only takes it out of this app, and **Add project** brings it back.

Projects you made in the AIs’ apps on this computer come in by themselves too: those in Codex, in Antigravity and in Claude’s Cowork. One with a single folder is that folder, under the name you gave it there. Every other one stands under its AI.

What the websites tell about projects differs, and none of them has a live list for other apps:

| | What its export says |
|---|---|
| Claude | The names, descriptions, instructions and file names of your projects, but usually not which chat belongs to which. You can choose the project at the end of a chat |
| ChatGPT | Which chats belong together, but not what the project is called. You can name it |
| Gemini | Nothing about notebooks |
| Grok | The names, descriptions and instructions of your projects, and which chats belong to them where the file says so. If it doesn't, you can choose the project at the end of a chat |

To find a chat's repository, the app reads Git's own files in its folder. macOS asks you before an app may look into Desktop, Documents, Downloads, iCloud Drive or another disk, so the app looks there only when you open that folder's project.

## Going on with a chat

Every chat has a message box. What happens when you write in it:

- **Claude Code, Codex, Antigravity and Grok Build:** the same chat goes on, in its own folder and on your plan. A Codex chat in the archive comes back out of it.
- **Chats from the websites and Claude Cowork:** other apps can't write into those. Your message starts a new chat in this app that knows what was said before, and the two link to each other. The AI can't open files there.

**Stop** ends a reply at once. If a reply fails, your message stays, and you can send it again. While a chat is being worked on in another window, the app waits with yours, so the two don't get in each other's way.

A blue dot in the list marks a reply you haven't read, and opening the chat takes it away. The number on the Chats tab, on the widget and on the app's icon in the Dock counts the same replies. Under your newest message it says **Delivered**, then **Read** once the AI has picked it up.

If your plan runs out, your message waits and is answered by itself once the limit has reset. A chat from Terminal that stopped at the limit gets a button for this, **Continue at the reset**. Both work like in the groups, described below.

### Files and pictures

Drop them anywhere on a chat, paste them, or press the paperclip. Every AI gets them, in chats, groups and quick questions. One file can have up to 100 MB.

### Seeing what an AI changed

Where an AI changed files, a button at the top of the chat shows them all, line by line: what came, what went, and in which file. It works for Claude Code, Codex, Antigravity and Grok Build. Files that were changed by a command aren't in it.

### A chat in short

Long chats and groups have a button that sums them up in a few points. Apple's own model on your Mac writes them, so nothing is sent anywhere and none of your plans is used. It needs macOS 26 or newer and Apple Intelligence.

### A chat in its own window

⇧⌘N, or a right click on a chat, opens it in a window of its own. The pin keeps that window above all others. When you open the app again, the windows are back where they were.

**⌘+** and **⌘−** make the words in chats and groups bigger or smaller, and ⌥⌘0 brings back the usual size.

### Finding things again

- **⌘K** goes to any chat, group, project, class, saved task or page. Type a few letters and press Return.
- **Labels** with a name and a color, **a new name**, and **a reminder** are in the menu at the top of a chat and in the right-click menu of the list. The buttons above the list show only the chats with one label. A chat with a reminder comes back to **Your turn** at that time, and you get a notification.
- **Star** an answer to keep it. **Starred answers** above the chat list shows all of them, with room for a note. Each is a copy, so it stays even if the chat goes away.
- **Settings → General → Tidy up** marks quiet chats as done after two weeks, a month or three months. It's off at first, and you can take it back.

### More from an answer

Move the pointer over an answer and press the three dots:

- **Quote** puts a part of it into your next message. With words selected, it takes those.
- **Second opinion** lets another AI check the answer. What it says stands in a group of its own, with a link under the answer.
- **Read aloud** and **Translate** use what's built into your Mac.
- **Save** makes a PDF or a text file. For a whole chat, the same is in the menu at the top.
- Tables have a button that copies them for a spreadsheet or saves them as CSV, and code can be saved as a file.

The menu at your own message can put it back into the box, to change it and send it again.

**Sources and files**, in the menu at the top of a chat, lists every link, paper and file that comes up in it. Papers with a DOI can be saved as BibTeX. For that the app asks doi.org for their details, and nothing else of your chat goes there.

### Flashcards

**Make flashcards** has an AI write cards from a chat or one answer. It uses your plan, like any other question. You can change the cards, then learn them: what you know comes back later each time, what you don't comes back soon. **Save for Anki** makes a text file that Anki can import.

### Snippets

Keep words you use often in **Settings → Snippets**, or from the menu at one of your messages. Type `/` and the name in any message box. Words in curly brackets, like `{topic}`, are blanks, and Tab goes to the next one.

### Handing a chat to another AI

The arrow at the top of a chat gives it to another AI, or to a group. The other one reads the whole chat and goes on in a new one, in the same folder. The first chat stays as it is. The AI with the most left on its plan is suggested, and if a plan runs out, the button is right there.

### Which model answers

Next to the send button it says which model answers next, and how much it thinks. Press it to change that, as in the AIs' own apps:

- **The models your plan has**, each with a line on what it's good for. The older ones are under **More models**. If a model has a limit of its own and it's used up, the menu says until when.
- **Effort** for Claude and Grok, **Thinking** for ChatGPT, **Thinking level** for Gemini. The one its maker recommends is marked **Default**. A higher level takes longer and uses more of your plan.

A change counts from the next reply and stays with the chat. If you switch the model in Terminal, the menu follows. The lists come from the AIs' own tools, so new models show up without an update of this app. The arrow keys, first letters, Return and Escape work as in every Mac menu.

Chats in Claude's cloud keep their model, because Claude Code can't change it from here. You can at claude.ai/code.

### What the AIs may do

At first they only edit files in the chat's folder. **Settings → AIs** changes that for all chats, and the menu below the message box for one chat.

| Choice | What it means |
|---|---|
| **Everything, without asking** | They change and delete files, run commands and use the web, anywhere on your Mac. You don't see a command before it runs. The one exception is built into Claude Code: it still asks before it deletes your whole home folder or the whole folder it works in |
| **Edit files and run commands** | Claude asks before most commands, right in the chat. ChatGPT's commands can only change the chat's folder and temporary files, and Gemini's run closed off from the rest of your Mac. Grok runs commands only in group chats, closed off as well |
| **Edit files** | They change files in the chat's folder. ChatGPT may also run commands there, without internet |
| **Only read** | They look at files in the chat's folder and change nothing |

## Group chats

Press **⌘N**, give each AI a role, and describe the work. They first write their own view at the same time. Then they read each other's replies and answer freely, with no fixed number of rounds, until nobody has anything to add. Then one of them writes the final answer. If one asks another by name, that one speaks next. **Get the final answer** ends the talk whenever you've heard enough, and the stop button stops everyone at once. Write in between at any time. `@Claude`, `@ChatGPT` or any other name asks only that one. **Models** next to the send button sets the model of each one, also in the middle of a discussion. The next group starts with the ones you picked last.

Every reply counts against your plans, so a long talk uses more of them.

**Side by side** asks all of them the same question. Nobody sees what the others wrote, the answers stand next to each other, and you go on with the one you like best.

Under an answer, **Save as file** and **Create issue** keep it, as a Markdown file or as an issue in one of your GitHub repositories. For issues, the GitHub token needs **Issues: Read and write**.

### Scheduled tasks

**Start → Later** in a new group, or with a single AI, starts the work at a time you choose: once, every day, or on certain days. The clock at the top of **Groups** lists them. Your Mac has to be on with the app open. If it's asleep at that time, the work starts when it wakes up, up to three hours later. After that it's marked as missed and you decide.

### The queue

Line up tasks in **Groups → Queue**, and the AIs work through them one after another in the hours you choose, for example from 11 pm to 7 am. Each task goes to the AI with the most left, or to the ones you pick. If a plan runs out, the queue goes on with the next AI that has something left, or waits for the reset. In the morning a notification says what's done. Your Mac has to be on with the app open. Plugged in, the app keeps it awake for the queue.

### Saved tasks

Keep a task with everything that belongs to it, and start it again with one click. **Save as a task** is in the menu of every group. Blanks like `{topic}` are filled in at the start, and another saved task can follow by itself and gets the answer of the first. A saved task can also look after a folder: whenever a new file lands there, it starts with that file.

### Keeping a share for yourself

**Settings → AIs → Keep for yourself** leaves a part of every limit alone, for example 30%. The queue, scheduled tasks and folder tasks then stop there, and what you write yourself always goes through.

### What they can open

It takes as many folders, GitHub repositories and things at Cloudflare as you like, up to 100. Pick them before you start, or later in the group's details.

- **Folders** on this Mac, also ones that aren't in **Projects** yet.
- **GitHub repositories.** If you already have one in a folder here, they use that folder. Otherwise the app keeps a copy in `~/.ai-command-center/repos` and brings it up to date. A copy that no group uses any more is removed, unless there's something in it that GitHub doesn't have.
- **Cloudflare** Workers, Pages sites, databases and buckets. They get a Worker's code and what Cloudflare says about each one: settings, last deployments, tables, file names. The values of variables and secrets stay out.

With **Everything, without asking**, the one that writes the final answer also does the work in all of these places, and you see which files changed. The same goes for one AI you ask by name. While several write, they only read. With any other choice, files change only when you press **Make these changes**, and only in those places. They push to GitHub or deploy only if you ask for it. At Cloudflare they can change only what your token allows, and the one this app asks for only reads.

### Skills and connectors

Each AI brings what you've set up in its own tool. Type `/` in a message to pick a skill, or let them use one when it fits.

| AI | What it can use here |
|---|---|
| Claude | The connectors of your claude.ai account, and the skills, plugins and connections of Claude Code |
| ChatGPT | The skills and plugins of Codex, with the apps they connect in your ChatGPT account |
| Gemini | The skills, plugins and connections of Antigravity. The ones in the Gemini app, like Google Calendar, work only there |
| Grok | The skills and connections of Grok Build. The connectors at grok.com work only there |

**Settings → Skills** lists all of them, says which need a sign-in first, and turns them off. In groups they need **Everything, without asking**, because nobody could ask you in between. In a chat you continue here, Claude can also use them with the other choices, and asks you before each connector. During a discussion the AIs are told to only look things up, and Claude gets no other tools of its connectors. Whoever carries the work out may send, change or delete something with them, but is told to do that only if you asked for it.

**+ Grok** and **+ Duet** add a seat, and show what's missing if one isn't connected yet.

**Claude Duet** only talks in groups. It can't look into the group's folder, so the final answer and the changes come from the others. The app reaches it through a small Claude Code session named "AI Command Center" that only passes messages on. To connect it, you ask Duet once to write to that session and turn on **Always allow messages** there.

If a plan runs out in the middle, the others carry on. When the limit resets, the group picks up where it stopped: missing replies first, then the rest of the discussion and the final answer. The note in the chat says when, with **Continue now** and **Don't continue**. This works as long as the app is open and your Mac is awake, and it catches up after sleep. **Settings → AIs** turns it off.

## The widget

The widget shows the session in progress, what is left of each plan, and how full your Mac's memory is.

- **In the app** it is the black capsule in the corner of every tab. In a wide window it also shows how fast your Mac is downloading.
- **Above your other apps** it is a tiny strip, 26 pixels wide, at the right edge of every display, on every Space. From top to bottom:
  - The icon of the AI that is working, in a white ring that fills as its steps get done. When nothing is running, you see how many new replies there are, or a check mark.
  - Claude, ChatGPT and Gemini, and Grok if you use it, each in a ring that gets shorter as you use the plan, with the percentage that's left beneath. A number on orange is running low. A number on red under faded letters means that nothing is left until the limit resets. It's the limit of a few hours, unless less than 15% of the week is left and that's what stops you first.
  - Memory, with a ring and the percentage in use.

Click it to see the details. Drag the strip anywhere: it settles at the edge when you let go near one, and each display remembers its place. **Settings → Widget** turns the strip off, hides chat titles, or hides memory and network.

## Classes and labs

The plus next to **Classes and labs** in **Projects** makes a page for a class or a lab. It collects its chats, groups, files, deadlines and notes. Pick a project or a folder, or name a few words from chat titles, and the app suggests what belongs there. Deadlines can come from your calendar.

## Files

**Projects → Files** lists what the AIs made, what they changed and what you added, with search and filters by AI, kind and class. A click shows a file in Finder. The app only remembers where the files are and doesn't copy them.

## Your week

**Usage → Your week** shows what you worked on: answers and tokens per project and per AI, and how full the limits got. Every earlier week is there too, and each can be saved as a text file or a PDF. **Settings → Notifications** sends it once a week if you like.

## On your iPhone

A small app for your iPhone shows the same chats and groups, live. You can read, answer, allow what an AI asks for, start something new, and see what's left on your plans. It talks to your Mac directly, encrypted, and only iPhones you add get in. The App Store needs a paid membership with Apple, so for now you put it on your iPhone yourself:

1. Install [Xcode](https://apps.apple.com/app/xcode/id497799835), open it, and sign in with your Apple Account under **Xcode → Settings → Accounts**. That's free.
2. [Download the code](https://github.com/shrlak/ai-command-center/archive/refs/heads/main.zip), open `mac/AI Command Center.xcodeproj`, and pick **AI Command Center for iPhone** at the top. Under **Signing & Capabilities**, choose your own name as the team. If Xcode says the identifier is taken, add a few letters to it.
3. Connect your iPhone with a cable, choose it at the top next to the name, and press **Run**. The iPhone asks you to turn on **Developer Mode** in **Settings → Privacy & Security**, and to trust yourself as the developer in **Settings → General → VPN & Device Management**.
4. On your Mac, turn on **Settings → iPhone → Let your iPhone in**, press **Add your iPhone**, and scan the code with the app.

With a free Apple Account the app runs for seven days. Then connect the cable and press **Run** again. Your chats are all still there.

At home, both have to be on the same Wi-Fi. Away from home it works with [Tailscale](https://tailscale.com), a free app, on both. Your Mac has to be awake.

## Quick question

**⌥⇧Space** opens a small field over any app. Ask one AI or the whole group, or let **Automatic** pick the AI with the most left on its plan. Read the answer there, and press **Open chat** for more. Esc or a click elsewhere puts it away. **Settings → General** changes the keys or turns them off.

The camera button adds a part of the screen to your question. For words in another app, select them, right-click and choose **Services → Ask AI Command Center**.

**With Siri, Spotlight and Shortcuts** you can ask an AI, start a group, hear what's left on your plans, or open a chat. Spotlight (⌘Space) also finds your chats and groups by title, project and last message. **Settings → General** turns that off.

## Notifications

Your Mac tells you when an AI has answered or needs your OK, when a limit is almost used up or has reset, when a scheduled task couldn't start, and when a build or release fails in one of your GitHub repositories. A click opens the right chat, and you can answer right in the notification, or allow what an AI asks for. **Settings → Notifications** has a switch for each, and **Send a test**. With **quiet times**, for example for classes, nothing comes in between, and afterwards one line says what you missed. The same goes for the events in your calendar, if you switch that on and pick the calendars. A daily summary comes at the time you choose, if you want one.

**Home → Since yesterday** shows the same at any time: what waits for you, what got done, what comes next.

## How long the limits last

If a limit won't last until its reset at the pace of the last hours, **Home**, **Usage** and the widget's card say about when it runs out, and which AI has the most left.

## GitHub and Cloudflare

Both are optional and need a token. Reading is enough for everything but creating issues. If the AIs should also change things at Cloudflare for you, the token needs the permissions for that. **Settings → GitHub** and **Settings → Cloudflare** say which permissions to choose. If you use GitHub's `gh` tool, GitHub is already connected.

## Your data

The app has no account, no ads and no tracking, and its maker sees nothing of what you do in it. **Help → Report a Problem** opens a page on GitHub with the versions of the app and of macOS and nothing else.

Everything is in `~/.ai-command-center` on your Mac: a database, and a settings file only your user can read. The app's server accepts connections from this Mac only. If you let your iPhone in, a second one takes encrypted connections from the iPhones you added, and from nobody else. Your messages to a chat or a group go to Anthropic, OpenAI, Google and xAI through their own tools. Each company only gets the chats and groups its AI takes part in. If they use a connector, that service gets what they look up or send there. Notes from website chats pass through the mailbox on your Cloudflare account, or for ChatGPT through the private Site on your ChatGPT account. Both delete a note once your Mac has it. Files you add to a message are copied to the `attachments` folder in there, and the AI you ask reads them from it.

**Settings → Backup** puts all of it into one file: chats, groups, labels, tasks, cards and settings, but no passwords or tokens. It can do that every day or every week, into a folder you choose, and keeps the newest five. The same page brings a backup back, also on a new Mac.

To uninstall, delete the app and that folder. If you set up website chats, first press **Turn off** in **Settings → Sync**, remove the connector from each AI, and delete the mailbox at Cloudflare. For ChatGPT, delete the Site and its plugin. The links are in the same place.

## For developers

```bash
npm install      # needs Node.js 22.15 or newer
npm test         # the part that syncs, reads limits and lets the AIs work
npm run check    # is every chat in the running app, with every message?
open "mac/AI Command Center.xcodeproj"   # the app itself, needs Xcode 26 or newer
node mac/check/all.mjs                   # uses the app Xcode built like a person would, with sample data
```

`npm run check -- --copy` starts this version on a copy of your data, compares every chat with what the AI tools have stored, and removes the copy again. That way you can try a new version before you publish it. Both print only numbers.

`mac/` is the app in Swift, `server/` the part that does the work, which the app starts through `bin/engine.mjs`, `connector/` the mailbox, once for Cloudflare and once as a ChatGPT Site, `demo/` the sample data and stand-in tools that the tests also use. `node tools/icons.mjs` redraws the icon.

## Logos

The app shows the first letters of each AI's name and plain symbols, not the companies' logos. Those belong to the companies, and most may only be passed on with permission. This app isn't made or endorsed by any of them.

For yourself you can use your own pictures. Put them as PNG files into `~/.ai-command-center/logos`, then quit and open the app:

- `claude-icon`, `openai`, `gemini`, `grok`, `duet`: the AIs in lists and chats
- `claude-spark`: Claude in the middle of a ring
- `claude-code`, `codex`, `antigravity`: the tools under **Settings → AIs**
- `github`, `git`, `cloudflare`, `cloudflare-workers`, `cloudflare-pages`, `cloudflare-d1`, `cloudflare-r2`: your projects

A second file that ends in `-dark`, like `openai-dark.png`, is for the dark look. What's missing keeps its letters. For the iPhone app, put the pictures of the AIs into `mac/Phone/Own` before you press **Run** in Xcode. Git leaves that folder out.
