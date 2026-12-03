# Full-stack calling assistant: production-readiness review

This is a three-tier calling CRM — a Node/Express backend, a React web admin, and a React Native mobile app for agents making live calls. The backend holds a Supabase-backed data model of campaigns → contacts → call attempts, with a contact queue that agents work through sequentially. The app is architecturally coherent and the ownership checks (user_id enforcement via JOIN filters) are applied consistently across routes.

**Watch for:** A race condition in attempt-number sequencing that will produce unique-constraint violations under concurrent saves; no timeout on the web API client that can wedge upload flows permanently; a token-in-URL pattern that exposes bearer JWTs in server logs and browser history; and a silent auth-key fallback that can misconfigure token verification in production.

**Verdict**: NEEDS_CHANGES

---

## High-level view

The contact-queue design — overdue follow-ups first, then pending by sort_order — is correct for the use case, but the attempt-number assignment is a read-then-write sequence with no locking. Two concurrent saves for the same contact (agent double-taps Save, or mobile and web log simultaneously) will both read the same `max(attempt_number)`, compute the same next value, and collide on the unique constraint `(contact_id, attempt_number)`. The user sees a 500; no retry is offered.

When contact insertion fails after a campaign row is created, the upload endpoint deletes the campaign and returns `contactErr.message` as a bare 500. The agent sees no indication that the cleanup succeeded or whether it's safe to retry, so they may either abandon a valid file or create duplicate campaigns by retrying manually.

The auth middleware accepts the JWT via a `?token=` query parameter specifically to support download links opened from the mobile app. The token survives in server access logs, referrer headers, and browser history. Download tokens should be short-lived signed URLs from Supabase Storage or a one-time token exchanged server-side, not full bearer tokens.

The web API client (`web/src/lib/api.ts`) has no timeout. The mobile client sets 15 seconds. On the web, a stalled upload or slow Supabase response will leave the UploadModal locked in the `importing` state with no escape — the close button is hidden during import and there is no timeout to restore it.

The `excelService` column-matching logic throws `Error('Could not find Name and Phone columns')` from inside `eachRow`, but the deeper problem is the row filter: a contact with an empty name and a valid phone, or a valid name and an empty phone, passes the `r.name || r.phone` guard and gets inserted. These appear in the agent queue with missing fields — a blank name renders as empty text, and an empty phone causes `CallingScreen` to dial `tel:` and silently fail.

The `pending-recalls` endpoint returns contacts filtered to `status IN ('pending', 'called')` with a non-null `follow_up_at`. This is correct, but it returns all future follow-ups, not just overdue ones — a contact scheduled for tomorrow appears in the recall widget today. The dashboard highlights past-due ones in orange via `isPast()`, which softens this, but the mobile dashboard has no such distinction.

The `SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY` fallback in `auth.ts` will silently use the service-role key if the anon key is not set. A service-role key passed to `supabase.auth.getUser()` does not validate user tokens the same way; this could cause authentication to fail in unexpected ways depending on Supabase version, or worse, to pass for tokens it shouldn't.

---

<details>
<summary>Issues (13)</summary>

1. **Attempt-number race condition** — `callAttempts.ts` `POST /contact/:contactId` reads `max(attempt_number)` then inserts with `+1`. Two concurrent requests read the same max and both insert with the same number, hitting the `UNIQUE(contact_id, attempt_number)` constraint and returning a 500. Use `SELECT COUNT(*) + 1` inside a serialized transaction, or let the DB assign the number via a trigger/sequence.

2. **Token exposed in URL for download** — `auth.ts` accepts `?token=` query param; `CampaignScreen.tsx` `handleDownload` appends the full bearer token to the download URL passed to `Linking.openURL`. Bearer tokens in URLs appear in server logs, referrer headers, and browser/app history. Replace with Supabase Storage signed URLs or a short-lived one-time server token.

3. **Web API client has no timeout** — `web/src/lib/api.ts` creates the Axios instance with no `timeout` option. A stalled upload locks `UploadModal` in `importing` state permanently; the close button is hidden during that phase with no recovery path.

4. **Upload rollback error message** — `campaigns.ts` `POST /upload`: on contact-insert failure the code deletes the campaign and returns a bare 500 with `contactErr.message`. The agent sees no indication whether the cleanup succeeded and whether it's safe to retry, risking duplicate campaigns on manual retry. Return a structured error that confirms the rollback.

5. **Empty name or phone passes file validation** — `excelService.ts` filters rows with `r.name || r.phone`, so a row with a blank name but valid phone, or a valid name but blank phone, is inserted. These contacts surface in the calling queue with missing fields and cannot be acted on. The filter should require both fields: `r.name && r.phone`.

6. **Contact status stuck on `called` for `completed` outcome without follow-up** — `callAttempts.ts` lines 55–59: `newStatus` is set to `'called'` for both the `follow_up_at` branch and the else branch. The `completed` outcome only sets `'completed'` explicitly; every other outcome, including `callback` and `wrong_number`, results in `'called'`. An agent logging `wrong_number` will have that contact reappear in the queue as `called` with a follow-up, which is misleading. `wrong_number` should map to a terminal or at least distinct status.

7. **`SUPABASE_ANON_KEY || SERVICE_ROLE_KEY` fallback in auth middleware** — `auth.ts` line 4: if `SUPABASE_ANON_KEY` is unset, the service-role key is used to construct the user-scoped client. The service-role key bypasses RLS and may interact differently with `auth.getUser()`. A missing anon key should be a startup error, not a silent fallback.

8. **Pending-recalls widget shows future follow-ups, not just overdue ones** — `callAttempts.ts` `GET /pending-recalls` returns all contacts with a non-null `follow_up_at` and status `pending` or `called`. Tomorrow's scheduled callbacks appear in the recall widget today. The endpoint should add `.lte('follow_up_at', new Date().toISOString())` or the clients should filter, consistently. The mobile dashboard (`DashboardScreen.tsx`) shows no visual distinction between overdue and upcoming.

9. **Mobile download token readable in transit** — `CampaignScreen.tsx` `handleDownload` constructs the URL as a string with `?token=…` and passes it to `Linking.openURL`. On Android this URL may pass through intent systems; on iOS it opens in Safari, where it lands in browser history. Same root cause as issue 2 but distinct surface.

10. **No validation on `duration_seconds` or `follow_up_at` input** — `callAttempts.ts` `POST /contact/:contactId`: `duration_seconds` is passed directly from `req.body` as `body.duration_seconds || null`; `follow_up_at` is passed as `body.follow_up_at || null`. Neither is validated. A negative duration or a malformed ISO string will be inserted into the DB and may cause rendering errors when displayed with `date-fns`.

11. **Custom recall date input is a raw text field on mobile** — `CallingScreen.tsx` custom date modal: the user types a string in `YYYY-MM-DDTHH:MM` format into a plain `TextInput`. There is no format enforcement or error shown if the string is invalid. `new Date(recallDate).toISOString()` will produce `Invalid Date` and that string will be stored and later passed to `formatDistanceToNow`, which throws or returns `NaN ago`.

12. **`excelService` header-match throws inside `eachRow` callback** — `excelService.ts` `parseExcel`: the `nameIdx === -1 || phoneIdx === -1` guard runs on every data row but evaluates the same headers each time. If the header row is missing entirely (i.e., the file has no row 1), `headers` is empty and the guard throws on row 1 with an ExcelJS callback stack rather than a clean HTTP 400. The check should run once after row 1 is processed, before iterating data rows.

13. **`signUp` on mobile does not auto-sign-in** — `LoginScreen.tsx` `handleSubmit`: after `signUp` succeeds, the code shows an alert and sets `mode` to `'login'`, requiring the user to sign in again manually. Supabase's default configuration returns a session on sign-up (if email confirmation is disabled), so the user is already signed in but then told to sign in again. If email confirmation is enabled, this is correct behavior, but the alert text ("You can now sign in") is misleading if the user then has to confirm their email first.

</details>

---

<details>
<summary>Details</summary>

## Attempt-number race condition in concurrent call logging

`callAttempts.ts` `POST /contact/:contactId` determines the next attempt number with:

```ts
const { data: existing } = await supabaseAdmin
  .from('call_attempts')
  .select('attempt_number')
  .eq('contact_id', req.params.contactId)
  .order('attempt_number', { ascending: false })
  .limit(1)
  .single();

const nextAttemptNumber = existing ? existing.attempt_number + 1 : 1;
```

This is a read-then-write without any row-level lock. Two requests that arrive within the same few milliseconds — an agent double-tapping Save, or the web and mobile apps both logging a call for the same contact — will both read the same `existing.attempt_number`, both compute `N+1`, and both attempt to insert with `attempt_number = N+1`. The second insert hits the `UNIQUE(contact_id, attempt_number)` constraint and returns a 500. The agent gets a generic error, the call log is lost, and they have no indication whether to retry. The fix is to let the database assign the number: use a `DEFAULT nextval(sequence)` column, a `BEFORE INSERT` trigger that counts existing rows, or at minimum a `SELECT ... FOR UPDATE` on the contact row to serialize the operation.

## Token exposure via download URL

`auth.ts` lines 14–17 accept a bearer token from `req.query.token`. This exists specifically to support `Linking.openURL` on mobile, which cannot attach custom headers. `CampaignScreen.tsx` `handleDownload` constructs:

```ts
const url = `${baseUrl}/api/campaigns/${campaignId}/download?token=${token ?? ''}`;
await Linking.openURL(url);
```

The full Supabase JWT is now in the URL string. On the server it appears in access logs (`GET /api/campaigns/…/download?token=eyJ…`). On iOS, opening a URL via `Linking` can pass through Safari, writing it to browser history. Any HTTP proxy or CDN between the app and server will log it in the request line. The same URL is used in the web's `downloadCampaign` function in `DashboardPage.tsx`, which constructs a blob URL client-side and never touches the query param — so the web path is safe, but the mobile path is not. The correct fix is to generate a Supabase Storage signed URL server-side (short-lived, single-use) and return that to the client, or to issue a one-time download token via a separate authenticated endpoint.

## Web API has no timeout; UploadModal has no escape hatch

`web/src/lib/api.ts`:
```ts
const api = axios.create({ baseURL: API_URL });
```

No `timeout` is set. The mobile API client sets `timeout: 15000`. When the upload endpoint stalls — network hiccup, Supabase latency, large file — the `UploadModal` transitions to `step === 'importing'` and renders a spinner. The footer buttons are hidden in this state (`{step !== 'importing' && ...}`), and there is no timeout that resets the step. The modal is permanently stuck until the page is refreshed, losing any unsaved state. Adding `timeout: 30000` to the Axios instance and catching `ECONNABORTED` to restore the step to `'preview'` with an error message would close this.

## Partial-row validation in file parser

`excelService.ts` lines 65–66 and 93–94:
```ts
return rows.filter((r) => r.name || r.phone);
```

The `||` means a row is kept if either field is populated. A contact with `name: ""` and `phone: "+91 98765"` passes, as does one with `name: "Priya"` and `phone: ""`. Both get inserted into the contacts table. The agent sees a contact card with a blank name (displayed as empty text, visually broken) or cannot initiate a call because `phone_number` is empty — `CallingScreen.tsx` `handleCall` will produce `tel:` and `Linking.openURL` will silently fail or show an error on some devices. Change to `r.name && r.phone` and add row-level error reporting so the preview modal can flag bad rows rather than silently dropping or accepting them.

## Contact status mapping gaps

`callAttempts.ts` lines 53–57:
```ts
const newStatus =
  body.outcome === 'completed' ? 'completed' :
  body.follow_up_at ? 'called' :
  'called';
```

Every outcome except `completed` maps to `'called'`, including `wrong_number` and `callback`. A `wrong_number` contact should likely be `completed` or a distinct terminal state — it will reappear in the queue as a `called` contact that the agent has to skip manually. The `connected` outcome (call answered, conversation happened, but not marked complete) also becomes `called`, which is arguably correct, but the `callback` outcome with no `follow_up_at` date becoming `called` with no follow-up timestamp means the pending-recalls query will never surface it. Consider mapping `wrong_number` to `completed`, and requiring `follow_up_at` when the outcome is `callback`.

## Auth middleware anon-key fallback

`auth.ts` line 4:
```ts
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY!;
```

If `SUPABASE_ANON_KEY` is absent (misconfigured deploy, copy-paste error), `supabaseAnonKey` silently becomes the service-role key. The user-scoped client is then constructed with the service-role key instead of the anon key. Supabase's `auth.getUser()` behavior with a service-role key is not the same as with the anon key — in some configurations it may succeed for any token, failing to enforce JWT signature validation properly. This should be a hard startup error: `if (!supabaseAnonKey) throw new Error('SUPABASE_ANON_KEY is required')`.

## Custom recall date text input on mobile

`CallingScreen.tsx` custom date modal uses a plain `TextInput` with placeholder `YYYY-MM-DDTHH:MM`. When `handleSave` runs:

```ts
follow_up_at: scheduleRecall && recallDate ? new Date(recallDate).toISOString() : undefined,
```

`new Date('not-a-date').toISOString()` throws a `RangeError` synchronously, before the API call. The `catch` block receives a `RangeError` instead of an Axios error, so the user sees "Failed to save" for a formatting mistake they made — with no hint that the date string is the problem. Use a date picker library or validate the string with `!isNaN(new Date(recallDate).getTime())` before constructing the payload.

## Missing validation on numeric and date fields

`callAttempts.ts` `POST /contact/:contactId` passes `body.duration_seconds` and `body.follow_up_at` directly to the insert without any type or range check. A client sending `duration_seconds: -1` or `duration_seconds: "abc"` will cause those values to be stored. The duration display in `CampaignPage.tsx` does `Math.floor(att.duration_seconds / 60)` without a null check beyond what TypeScript infers, and a negative or non-numeric value there produces `-0m -1s` or `NaN`. Add `typeof body.duration_seconds === 'number' && body.duration_seconds >= 0` guards and validate `follow_up_at` as a parseable ISO date before inserting.

## Pending-recalls scope

`callAttempts.ts` `GET /pending-recalls` returns all contacts with a non-null `follow_up_at` and status in `['pending', 'called']`, regardless of when the follow-up is due. The dashboard sorts them by `follow_up_at` ascending and the web UI uses `isPast()` to highlight overdue ones in orange, but the total count badge includes future ones. An agent who sets follow-ups for the entire next week will see a persistent non-zero recall badge that doesn't represent anything actionable today. The endpoint should either filter to `lte('follow_up_at', now())` or the response should include a separate `overdue_count` so the UI badge reflects what actually needs attention.

## Sign-up flow on mobile

`LoginScreen.tsx` `handleSubmit`: after `signUp` resolves without error, the code alerts "You can now sign in with your credentials" and flips to login mode. If email confirmation is disabled in the Supabase project, Supabase's `signUp` has already established a session, so the `AuthContext` will update `user` immediately and the navigation guard in `Navigation/index.tsx` will redirect to Dashboard — but the user is still looking at the alert telling them to sign in. If email confirmation is enabled, the alert text is wrong (they can't sign in until they confirm). Neither case is handled correctly.

</details>

---

<details>
<summary>File map</summary>

| File | What was reviewed |
|------|-------------------|
| `backend/src/routes/callAttempts.ts` | Attempt-number sequencing, status mapping, pending-recalls scope, field validation |
| `backend/src/routes/campaigns.ts` | Upload rollback path, preview/upload race, download auth |
| `backend/src/routes/contacts.ts` | Ownership checks, next-contact queue logic |
| `backend/src/routes/whatsapp.ts` | Inline WhatsApp link endpoint validation |
| `backend/src/middleware/auth.ts` | Anon-key fallback, token-in-URL acceptance |
| `backend/src/services/excelService.ts` | Row validation, header detection, partial-row filtering |
| `backend/src/services/whatsappService.ts` | Phone normalisation, URL construction |
| `backend/src/lib/supabase.ts` | Service-role client configuration |
| `backend/src/index.ts` | CORS config, error handler |
| `backend/supabase/schema.sql` | Unique constraint on `(contact_id, attempt_number)`, RLS policies |
| `web/src/lib/api.ts` | Missing timeout |
| `web/src/contexts/AuthContext.tsx` | Session initialisation |
| `web/src/components/UploadModal.tsx` | Import step escape hatch, error display |
| `web/src/components/CallAttemptModal.tsx` | Outcome selection, recall date input |
| `web/src/pages/DashboardPage.tsx` | Realtime subscription, recall widget |
| `web/src/pages/CampaignPage.tsx` | Inline remarks editor, status actions, download |
| `mobile/src/lib/api.ts` | Timeout, token attachment |
| `mobile/src/contexts/AuthContext.tsx` | Session persistence, sign-out |
| `mobile/src/screens/LoginScreen.tsx` | Sign-up flow, mode switching |
| `mobile/src/screens/DashboardScreen.tsx` | Recall display, no overdue distinction |
| `mobile/src/screens/CampaignScreen.tsx` | Download with token-in-URL |
| `mobile/src/screens/CallingScreen.tsx` | Custom date input, WhatsApp modal, save error handling |
| `mobile/src/navigation/index.tsx` | Auth guard |

Full source: `/Users/pradyumansharma/Documents/test2`

</details>
