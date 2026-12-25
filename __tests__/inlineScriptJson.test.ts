
import { describe, expect, it } from "vitest";

import {
  serializeInlineScriptJson,
} from "@/lib/inlineScriptJson";
import { inlineOfflineOrMessageJs } from "@/lib/apiErrorMessage";

// Pentest finding P-4. Every <script> body we inline must be built by the ONE
// hardened serializer in lib/inlineScriptJson.ts. A bare JSON.stringify is a
// script breakout waiting for its first dynamic field: the HTML tokenizer sees
// "</script>" inside the body and closes the element, and everything after it
// is markup. This file renders each inlined block with a hostile payload and
// asserts the escaped output, then fences the tree so a new raw injection
// cannot land.

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const HOSTILE = `</script><img src=x onerror=alert(1)> & more${LS}and${PS}on`;

/** Nothing an HTML tokenizer or a JavaScript parser can act on survives. */
function expectInert(body: string): void {
  expect(body).not.toContain("<");
  expect(body).not.toContain(">");
  expect(body).not.toContain("&");
  expect(body).not.toContain(LS);
  expect(body).not.toContain(PS);
  expect(body.toLowerCase()).not.toContain("</script");
}

describe("serializeInlineScriptJson", () => {
  it("escapes every HTML-significant character to its \\uXXXX form", () => {
    const body = serializeInlineScriptJson({ name: HOSTILE });
    expectInert(body);
    expect(body).toContain("\\u003c");
    expect(body).toContain("\\u003e");
    expect(body).toContain("\\u0026");
    expect(body).toContain("\\u2028");
    expect(body).toContain("\\u2029");
  });
});

describe("the inline JavaScript block", () => {
  it("escapes a hostile message inside both string literals", () => {
    const body = inlineOfflineOrMessageJs(HOSTILE);
    // The expression's own operators are the only markup-shaped characters.
    expect(body.startsWith("navigator.onLine===false?")).toBe(true);
    const literals = body.slice("navigator.onLine===false?".length);
    expectInert(literals);
    expect(literals).toContain(serializeInlineScriptJson(HOSTILE));
  });
});

// ── The fence ────────────────────────────────────────────────────────────────
// A new emitter must not reintroduce the raw path. Every dangerouslySetInnerHTML
// under app/ and components/ is read, and its __html expression may not call
// JSON.stringify: the serializer is the only way a body is built.
