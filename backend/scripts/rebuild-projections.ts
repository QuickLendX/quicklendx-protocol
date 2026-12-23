import { getDatabase } from "../src/lib/database";
import { ensureRawEventsSchema } from "../src/services/rawEventStore";
import { rebuildProjections } from "../src/services/projections";

const db = getDatabase();
ensureRawEventsSchema(db);
const count = rebuildProjections(db);
console.log(`Rebuilt read models from ${count} raw events.`);
db.close();
