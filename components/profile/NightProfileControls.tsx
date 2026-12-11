"use client";

import { Button } from "@/components/ui/button";
import { listEnabledCities, type CityId } from "@/lib/cities";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { cleanNightProfileInput, type NightProfileInput } from "@/lib/nightProfile";

export default function NightProfileControls({
  profile,
  disabled = false,
  saveLabel,
  saveMessage,
  onChange,
  onSave,
}: {
  profile: NightProfileInput;
  disabled?: boolean;
  saveLabel: string;
  saveMessage?: { kind: "error" | "success"; text: string } | null;
  onChange: (profile: NightProfileInput) => void;
  onSave?: () => void;
}): React.JSX.Element {
  const areas = getNightAreasForCity(profile.cityId);
  const update = (next: NightProfileInput) => {
    const clean = cleanNightProfileInput(next);
    if (clean) onChange(clean);
  };
  const updateContext = (patch: Partial<NightProfileInput["context"]>) => {
    update({ ...profile, context: { ...profile.context, ...patch } });
  };

  return (
    <section className="accountHubNightProfileEditor" aria-labelledby="night-profile-title">
      <div>
        <p className="profileSectionKicker">Night Profile</p>
        <h3 id="night-profile-title">How you like to go out.</h3>
        <p>We use this to shape plans you can edit. We never save your precise location or voice transcripts here.</p>
      </div>
      <div className="accountHubNightProfileGrid">
        <label>City<select disabled={disabled} value={profile.cityId} onChange={(event) => {
          const cityId = event.target.value as CityId;
          const firstArea = getNightAreasForCity(cityId)[0]?.slug ?? null;
          update({ ...profile, cityId, context: { ...profile.context, nightArea: firstArea } });
        }}>{listEnabledCities().map((city) => <option key={city.id} value={city.id}>{city.displayName}</option>)}</select></label>
        <label>Your patch<select disabled={disabled || areas.length === 0} value={profile.context.nightArea ?? ""} onChange={(event) => updateContext({ nightArea: event.target.value ? event.target.value as NightProfileInput["context"]["nightArea"] : null })}><option value="">No preference</option>{areas.map((area) => <option key={area.slug} value={area.slug}>{area.name}</option>)}</select></label>
        <label>Time<select disabled={disabled} value={profile.context.daypart} onChange={(event) => updateContext({ daypart: event.target.value as NightProfileInput["context"]["daypart"] })}><option value="daytime">Daytime</option><option value="after_work">After work</option><option value="evening">Evening</option><option value="late_night">Late night</option><option value="get_home">Get home</option></select></label>
        <label>Group<select disabled={disabled} value={profile.context.partyType} onChange={(event) => updateContext({ partyType: event.target.value as NightProfileInput["context"]["partyType"] })}><option value="solo">Solo</option><option value="friends">Friends</option><option value="work">Work</option></select></label>
        <label>People<input disabled={disabled} type="number" min="1" max="30" value={profile.context.groupSize ?? ""} placeholder="Any" onChange={(event) => updateContext({ groupSize: event.target.value ? Math.max(1, Math.min(30, Number(event.target.value))) : null })} /></label>
        <label>Budget<select disabled={disabled} value={profile.context.budget} onChange={(event) => updateContext({ budget: event.target.value as NightProfileInput["context"]["budget"] })}><option value="value">Value</option><option value="standard">Standard</option><option value="treat">Treat</option></select></label>
        <label>Max per person<select disabled={disabled} value={profile.context.budgetLimitPence ?? ""} onChange={(event) => updateContext({ budgetLimitPence: event.target.value ? Number(event.target.value) : null })}><option value="">No cap</option><option value="2000">£20</option><option value="3000">£30</option><option value="5000">£50</option><option value="10000">£100</option></select></label>
        <label>Drinks<select disabled={disabled} value={profile.context.zeroProof ? "zero-proof" : "any"} onChange={(event) => updateContext({ zeroProof: event.target.value === "zero-proof" })}><option value="any">Any drinks</option><option value="zero-proof">Prefer alcohol-free</option></select></label>
        <label>Voice<select disabled={disabled} value={profile.voicePreference} onChange={(event) => update({ ...profile, voicePreference: event.target.value as NightProfileInput["voicePreference"] })}><option value="off">Off</option><option value="tts">Read replies aloud</option><option value="ptt">Push to talk</option></select></label>
        <label>Briefings<select disabled={disabled} value={profile.briefingPreferences.muteAll ? "muted" : "on"} onChange={(event) => update({ ...profile, briefingPreferences: { ...profile.briefingPreferences, muteAll: event.target.value === "muted" } })}><option value="on">On</option><option value="muted">Muted</option></select></label>
      </div>
      {onSave ? <Button variant="secondary" className="accountHubNightProfileSave" type="button" disabled={disabled} onClick={onSave}>{saveLabel}</Button> : <p className="accountHubNightProfileSaved" role="status">{saveLabel}</p>}
      {saveMessage ? <p role={saveMessage.kind === "error" ? "alert" : "status"} className="accountHubMessage">{saveMessage.text}</p> : null}
    </section>
  );
}

