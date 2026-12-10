// Keep only the newest answer of a lookup: a slower, older answer must never show.

/**
 * Create a guard that numbers requests, so an answer can tell whether it is still the newest.
 *
 * Returns:
 *     object: { begin, isLatest, cancel }: begin() starts a request and returns its ticket;
 *         isLatest(ticket) says whether no request began or was cancelled since; cancel()
 *         drops every request on its way.
 */
export function createLatestRequest() {
  let lastTicket = 0;

  return {
    begin() {
      lastTicket += 1;
      return lastTicket;
    },
    isLatest(ticket) {
      return ticket === lastTicket;
    },
    cancel() {
      lastTicket += 1;
    },
  };
}
