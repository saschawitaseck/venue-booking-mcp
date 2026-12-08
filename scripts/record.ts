// Print one booking record for a pinned clock, offer and date (used by the DST cross-check).
// npx tsx scripts/record.ts 2027-02-01T10:00:00-06:00 lantern-hall-evening 2027-03-12
import { Calendar, emptyState } from "../src/store";

const [now, offer_id, slot_id] = process.argv.slice(2);
const cal = new Calendar(emptyState(), () => Date.parse(now));
const hold = cal.createDateHold({ offer_id, slot_id });
console.log(JSON.stringify(cal.requestBooking({ hold_id: hold.hold_id })));
