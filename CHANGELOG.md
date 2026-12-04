# Changelog

## Recent Updates

### Feature: Filter Non-Completed Contacts in Calling Mode
- **Backend**: Modified `/api/contacts/campaign/:campaignId/next` endpoint to include `skipped` contacts in the callable pool
- **What changed**: When an agent presses "Start Calling", the system now returns contacts with status: `pending`, `called`, `in_progress`, or `skipped` — but excludes `completed` contacts
- **Files changed**: 
  - `backend/src/routes/contacts.ts`

### Feature: Separate Columns for Each Call Attempt
- **Backend**: Updated Excel export to create separate columns for each attempt's remarks
- **What changed**: 
  - Excel downloads now have columns: `Name | Phone | Original Remarks | Attempt 1 Remarks | Attempt 2 Remarks | ...`
  - Original remarks are preserved in their own column and never overwritten
  - Each call attempt gets its own clearly labeled column
  - Attempt columns are visually highlighted with a light blue background
- **Files changed**:
  - `backend/src/services/excelService.ts` - `buildCampaignExcel()` function

### Feature: Google Sheets Export (CSV)
- **Backend**: Added new CSV export endpoint at `/api/campaigns/:id/download/csv`
- **What changed**:
  - New CSV export option that can be imported directly into Google Sheets
  - Same column structure as Excel export (Original Remarks + separate attempt columns)
  - Proper CSV escaping for fields containing commas, quotes, or newlines
- **Web**: Updated CampaignPage with dropdown menu for export options
  - Dropdown shows "Download Excel (.xlsx)" and "Export for Google Sheets (.csv)"
- **Mobile**: Updated CampaignScreen to show Alert dialog with export format choice
- **Files changed**:
  - `backend/src/services/excelService.ts` - added `buildCampaignCSV()` function
  - `backend/src/routes/campaigns.ts` - added `/download/csv` route
  - `web/src/pages/CampaignPage.tsx` - added export dropdown menu
  - `mobile/src/screens/CampaignScreen.tsx` - added export format dialog

## Testing the Changes

### Test 1: Verify Non-Completed Filter
1. Create a campaign with several contacts
2. Mark some contacts as "completed"
3. Press "Start Calling" on mobile or web
4. Verify that completed contacts are skipped
5. Verify that pending, called, in_progress, and skipped contacts are shown

### Test 2: Verify Excel Columns
1. Create a campaign with contacts
2. Make multiple call attempts on a contact
3. Download the Excel file
4. Verify columns: Name | Phone | Original Remarks | Attempt 1 Remarks | Attempt 2 Remarks | ...
5. Verify original remarks are not overwritten by attempt remarks

### Test 3: Verify CSV Export for Google Sheets
1. Download CSV from web interface (use the new dropdown menu)
2. Import the CSV into Google Sheets
3. Verify all columns are properly imported
4. Verify data with commas and quotes is properly escaped

## API Endpoints

### Download Excel
```
GET /api/campaigns/:id/download
Authorization: Bearer <token>
Response: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
```

### Download CSV for Google Sheets
```
GET /api/campaigns/:id/download/csv
Authorization: Bearer <token>
Response: text/csv; charset=utf-8
```
