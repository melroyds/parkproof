// Types for lambda/cloud-sync.js. The browser never imports it; the client
// tests do, so a client upload goes through the same merge the server runs.
// Rows are typed loosely: a stored row is a ParkingSession (src/types.ts)
// plus the server's own attributes.

type Row = Record<string, unknown>
type HandlerEvent = { body?: string | null; requestContext?: unknown }

export declare const ALLOWED_SESSION_FIELDS: readonly string[]
/** What a record's `saved_answer` may hold (src/lib/saved-answer.ts keeps the same list). */
export declare const SAVED_ANSWERS: readonly ['can_park', 'dont_park']
/** Whitelisted, but never stored from an upload: they describe one device's copy. */
export declare const DEVICE_LOCAL_FIELDS: readonly string[]
export declare const LEGACY_PHOTO_FIELDS: Readonly<{ sign: 'sign_photo'; car: 'car_photo'; ambient: 'ambient_photo' }>
export declare const MAX_SESSION_ITEM_BYTES: number
export declare const MAX_USER_OBJECTS: number
export declare const MAX_ADDENDA: number
export declare const MAX_PHOTO_REFS: number
export declare const MAX_UPLOAD_ATTEMPTS: number
export declare const ERR_CONFLICT: 'ERR_CONFLICT'
export declare const SHA256_HEX_RE: RegExp

/** Deleted accounts: the refusal's code, the marker's kind and states, and how long a marker lives. */
export declare const ERR_ACCOUNT_DELETED: 'ERR_ACCOUNT_DELETED'
export declare const ACCOUNT_DELETED_KIND: 'account-deleted'
export declare const MARKER_DELETING: 'deleting'
export declare const MARKER_ROWS_DELETED: 'rows_deleted'
export declare const DELETION_MARKER_TTL_SECONDS: number
/** A failed /me/delete's marker removal: how many tries, and the wait before the second (doubled after). */
export declare const MARKER_REMOVAL_TRIES: number
export declare const MARKER_REMOVAL_BACKOFF_MS: number
export declare function deletionMarkerKey(userId: string): string

/** Deleted records: the refusal's code, and whether a row is a deleted record's tombstone. */
export declare const ERR_RECORD_DELETED: 'ERR_RECORD_DELETED'
export declare function isRecordTombstone(row: unknown): boolean

export declare function isValidSessionId(id: unknown): boolean
export declare function legacyPhotoKey(userId: string, sessionId: string, role: 'sign' | 'car' | 'ambient'): string
export declare function refPhotoKey(userId: string, sessionId: string, sha256: string): string

/** Union by id; a stored signed addendum is never dropped; capped at MAX_ADDENDA. */
export declare function mergeAddendaRows(stored: unknown, incoming: unknown): Row[]
export declare function mergePhotoRefs(stored: unknown, incoming: unknown): Row[]
/** The row to store when an upload meets the stored row (null for a new record). */
export declare function mergeSessionRows(stored: Row | null, incoming: Row): Row
/** The whitelisted, shape-checked fields of an uploaded record. Throws a 400-shaped error. */
export declare function readIncomingSession(session: unknown): Row
export declare function readPhotoTarget(
  body: unknown,
  userId: string,
): { sessionId: string; key: string; sha256?: string; role?: 'sign' | 'car' | 'ambient' }

export declare function handleSessionsUpload(event: HandlerEvent): Promise<Row>
export declare function handleSessionsList(
  event: HandlerEvent,
): Promise<{ sessions: Row[]; deleted: Array<{ id: string; deleted_at: string }> }>
export declare function handleSessionsDelete(event: HandlerEvent): Promise<Row>
export declare function handlePhotosPresign(event: HandlerEvent): Promise<Row>
export declare function handlePhotosMaterialize(event: HandlerEvent): Promise<{ data_url: string | null }>
export declare function handleMeExport(event: HandlerEvent): Promise<Row>
export declare function handleMeDelete(event: HandlerEvent): Promise<Row>
