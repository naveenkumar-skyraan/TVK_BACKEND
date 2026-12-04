# People Issues – User and Admin Sides

All People Issues documents are stored in the existing MongoDB database `tvk`, collection `people_issues`.

## Authentication and ownership

User-side endpoints require an active user (`role: "User"`) Bearer JWT. The authenticated user ID is taken from the JWT. Users can list, open and stream media only for their own submitted issues. Admin-side viewing endpoints require an active admin (`role: "Admin"`) Bearer JWT and can view issues from all submitters.

## Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/people-issues/geography-options` | Cascading Panchayat, Village and Ward options |
| POST | `/people-issues/member-search` | Search active members by Voter ID within assigned Panchayaths |
| POST | `/people-issues/create` | Create an issue and upload optional media |
| POST | `/people-issues/list` | Paginated list with target/problem filters |
| POST | `/people-issues/detail` | One owned issue and full media metadata |
| GET | `/people-issues/media/:mediaId` | Private image/video/audio retrieval and streaming for the owning user |
| POST | `/people-issues/admin/employees` | Employee directory for the first admin screen, with issue counts and search |
| POST | `/people-issues/admin/list` | Paginated People Issues submitted by one selected employee, with filters |
| POST | `/people-issues/admin/detail` | Complete admin detail for any issue, including submitter and all media metadata |
| GET | `/people-issues/admin/media/:mediaId` | Private image/video/audio retrieval and streaming for an admin |

### Admin viewing flow

The admin People Issues section follows three screens: employee directory, selected employee's issue list, then selected issue details.

1. `POST /people-issues/admin/employees` returns all active employees (`role: "User"` and not soft-deleted), including employees who have not submitted an issue yet. It supports `search`, `page` and `limit`. Each employee includes `issueCount` and `latestIssueDate` so Flutter can optionally show issue activity on the employee card.
2. When an employee is selected, `POST /people-issues/admin/list` requires `employeeId`. It returns only that employee's People Issues. It supports `filter` (`All`, `By People`, `Panchayat`, `Village`, `Ward`, `Others`), `problemType`, `search`, `fromDate`, `toDate`, `page` and `limit`. `Others` filters issues whose `problemType` is `Others`. Search applies to the selected employee's issue text and target/person snapshots, not to other employees.
3. When an issue is selected, `POST /people-issues/admin/detail` requires both `employeeId` and `issueId`. The issue must belong to that employee. It returns the complete `images`, `video` and `audio` arrays. Each media URL points to the admin-only media route.
- `GET /people-issues/admin/media/:mediaId` streams a private attachment for an authenticated active Admin. It does not change or weaken the user-side ownership check.
- Admin People Issues APIs are view-only in this scope; no approve/reject, edit or delete workflow is introduced.
- `GET /people-issues/admin/media/:mediaId` streams a private attachment for an authenticated active Admin. It does not change or weaken the user-side ownership check.
- Admin People Issues APIs are view-only in this scope; no approve/reject, edit or delete workflow is introduced.

### Geography options

- No `panjaythId`: returns the authenticated user's active assigned Panchayaths.
- `panjaythId` only: returns active Villages belonging to that assigned Panchayat.
- `panjaythId` and `villageId`: returns active Wards belonging to that Village.
- Every stage validates the user assignment and parent-child relationship.

### Create request

Multipart field names:

- Required: `dateKey` (`YYYY-MM-DD`), `problemType`, `description`, `problemFor`.
- `problemFor`: `Panchayat`, `Village`, `Ward`, or `By People`.
- `Panchayat`: additionally requires `panjaythId`.
- `Village`: additionally requires `panjaythId` and `villageId`.
- `Ward`: additionally requires `panjaythId`, `villageId`, and `wardId`.
- `By People`: additionally requires `memberId` returned by `member-search`.
- Optional repeated `images` file fields: no application-defined count or file-size limit.
- Optional repeated `video` file fields: no application-defined count, file-size or duration limit.
- Optional repeated `audio` file fields: no application-defined count, file-size or duration limit.

The issue date may be historical or today (IST), but cannot be in the future. A description is required. `problemType` is stored as the supplied readable string; no artificial category code is used. `problemFor` is also stored as a readable string.

People Issues media has no application-defined file-size, attachment-count or duration limits. Supported file formats are still validated by `peopleIssueUpload.ts`. Actual capacity remains subject to available server storage, reverse-proxy limits, request timeouts and infrastructure configuration.

### List request

```json
{
  "filter": "All",
  "problemType": "",
  "page": 1,
  "limit": 20
}
```

`filter` accepts `All`, `By People`, `Panchayat`, `Village`, `Ward`, or `Others`. `Others` filters issues whose `problemType` is `Others`. An explicit `problemType` can also be supplied.

### Media access

Media response objects expose `originalName` (the original uploaded filename) for display in the mobile UI. `mediaId` is an internal retrieval identifier and must not be displayed as the filename. Media files are stored beneath `private_uploads/people_issues/{images,videos,audio}` and are not served by the public static uploads directory. The user media endpoint requires the owning user's Bearer JWT and verifies ownership. The admin media endpoint requires an active Admin Bearer JWT and allows access to media attached to any People Issue. Send Authorization headers when displaying/streaming media from the mobile client. Express `sendFile` supports range requests for media playback.

## Lifecycle scope

The V1 user-side design has create, list, filter, detail and media viewing. No status field, review workflow, user update endpoint or user delete endpoint is introduced because those behaviours are not present in the supplied Figma screens.


For the Flutter UI, display the `originalName` property for every image, video and audio attachment. `mediaId` is only the private retrieval identifier used in `mediaUrl`; do not display it.


## Problem type dropdown

Call `POST /people-issues/problem-types` with the authenticated user's Bearer JWT before rendering the create form dropdown. The response contains `data[0].options`, each with `_id`, `value` and `label`. The initial list is Electricity, Road, School, Street light, Water, Others and Septic Tank; Admin can add more types through the master-data APIs.

## Multiple media uploads

`POST /people-issues/create` accepts repeated multipart fields named `images`, `video` and `audio`. Append each selected file under the matching field name. There is no application-defined file-count or file-size limit; the hosting server, reverse proxy and available disk capacity may still impose operational limits.

## Media URLs

Every returned `mediaUrl` is an absolute URL built from `BASE_API_URL`, plus the People Issues media route. Configure `BASE_API_URL` to the public API base, including any reverse-proxy prefix (for example, `https://tvk.skyraantech.com/backend`). The mobile app can use `mediaUrl` directly to load or stream the attachment. User media routes require the user's Bearer JWT; admin media routes require an admin Bearer JWT.


## Swagger ordering

Swagger preserves the existing module order beginning with Member. People Issues remains the second-last section, followed by People Issues Admin as the final section. New endpoints are inserted within the relevant module section and do not move above existing modules.

The media response URLs are returned as absolute URLs using the configured public API base URL, including the API prefix configured on the server.


## Problem type master APIs

Problem types are stored in the primary MongoDB database configured by `URL` (the TVK database). The initial values (Electricity, Road, School, Street light, Water, Others and Septic Tank) are inserted on first initialization only. Admin changes and deactivations are retained across restarts.

All routes use `POST` and require a Bearer JWT. User dropdown listing requires an active User account. The master-data create/list/update/delete routes require an active Admin account.

| Endpoint | Purpose | Request body |
|---|---|---|
| `POST /people-issues/problem-types` | List active dropdown options for the mobile app | None |
| `POST /people-issues/admin/problem-types/create` | Add a type | `{ "name": "Drainage", "sortOrder": 80, "isActive": true }` (`sortOrder` and `isActive` are optional; omitted `sortOrder` appends the new type after the existing types) |
| `POST /people-issues/admin/problem-types/list` | Search and manage all types, including inactive types | `{ "search": "", "includeInactive": true, "page": 1, "limit": 50 }` |
| `POST /people-issues/admin/problem-types/update` | Rename, reorder, activate or deactivate a type | `{ "problemTypeId": "MONGODB_ID", "name": "Drainage and Sewage", "sortOrder": 80, "isActive": true }` |
| `POST /people-issues/admin/problem-types/delete` | Deactivate a type | `{ "problemTypeId": "MONGODB_ID" }` |

The delete endpoint is a soft delete: it sets `isActive` to `false`; it does not physically remove the record. Historical People Issues keep their original `problemType`. A deactivated type is hidden from the mobile dropdown and rejected by the People Issue create API. Use the update endpoint with `isActive: true` to reactivate it. The update endpoint accepts any subset of `name`, `sortOrder` and `isActive`, together with `problemTypeId`.

The create API accepts only an existing active problem type. The server resolves the submitted value against the active master list and stores the canonical name. Duplicate names are prevented case-insensitively. `sortOrder` is a non-negative integer; lower values appear first in the mobile dropdown.


## Problem type list separation and pagination

- Mobile dropdown: `POST /people-issues/problem-types` accepts `{ "cursor": null }` on the first request and returns only active types in batches of 10 with `pagination.nextCursor` and `pagination.hasNextPage`. Send the returned `nextCursor` as `cursor` to load the next batch.
- Admin dashboard: `POST /people-issues/admin/problem-types/list` is a separate management list. It supports search, active/inactive filtering, and numbered page pagination (`page`, `limit`, `total`, `totalPages`) for the admin dashboard table.
- Admin create/update/deactivate routes remain under `/people-issues/admin/problem-types/...` and appear in the People Issues Admin Swagger group after the existing employee/issues/detail/media endpoints.

## People Issues scroll pagination

User issue list, member search, and geography option endpoints use cursor pagination. Admin employee directory and selected-employee issue list also use cursor pagination. Scroll lists return `pagination: { limit, nextCursor, hasNextPage }`; send `nextCursor` unchanged as `cursor` on the next request. The first request omits `cursor` or sends `null`.


Pagination scope note: cursor pagination applies to the People Issues-specific member search, People Issues geography options, user issue list, mobile problem-type dropdown, admin employee directory and admin selected-employee issue list. Existing standalone District, Constituency, Panchayat, Village, Ward and Booth APIs retain their previous pagination contracts.
