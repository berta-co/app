# ChatGPT screenshots

Taken by hand, used by `walkthrough/scripts/chatgpt.yml`. Retake them only when ChatGPT's screens change.

## Taking them (regular Chrome)

1. Log in to ChatGPT: English, light theme. The sidebar is in the pictures, so use an account (or clear the chats)
   whose name and recent chats may be public.
2. F12, then Ctrl+Shift+M (device toolbar). Dimensions **Responsive**, **1280 x 960**; from that toolbar's ⋮ menu add
   "device pixel ratio" and "device type"; set DPR **2** and type **Desktop**. Reload the page.
3. Bring the screen into the state below, rest the mouse on an empty area (no hover highlight), click in the DevTools
   panel, Ctrl+Shift+P, "Capture screenshot" (not "full size"). It lands in Downloads; save it here under its name.

Every file is a PNG of exactly **2560 x 1920** (4:3).

| File | Screen |
|---|---|
| `plugins.png` | chatgpt.com/plugins, "Plugins" highlighted in the sidebar, nothing open |
| `add-menu.png` | the same page with the **Add** menu open, "Add custom MCP server" visible |
| `dialog.png` | the "Add custom MCP server" dialog filled in: name `berta`, server URL `https://berta.co/mcp`, OAuth, checkbox ticked, "Create as a plugin" visible |
| `continue.png` | after "Create as a plugin": the prompt with **Continue to berta** |
| `installed.png` | the Plugins page with berta under Installed |
| `send.png` | a new chat with `Hello @berta` typed and the berta suggestion showing, not sent |
| `reply.png` | that chat after sending, with ChatGPT's answer |
