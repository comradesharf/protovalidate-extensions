import { msg } from "@lingui/core/macro";
import type { LocationMessages } from "../../generated/location/v1/location_lingui.js";

export const locationMessages = {
  latitude: {
    "float.gte_lte": msg`Latitude must be between -90 and 90 degrees.`,
  },
  longitude: {
    "float.gte_lte": msg`Longitude must be between -180 and 180 degrees.`,
  },
} satisfies LocationMessages;
