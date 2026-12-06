// The photos tests pick. All synthetic (npm run e2e:fixtures makes them)
// except parkingSign, a real Melbourne sign photo the repo already ships.
// Nothing here shows a real person, plate, address or notice.
import path from 'node:path'
import { FIXTURES_DIR, REPO_ROOT } from './env'

const fixture = (name: string) => path.join(FIXTURES_DIR, name)

export const photos = {
  /** A real stacked sign: permit zone weekends, 1/4P left and 2P right weekdays (scripts/screenshots-fixtures). */
  parkingSign: path.join(REPO_ROOT, 'scripts', 'screenshots-fixtures', 'parking-sign.jpg'),
  /** Plan photo 1: "2P" at all times, so the answer doesn't depend on the hour. */
  sign2p: fixture('sign-2p.jpg'),
  /** Plan photo 2: the same sign with a thumb over about a third of it. */
  sign2pThumb: fixture('sign-2p-thumb.jpg'),
  /** Plan photo 3: no sign at all, a paling fence and footpath. */
  noSign: fixture('no-sign-fence.jpg'),
  /** Plan photo 4: "Permit Zone Area 25" at all times. */
  permitArea25: fixture('sign-permit-area-25.jpg'),
  /** Plan photo 5: a weekly restriction, "Clearway 7-9am Mon-Fri". */
  clearway: fixture('sign-clearway.jpg'),
  /** Plan photo 6: a fictional infringement notice, marked TEST ONLY (Testville City Council). */
  notice: fixture('notice-test-only.jpg'),
  /** The car photo for a record. */
  car: fixture('car.jpg'),
  /** Condition photos, one per angle in the condition grid. */
  conditionFront: fixture('condition-front.jpg'),
  conditionRear: fixture('condition-rear.jpg'),
  conditionLeft: fixture('condition-left.jpg'),
  conditionRight: fixture('condition-right.jpg'),
  conditionDetail: fixture('condition-detail.jpg'),
  /** Anything that isn't a notice or a sign (K1's coffee cup): a plain object on a table. */
  notANotice: fixture('not-a-notice-cup.jpg'),
} as const

export type PhotoName = keyof typeof photos
