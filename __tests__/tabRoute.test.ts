// @vitest-environment jsdom
import { expect, it } from "vitest";

import {
  bindDeviceAccountOwner,
  DEVICE_ACCOUNT_OWNER_KEY,
  deviceAccountOwner,
  releaseDeviceAccountOwner,
} from "@/lib/deviceAccountIdentity";
import { keepTabRoute, readTabRoute, TAB_ROUTE_KEY } from "@/lib/tabRoute";

it("shows a map route to nobody but the person who made it", () => {
  const local = localStorage, session = sessionStorage, href = "/map?mode=build&pubs=v1,v2";
  const shown = () => readTabRoute(session, deviceAccountOwner(local));
  keepTabRoute(session, null, href);
  bindDeviceAccountOwner("account-a", local, session);
  expect(shown()).toBe(href);
  // Another tab moves the device to B. This tab still holds A's route.
  local.setItem(DEVICE_ACCOUNT_OWNER_KEY, "account-b");
  expect(shown()).toBeNull();
  bindDeviceAccountOwner("account-b", local, session);
  expect(session.getItem(TAB_ROUTE_KEY)).toBeNull();
  keepTabRoute(session, "account-b", href);
  releaseDeviceAccountOwner(local, session);
  expect(session.getItem(TAB_ROUTE_KEY)).toBeNull();
});
