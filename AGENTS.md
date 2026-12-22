<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->
- The site content lives as a self-contained HTML file in public/site.html, shown full-screen by the / route; edit that file to change content.
- Shared site data is one JSON document in public.site_state (id=1), read/written only by /api/site (src/routes/api/site.ts) with the service client; why: the static app was built around a single DB object.
- Saves send only what changed (NTS diff vs. last server snapshot); src/lib/site.server.ts applyDiff checks each change against the caller's role and admin permissions (PERMS) and rejects the whole save if any part is not allowed; why: the client is untrusted.
- Writes go through mutate() (updated_at check + retry) so concurrent saves never clash.
- The audit log is server-written and returned only to the super account.
- public/site.html talks to the server only through the window.NTS bridge script; keep new persistence going through NTS.save/NTS.post.
- Keep shared spacing and content-width settings in the final CSS layout tokens in public/site.html, with OC detail overrides scoped to #pg-wall; why: compact layouts should stay consistent without changing map or permission behavior.
- Card corner sizes come from the --r-panel / --r-card / --r-ctl tokens in the final CSS block of public/site.html; why: one radius scale keeps every tab visually consistent.
- Video, audio and photos used by public/site.html are plain files in public/media/ referenced as /media/<name>, never inlined as base64 and never Lovable CDN (/__l5e/) URLs; why: inline media stalled first load, and CDN URLs break when the site is deployed to Vercel.
- Pictures uploaded on the site are stored as files in the private `site-images` bucket and served by /api/img/$name; /api/site swaps embedded data-URI pictures for those links before saving (src/lib/site-images.server.ts); why: pictures inside the shared JSON made every load and poll download all of them.
- public/site.html reaches the server through NT_API (empty on Lovable hosts, the published Lovable URL elsewhere) and NT_IN/NT_OUT rewrite /api/img links; /api/site and /api/img send CORS headers with no credentials; why: the copy on Vercel has no backend key, so it uses the Lovable-published API.
- Subject-teacher OCs use classId 'NS' with slot 'gv:<subject>|<username>' (plus a mon field); lab() derives the label from the slot; why: unlimited teachers per subject while the server's one-OC-per-slot clash check stays unchanged.
- The page backdrop in public/site.html is one fixed body:before layer; never put `background-attachment: fixed`, large `filter: blur()` or scroll-time `backdrop-filter` on always-visible elements; why: they are repainted on every scroll frame and made phones stutter.
- An OC's script (`bio`, "Kịch bản") is owner-editable only until approval; afterwards applyDiff rejects it except for content admins; why: admins signed off that version.
- Quests live in `nv` and change only through the `quest` action of /api/site (applyQuest), never through NTS.save diffs; why: claiming a slot must be atomic and server-checked.
- Below 1025px the menu in public/site.html is collapsed behind the #mt button (`.sin.open` shows it as a grid); why: 13 tabs no longer fit a scroll row.

- Login uses a native form and password autocomplete hints; store only the optional remembered username, never a password, and reuse the existing server session for automatic sign-in; why: browser password managers and server expiry keep credentials out of page storage.
- Class display order is the array order of `classes`; admins move a class by setting `ord` on every class and applyDiff re-sorts the array once per save; why: saves are per-id diffs and cannot carry array order.
- An OC has two texts: `intro` ("Giới thiệu", always editable by its owner) and `bio` ("Kịch bản", locked after approval); the scroll-reveal observer (`io`) must keep threshold 0 with a bottom rootMargin; why: tall sections never reached a ratio threshold on phones and stayed blank.
- Deleting an account (players: `nguoi` permission, admins: super only) cascades on the server in applyDiff: its OCs go with it, and tidy() clears class offices and unfinished quest claims of any OC that is gone or no longer approved; why: the caller must not need the OC/class permissions for the clean-up, and stale references must never survive.
- The OC wall tints its outer frame and both cards from the OC's `theme` via `--wac` on `#pg-wall section.wtint`; `imgTone()` sets `theme` from the cover (or avatar when no cover) on upload and the picker can override it; why: one stored colour keeps auto-sync and manual edits from conflicting.
- Custom staff roles are append-only entries in `staffRoles`, merged by ID on the server for any authenticated admin; expand them into stable `ns:<id>:<position>` slots alongside NSS, because concurrent additions must not erase roles or invalidate existing OCs.
- Temple draws go only through the `luck` action of /api/site (applyLuck): the server rolls, changes `pts`, stamps the OC's `cm` and appends the `cm` log, never via NTS.save; why: fee, odds and wait must be unforgeable.
- sanitize() in src/lib/site.server.ts decides what each viewer's browser receives: non-admins get only their own account row, no login names (`owner`, `by`, quest `tk.u`), no contact links or review notes on other people's OCs, a slot-only stub for pending OCs and no rejected ones; anything the page needs about other accounts (e.g. notifying reviewers of a new OC) is done on the server; why: everything sent to the page is readable in the browser.
