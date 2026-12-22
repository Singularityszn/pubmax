import { authedActionFetch } from "@/lib/authedFetch";

function sendBody(post: object, photo: File | null): BodyInit {
  if (!photo) return JSON.stringify(post);
  const form = new FormData();
  form.append("post", JSON.stringify(post));
  form.append("photo", photo, "message-photo.jpg");
  return form;
}

export function postMessage(address: string, post: object, photo: File | null, signal: AbortSignal) {
  const body = sendBody(post, photo);
  return authedActionFetch(address, {
    method: "POST", body, signal,
    ...(typeof body === "string" ? { headers: { "content-type": "application/json" } } : {}),
  }, { requiresIdentity: true });
}
