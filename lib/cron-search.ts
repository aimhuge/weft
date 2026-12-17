import type { Cron } from "./cron-types";
import { filterByQuery } from "./text-filter";

// The ⏰ drawer's search box: a cron matches when its name, prompt, folder or source thread's title holds every word of the
// query, in any case ("daily backup" finds "Backup … every day"). A blank query matches everything (lib/text-filter.ts).
export function searchCrons(crons: Cron[], query: string, titleOf: (c: Cron) => string | undefined = () => undefined): Cron[] {
  return filterByQuery(crons, query, (c) => [c.name, c.prompt, c.cwd, c.expr, titleOf(c)]);
}
