# Quick Reference: Recent Changes

## 🆕 New Features (All Implemented ✅)

### 1. Filter Non-Completed Contacts
**What**: "Start Calling" button now shows pending, called, in_progress, AND skipped contacts — but excludes completed ones.

**Before**: Only pending + called (with follow-up)  
**After**: pending + called + in_progress + skipped (excludes completed)

**Why**: Allows agents to retry skipped contacts without manual status changes.

---

### 2. Separate Columns for Each Attempt
**What**: Excel exports now have one column per call attempt.

**Before**:
```
Name | Phone | Remarks
John | +91.. | "Deal closed" ← This overwrote original remarks!
```

**After**:
```
Name | Phone | Original Remarks | Attempt 1 Remarks | Attempt 2 Remarks
John | +91.. | "VIP client"     | "No answer"       | "Deal closed"
```

**Why**: Preserves original remarks and shows full call history.

---

### 3. Google Sheets Export (CSV)
**What**: New export option for CSV files (import into Google Sheets).

**Where**:
- **Web**: Click "Export" dropdown → choose "Export for Google Sheets"
- **Mobile**: Tap "⬇ Excel" → choose "Google Sheets (.csv)"

**Why**: Easier collaboration with Google Sheets users.

---

## 🛡️ Security Fix (Applied ✅)

### DoS Protection: 10,000 Row Limit
**What**: Files with >10,000 contacts are now rejected immediately.

**Error Message**:
```
File contains too many contacts (maximum 10,000).
Please split your contact list into smaller files and upload separately.
```

**Why**: Prevents server crashes from malicious oversized files.

**Workaround**: Split large files into multiple campaigns.

---

## 📋 Files Changed

### Backend
- `src/routes/contacts.ts` - Added skipped contacts to /next endpoint
- `src/routes/campaigns.ts` - Added /download/csv route
- `src/services/excelService.ts` - Separate columns + CSV builder + 10k limit

### Web
- `src/pages/CampaignPage.tsx` - Export dropdown menu

### Mobile
- `src/screens/CampaignScreen.tsx` - Export format dialog

---

## ✅ Testing Checklist

### Feature Testing
- [ ] Press "Start Calling" → skipped contacts appear
- [ ] Download Excel → see "Original Remarks" + "Attempt 1 Remarks" columns
- [ ] Download CSV → import into Google Sheets successfully
- [ ] Upload 100 contacts → succeeds
- [ ] Upload 10,001 contacts → rejected with clear error

### Regression Testing
- [ ] Existing campaigns still work
- [ ] Call logging still works
- [ ] Authentication still works
- [ ] File upload preview still works

---

## 🚨 Known Limitations

1. **Maximum 10,000 contacts per file** - Split larger lists
2. **Exports slow for >5,000 contacts** - Consider pagination in future
3. **iOS downloads may open in Safari** - Use web app for best experience
4. **Skipped contacts resurface quickly** - Expected behavior

---

## 📞 Support

**Questions?** Check these docs:
- [FEATURES_SUMMARY.md](./FEATURES_SUMMARY.md) - Full feature details
- [SECURITY_EDGE_CASE_REVIEW.md](./SECURITY_EDGE_CASE_REVIEW.md) - Security audit
- [SECURITY_FIXES_APPLIED.md](./SECURITY_FIXES_APPLIED.md) - DoS protection

**Issues?** Create a GitHub issue with:
- Steps to reproduce
- Expected vs actual behavior
- Screenshots (if applicable)
