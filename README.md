# DeepSeek share import

Imports one public DeepSeek chat share link (`https://chat.deepseek.com/share/<id>`) as a stored
session inside a DSH workspace, so the conversation shows up in the left sidebar next to your own
sessions instead of only in a browser tab.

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
