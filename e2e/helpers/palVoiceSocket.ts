import type { WebSocketRoute } from "@playwright/test";

// The provider's own event shapes, as its socket sends them to the ElevenLabs SDK.

/** Half a second of speech-band harmonics as base64 PCM16 at 16 kHz. */
export function toneChunk(): string {
  const samples = 8_000;
  const buffer = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    // A lone tone fills too few spectrum bins to exercise the voice meter.
    let wave = 0;
    for (let harmonic = 1; harmonic <= 20; harmonic += 1) {
      wave += Math.sin((2 * Math.PI * 120 * harmonic * index) / 16_000);
    }
    const value = (wave / 20) * 0.5 * 0x7fff;
    buffer.writeInt16LE(Math.round(value), index * 2);
  }
  return buffer.toString("base64");
}

/** The id of the last event the stand-in provider sent. */
export let eventId = 0;
export function nextEventId(): number {
  eventId += 1;
  return eventId;
}

export function say(socket: WebSocketRoute, text: string): void {
  eventId += 1;
  socket.send(JSON.stringify({ type: "agent_response", agent_response_event: { agent_response: text, event_id: eventId } }));
  for (let chunk = 0; chunk < 3; chunk += 1) {
    socket.send(JSON.stringify({ type: "audio", audio_event: { audio_base_64: toneChunk(), event_id: eventId } }));
  }
}

/** One Pal line in three audio chunks, each with the provider's character timing. */
export function sayAligned(socket: WebSocketRoute, text: string): void {
  eventId += 1;
  socket.send(JSON.stringify({ type: "agent_response", agent_response_event: { agent_response: text, event_id: eventId } }));
  const chars = [...text];
  const size = Math.ceil(chars.length / 3);
  for (let start = 0; start < chars.length; start += size) {
    const part = chars.slice(start, start + size);
    const alignment = { chars: part, char_start_times_ms: part.map((_, index) => index * 20), char_durations_ms: part.map(() => 20) };
    socket.send(JSON.stringify({ type: "audio", audio_event: { audio_base_64: toneChunk(), event_id: eventId, alignment } }));
  }
}

export function hear(socket: WebSocketRoute, text: string, tentative = false): void {
  eventId += 1;
  socket.send(JSON.stringify(tentative
    ? { type: "tentative_user_transcript", tentative_user_transcription_event: { user_transcript: text, event_id: eventId } }
    : { type: "user_transcript", user_transcription_event: { user_transcript: text, event_id: eventId } }));
}

export function requestTool(socket: WebSocketRoute, tool: string, id: string) {
  const request = { tool_name: tool, tool_call_id: id, tool_type: "webhook", event_id: eventId };
  socket.send(JSON.stringify({ type: "agent_tool_request", agent_tool_request: request }));
  return request;
}

export function answerTool(socket: WebSocketRoute, request: ReturnType<typeof requestTool>, result: unknown): void {
  socket.send(JSON.stringify({ type: "agent_tool_response_full_payload", agent_tool_response_full_payload: {
    ...request, is_error: false, is_called: true, full_tool_result: JSON.stringify({ requestedTool: request.tool_name, result }),
  } }));
}
