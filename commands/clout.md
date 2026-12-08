---
description: Open the Clout settings app for your Discord card
allowed-tools: Bash(clout ui), Bash(clout status), Bash(npm install -g github:Rchudding/clout), Bash(clout setup)
---

Open the Clout settings app.

1. Run `clout ui`.
2. If the `clout` command isn't found, Clout isn't installed yet. Use the clout-setup skill to install it, then run `clout ui`.
3. Tell the user in one line that the app is open.

If the user asked for something specific in "$ARGUMENTS", help with that instead:
- A new style: write a JSON file in ~/.clout/styles/ shaped like {"name": "...", "vibe": "...", "lines": ["...", "..."]}. Each line is 2 to 128 characters. Write 8 to 12 lines in the vibe they describe, then tell them to pick it in the Style tab.
- Follower counts, buttons or their own Discord app: use the clout-setup skill.
