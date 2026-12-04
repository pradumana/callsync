# Security & Edge Case Review

## ✅ Already Secure & Well-Handled

### Authentication & Authorization
1. **JWT Verification**: ✅ Properly validates tokens using Supabase anon key
2. **User Isolation**: ✅ All queries filter by `user_id` from JWT
3. **Token Refresh**: ✅ Web auto-refreshes when token expires <60s
4. **Query Token Support**: ✅ Mobile downloads work via `?token=` query param (safe for HTTPS)
5. **Hard Fail on Missing Keys**: ✅ Server refuses to start without `SUPABASE_URL` or `ANON_KEY`

### Rate Limiting
1. **General API**: ✅ 200 req/min per IP
2. **Upload Endpoints**: ✅ 20 req/5min (prevents file upload abuse)
3. **Standard Headers**: ✅ `X-RateLimit-*` headers included

### Input Validation
1. **Call Attempts**: ✅ Validates outcome enum, duration range (0-86400s), remarks length (5000 chars)
2. **Campaign Name**: ✅ Max 120 chars, trimmed, required
3. **Contact Remarks**: ✅ Max 5000 chars (truncated during import)
4. **Phone Numbers**: ✅ Normalized (digits only) in WhatsApp service
5. **ISO Dates**: ✅ Validates format before accepting `follow_up_at`

### File Uploads
1. **Size Limits**: ✅ 20MB max per file (multer)
2. **Body Limits**: ✅ 1MB for JSON/form bodies
3. **Chunked Inserts**: ✅ Contacts inserted in 500-row batches (prevents timeout/memory issues)
4. **Rollback on Failure**: ✅ Campaign deleted if contact import fails

### CORS
1. **Origin Whitelist**: ✅ localhost, Vercel, Expo patterns
2. **No Wildcard**: ✅ Rejects unknown origins silently
3. **Credentials Allowed**: ✅ For cookie/auth scenarios

### Error Handling
1. **No Stack Traces**: ✅ Generic "Internal server error" sent to clients
2. **Logged Server-Side**: ✅ Full errors logged via `console.error()`

### Concurrency
1. **Claim System**: ✅ `in_progress` status prevents double-assignment
2. **Stale Lock Recovery**: ✅ 15-min TTL, auto-releases abandoned contacts
3. **Attempt Number Collisions**: ✅ Retries on unique constraint violation (up to 4 attempts)

---

## ⚠️ Edge Cases & Potential Issues

### 1. CSV Export: Large Datasets (Performance)
**Issue**: Campaign with 10,000+ contacts could cause:
- Large memory usage building CSV string
- Slow response time (no streaming)
- Timeout on mobile (15s) or web (30s)

**Risk Level**: 🟡 Medium

**Current Behavior**: Loads all contacts + attempts into memory, builds full CSV, sends

**Recommendation**:
```typescript
// Add streaming support for large exports
router.get('/:id/download/csv', requireAuth, async (req, res) => {
  // ... ownership check ...
  
  // Stream contacts in chunks instead of loading all at once
  const CHUNK_SIZE = 1000;
  let offset = 0;
  
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  
  // Write headers first
  res.write('Name,Phone,Original Remarks,...\r\n');
  
  while (true) {
    const { data: chunk } = await supabase
      .from('contacts')
      .select('...')
      .eq('campaign_id', id)
      .range(offset, offset + CHUNK_SIZE - 1);
    
    if (!chunk || chunk.length === 0) break;
    
    for (const contact of chunk) {
      res.write(buildContactCSVRow(contact) + '\r\n');
    }
    
    offset += CHUNK_SIZE;
    if (chunk.length < CHUNK_SIZE) break;
  }
  
  res.end();
});
```

**Workaround for Now**: Excel and CSV exports will work fine for campaigns <5,000 contacts. Add a note in the UI: "Export may be slow for campaigns with >5,000 contacts."

---

### 2. Phone Number Normalization (WhatsApp)
**Issue**: `normalisePhone()` strips ALL non-digits, including the leading `+`

**Risk Level**: 🟢 Low (wa.me handles this)

**Current Behavior**:
```typescript
// Input: "+91 98765 43210"
// Output: "919876543210"
// URL: https://wa.me/919876543210?text=...
```

**Edge Case**: Numbers without country code (e.g., "9876543210")
- WhatsApp may interpret as local number instead of international
- User should ensure uploads include country codes

**Recommendation**: Add validation during upload:
```typescript
// In parseContactFile, warn if phone is too short
if (cleanPhone.length < 10) {
  console.warn(`Phone number may be missing country code: ${row.phone}`);
}
```

---

### 3. CSV Escaping: Newlines in Remarks
**Issue**: Remarks can contain `\n` characters. CSV spec requires these to be:
1. Quoted: `"Line 1\nLine 2"`
2. Actual newlines (not escaped as `\n`)

**Risk Level**: 🟢 Low (current implementation correct)

**Current Implementation**:
```typescript
if (s.includes(',') || s.includes('"') || s.includes('\n')) {
  return `"${s.replace(/"/g, '""')}"`;
}
```

✅ **Correct**: Checks for `\n`, quotes the field, escapes inner quotes

**Test Case**:
```
Name: John
Remarks: "Called back,\nsaid he'll visit"
CSV: John,+91..,"Called back,\nsaid he'll visit"
```

Google Sheets will interpret this correctly as a multi-line cell.

---

### 4. Race Condition: Skipped Contacts Re-queued
**Issue**: When agent A skips a contact, it's moved to end of queue (`sort_order = max + 1`). If agent B is on the same campaign, agent B might get the same contact immediately if they're ahead in the queue.

**Risk Level**: 🟡 Medium

**Current Behavior**:
```typescript
// Agent A skips contact #5
// sort_order changes: 5 → 1001 (end of queue)
// Agent B on attempt #6 won't see it yet ✅

// But if campaign only has 10 contacts and agent B already called 1-9,
// they'll get #1001 next ⚠️
```

**Recommendation**: Add a "skip cooldown" — skipped contacts shouldn't resurface for the SAME agent for at least 30 minutes:

```typescript
// In contacts table, add:
// - skipped_by: string | null
// - skipped_at: timestamp | null

// In /next endpoint:
const skipCooldown = new Date(Date.now() - 30 * 60 * 1000).toISOString();

const skippedRes = await supabase
  .from('contacts')
  .select(CONTACT_SELECT)
  .eq('campaign_id', campaignId)
  .eq('status', 'skipped')
  .or(`skipped_by.is.null,skipped_by.neq.${req.userId},skipped_at.lt.${skipCooldown}`)
  .order('sort_order', { ascending: true })
  .limit(5);
```

**Migration Required**: Yes (add `skipped_by` and `skipped_at` columns)

**Workaround for Now**: Document that skipped contacts may resurface quickly in small campaigns.

---

### 5. Attempt Number Gaps After Concurrent Failures
**Issue**: Two agents save attempt for same contact simultaneously:
- Both read max attempt_number = 2
- Agent A saves attempt #3 successfully
- Agent B retries, reads max = 3, saves attempt #4
- **Result**: Attempt #4 exists but no attempt #3 from Agent B's perspective

**Risk Level**: 🟢 Low (cosmetic only)

**Current Behavior**: Retry logic ensures eventual consistency. The gap is harmless because:
- Attempt numbers are for ordering, not identity
- UI sorts by attempt_number, so display is correct
- No data loss occurs

**Edge Case**: If 4 concurrent saves all collide, the 5th retry fails
- Probability: Extremely low (requires 4 agents clicking "Save" within ~100ms on same contact)
- Impact: User sees "Failed to save call attempt" and retries manually

**Recommendation**: Acceptable as-is. For high-concurrency scenarios (call centers with 50+ agents), consider:
```typescript
// Use a DB sequence instead of MAX(attempt_number)
CREATE SEQUENCE contact_attempt_seq;

// Insert with:
attempt_number: nextval('contact_attempt_seq')
```

---

### 6. Mobile: Download Link Opens in Browser (iOS Issue)
**Issue**: On iOS, `Linking.openURL('https://api.example.com/download?token=...')` may:
- Open Safari instead of downloading
- Show raw Excel file in browser (bad UX)

**Risk Level**: 🟡 Medium (iOS only)

**Current Behavior**:
```typescript
const url = `${baseUrl}/api/campaigns/${campaignId}/download?token=${token}`;
await Linking.openURL(url);
```

**iOS Behavior**:
- If Content-Disposition header is set → Download should work ✅
- Some iOS versions ignore the header and render in Safari ⚠️

**Recommendation**: For better UX, use `expo-file-system` to download and open:
```typescript
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

const downloadFile = async () => {
  const uri = FileSystem.documentDirectory + `${campaignName}_export.xlsx`;
  const { uri: downloadUri } = await FileSystem.downloadAsync(url, uri);
  await Sharing.shareAsync(downloadUri);
};
```

**Dependencies**: `expo-file-system`, `expo-sharing`

**Workaround for Now**: Document that iOS users should use the web app for downloads if mobile download doesn't work.

---

### 7. Web: Export Dropdown Doesn't Close on Scroll
**Issue**: If dropdown is open and user scrolls, the dropdown stays anchored to the button, which may scroll off-screen → dropdown appears floating

**Risk Level**: 🟢 Low (cosmetic)

**Current Implementation**:
```tsx
{showExportMenu && (
  <>
    <div className="fixed inset-0 z-10" onClick={() => setShowExportMenu(false)} />
    <div className="absolute right-0 mt-1 ...">...</div>
  </>
)}
```

✅ **Correct**: Click-outside overlay closes menu on click
⚠️ **Missing**: Doesn't close on scroll

**Recommendation**:
```tsx
useEffect(() => {
  const handleScroll = () => setShowExportMenu(false);
  if (showExportMenu) {
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }
}, [showExportMenu]);
```

---

### 8. Backend: No Timeout on Supabase Queries
**Issue**: If Supabase is slow or unreachable, queries hang indefinitely → request never times out → mobile app waits forever

**Risk Level**: 🟡 Medium

**Current Behavior**: Supabase client has no explicit timeout

**Recommendation**:
```typescript
// In lib/supabase.ts
export const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_KEY, {
  global: {
    fetch: (url, init) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000); // 10s timeout
      
      return fetch(url, { ...init, signal: controller.signal })
        .finally(() => clearTimeout(timeout));
    },
  },
});
```

**Workaround for Now**: Mobile/web have client-side timeouts (15s/30s), so request will eventually fail on client side.

---

### 9. Memory Leak: CallingScreen Timer Never Clears (Edge Case)
**Issue**: If CallingScreen unmounts while `timerRef.current` is running (e.g., app backgrounded, user navigates away), interval keeps running

**Risk Level**: 🟢 Low (already handled)

**Current Implementation**:
```typescript
useEffect(() => () => {
  stopCallTimer();
}, [stopCallTimer]);
```

✅ **Correct**: Cleanup function clears interval on unmount

**Edge Case**: If `stopCallTimer` reference changes, cleanup won't run
- Current code: `stopCallTimer` is wrapped in `useCallback` → reference stable ✅

---

### 10. SQL Injection: User Input in Queries
**Issue**: Are user-provided strings ever interpolated directly into SQL?

**Risk Level**: 🟢 None (using Supabase client)

**Analysis**:
```typescript
// ✅ Safe (parameterized):
.eq('campaign_id', req.params.id)
.eq('user_id', req.userId)

// ✅ Safe (no raw SQL):
await supabaseAdmin.from('contacts').select('...')
```

**Verdict**: No raw SQL anywhere. All queries use Supabase's query builder → automatically parameterized ✅

---

### 11. XSS: User Input Rendered in UI
**Issue**: Contact names, remarks, etc. rendered in React — are they sanitized?

**Risk Level**: 🟢 None (React auto-escapes)

**Example**:
```typescript
// User uploads contact: Name = "<script>alert('XSS')</script>"
<Text>{contact.name}</Text>
```

**React Behavior**: Renders as literal text: `<script>alert('XSS')</script>` (not executed) ✅

**Only Risk**: `dangerouslySetInnerHTML` → Not used anywhere ✅

---

### 12. CSRF: State-Changing GET Requests
**Issue**: Are any GET requests mutating data?

**Risk Level**: 🟢 None

**Analysis**:
```typescript
// ✅ All GET requests are read-only:
GET /api/campaigns/:id
GET /api/contacts/campaign/:campaignId
GET /api/contacts/campaign/:campaignId/next  // Claims contact (state change!)
```

**Edge Case**: `/next` endpoint changes contact status to `in_progress`

**Risk**: An attacker could trick a user into visiting:
```
<img src="https://api.example.com/api/contacts/campaign/123/next?token=VICTIM_TOKEN">
```

This would claim a contact without the user interacting with the app.

**Recommendation**: Change `/next` to POST:
```typescript
// Before:
router.get('/campaign/:campaignId/next', ...)

// After:
router.post('/campaign/:campaignId/next', ...)
```

**Breaking Change**: Yes (mobile and web need updates)

**Severity**: 🟡 Medium (requires attacker to know campaign ID + user's token)

---

### 13. Denial of Service: Malicious File Upload
**Issue**: User uploads Excel with:
- 100,000 rows → exceeds Supabase insert limit
- Malformed XML → crashes ExcelJS parser
- Zip bomb (Excel is ZIP format) → exhausts memory

**Risk Level**: 🟡 Medium

**Current Protections**:
✅ 20MB file size limit
✅ 20 uploads per 5 minutes (rate limiting)
✅ Chunked inserts (500 rows at a time)

**Missing Protection**: No row count limit

**Recommendation**:
```typescript
// In parseContactFile():
if (rows.length > 10000) {
  throw new Error('File contains too many contacts (max 10,000). Please split into smaller files.');
}
```

**ExcelJS Bomb Protection**: ExcelJS has built-in ZIP bomb detection (throws error on decompression bombs) ✅

---

### 14. Token Leakage in Logs
**Issue**: Are tokens logged anywhere?

**Risk Level**: 🟢 Low (not logging tokens)

**Analysis**:
```typescript
// ✅ Not logged:
const token = authHeader.split(' ')[1];
const token = req.query.token;

// ⚠️ Potential leak:
console.error(err.stack);  // If error object contains token
```

**Recommendation**: Add log sanitization:
```typescript
app.use((err, req, res, next) => {
  const sanitized = {
    message: err.message,
    code: err.code,
    path: req.path,
    // Do NOT log req.headers.authorization or req.query.token
  };
  console.error('Error:', sanitized);
  res.status(err.status || 500).json({ error: 'Internal server error' });
});
```

---

### 15. Mobile: Token in URL Query String
**Issue**: Mobile passes token via `?token=...` for downloads

**Risk Level**: 🟡 Medium (acceptable for HTTPS)

**Current Implementation**:
```typescript
const url = `${baseUrl}/api/campaigns/${campaignId}/download?token=${token}`;
await Linking.openURL(url);
```

**Risks**:
1. **Browser History**: Token stored in browser history
2. **Referrer Leakage**: If download page redirects to external site, token appears in Referrer header
3. **Server Logs**: Token appears in access logs

**Mitigations**:
✅ HTTPS only (token not leaked over network)
✅ Token is short-lived (1 hour Supabase JWT)
✅ Download endpoint doesn't redirect ✅

**Recommendation**: For better security, use POST with token in body:
```typescript
// Use fetch instead of Linking.openURL:
const response = await fetch(`${baseUrl}/api/campaigns/${campaignId}/download`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },
});
const blob = await response.blob();
const uri = FileSystem.documentDirectory + 'export.xlsx';
await FileSystem.writeAsStringAsync(uri, await blob.text(), { encoding: FileSystem.EncodingType.Base64 });
```

**Complexity**: High (requires expo-file-system refactor)

**Verdict**: Current approach acceptable for MVP. Revisit for production hardening.

---

## 🔴 Critical Issues Found

### None! 🎉

All critical security vectors (SQL injection, XSS, auth bypass) are properly handled.

---

## 📋 Summary of Recommendations

### High Priority (Do Before Production)
1. ✅ Already done: JWT verification with hard fail
2. ✅ Already done: Rate limiting on uploads
3. 🔵 **Add row limit** (10,000) for file uploads → Prevents DoS
4. 🔵 **Change `/next` to POST** → Prevents CSRF

### Medium Priority (Nice to Have)
1. 🟡 Stream CSV exports for large datasets
2. 🟡 Add skip cooldown (prevent same agent getting skipped contact immediately)
3. 🟡 Add Supabase query timeout (10s)
4. 🟡 Close export dropdown on scroll (web)
5. 🟡 Improve mobile download UX on iOS (use expo-file-system)

### Low Priority (Optional)
1. 🟢 Sanitize error logs (remove tokens)
2. 🟢 Warn on short phone numbers during upload
3. 🟢 Document export performance for large campaigns

---

## ✅ Conclusion

**Overall Security Posture**: 🟢 Strong

The app follows best practices:
- Proper authentication/authorization
- Input validation and sanitization
- Rate limiting
- No SQL injection or XSS vulnerabilities
- CORS properly configured
- Error handling doesn't leak sensitive data

**Edge Cases**: Mostly cosmetic or low-impact. The app will handle typical usage (campaigns <5,000 contacts, <10 concurrent agents) without issues.

**Recommended Next Steps**:
1. Add 10,000 row limit for uploads (5 lines of code)
2. Change `/next` endpoint to POST (20 lines of code)
3. Document known limitations (iOS download, large exports)
4. Consider streaming for CSV exports if campaigns regularly exceed 5,000 contacts
