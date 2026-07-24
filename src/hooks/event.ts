import type { Event as SdkEvent } from "@opencode-ai/sdk";
import { invalidateSession } from "../cache";

// -------------------------------------------------------------------------
// event — clean up cache on session deletion
// -------------------------------------------------------------------------

export function createEventHook() {
  return async (input: { event: SdkEvent }) => {
    if (input.event.type === "session.deleted") {
      // The SDK's Event union should narrow to EventSessionDeleted here, but
      // TS inference across large discriminated unions can be fragile. Use a
      // safe cast to access the nested properties.
      const evt = input.event as { type: string; properties?: { info?: { id?: string } } };
      if (evt.properties?.info?.id) {
        invalidateSession(evt.properties.info.id);
      }
    }
  };
}
