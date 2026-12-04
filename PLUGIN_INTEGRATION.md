# External plugin integration

The 65 JavaScript files supplied in `plugins.zip` are preserved under `plugins/` as `.mjs` modules. The original MR ASAD MD command handlers remain intact and take precedence when a command name already exists, so existing commands are not blindly overwritten.

At startup, `index.js` loads the imported ESM modules through the compatibility bridge. New aliases are exposed to the existing dot-command dispatcher using the plugin's `run({ sock, message, args, ... })` contract. Message listeners and group-participant listeners are also connected to the Baileys event stream. Imported group and owner commands are listed in their matching `.menu` sections; media/AI, downloader, utility/core/general, and tools commands are categorized in their corresponding menu sections.

A small JSON-backed compatibility database is provided at `database/index.js` for plugins that imported the source bot's database module. `handler.js` provides persistent autoread/always-online settings. `lib/plugin-loader.js` is a compatibility stub for the developer plugin's listing/reload dependency.

Safety/compatibility notes:
- Native MR ASAD MD commands take precedence over imported aliases with the same name. This avoids replacing working native implementations without proof that they are broken.
- `.exec` is deliberately disabled because it executes arbitrary shell commands on the hosting server.
- Owner-category and selected destructive/server-management commands are restricted to the configured bot owner.
- The original source ZIP included a Telegram bot token hardcoded in `plugins/tg.js`; it has been replaced with an environment-variable-only token lookup. Configure `TG_BOT_TOKEN` if that feature is needed.
- `ffprobe-static` was added to dependencies for the imported video plugin.
- Syntax checks were run on `index.js` and all imported `.mjs` files. A live WhatsApp session test and dependency installation were not possible in this offline merge environment.

## Imported source files

- `ajoin.mjs`
- `alinks.mjs`
- `alive.mjs`
- `alwaysonline.mjs`
- `antidelete.mjs`
- `antigm.mjs`
- `antigroupstatus.mjs`
- `antilink.mjs`
- `antimod.mjs`
- `antivv.mjs`
- `autoreact.mjs`
- `autoread.mjs`
- `bancheck.mjs`
- `botinfo.mjs`
- `bv.mjs`
- `callmusic.mjs`
- `define.mjs`
- `delete.mjs`
- `demoteall.mjs`
- `developer.mjs`
- `downloader.mjs`
- `fancy.mjs`
- `forward.mjs`
- `fvoice.mjs`
- `gbc.mjs`
- `gjids.mjs`
- `goodbye.mjs`
- `group.mjs`
- `groups.mjs`
- `gst.mjs`
- `herokumanager.mjs`
- `jid.mjs`
- `kickall.mjs`
- `leaveall.mjs`
- `media.mjs`
- `menu.mjs`
- `owner.mjs`
- `pair.mjs`
- `pay.mjs`
- `pdm.mjs`
- `ping.mjs`
- `play.mjs`
- `ppay.mjs`
- `prefix.mjs`
- `restart.mjs`
- `setcmd.mjs`
- `setname.mjs`
- `spam.mjs`
- `statusview.mjs`
- `sudo.mjs`
- `tag.mjs`
- `take.mjs`
- `tg.mjs`
- `tovoice.mjs`
- `translate.mjs`
- `tts.mjs`
- `url.mjs`
- `vars.mjs`
- `video.mjs`
- `vnto.mjs`
- `voice.mjs`
- `vv.mjs`
- `welcome.mjs`
- `whois.mjs`

Total imported JavaScript plugin modules: **64**. The source archive also contained an empty `temp/` directory, which contained no plugin file.
