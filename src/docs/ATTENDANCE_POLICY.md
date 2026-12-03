# TVK Attendance Policy Rules

Attendance policy documents are stored in `attendance_policies` in the existing `tvk` database. The collection is initialized by `initializeUserModulesDatabase()` and the first run seeds a global baseline policy. The old `ATTENDANCE_SATURDAY_OFF_OCCURRENCES` environment setting is no longer used; future changes belong in effective-dated policy documents:

- Effective from: `2000-01-01`
- Sunday: off
- Saturdays: 1st, 2nd, 3rd, 4th and 5th occurrences off
- Shift: `09:00` to `18:00` IST

## Policy scope and precedence

The resolver uses the first matching scope in this order:

1. `EMPLOYEE:<userObjectId>`
2. `PANJAYATH:<panjayathObjectId>`
3. `CONSTITUENCY:<constituencyObjectId>`
4. `DISTRICT:<districtObjectId>`
5. `GLOBAL`

If an employee belongs to multiple areas with a policy at the same scope level, the record with the higher `priority` wins. If priority is equal, the latest `effectiveFrom` wins, followed by a stable alphabetical `scopeKey` tie-break.

## Effective-date history

Policy records are append-only. To change a policy, insert a new record for the same `scopeKey` with a new `effectiveFrom` date. Do not overwrite an older policy record. The resolver selects the latest record whose `effectiveFrom` is on or before the date being classified. This means a new policy affects only that date and later dates; earlier calendar dates continue using the earlier policy.

There is a unique index on `{ scopeKey, effectiveFrom }` to prevent two policy versions for the same scope from starting on the same date.

## Example: district policy effective from 2027-01-01

```javascript
 db.attendance_policies.insertOne({
   scopeType: "DISTRICT",
   scopeKey: "DISTRICT:<DISTRICT_OBJECT_ID>",
   scopeId: ObjectId("<DISTRICT_OBJECT_ID>"),
   effectiveFrom: "2027-01-01",
   sundayOff: true,
   saturdayOffOccurrences: [2, 4],
   shiftStartTime: "09:00",
   shiftEndTime: "18:00",
   priority: 0,
   created_at: new Date(),
   updated_at: new Date()
 });
```

## Example: employee-specific policy effective from 2027-02-01

```javascript
 db.attendance_policies.insertOne({
   scopeType: "EMPLOYEE",
   scopeKey: "EMPLOYEE:<USER_OBJECT_ID>",
   scopeId: ObjectId("<USER_OBJECT_ID>"),
   effectiveFrom: "2027-02-01",
   sundayOff: true,
   saturdayOffOccurrences: [1, 3, 5],
   shiftStartTime: "09:00",
   shiftEndTime: "18:00",
   priority: 0,
   created_at: new Date(),
   updated_at: new Date()
 });
```

Replace the placeholders with actual ObjectIds. The examples are for policy provisioning only; no admin policy-management API is included in the current employee-side phase. Such management APIs can be added with the later admin attendance work.

## Attendance calculation

- One or more recorded clock-in sessions make the date `PRESENT`, even if the date is a weekly holiday.
- A scheduled working day with no attendance sessions becomes `ABSENT` once its applicable shift end is reached (default 18:00 IST).
- A weekly-off date with no attendance sessions is `HOLIDAY`.
- Today with no attendance is `CURRENT` until the applicable shift end, then becomes `ABSENT`.
- Future dates are `UPCOMING`.
- Public/national/special holiday records are not included yet. They can be supplied later through the admin-managed holiday list.

## Automatic clock-out

Open sessions are automatically closed at the policy's `shiftEndTime`. The default is exactly `18:00` IST. The stored `clockOutAt` is the exact scheduled shift-end instant in Unix milliseconds, not the polling time. The in-process reconciler runs every 15 seconds and also closes overdue sessions after a server restart or when an employee calls an attendance endpoint. Clock-in is rejected at or after the applicable shift end.

## Geographic membership note

Policy scope resolution currently reads the employee's current `users.panjaythIds` assignments and walks those panchayaths to their constituencies and districts. Policy versions themselves are effective-dated and preserved. The existing TVK user schema does not currently store historical panchayath assignments; if an employee's geographical assignment is changed later and old calendar dates must continue using the employee's former area, an effective-dated employee-geography history will be needed as a separate enhancement.
