import { GET, POST } from "@/app/api/rounds/[code]/route";

export function ctx(code: string) {
  return { params: Promise.resolve({ code }) };
}

export function get(code: string, headers?: Record<string, string>): Promise<Response> {
  return GET(
    new Request(`http://localhost/api/rounds/${code}`, { headers }),
    ctx(code),
  );
}

export function action(
  code: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/rounds/${code}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers,
    }),
    ctx(code),
  );
}

export const BILL_PNG = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC",
  "base64",
));

export function sendBilledSpend(code: string, body: unknown, headers?: Record<string, string>, bill = new File([BILL_PNG], "bill.png", { type: "image/png" })) {
  const form = new FormData();
  form.set("payload", JSON.stringify(body));
  form.set("receipt_photo", bill);
  return POST(
    new Request(`http://localhost/api/rounds/${code}`, { method: "POST", body: form, headers }),
    ctx(code),
  );
}
