# DeepSeek share import

Imports one public DeepSeek chat share link (`https://chat.deepseek.com/share/<id>`) as a stored
session inside a DSH workspace, so the conversation shows up in the left sidebar next to your own
sessions instead of only in a browser tab.
<img width="1919" height="1232" alt="ScreenShot_2026-12-04_163051_260" src="https://github.com/user-attachments/assets/bff1c58f-2e59-4e5d-8663-5a714d723a81" />
<img width="1919" height="1232" alt="ScreenShot_2026-12-04_163148_685" src="https://github.com/user-attachments/assets/3794dd11-4862-4625-b76e-2d5e3cd0f30a" />

## Use it

- Sidebar foot: click **Import DeepSeek share** beside Settings, paste the link, choose the target
  workspace, and confirm. On success the dialog names the imported session and its workspace.
- Agent: the `import_deepseek_share` tool takes `url` and an optional `workspaceId`.

Both call the same Host operation. The Host fetches
`https://chat.deepseek.com/api/v0/share/content?share_id=<id>`, converts the questions and replies
into a session log (reasoning and answer text included), stores the session, and attaches it to the
chosen workspace.

## Limits

- Only public share links work; a deleted or private share answers with no conversation.
- Web search results and file attachments of the original conversation are not imported; the answer
  text and reasoning are.
- Importing the same link twice creates two sessions.
- If the sidebar list does not show the new session immediately, reload the page.
