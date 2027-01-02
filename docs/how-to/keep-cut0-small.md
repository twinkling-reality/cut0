# Keep your Mac from filling up

Settings, This Mac, "Storage" says how much is free on your Mac, what each film takes, and what cut0 takes itself. When the disk would be
full within a day at the pace of the last day, the top line says so, and every agent is told before it makes more.

## What a film takes

Most of it is working files: what agents made on the way, such as a shot made ten times or a scene picture by picture. Your footage and the
movies of your cuts are not among them. cut0 never deletes any of it, because it does not know what is still needed. Ask the chat that leads
the film. It sees the largest folders, and since when nothing new came into them, with [`cut0 kit room`](../reference/cli.md#kit-room).

"Time Machine: Not set up" means that this Mac copies nothing to another disk by itself.

## What cut0 takes

| What | What it is | What keeps it small |
| --- | --- | --- |
| Playback copies | Small films of the clips a browser cannot play as they are, such as HDR and HEVC from a phone, and a smaller one of each clip for looking at stills, about 9 MB a minute | One that was not used for 30 days goes by itself |
| Backups | [The nights and those made by hand](back-up-and-restore.md) | Each is packed to about a sixth, seven nights are kept, one made by hand for 30 days |
| Models | What finds faces, looks and words on this Mac | Nothing: `cut0 doctor` names each and what it is for |
| Record of your films | Every decision and measurement | Nothing: it is what the backups are of |
| Older records | A database that `cut0 restore` moved aside, or one somebody copied there | Nothing: delete it once you are sure you do not need it |

## Free space now

Press the button on that row. It puts away every playback copy you did not play today. Your footage, your films
and everything you decided stay as they are.

## When a playback copy is wanted again

Open the clip. cut0 makes the copy again from your own file, a few seconds for a short clip, and the player waits
for it. A preview, a still or an analysis that needs it does the same.

A copy stays however long it was not played when something in its clip is
[held back](../reference/owner-actions.md), or when cut0 cannot see the clip's own file, for example because its
disk is not connected.
